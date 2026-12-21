import { z } from 'zod';
import { hasPermission, requireAuth } from '@/server/auth';
import { authorizeAndStartMachine } from '@/server/iot-auth';
import { handleApiError, ok } from '@/server/http';
import { emitRealtimeEvent } from '@/server/realtime';
import { PERMISSIONS } from '@/lib/shared';

const startSchema = z.object({
  machineId: z.string().cuid(),
  bookingId: z.string().cuid(),
  reason: z.string().max(300).optional(),
});

export async function POST(req: Request) {
  try {
    const session = await requireAuth(req);
    const body = await req.json();
    const input = startSchema.parse(body);

    const canOverride = hasPermission(session, PERMISSIONS.MACHINES_OVERRIDE);
    const result = await authorizeAndStartMachine(session.sub, {
      machineId: input.machineId,
      bookingId: input.bookingId,
      isAdminOverride: canOverride && Boolean(input.reason),
      reason: input.reason,
    });

    emitRealtimeEvent('machine:update', {
      machineId: input.machineId,
      operationalState: 'STARTING',
      commandId: result.command.commandId,
    });

    return ok(result, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
