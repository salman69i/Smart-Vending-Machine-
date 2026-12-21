import { z } from 'zod';
import { prisma, MaintenanceStatus } from '@/db';
import { maintenanceTicketSchema } from '@/lib/validation';
import { PERMISSIONS } from '@/lib/shared';
import { requirePermission } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

const updateTicketSchema = z.object({
  id: z.string().cuid(),
  status: z.enum(['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']),
  summary: z.string().trim().max(1000).optional(),
  costBdt: z.number().nonnegative().optional(),
  downtimeMinutes: z.number().int().nonnegative().optional(),
  safetyChecked: z.boolean().optional(),
  reEnableMachine: z.boolean().optional(),
});

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.MAINTENANCE_VIEW, req);
    const tickets = await prisma.maintenanceTicket.findMany({
      include: {
        machine: { select: { id: true, machineCode: true, name: true, totalRunCount: true } },
        assignedStaff: { select: { id: true, fullName: true } },
        records: { orderBy: { performedAt: 'desc' } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return ok(tickets);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.MAINTENANCE_MANAGE, req);
    const body = await req.json();
    const input = maintenanceTicketSchema.parse(body);

    const ticket = await prisma.$transaction(async (tx) => {
      const t = await tx.maintenanceTicket.create({
        data: {
          branchId: input.branchId,
          machineId: input.machineId,
          reportedById: session.sub,
          assignedStaffId: input.assignedStaffId || null,
          title: input.title,
          description: input.description,
          priority: input.priority,
          type: input.type,
          scheduledFor: input.scheduledFor ? new Date(input.scheduledFor) : null,
          status: input.assignedStaffId ? 'ASSIGNED' : 'OPEN',
        },
      });
      if (input.priority === 'CRITICAL' || input.type === 'FAULT') {
        await tx.machine.update({
          where: { id: input.machineId },
          data: { operationalState: 'MAINTENANCE_REQUIRED' },
        });
      }
      await tx.outboxEvent.create({
        data: {
          eventType: 'SHEETS_SYNC_TAB',
          aggregateType: 'MaintenanceTicket',
          aggregateId: t.id,
          payload: { tabName: 'Maintenance_Logs' },
        },
      });
      return t;
    });

    return ok(ticket, 201);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.MAINTENANCE_MANAGE, req);
    const body = updateTicketSchema.parse(await req.json());

    const updated = await prisma.$transaction(async (tx) => {
      const ticket = await tx.maintenanceTicket.update({
        where: { id: body.id },
        data: {
          status: body.status as MaintenanceStatus,
          ...(body.downtimeMinutes !== undefined ? { downtimeMinutes: body.downtimeMinutes } : {}),
          ...(body.status === 'RESOLVED' || body.status === 'CLOSED'
            ? { resolvedAt: new Date() }
            : {}),
        },
      });

      if (body.summary) {
        await tx.maintenanceRecord.create({
          data: {
            ticketId: ticket.id,
            machineId: ticket.machineId,
            technicianUserId: session.sub,
            summary: body.summary,
            costBdt: body.costBdt ?? 0,
            safetyChecked: Boolean(body.safetyChecked),
          },
        });
      }

      if (body.reEnableMachine && body.safetyChecked) {
        await tx.machine.update({
          where: { id: ticket.machineId },
          data: {
            isEnabled: true,
            operationalState: 'AVAILABLE',
            lastMaintenanceAt: new Date(),
          },
        });
      }
      return ticket;
    });

    return ok(updated);
  } catch (err) {
    return handleApiError(err);
  }
}
