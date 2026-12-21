import QRCode from 'qrcode';
import { prisma } from '@/db';
import { getSessionFromRequest } from '@/server/auth';
import { fail, handleApiError, ok } from '@/server/http';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const machine = await prisma.machine.findFirst({
      where: { OR: [{ qrSlug: slug }, { machineCode: slug }, { id: slug }] },
      include: {
        branch: true,
        device: {
          select: {
            deviceId: true,
            isOnline: true,
            isSimulated: true,
            lastHeartbeatAt: true,
            reportedState: true,
            relayActive: true,
            doorClosed: true,
            eStopTriggered: true,
            faultCode: true,
          },
        },
        cycleCompatibilities: {
          include: { cycle: true },
        },
        washingSessions: {
          where: { status: { in: ['STARTING', 'RUNNING', 'PAUSED'] } },
          take: 1,
        },
      },
    });

    if (!machine) {
      return fail('MACHINE_NOT_FOUND', 'Machine QR code not recognized', 404);
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || 'http://localhost:3000';
    // QR contains ONLY the public URL slug — never privileged credentials or start tokens
    const qrTargetUrl = `${appUrl}/m/${machine.qrSlug}`;
    const qrDataUrl = await QRCode.toDataURL(qrTargetUrl, { width: 280, margin: 1 });

    const session = await getSessionFromRequest(req);
    let myReadyBooking = null;
    if (session) {
      myReadyBooking = await prisma.booking.findFirst({
        where: {
          userId: session.sub,
          machineId: machine.id,
          status: { in: ['CONFIRMED', 'ACTIVE'] },
        },
        include: { cycle: true, washingSession: true },
        orderBy: { slotStart: 'asc' },
      });
    }

    return ok({
      machine,
      qrTargetUrl,
      qrDataUrl,
      supportedCycles: machine.cycleCompatibilities
        .map((c) => c.cycle)
        .filter((c) => c.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder),
      myReadyBooking,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
