import { prisma } from '@/db';
import { PERMISSIONS } from '@/lib/shared';
import { requirePermission } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.AUDIT_VIEW, req);
    const logs = await prisma.auditLog.findMany({
      include: { actor: { select: { fullName: true, phone: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return ok(logs);
  } catch (err) {
    return handleApiError(err);
  }
}
