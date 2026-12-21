import { NextResponse } from 'next/server';
import { prisma } from '@/db';
import {
  bkashExecuteAndQuery,
  failPayment,
  finalizeVerifiedPayment,
  getAppUrl,
  isBkashConfigured,
} from '@/server/payments';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const paymentID = searchParams.get('paymentID');
  const status = searchParams.get('status');
  const appUrl = getAppUrl();

  if (!paymentID) {
    return NextResponse.redirect(`${appUrl}/wallet?error=missing_payment_id`);
  }

  const payment = await prisma.payment.findFirst({
    where: { gateway: 'BKASH', gatewayPaymentId: paymentID },
  });
  if (!payment) {
    return NextResponse.redirect(`${appUrl}/wallet?error=payment_not_found`);
  }

  if (payment.status === 'COMPLETED') {
    return NextResponse.redirect(`${appUrl}/wallet?paymentStatus=success&duplicate=true`);
  }

  if (status !== 'success') {
    await failPayment(payment.id, `bKash callback status: ${status || 'cancelled'}`);
    return NextResponse.redirect(`${appUrl}/wallet?paymentStatus=${encodeURIComponent(status || 'failed')}`);
  }

  if (!isBkashConfigured()) {
    return NextResponse.redirect(`${appUrl}/wallet?error=bkash_not_configured`);
  }

  try {
    const verified = await bkashExecuteAndQuery(paymentID);
    if (!verified.ok || !verified.trxId || verified.amount === undefined) {
      await failPayment(payment.id, 'bKash server-side execute/query verification failed');
      return NextResponse.redirect(`${appUrl}/wallet?paymentStatus=verification_failed`);
    }

    const result = await finalizeVerifiedPayment({
      paymentId: payment.id,
      gatewayTrxId: verified.trxId,
      verifiedAmountBdt: verified.amount,
      idempotencyKey: `BKASH-${paymentID}-${verified.trxId}`,
      rawPayload: verified.raw,
    });
    return NextResponse.redirect(
      `${appUrl}/wallet?paymentStatus=success${result.duplicate ? '&duplicate=true' : ''}`
    );
  } catch (err) {
    console.error('[bKash Callback Error]', err);
    return NextResponse.redirect(`${appUrl}/wallet?paymentStatus=error`);
  }
}
