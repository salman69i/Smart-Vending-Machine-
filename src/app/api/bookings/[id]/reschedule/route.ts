import { rescheduleBookingSchema } from '@/lib/validation';
import { requireAuth } from '@/server/auth';
import { rescheduleBooking } from '@/server/bookings';
import { handleApiError, ok } from '@/server/http';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuth(req);
    const { id } = await context.params;
    const body = await req.json();
    const input = rescheduleBookingSchema.parse(body);
    const updated = await rescheduleBooking(
      session.sub,
      id,
      input.newSlotStart,
      input.newMachineId
    );
    return ok(updated);
  } catch (err) {
    return handleApiError(err);
  }
}
