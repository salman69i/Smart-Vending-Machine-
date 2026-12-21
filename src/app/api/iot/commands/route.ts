import { prisma } from '@/db';
import { iotCommandSchema } from '@/lib/validation';
import { PERMISSIONS } from '@/lib/shared';
import { requirePermission } from '@/server/auth';
import { authorizeAndStartMachine, issueControlCommand } from '@/server/iot-auth';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.MACHINES_VIEW, req);
    const { searchParams } = new URL(req.url);
    const machineId = searchParams.get('machineId');

    const commands = await prisma.deviceCommand.findMany({
      where: machineId ? { machineId } : undefined,
      include: {
        machine: { select: { machineCode: true, name: true } },
        acknowledgements: true,
        issuedBy: { select: { fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return ok(commands);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.MACHINES_COMMAND, req);
    const body = await req.json();
    const input = iotCommandSchema.parse(body);

    if (input.command === 'START') {
      if (!input.bookingId) {
        return handleApiError(
          Object.assign(new Error('bookingId is required for START command'), {
            status: 400,
            code: 'BOOKING_REQUIRED',
          })
        );
      }
      const res = await authorizeAndStartMachine(session.sub, {
        machineId: input.machineId,
        bookingId: input.bookingId,
        isAdminOverride: true,
        reason: input.reason || 'Admin start authorization',
      });
      return ok(res, 201);
    }

    const cmd = await issueControlCommand(session.sub, {
      machineId: input.machineId,
      command: input.command,
      reason: input.reason,
      isManualOverride: true,
    });
    return ok(cmd, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
