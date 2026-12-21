import { prisma } from '@/db';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const branchId = searchParams.get('branchId');

    const [branches, machines, cycles] = await Promise.all([
      prisma.branch.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } }),
      prisma.machine.findMany({
        where: branchId ? { branchId } : undefined,
        include: {
          branch: true,
          device: {
            select: {
              deviceId: true,
              firmwareVersion: true,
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
          washingSessions: {
            where: { status: { in: ['STARTING', 'RUNNING', 'PAUSED'] } },
            take: 1,
          },
          cycleCompatibilities: {
            include: { cycle: true },
          },
        },
        orderBy: { machineCode: 'asc' },
      }),
      prisma.machineCycle.findMany({
        where: { isActive: true, ...(branchId ? { branchId } : {}) },
        orderBy: { sortOrder: 'asc' },
      }),
    ]);

    return ok({ branches, machines, cycles });
  } catch (err) {
    return handleApiError(err);
  }
}
