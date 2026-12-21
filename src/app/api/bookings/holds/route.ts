import { createHoldSchema } from '@/lib/validation';
import { requireAuth } from '@/server/auth';
import { createBookingHold } from '@/server/bookings';
import { handleApiError, ok } from '@/server/http';

export async function POST(req: Request) {
  try {
    const session = await requireAuth(req);
    const body = await req.json();
    const input = createHoldSchema.parse(body);
    const hold = await createBookingHold(session.sub, input);
    return ok(hold, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
