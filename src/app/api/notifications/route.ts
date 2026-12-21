import { prisma } from '@/db';
import { requireAuth } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    const session = await requireAuth(req);
    const items = await prisma.notification.findMany({
      where: { userId: session.sub },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return ok(items);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireAuth(req);
    const body = (await req.json()) as { notificationId?: string; markAll?: boolean };
    if (body.markAll) {
      await prisma.notification.updateMany({
        where: { userId: session.sub, readAt: null },
        data: { status: 'READ', readAt: new Date() },
      });
    } else if (body.notificationId) {
      await prisma.notification.updateMany({
        where: { id: body.notificationId, userId: session.sub },
        data: { status: 'READ', readAt: new Date() },
      });
    }
    return ok({ updated: true });
  } catch (err) {
    return handleApiError(err);
  }
}
