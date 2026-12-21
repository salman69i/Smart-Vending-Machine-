import crypto from 'node:crypto';
import { prisma } from '@/db';
import { sandboxPaymentActionSchema } from '@/lib/validation';
import { requireAuth } from '@/server/auth';
import { fail, handleApiError, ok } from '@/server/http';
import { failPayment, finalizeVerifiedPayment } from '@/server/payments';
import { emitRealtimeEvent } from '@/server/realtime';

export async function POST(req: Request) {
  try {
    if (process.env.PAYMENT_SANDBOX_ENABLED === 'false') {
      return fail('SANDBOX_DISABLED', 'Payment sandbox is disabled in this environment', 403);
    }

    const session = await requireAuth(req);
    const body = await req.json();
    const input = sandboxPaymentActionSchema.parse(body);

    const payment = await prisma.payment.findUnique({ where: { id: input.paymentId } });
    if (!payment || payment.userId !== session.sub) {
      return fail('NOT_FOUND', 'Payment record not found', 404);
    }
    if (!payment.isSandbox) {
      return fail('NOT_SANDBOX', 'Cannot simulate outcome on a non-sandbox production payment', 400);
    }

    if (input.outcome === 'FAIL') {
      const failed = await failPayment(
        payment.id,
        'Simulated gateway payment failure',
        `SBX-FAIL-${payment.id}-${Date.now()}`
      );
      return ok({ outcome: 'FAIL', payment: failed });
    }

    if (payment.status === 'FAILED') {
      return fail(
        'PAYMENT_ALREADY_FAILED',
        'This payment already failed. Please initiate a new top-up.',
        409
      );
    }

    if (input.outcome === 'DELAYED_SUCCESS') {
      // Simulate short network/callback delay before server-side verification
      await new Promise((resolve) => setTimeout(resolve, 600));
    }

    const trxId =
      payment.gatewayTrxId || `SBX-TRX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const idempotencyKey =
      input.outcome === 'DUPLICATE_CALLBACK'
        ? `SBX-CB-${payment.id}-FIRST`
        : `SBX-CB-${payment.id}-${Date.now()}`;

    const first = await finalizeVerifiedPayment({
      paymentId: payment.id,
      gatewayTrxId: trxId,
      verifiedAmountBdt: Number(payment.amountBdt),
      idempotencyKey,
      rawPayload: { simulatedOutcome: input.outcome, trxId },
    });

    let second = null;
    if (input.outcome === 'DUPLICATE_CALLBACK') {
      second = await finalizeVerifiedPayment({
        paymentId: payment.id,
        gatewayTrxId: trxId,
        verifiedAmountBdt: Number(payment.amountBdt),
        idempotencyKey,
        rawPayload: { simulatedOutcome: 'DUPLICATE_CALLBACK_REPLAY', trxId },
      });
    }

    if (!first.duplicate) {
      emitRealtimeEvent('payment:completed', {
        userId: session.sub,
        paymentId: payment.id,
        amountBdt: Number(payment.amountBdt),
        isSandbox: true,
      });
    }

    return ok({
      outcome: input.outcome,
      payment: first.payment,
      duplicateIgnored: second ? second.duplicate : first.duplicate,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
