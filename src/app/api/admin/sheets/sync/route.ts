import { prisma } from '@/db';
import { PERMISSIONS } from '@/lib/shared';
import { requirePermission } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.SHEETS_SYNC, req);
    const [logs, pendingOutbox] = await Promise.all([
      prisma.googleSheetsSyncLog.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
      prisma.outboxEvent.count({
        where: { eventType: { startsWith: 'SHEETS_' }, status: { in: ['PENDING', 'FAILED'] } },
      }),
    ]);
    return ok({ logs, pendingOutbox, googleSheetsEnabled: process.env.GOOGLE_SHEETS_ENABLED === 'true' });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.SHEETS_SYNC, req);
    const evt = await prisma.outboxEvent.create({
      data: {
        eventType: 'SHEETS_FULL_RESYNC',
        aggregateType: 'System',
        aggregateId: 'FULL_RESYNC',
        payload: { triggeredBy: session.sub },
      },
    });
    await prisma.auditLog.create({
      data: {
        actorUserId: session.sub,
        action: 'ADMIN_TRIGGER_SHEETS_RESYNC',
        entityType: 'OutboxEvent',
        entityId: evt.id,
      },
    });
    return ok({ queued: true, outboxEventId: evt.id }, 202);
  } catch (err) {
    return handleApiError(err);
  }
}
