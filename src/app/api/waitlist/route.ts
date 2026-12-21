import { prisma } from '@/db';
import { joinWaitlistSchema } from '@/lib/validation';
import { requireAuth } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    const session = await requireAuth(req);
    const entries = await prisma.waitingListEntry.findMany({
      where: { userId: session.sub },
      include: { machine: true, cycle: true },
      orderBy: { createdAt: 'desc' },
    });
    return ok(entries);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireAuth(req);
    const body = await req.json();
    const input = joinWaitlistSchema.parse(body);
    const entry = await prisma.waitingListEntry.create({
      data: {
        userId: session.sub,
        branchId: input.branchId,
        machineId: input.machineId ?? null,
        cycleId: input.cycleId,
        preferredDate: input.preferredDate,
        preferredStart: new Date(input.preferredStart),
        status: 'WAITING',
      },
    });
    return ok(entry, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
