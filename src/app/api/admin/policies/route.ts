import { prisma } from '@/db';
import { bookingPolicySchema } from '@/lib/validation';
import { PERMISSIONS } from '@/lib/shared';
import { requirePermission } from '@/server/auth';
import { getBranchBookingPolicy } from '@/server/bookings';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.SETTINGS_MANAGE, req);
    const branch = await prisma.branch.findFirstOrThrow({ where: { isDefault: true } });
    const policy = await getBranchBookingPolicy(branch.id);
    return ok({ branchId: branch.id, policy });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.SETTINGS_MANAGE, req);
    const body = (await req.json()) as { branchId?: string; policy: unknown };
    const branchId =
      body.branchId || (await prisma.branch.findFirstOrThrow({ where: { isDefault: true } })).id;
    const policy = bookingPolicySchema.parse(body.policy ?? body);

    const saved = await prisma.systemSetting.upsert({
      where: { branchId_key: { branchId, key: 'BOOKING_POLICY' } },
      update: { valueJson: policy as object },
      create: { branchId, key: 'BOOKING_POLICY', valueJson: policy as object },
    });

    await prisma.auditLog.create({
      data: {
        actorUserId: session.sub,
        action: 'ADMIN_UPDATE_BOOKING_POLICY',
        entityType: 'SystemSetting',
        entityId: saved.id,
        details: policy as object,
      },
    });

    return ok(saved);
  } catch (err) {
    return handleApiError(err);
  }
}
