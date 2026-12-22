import crypto from 'node:crypto';
import { prisma } from '@/db';
import { refundRequestSchema } from '@/lib/validation';
import { PERMISSIONS } from '@/lib/shared';
import { requirePermission } from '@/server/auth';
import { bkashRefundPayment, isBkashConfigured } from '@/server/payments';
import { creditWalletTx } from '@/server/wallet';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.PAYMENTS_VIEW, req);
    const [payments, ledgerEntries, refunds] = await Promise.all([
      prisma.payment.findMany({
        include: {
          user: { select: { fullName: true, phone: true } },
          attempts: { orderBy: { createdAt: 'desc' }, take: 5 },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      prisma.ledgerEntry.findMany({
        include: { account: true },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      prisma.refund.findMany({
        include: {
          customer: { select: { fullName: true, phone: true } },
          booking: { select: { bookingNumber: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);
    return ok({ payments, ledgerEntries, refunds });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.REFUNDS_APPROVE, req);
    const body = await req.json();
    const input = refundRequestSchema.parse(body);

    const targetBooking = input.bookingId
      ? await prisma.booking.findUniqueOrThrow({ where: { id: input.bookingId } })
      : null;
    const targetPayment = input.paymentId
      ? await prisma.payment.findUniqueOrThrow({ where: { id: input.paymentId } })
      : null;

    const userId = targetBooking?.userId || targetPayment?.userId;
    if (!userId) {
      throw Object.assign(new Error('bookingId or paymentId is required'), {
        status: 400,
        code: 'TARGET_REQUIRED',
      });
    }

    const maxRefundable = targetBooking
      ? Number(targetBooking.paidAmountBdt)
      : targetPayment
        ? Number(targetPayment.amountBdt)
        : 0;
    if (input.amountBdt > maxRefundable) {
      throw Object.assign(
        new Error(`Refund amount (${input.amountBdt}) exceeds paid amount (${maxRefundable})`),
        { status: 400, code: 'REFUND_EXCEEDS_PAID' }
      );
    }

    let gatewayRefundRef: string | null = null;
    if (input.refundMethod === 'BKASH') {
      if (!targetPayment || targetPayment.gateway !== 'BKASH' || targetPayment.isSandbox) {
        throw Object.assign(
          new Error('Direct bKash refund requires a live bKash paymentId'),
          { status: 400, code: 'INVALID_REFUND_METHOD' }
        );
      }
      if (!isBkashConfigured() || !targetPayment.gatewayPaymentId || !targetPayment.gatewayTrxId) {
        throw Object.assign(
          new Error('bKash refund credentials or payment transaction references are missing'),
          { status: 503, code: 'GATEWAY_NOT_CONFIGURED' }
        );
      }
      const bkashRes = await bkashRefundPayment({
        paymentID: targetPayment.gatewayPaymentId,
        trxID: targetPayment.gatewayTrxId,
        amountBdt: input.amountBdt,
        reason: input.reason,
      });
      gatewayRefundRef = bkashRes.refundTrxId;
    }

    const result = await prisma.$transaction(async (tx) => {
      const priorRefunds = await tx.refund.aggregate({
        where: {
          status: 'PROCESSED',
          ...(targetBooking ? { bookingId: targetBooking.id } : { paymentId: targetPayment!.id }),
        },
        _sum: { amountBdt: true },
      });
      const alreadyRefunded = Number(priorRefunds._sum.amountBdt ?? 0);
      if (alreadyRefunded + input.amountBdt > maxRefundable + 0.001) {
        throw Object.assign(
          new Error(
            `Cumulative refund (${alreadyRefunded + input.amountBdt}) exceeds paid amount (${maxRefundable})`
          ),
          { status: 400, code: 'REFUND_EXCEEDS_PAID' }
        );
      }

      const refCode = `ADM-RFD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const refund = await tx.refund.create({
        data: {
          refundReference: refCode,
          userId,
          bookingId: targetBooking?.id ?? null,
          paymentId: targetPayment?.id ?? null,
          amountBdt: input.amountBdt,
          reason: input.reason,
          status: 'PROCESSED',
          approvedByUserId: session.sub,
          processedAt: new Date(),
          gatewayRefundRef,
          isSandbox: targetPayment?.isSandbox ?? false,
        },
      });

      if (input.refundMethod !== 'BKASH') {
        await creditWalletTx(tx, {
          userId,
          amountBdt: input.amountBdt,
          type: 'REFUND_CREDIT',
          reference: refCode,
          description: `Admin approved refund: ${input.reason}`,
          refundId: refund.id,
          bookingId: targetBooking?.id,
          isSandbox: targetPayment?.isSandbox ?? false,
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: session.sub,
          action: 'ADMIN_PROCESS_REFUND',
          entityType: 'Refund',
          entityId: refund.id,
          details: {
            amountBdt: input.amountBdt,
            reason: input.reason,
            refundMethod: input.refundMethod,
            gatewayRefundRef,
          },
        },
      });
      return refund;
    });

    return ok(result, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
