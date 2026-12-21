import { z } from 'zod';
import { prisma, AccountStatus } from '@/db';
import { PERMISSIONS } from '@/lib/shared';
import { requirePermission } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

const updateCustomerSchema = z.object({
  userId: z.string().cuid(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']).optional(),
  freezeWallet: z.boolean().optional(),
});

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.CUSTOMERS_VIEW, req);
    const customers = await prisma.user.findMany({
      where: { customerProfile: { isNot: null } },
      select: {
        id: true,
        fullName: true,
        phone: true,
        email: true,
        status: true,
        phoneVerified: true,
        createdAt: true,
        customerProfile: true,
        wallet: true,
        loyaltyAccount: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return ok(customers);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.CUSTOMERS_MANAGE, req);
    const body = updateCustomerSchema.parse(await req.json());

    if (body.status) {
      await prisma.user.update({ where: { id: body.userId }, data: { status: body.status as AccountStatus } });
    }
    if (body.freezeWallet !== undefined) {
      await prisma.wallet.updateMany({
        where: { userId: body.userId },
        data: { isFrozen: body.freezeWallet },
      });
    }
    await prisma.auditLog.create({
      data: {
        actorUserId: session.sub,
        action: 'ADMIN_UPDATE_CUSTOMER',
        entityType: 'User',
        entityId: body.userId,
        details: body as object,
      },
    });
    return ok({ updated: true });
  } catch (err) {
    return handleApiError(err);
  }
}
