import { confirmBookingSchema } from '@/lib/validation';
import { requireAuth } from '@/server/auth';
import { confirmBookingFromHold } from '@/server/bookings';
import { handleApiError, ok } from '@/server/http';
import { emitRealtimeEvent } from '@/server/realtime';

export async function POST(req: Request) {
  try {
    const session = await requireAuth(req);
    const body = await req.json();
    const input = confirmBookingSchema.parse(body);
    const booking = await confirmBookingFromHold(session.sub, input);
    emitRealtimeEvent('booking:confirmed', {
      bookingId: booking.id,
      machineId: booking.machineId,
      slotStart: booking.slotStart,
    });
    return ok(booking, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
