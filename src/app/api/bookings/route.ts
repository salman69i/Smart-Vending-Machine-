import { prisma } from '@/db';
import { requireAuth } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    const session = await requireAuth(req);
    const bookings = await prisma.booking.findMany({
      where: { userId: session.sub },
      include: {
        branch: true,
        machine: { include: { device: { select: { isOnline: true, reportedState: true } } } },
        cycle: true,
        washingSession: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return ok(bookings);
  } catch (err) {
    return handleApiError(err);
  }
}
