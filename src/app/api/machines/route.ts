import { NextResponse } from 'next/server';
import { prisma } from '@/db';
import { handleApiError } from '@/server/http';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const branchId = searchParams.get('branchId');

    const [branches, machines, cycles] = await Promise.all([
      prisma.branch.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } }),
      prisma.machine.findMany({
        where: branchId ? { branchId } : undefined,
        include: {
          branch: { select: { id: true, code: true, name: true, nameBn: true } },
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
            select: { id: true, status: true, startedAt: true, expectedEndAt: true },
            take: 1,
          },
          cycleCompatibilities: {
            include: { cycle: { select: { id: true, code: true, name: true } } },
          },
        },
        orderBy: { machineCode: 'asc' },
      }),
      prisma.machineCycle.findMany({
        where: { isActive: true, ...(branchId ? { branchId } : {}) },
        orderBy: { sortOrder: 'asc' },
      }),
    ]);

    return NextResponse.json(
      { ok: true, data: { branches, machines, cycles } },
      {
        headers: {
          // Short edge cache keeps live status fresh while dramatically cutting latency & DB load.
          'Cache-Control': 'public, s-maxage=5, stale-while-revalidate=20',
        },
      }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
