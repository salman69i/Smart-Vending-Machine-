import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma, MachineState } from '@/db';
import { adminMachineSchema } from '@/lib/validation';
import { MACHINE_STATES, PERMISSIONS } from '@/lib/shared';
import { hashPassword, requirePermission } from '@/server/auth';
import { fail, handleApiError, ok } from '@/server/http';

const updateMachineSchema = z.object({
  id: z.string().cuid(),
  name: z.string().trim().min(2).max(100).optional(),
  nameBn: z.string().trim().max(100).optional(),
  isEnabled: z.boolean().optional(),
  operationalState: z.enum(MACHINE_STATES).optional(),
  notes: z.string().trim().max(500).optional(),
});

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.MACHINES_VIEW, req);
    const machines = await prisma.machine.findMany({
      include: {
        branch: true,
        device: {
          include: {
            heartbeats: { orderBy: { receivedAt: 'desc' }, take: 5 },
          },
        },
        statusHistory: { orderBy: { createdAt: 'desc' }, take: 10 },
        cycleCompatibilities: { include: { cycle: true } },
      },
      orderBy: { machineCode: 'asc' },
    });
    return ok(machines);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.MACHINES_MANAGE, req);
    const body = await req.json();
    const input = adminMachineSchema.parse(body);

    const existing = await prisma.machine.findUnique({ where: { machineCode: input.machineCode } });
    if (existing) {
      return fail('MACHINE_EXISTS', 'Machine code already exists', 409);
    }

    const qrSlug = `${input.machineCode.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomBytes(2).toString('hex')}`;
    const devSecret = crypto.randomBytes(12).toString('hex');
    const devPassHash = await hashPassword(devSecret);

    const created = await prisma.$transaction(async (tx) => {
      const machine = await tx.machine.create({
        data: {
          branchId: input.branchId,
          machineCode: input.machineCode,
          name: input.name,
          nameBn: input.nameBn || null,
          modelName: input.modelName || null,
          capacityKg: input.capacityKg,
          isEnabled: input.isEnabled,
          operationalState: (input.operationalState as MachineState) || 'OFFLINE',
          qrSlug,
          notes: input.notes || null,
        },
      });

      const deviceId = input.deviceId || `ESP32_${input.machineCode}`;
      const mqttUsername = `device_${input.machineCode.toLowerCase()}`;
      const isSimulated = process.env.NODE_ENV !== 'production';
      await tx.machineDevice.create({
        data: {
          machineId: machine.id,
          deviceId,
          mqttUsername,
          mqttPasswordHash: devPassHash,
          isOnline: false,
          isSimulated,
        },
      });

      // Link active cycles in branch by default
      const cycles = await tx.machineCycle.findMany({ where: { branchId: input.branchId, isActive: true } });
      for (const cycle of cycles) {
        await tx.cycleMachineCompatibility.create({
          data: { cycleId: cycle.id, machineId: machine.id },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: session.sub,
          action: 'ADMIN_CREATE_MACHINE',
          entityType: 'Machine',
          entityId: machine.id,
          details: { machineCode: machine.machineCode, deviceId },
        },
      });

      return machine;
    });

    const branch = await prisma.branch.findUnique({ where: { id: input.branchId } });
    const branchCode = branch?.code || 'BRANCH';
    const mqttUsername = `device_${input.machineCode.toLowerCase()}`;
    const baseTopic = `laundromat/${branchCode}/${input.machineCode}`;
    const aclSnippet = [
      `user ${mqttUsername}`,
      `topic write ${baseTopic}/status`,
      `topic write ${baseTopic}/heartbeat`,
      `topic write ${baseTopic}/ack`,
      `topic write ${baseTopic}/telemetry`,
      `topic write ${baseTopic}/event`,
      `topic read  ${baseTopic}/command`,
    ].join('\n');

    return ok(
      {
        machine: created,
        mqttUsername,
        provisionedMqttSecretOnce: devSecret,
        topics: {
          status: `${baseTopic}/status`,
          heartbeat: `${baseTopic}/heartbeat`,
          command: `${baseTopic}/command`,
          ack: `${baseTopic}/ack`,
          telemetry: `${baseTopic}/telemetry`,
          event: `${baseTopic}/event`,
        },
        aclSnippet,
      },
      201
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.MACHINES_MANAGE, req);
    const body = updateMachineSchema.parse(await req.json());

    const existing = await prisma.machine.findUnique({ where: { id: body.id } });
    if (!existing) return fail('NOT_FOUND', 'Machine not found', 404);

    const updated = await prisma.$transaction(async (tx) => {
      const m = await tx.machine.update({
        where: { id: body.id },
        data: {
          ...(body.name ? { name: body.name } : {}),
          ...(body.nameBn !== undefined ? { nameBn: body.nameBn } : {}),
          ...(body.isEnabled !== undefined ? { isEnabled: body.isEnabled } : {}),
          ...(body.operationalState ? { operationalState: body.operationalState } : {}),
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
        },
      });

      if (body.operationalState && body.operationalState !== existing.operationalState) {
        await tx.machineStatusHistory.create({
          data: {
            machineId: m.id,
            previousState: existing.operationalState,
            newState: body.operationalState,
            source: 'ADMIN_OVERRIDE',
            reason: 'Admin updated machine status',
            actorUserId: session.sub,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: session.sub,
          action: 'ADMIN_UPDATE_MACHINE',
          entityType: 'Machine',
          entityId: m.id,
          details: body as object,
        },
      });
      return m;
    });

    return ok(updated);
  } catch (err) {
    return handleApiError(err);
  }
}
