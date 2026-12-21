import { prisma } from '@/db';
import { requireAuth } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';
import { getPaymentGatewayStatus } from '@/server/payments';

export async function GET(req: Request) {
  try {
    const session = await requireAuth(req);
    const [wallet, transactions, payments, refunds] = await Promise.all([
      prisma.wallet.findUnique({ where: { userId: session.sub } }),
      prisma.walletTransaction.findMany({
        where: { wallet: { userId: session.sub } },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      prisma.payment.findMany({
        where: { userId: session.sub },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      prisma.refund.findMany({
        where: { userId: session.sub },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);

    const gateways = getPaymentGatewayStatus();

    return ok({
      wallet: {
        balanceBdt: Number(wallet?.balanceBdt ?? 0),
        isFrozen: wallet?.isFrozen ?? false,
      },
      transactions,
      payments,
      refunds,
      sandboxEnabled: gateways.sandbox.enabled,
      gateways,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
