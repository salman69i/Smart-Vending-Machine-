import { cancelBookingSchema } from '@/lib/validation';
import { hasPermission, requireAuth } from '@/server/auth';
import { cancelBooking } from '@/server/bookings';
import { handleApiError, ok } from '@/server/http';
import { PERMISSIONS } from '@/lib/shared';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuth(req);
    const { id } = await context.params;
    const body = (await req.json().catch(() => ({}))) as { reason?: string; faultRefund?: boolean };
    const input = cancelBookingSchema.parse(body);
    const isAdminOverride =
      Boolean(body.faultRefund) && hasPermission(session, PERMISSIONS.REFUNDS_APPROVE);
    const result = await cancelBooking(
      session.sub,
      id,
      input.reason || 'Cancelled by user',
      isAdminOverride
    );
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
