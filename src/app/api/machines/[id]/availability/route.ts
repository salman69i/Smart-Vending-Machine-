import { formatDhakaDate } from '@/lib/shared';
import { getMachineTimeSlots } from '@/server/bookings';
import { handleApiError, ok } from '@/server/http';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { searchParams } = new URL(req.url);
    const date = searchParams.get('date') || formatDhakaDate(new Date());
    const rawDuration = Number(searchParams.get('durationMinutes') || 45);
    const durationMinutes = Number.isFinite(rawDuration)
      ? Math.min(240, Math.max(5, Math.round(rawDuration)))
      : 45;
    const data = await getMachineTimeSlots(id, date, durationMinutes);
    return ok(data);
  } catch (err) {
    return handleApiError(err);
  }
}
