import crypto from 'node:crypto';
import { prisma, CommandType } from '@/db';
import { IOT_COMMAND_EXPIRY_SEC, MQTT_TOPICS } from '@/lib/shared';
import { getBranchBookingPolicy } from './bookings.js';

export interface StartMachineInput {
  machineId: string;
  bookingId: string;
  isAdminOverride?: boolean;
  reason?: string;
}

/**
 * Enforces ALL 10 mandatory backend start authorization checks before creating
 * a WashingSession, DeviceCommand, and OutboxEvent (published by the MQTT worker).
 */
export async function authorizeAndStartMachine(actorUserId: string, input: StartMachineInput) {
  return prisma.$transaction(async (tx) => {
    const now = new Date();

    // 1 & 2. Booking existence & ownership (unless authorized admin override)
    const booking = await tx.booking.findUnique({
      where: { id: input.bookingId },
      include: { machine: { include: { branch: true, device: true } }, cycle: true, washingSession: true },
    });
    if (!booking) {
      throw Object.assign(new Error('Booking not found'), { status: 404, code: 'BOOKING_NOT_FOUND' });
    }
    if (!input.isAdminOverride && booking.userId !== actorUserId) {
      throw Object.assign(new Error('Booking does not belong to authenticated customer'), {
        status: 403,
        code: 'FORBIDDEN',
      });
    }

    // 3. Booking is valid & confirmed
    if (booking.status !== 'CONFIRMED') {
      throw Object.assign(new Error(`Booking status is ${booking.status}, expected CONFIRMED`), {
        status: 409,
        code: 'INVALID_BOOKING_STATUS',
      });
    }

    // 4. Booking time window authorized (allow 10 min early grace until slotEnd)
    const earlyGraceMs = 10 * 60 * 1000;
    if (now.getTime() < booking.slotStart.getTime() - earlyGraceMs || now > booking.slotEnd) {
      if (!input.isAdminOverride) {
        throw Object.assign(new Error('Current time is outside authorized booking slot window'), {
          status: 403,
          code: 'OUTSIDE_BOOKING_WINDOW',
        });
      }
    }

    // 5. Payment confirmed
    if (Number(booking.paidAmountBdt) < Number(booking.finalAmountBdt)) {
      throw Object.assign(new Error('Booking payment not confirmed'), {
        status: 402,
        code: 'PAYMENT_NOT_CONFIRMED',
      });
    }

    // 6. Machine assigned to booking
    if (booking.machineId !== input.machineId) {
      throw Object.assign(new Error('Machine does not match booking assignment'), {
        status: 400,
        code: 'MACHINE_MISMATCH',
      });
    }

    // 7. Machine is enabled and ESP32 is online
    const machine = booking.machine;
    const device = machine.device;
    if (!machine.isEnabled || !device || !device.isOnline) {
      throw Object.assign(new Error('Machine or ESP32 controller is offline'), {
        status: 503,
        code: 'DEVICE_OFFLINE',
      });
    }

    // 8. No conflicting active session exists on this machine or booking
    if (booking.washingSession) {
      throw Object.assign(new Error('A washing session already exists for this booking'), {
        status: 409,
        code: 'SESSION_ALREADY_EXISTS',
      });
    }
    const activeSessionOnMachine = await tx.washingSession.findFirst({
      where: {
        machineId: machine.id,
        status: { in: ['PENDING_START', 'STARTING', 'RUNNING', 'PAUSED', 'COMPLETING'] },
      },
    });
    if (activeSessionOnMachine) {
      throw Object.assign(new Error('Machine already has an active washing session'), {
        status: 409,
        code: 'CONFLICTING_SESSION',
      });
    }

    // 9. No active safety fault or E-stop exists
    if (
      machine.operationalState === 'OUT_OF_SERVICE' ||
      machine.operationalState === 'MAINTENANCE_REQUIRED' ||
      device.eStopTriggered ||
      device.faultCode ||
      !device.doorClosed
    ) {
      throw Object.assign(
        new Error('Machine safety interlock or fault prevents starting'),
        { status: 409, code: 'SAFETY_FAULT_ACTIVE' }
      );
    }

    // 10. Create backend WashingSession + DeviceCommand + OutboxEvent
    const policy = await getBranchBookingPolicy(booking.branchId, tx);
    const durationSeconds = booking.cycle.durationMinutes * 60;

    const session = await tx.washingSession.create({
      data: {
        bookingId: booking.id,
        userId: booking.userId,
        machineId: machine.id,
        status: 'STARTING',
        authorizedAt: now,
        durationSeconds,
        isTimerBasedEstimate: true,
      },
    });

    await tx.booking.update({
      where: { id: booking.id },
      data: { status: 'ACTIVE' },
    });
    await tx.bookingStatusHistory.create({
      data: {
        bookingId: booking.id,
        previousStatus: 'CONFIRMED',
        newStatus: 'ACTIVE',
        reason: 'Backend authorized machine START',
        actorUserId,
      },
    });

    await tx.machine.update({
      where: { id: machine.id },
      data: { operationalState: 'STARTING' },
    });

    const commandId = `CMD-${crypto.randomUUID()}`;
    const nonce = crypto.randomBytes(16).toString('hex');
    const expiresAt = new Date(now.getTime() + IOT_COMMAND_EXPIRY_SEC * 1000);
    const commandPayload = {
      commandId,
      command: 'START',
      machineId: machine.machineCode,
      machineCode: machine.machineCode,
      bookingId: booking.id,
      sessionId: session.id,
      durationSeconds,
      expiresAt: expiresAt.toISOString(),
      nonce,
    };

    const commandRecord = await tx.deviceCommand.create({
      data: {
        commandId,
        machineId: machine.id,
        bookingId: booking.id,
        sessionId: session.id,
        issuedByUserId: actorUserId,
        command: 'START',
        payloadJson: commandPayload,
        nonce,
        status: 'QUEUED',
        expiresAt,
        isManualOverride: Boolean(input.isAdminOverride),
      },
    });

    await tx.outboxEvent.create({
      data: {
        eventType: 'IOT_COMMAND_DISPATCH',
        aggregateType: 'DeviceCommand',
        aggregateId: commandRecord.id,
        payload: {
          topic: MQTT_TOPICS.command(machine.branch.code, machine.machineCode),
          commandId,
          commandPayload,
          ackTimeoutSeconds: policy.ackTimeoutSeconds,
        },
      },
    });

    await tx.notification.create({
      data: {
        userId: booking.userId,
        audience: 'USER',
        type: 'SESSION_STARTING',
        title: 'Machine Start Authorized',
        titleBn: 'মেশিন চালুর অনুমোদন দেওয়া হয়েছে',
        body: `Start command queued for ${machine.name} (${booking.cycle.durationMinutes} min).`,
        metadata: { bookingId: booking.id, sessionId: session.id, commandId },
      },
    });

    if (input.isAdminOverride) {
      await tx.auditLog.create({
        data: {
          actorUserId,
          action: 'ADMIN_MANUAL_START_OVERRIDE',
          entityType: 'Machine',
          entityId: machine.id,
          details: { bookingId: booking.id, commandId, reason: input.reason || 'Admin override' },
        },
      });
    }

    return { session, command: commandRecord };
  });
}

export async function issueControlCommand(
  actorUserId: string,
  input: {
    machineId: string;
    command: Exclude<CommandType, 'START'>;
    reason?: string;
    isManualOverride?: boolean;
  }
) {
  return prisma.$transaction(async (tx) => {
    const machine = await tx.machine.findUnique({
      where: { id: input.machineId },
      include: { branch: true, device: true },
    });
    if (!machine || !machine.device) {
      throw Object.assign(new Error('Machine or device not found'), { status: 404, code: 'NOT_FOUND' });
    }
    if (!machine.device.isOnline && input.command !== 'STATUS_REQUEST') {
      throw Object.assign(new Error('Device is offline; cannot dispatch control command'), {
        status: 503,
        code: 'DEVICE_OFFLINE',
      });
    }

    const now = new Date();
    const commandId = `CMD-${crypto.randomUUID()}`;
    const nonce = crypto.randomBytes(16).toString('hex');
    const expiresAt = new Date(now.getTime() + IOT_COMMAND_EXPIRY_SEC * 1000);
    const commandPayload = {
      commandId,
      command: input.command,
      machineId: machine.machineCode,
      machineCode: machine.machineCode,
      expiresAt: expiresAt.toISOString(),
      nonce,
      reason: input.reason || 'Authorized operator action',
    };

    const cmd = await tx.deviceCommand.create({
      data: {
        commandId,
        machineId: machine.id,
        issuedByUserId: actorUserId,
        command: input.command,
        payloadJson: commandPayload,
        nonce,
        status: 'QUEUED',
        expiresAt,
        isManualOverride: Boolean(input.isManualOverride),
      },
    });

    await tx.outboxEvent.create({
      data: {
        eventType: 'IOT_COMMAND_DISPATCH',
        aggregateType: 'DeviceCommand',
        aggregateId: cmd.id,
        payload: {
          topic: MQTT_TOPICS.command(machine.branch.code, machine.machineCode),
          commandId,
          commandPayload,
          ackTimeoutSeconds: 20,
        },
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId,
        action: `MACHINE_COMMAND_${input.command}`,
        entityType: 'Machine',
        entityId: machine.id,
        details: { commandId, reason: input.reason, isManualOverride: Boolean(input.isManualOverride) },
      },
    });

    return cmd;
  });
}
