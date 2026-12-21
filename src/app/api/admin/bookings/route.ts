import { prisma } from '@/db';
import { PERMISSIONS } from '@/lib/shared';
import { requirePermission } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.BOOKINGS_VIEW, req);
    const bookings = await prisma.booking.findMany({
      include: {
        user: { select: { id: true, fullName: true, phone: true } },
        machine: { select: { id: true, machineCode: true, name: true } },
        cycle: { select: { id: true, code: true, name: true, durationMinutes: true } },
        washingSession: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return ok(bookings);
  } catch (err) {
    return handleApiError(err);
  }
}
