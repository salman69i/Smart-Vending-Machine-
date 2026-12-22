import { prisma } from '@/db';
import { fail, handleApiError, ok } from '@/server/http';
import {
  failPayment,
  finalizeVerifiedPayment,
  isSslcommerzConfigured,
  sslcommerzValidateOrder,
} from '@/server/payments';

/**
 * Server-to-server SSLCommerz IPN (Instant Payment Notification) webhook.
 * Never trusts raw form fields — always validates via validationserverAPI.php.
 */
export async function POST(req: Request) {
  try {
    const form = await req.formData().catch(() => null);
    const tranId = form ? String(form.get('tran_id') || '') : '';
    const valId = form ? String(form.get('val_id') || '') : '';
    const status = form ? String(form.get('status') || '') : '';

    if (!tranId) {
      return fail('MISSING_TRAN_ID', 'tran_id is required', 400);
    }

    const payment = await prisma.payment.findFirst({
      where: { gateway: 'SSLCOMMERZ', merchantInvoiceNo: tranId },
    });
    if (!payment) {
      return fail('NOT_FOUND', 'Payment not found', 404);
    }

    if (payment.status === 'COMPLETED') {
      return ok({ received: true, duplicate: true });
    }

    if (status === 'FAILED' || status === 'CANCELLED') {
      await failPayment(payment.id, `SSLCommerz IPN status: ${status}`);
      return ok({ received: true, status });
    }

    if (!valId || !isSslcommerzConfigured()) {
      return fail('GATEWAY_NOT_CONFIGURED', 'SSLCommerz validation unavailable', 503);
    }

    const verified = await sslcommerzValidateOrder(valId);
    if (
      !verified.ok ||
      verified.tranId !== payment.merchantInvoiceNo ||
      verified.amount === undefined
    ) {
      return fail('VERIFICATION_FAILED', 'SSLCommerz validation failed', 400);
    }

    const result = await finalizeVerifiedPayment({
      paymentId: payment.id,
      gatewayTrxId: verified.trxId,
      verifiedAmountBdt: verified.amount,
      idempotencyKey: `SSL-IPN-${valId}-${verified.trxId}`,
      rawPayload: verified.raw,
    });
    return ok({ received: true, duplicate: result.duplicate });
  } catch (err) {
    return handleApiError(err);
  }
}
