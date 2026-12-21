import { NextResponse } from 'next/server';
import { prisma } from '@/db';
import {
  failPayment,
  finalizeVerifiedPayment,
  getAppUrl,
  isNagadConfigured,
  nagadVerifyPayment,
} from '@/server/payments';
import { getClientIp } from '@/server/http';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const paymentRefId = searchParams.get('payment_ref_id') || searchParams.get('paymentRefId');
  const status = searchParams.get('status');
  const appUrl = getAppUrl();

  if (!paymentRefId) {
    return NextResponse.redirect(`${appUrl}/wallet?error=missing_payment_ref`);
  }

  const payment = await prisma.payment.findFirst({
    where: { gateway: 'NAGAD', gatewayPaymentId: paymentRefId },
  });
  if (!payment) {
    return NextResponse.redirect(`${appUrl}/wallet?error=payment_not_found`);
  }

  if (payment.status === 'COMPLETED') {
    return NextResponse.redirect(`${appUrl}/wallet?paymentStatus=success&duplicate=true`);
  }

  if (status !== 'Success') {
    await failPayment(payment.id, `Nagad callback status: ${status || 'Aborted'}`);
    return NextResponse.redirect(`${appUrl}/wallet?paymentStatus=${encodeURIComponent(status || 'failed')}`);
  }

  if (!isNagadConfigured()) {
    return NextResponse.redirect(`${appUrl}/wallet?error=nagad_not_configured`);
  }

  try {
    const verified = await nagadVerifyPayment(paymentRefId, getClientIp(req));
    if (!verified.ok || !verified.trxId || verified.amount === undefined) {
      await failPayment(payment.id, 'Nagad server-side verify API failed');
      return NextResponse.redirect(`${appUrl}/wallet?paymentStatus=verification_failed`);
    }

    const result = await finalizeVerifiedPayment({
      paymentId: payment.id,
      gatewayTrxId: verified.trxId,
      verifiedAmountBdt: verified.amount,
      idempotencyKey: `NAGAD-${paymentRefId}-${verified.trxId}`,
      rawPayload: verified.raw,
    });
    return NextResponse.redirect(
      `${appUrl}/wallet?paymentStatus=success${result.duplicate ? '&duplicate=true' : ''}`
    );
  } catch (err) {
    console.error('[Nagad Callback Error]', err);
    return NextResponse.redirect(`${appUrl}/wallet?paymentStatus=error`);
  }
}
