import { z } from 'zod';
import { prisma } from '@/db';
import { adminCycleSchema } from '@/lib/validation';
import { PERMISSIONS } from '@/lib/shared';
import { requirePermission } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

const updateCycleSchema = z.object({
  id: z.string().cuid(),
  name: z.string().trim().min(2).max(100).optional(),
  durationMinutes: z.number().int().min(5).max(240).optional(),
  priceBdt: z.number().min(10).max(5000).optional(),
  isActive: z.boolean().optional(),
});

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.PRICING_MANAGE, req);
    const cycles = await prisma.machineCycle.findMany({
      include: { compatibilities: true, branch: true },
      orderBy: { sortOrder: 'asc' },
    });
    return ok(cycles);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.PRICING_MANAGE, req);
    const body = await req.json();
    const input = adminCycleSchema.parse(body);

    const cycle = await prisma.$transaction(async (tx) => {
      const created = await tx.machineCycle.create({
        data: {
          branchId: input.branchId,
          code: input.code,
          name: input.name,
          nameBn: input.nameBn || null,
          description: input.description || null,
          descriptionBn: input.descriptionBn || null,
          durationMinutes: input.durationMinutes,
          priceBdt: input.priceBdt,
          isActive: input.isActive,
        },
      });
      const machineIds =
        input.compatibleMachineIds ??
        (await tx.machine.findMany({ where: { branchId: input.branchId }, select: { id: true } })).map(
          (m) => m.id
        );
      for (const machineId of machineIds) {
        await tx.cycleMachineCompatibility.create({
          data: { cycleId: created.id, machineId },
        });
      }
      await tx.auditLog.create({
        data: {
          actorUserId: session.sub,
          action: 'ADMIN_CREATE_CYCLE',
          entityType: 'MachineCycle',
          entityId: created.id,
          details: input as object,
        },
      });
      return created;
    });

    return ok(cycle, 201);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.PRICING_MANAGE, req);
    const body = updateCycleSchema.parse(await req.json());

    const updated = await prisma.machineCycle.update({
      where: { id: body.id },
      data: {
        ...(body.name ? { name: body.name } : {}),
        ...(body.durationMinutes !== undefined ? { durationMinutes: body.durationMinutes } : {}),
        ...(body.priceBdt !== undefined ? { priceBdt: body.priceBdt } : {}),
        ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
      },
    });
    await prisma.auditLog.create({
      data: {
        actorUserId: session.sub,
        action: 'ADMIN_UPDATE_CYCLE',
        entityType: 'MachineCycle',
        entityId: updated.id,
        details: body as object,
      },
    });
    return ok(updated);
  } catch (err) {
    return handleApiError(err);
  }
}
