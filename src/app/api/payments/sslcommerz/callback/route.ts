import { NextResponse } from 'next/server';
import { prisma } from '@/db';
import {
  failPayment,
  finalizeVerifiedPayment,
  getAppUrl,
  isSslcommerzConfigured,
  sslcommerzValidateOrder,
} from '@/server/payments';

async function handleCallback(req: Request) {
  const appUrl = getAppUrl();
  const { searchParams } = new URL(req.url);
  let tranId = searchParams.get('tran_id') || '';
  let valId = searchParams.get('val_id') || '';
  let status = searchParams.get('status') || '';

  if (req.method === 'POST') {
    const form = await req.formData().catch(() => null);
    if (form) {
      tranId = String(form.get('tran_id') || tranId);
      valId = String(form.get('val_id') || valId);
      status = String(form.get('status') || status);
    }
  }

  if (!tranId) {
    return NextResponse.redirect(`${appUrl}/wallet?error=missing_tran_id`);
  }

  const payment = await prisma.payment.findFirst({
    where: { gateway: 'SSLCOMMERZ', merchantInvoiceNo: tranId },
  });
  if (!payment) {
    return NextResponse.redirect(`${appUrl}/wallet?error=payment_not_found`);
  }

  if (payment.status === 'COMPLETED') {
    return NextResponse.redirect(`${appUrl}/wallet?paymentStatus=success&duplicate=true`);
  }

  const normalized = status.toLowerCase();
  if (normalized === 'failed' || normalized === 'cancelled') {
    await failPayment(payment.id, `SSLCommerz callback status: ${status}`);
    return NextResponse.redirect(`${appUrl}/wallet?paymentStatus=${encodeURIComponent(normalized)}`);
  }

  if (!valId || !isSslcommerzConfigured()) {
    return NextResponse.redirect(`${appUrl}/wallet?error=sslcommerz_not_configured`);
  }

  try {
    const verified = await sslcommerzValidateOrder(valId);
    if (
      !verified.ok ||
      verified.tranId !== payment.merchantInvoiceNo ||
      verified.amount === undefined
    ) {
      await failPayment(payment.id, 'SSLCommerz server-side validation failed');
      return NextResponse.redirect(`${appUrl}/wallet?paymentStatus=verification_failed`);
    }

    const result = await finalizeVerifiedPayment({
      paymentId: payment.id,
      gatewayTrxId: verified.trxId,
      verifiedAmountBdt: verified.amount,
      idempotencyKey: `SSL-${valId}-${verified.trxId}`,
      rawPayload: verified.raw,
    });
    return NextResponse.redirect(
      `${appUrl}/wallet?paymentStatus=success${result.duplicate ? '&duplicate=true' : ''}`
    );
  } catch (err) {
    console.error('[SSLCommerz Callback Error]', err);
    return NextResponse.redirect(`${appUrl}/wallet?paymentStatus=error`);
  }
}

export async function POST(req: Request) {
  return handleCallback(req);
}

export async function GET(req: Request) {
  return handleCallback(req);
}
