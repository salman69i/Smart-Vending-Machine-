import { PrismaClient, MachineState, SessionStatus } from '../db/index.js';
import {
  mqttAckPayloadSchema,
  mqttHeartbeatPayloadSchema,
  mqttTelemetryPayloadSchema,
} from '../lib/validation.js';

export type RealtimeEmitter = (event: string, payload: unknown) => Promise<void> | void;

const ALLOWED_DEVICE_TO_MACHINE_STATE: Record<string, MachineState> = {
  AVAILABLE: 'AVAILABLE',
  RUNNING: 'RUNNING',
  PAUSED: 'PAUSED',
  MAINTENANCE_REQUIRED: 'MAINTENANCE_REQUIRED',
  OUT_OF_SERVICE: 'OUT_OF_SERVICE',
  OFFLINE: 'OFFLINE',
};

export async function handleHeartbeatMessage(
  prisma: PrismaClient,
  branchCode: string,
  machineCode: string,
  rawPayload: unknown,
  emitRealtime?: RealtimeEmitter
) {
  const parsed = mqttHeartbeatPayloadSchema.safeParse(rawPayload);
  if (!parsed.success) {
    throw new Error(`Invalid heartbeat payload for ${machineCode}: ${parsed.error.message}`);
  }
  const data = parsed.data;
  const machine = await prisma.machine.findUnique({
    where: { machineCode },
    include: { branch: true, device: true },
  });
  if (!machine || machine.branch.code !== branchCode || !machine.device) {
    throw new Error(`Unknown machine/branch for heartbeat: ${branchCode}/${machineCode}`);
  }

  const now = new Date();
  await prisma.deviceHeartbeat.create({
    data: {
      deviceId: machine.device.id,
      firmwareVersion: data.firmwareVersion,
      reportedState: data.state,
      relayActive: data.relayActive,
      doorClosed: data.doorClosed ?? true,
      eStopTriggered: data.eStopTriggered ?? false,
      faultCode: data.faultCode ?? null,
      rssi: data.rssi ?? null,
      uptimeSec: data.uptimeSec ?? null,
      freeHeap: data.freeHeap ?? null,
      ipAddress: data.ipAddress ?? null,
      receivedAt: now,
    },
  });

  await prisma.machineDevice.update({
    where: { id: machine.device.id },
    data: {
      isOnline: true,
      lastHeartbeatAt: now,
      firmwareVersion: data.firmwareVersion,
      reportedState: data.state,
      relayActive: data.relayActive,
      doorClosed: data.doorClosed ?? true,
      eStopTriggered: data.eStopTriggered ?? false,
      faultCode: data.faultCode ?? null,
      rssi: data.rssi ?? null,
      ipAddress: data.ipAddress ?? null,
    },
  });

  // Determine canonical operational state cleanly
  let nextState: MachineState = machine.operationalState;
  if (!machine.isEnabled) {
    nextState = machine.operationalState === 'MAINTENANCE_REQUIRED' ? 'MAINTENANCE_REQUIRED' : 'OUT_OF_SERVICE';
  } else if (data.eStopTriggered) {
    nextState = 'OUT_OF_SERVICE';
  } else if (data.faultCode) {
    nextState = 'MAINTENANCE_REQUIRED';
  } else if (data.relayActive || data.state === 'RUNNING') {
    nextState = 'RUNNING';
  } else if (ALLOWED_DEVICE_TO_MACHINE_STATE[data.state]) {
    // Do not overwrite BOOKED or TEMPORARILY_RESERVED with AVAILABLE from idle heartbeat
    if (
      machine.operationalState === 'BOOKED' ||
      machine.operationalState === 'TEMPORARILY_RESERVED' ||
      machine.operationalState === 'STARTING'
    ) {
      nextState = machine.operationalState;
    } else {
      nextState = ALLOWED_DEVICE_TO_MACHINE_STATE[data.state];
    }
  }

  if (nextState !== machine.operationalState) {
    await prisma.$transaction([
      prisma.machine.update({
        where: { id: machine.id },
        data: { operationalState: nextState },
      }),
      prisma.machineStatusHistory.create({
        data: {
          machineId: machine.id,
          previousState: machine.operationalState,
          newState: nextState,
          source: 'HEARTBEAT',
          reason: data.faultCode ? `Fault code: ${data.faultCode}` : `Heartbeat state: ${data.state}`,
        },
      }),
    ]);
  }

  await emitRealtime?.('machine:update', {
    machineId: machine.id,
    machineCode: machine.machineCode,
    branchId: machine.branchId,
    isOnline: true,
    operationalState: nextState,
    relayActive: data.relayActive,
    lastHeartbeatAt: now.toISOString(),
  });
}

const TERMINAL_COMMAND_STATES = new Set(['EXECUTED', 'REJECTED', 'EXPIRED', 'FAILED']);

export async function handleStatusMessage(
  prisma: PrismaClient,
  branchCode: string,
  machineCode: string,
  rawPayload: unknown,
  emitRealtime?: RealtimeEmitter
) {
  const payload = (rawPayload && typeof rawPayload === 'object'
    ? rawPayload
    : {}) as Record<string, unknown>;
  const isOnline = payload.online !== false;

  const machine = await prisma.machine.findUnique({
    where: { machineCode },
    include: { branch: true, device: true },
  });
  if (!machine || machine.branch.code !== branchCode || !machine.device) {
    return;
  }

  const now = new Date();
  if (!isOnline) {
    const nextState =
      machine.operationalState === 'OUT_OF_SERVICE' ||
      machine.operationalState === 'MAINTENANCE_REQUIRED'
        ? machine.operationalState
        : 'OFFLINE';

    await prisma.$transaction([
      prisma.machineDevice.update({
        where: { id: machine.device.id },
        data: { isOnline: false, reportedState: 'OFFLINE' },
      }),
      prisma.machine.update({
        where: { id: machine.id },
        data: { operationalState: nextState },
      }),
      prisma.machineStatusHistory.create({
        data: {
          machineId: machine.id,
          previousState: machine.operationalState,
          newState: nextState,
          source: 'MQTT_LWT',
          reason: 'Device went offline ungracefully (MQTT Last Will)',
        },
      }),
    ]);

    await emitRealtime?.('machine:update', {
      machineId: machine.id,
      machineCode: machine.machineCode,
      branchId: machine.branchId,
      isOnline: false,
      operationalState: nextState,
      timestamp: now.toISOString(),
    });
  } else {
    await prisma.machineDevice.update({
      where: { id: machine.device.id },
      data: { isOnline: true },
    });
  }
}

export async function handleAckMessage(
  prisma: PrismaClient,
  branchCode: string,
  machineCode: string,
  rawPayload: unknown,
  emitRealtime?: RealtimeEmitter
) {
  const parsed = mqttAckPayloadSchema.safeParse(rawPayload);
  if (!parsed.success) {
    throw new Error(`Invalid ACK payload for ${machineCode}: ${parsed.error.message}`);
  }
  const ack = parsed.data;

  const cmd = await prisma.deviceCommand.findUnique({
    where: { commandId: ack.commandId },
    include: { machine: { include: { branch: true } }, session: true, booking: true },
  });
  if (!cmd || cmd.machine.machineCode !== machineCode || cmd.machine.branch.code !== branchCode) {
    throw new Error(`Unknown command ACK: ${ack.commandId}`);
  }

  // Verify command nonce when present on the issued command
  if (cmd.nonce && ack.nonce !== cmd.nonce) {
    await prisma.deviceCommandAcknowledgement.create({
      data: {
        commandId: cmd.id,
        status: 'REJECTED',
        reason: 'ACK nonce mismatch',
        rawPayload: rawPayload as object,
      },
    });
    throw new Error(`ACK nonce mismatch for command ${ack.commandId}`);
  }

  await prisma.deviceCommandAcknowledgement.create({
    data: {
      commandId: cmd.id,
      status: ack.status,
      relayActive: ack.relayActive ?? null,
      reportedState: ack.reportedState ?? null,
      reason: ack.reason ?? null,
      rawPayload: rawPayload as object,
    },
  });

  // Never allow late or duplicate ACKs to overwrite terminal command states
  if (TERMINAL_COMMAND_STATES.has(cmd.status)) {
    return;
  }

  const now = new Date();
  const cmdStatus =
    ack.status === 'EXECUTED'
      ? 'EXECUTED'
      : ack.status === 'ACCEPTED'
        ? 'ACKNOWLEDGED'
        : ack.status === 'EXPIRED'
          ? 'EXPIRED'
          : 'REJECTED';

  await prisma.deviceCommand.update({
    where: { id: cmd.id },
    data: {
      status: cmdStatus,
      acknowledgedAt: now,
      failureReason: ack.status === 'REJECTED' || ack.status === 'FAILED' ? ack.reason : null,
    },
  });

  if (cmd.command === 'START' && cmd.sessionId && cmd.session) {
    if (ack.status === 'EXECUTED' || ack.status === 'ACCEPTED') {
      const rawEndMs = now.getTime() + cmd.session.durationSeconds * 1000;
      const slotEndMs = cmd.booking?.slotEnd ? new Date(cmd.booking.slotEnd).getTime() : rawEndMs;
      // Clamp expectedEndAt strictly to booking.slotEnd even if MQTT ACK arrives late
      const clampedEndMs = cmd.isManualOverride ? rawEndMs : Math.min(rawEndMs, slotEndMs);
      const expectedEnd = new Date(Math.max(now.getTime(), clampedEndMs));
      const actualDurationSeconds = Math.max(
        0,
        Math.floor((expectedEnd.getTime() - now.getTime()) / 1000)
      );

      await prisma.$transaction([
        prisma.washingSession.update({
          where: { id: cmd.session.id },
          data: {
            status: 'RUNNING',
            startedAt: now,
            expectedEndAt: expectedEnd,
            durationSeconds: actualDurationSeconds,
          },
        }),
        prisma.machine.update({
          where: { id: cmd.machineId },
          data: { operationalState: 'RUNNING' },
        }),
        prisma.machineStatusHistory.create({
          data: {
            machineId: cmd.machineId,
            previousState: cmd.machine.operationalState,
            newState: 'RUNNING',
            source: 'COMMAND_ACK',
            reason: `Session ${cmd.session.id} started (ACK: ${ack.status})`,
          },
        }),
      ]);

      await emitRealtime?.('session:update', {
        sessionId: cmd.session.id,
        bookingId: cmd.bookingId,
        machineId: cmd.machineId,
        status: 'RUNNING',
        startedAt: now.toISOString(),
        expectedEndAt: expectedEnd.toISOString(),
      });
    } else {
      await prisma.$transaction([
        prisma.washingSession.update({
          where: { id: cmd.session.id },
          data: {
            status: 'FAULTED',
            faultReason: ack.reason || `Device rejected START (${ack.status})`,
          },
        }),
        prisma.notification.create({
          data: {
            audience: 'ADMIN',
            type: 'FAILED_START_COMMAND',
            title: `Start Failed on ${cmd.machine.machineCode}`,
            body: ack.reason || `Command ${cmd.commandId} returned ${ack.status}.`,
            metadata: { machineId: cmd.machineId, commandId: cmd.commandId },
          },
        }),
      ]);
    }
  } else if ((cmd.command === 'STOP' || cmd.command === 'EMERGENCY_STOP') && ack.status === 'EXECUTED') {
    const newMachineState: MachineState =
      cmd.command === 'EMERGENCY_STOP' ? 'OUT_OF_SERVICE' : 'AVAILABLE';
    await prisma.machine.update({
      where: { id: cmd.machineId },
      data: { operationalState: newMachineState },
    });
    if (cmd.sessionId) {
      await prisma.washingSession.update({
        where: { id: cmd.sessionId },
        data: { status: 'ABORTED', completedAt: now, faultReason: cmd.command },
      });
    }
  }

  await emitRealtime?.('machine:update', {
    machineId: cmd.machineId,
    machineCode: cmd.machine.machineCode,
    commandId: cmd.commandId,
    ackStatus: ack.status,
  });
}

export async function handleTelemetryMessage(
  prisma: PrismaClient,
  branchCode: string,
  machineCode: string,
  rawPayload: unknown
) {
  const parsed = mqttTelemetryPayloadSchema.safeParse(rawPayload);
  if (!parsed.success) return;
  const data = parsed.data;

  const machine = await prisma.machine.findUnique({
    where: { machineCode },
    include: { branch: true, device: true },
  });
  if (!machine || machine.branch.code !== branchCode || !machine.device) return;

  await prisma.deviceTelemetry.create({
    data: {
      deviceId: machine.device.id,
      currentAmps: data.currentAmps ?? null,
      voltageVolts: data.voltageVolts ?? null,
      waterLeakDetected: data.waterLeakDetected ?? false,
      temperatureC: data.temperatureC ?? null,
      doorLocked: data.doorLocked ?? null,
      vibrationRms: data.vibrationRms ?? null,
    },
  });

  if (data.waterLeakDetected || (data.currentAmps !== undefined && data.currentAmps > 16)) {
    const faultLabel = data.waterLeakDetected ? 'WATER_LEAK_DETECTED' : 'OVERCURRENT_DETECTED';
    await prisma.$transaction([
      prisma.machine.update({
        where: { id: machine.id },
        data: { operationalState: 'MAINTENANCE_REQUIRED' },
      }),
      prisma.machineDevice.update({
        where: { id: machine.device.id },
        data: { faultCode: faultLabel },
      }),
      prisma.notification.create({
        data: {
          audience: 'ADMIN',
          type: 'MACHINE_FAULT',
          title: `Safety Telemetry Alert: ${machine.machineCode}`,
          body: `Sensor triggered ${faultLabel}. Machine placed in MAINTENANCE_REQUIRED.`,
          metadata: { machineId: machine.id, faultLabel },
        },
      }),
    ]);
  }
}

export async function handleEventMessage(
  prisma: PrismaClient,
  branchCode: string,
  machineCode: string,
  rawPayload: Record<string, unknown>,
  emitRealtime?: RealtimeEmitter
) {
  const machine = await prisma.machine.findUnique({
    where: { machineCode },
    include: { branch: true, device: true },
  });
  if (!machine || machine.branch.code !== branchCode) return;

  const eventType = String(rawPayload.eventType || 'UNKNOWN');
  const details = String(rawPayload.details || '');

  if (eventType === 'CYCLE_COMPLETED') {
    const activeSession = await prisma.washingSession.findFirst({
      where: { machineId: machine.id, status: { in: ['RUNNING', 'COMPLETING'] } },
      include: { booking: true },
    });
    if (activeSession) {
      await completeSessionTx(prisma, activeSession.id, emitRealtime);
    } else {
      await prisma.machine.update({
        where: { id: machine.id },
        data: { operationalState: 'AVAILABLE' },
      });
    }
    return;
  }

  if (eventType === 'EMERGENCY_STOP' || eventType === 'FAULT' || eventType === 'POWER_RESTORED_ABORTED') {
    const nextState: MachineState =
      eventType === 'EMERGENCY_STOP' ? 'OUT_OF_SERVICE' : 'MAINTENANCE_REQUIRED';
    await prisma.$transaction([
      prisma.machine.update({
        where: { id: machine.id },
        data: { operationalState: nextState },
      }),
      prisma.notification.create({
        data: {
          audience: 'ADMIN',
          type: eventType,
          title: `${eventType}: ${machine.machineCode}`,
          body: details || `Device reported ${eventType}.`,
          metadata: { machineId: machine.id, eventType },
        },
      }),
    ]);

    const activeSession = await prisma.washingSession.findFirst({
      where: { machineId: machine.id, status: { in: ['RUNNING', 'STARTING'] } },
    });
    if (activeSession) {
      await prisma.washingSession.update({
        where: { id: activeSession.id },
        data: {
          status: eventType === 'POWER_RESTORED_ABORTED' ? 'ABORTED' : 'FAULTED',
          faultReason: details || eventType,
        },
      });
    }

    await emitRealtime?.('machine:update', {
      machineId: machine.id,
      machineCode: machine.machineCode,
      operationalState: nextState,
      eventType,
    });
  }
}

export async function completeSessionTx(
  prisma: PrismaClient,
  sessionId: string,
  emitRealtime?: RealtimeEmitter
) {
  const session = await prisma.washingSession.findUnique({
    where: { id: sessionId },
    include: { booking: true, machine: true },
  });
  if (!session || session.status === 'COMPLETED') return;

  const now = new Date();
  const durationMinutes = Math.round(session.durationSeconds / 60);

  await prisma.$transaction(async (tx) => {
    await tx.washingSession.update({
      where: { id: session.id },
      data: {
        status: 'COMPLETED',
        completedAt: now,
      },
    });
    await tx.booking.update({
      where: { id: session.bookingId },
      data: {
        status: 'COMPLETED',
        completedAt: now,
      },
    });
    await tx.bookingStatusHistory.create({
      data: {
        bookingId: session.bookingId,
        previousStatus: session.booking.status,
        newStatus: 'COMPLETED',
        reason: 'Washing session completed',
      },
    });
    await tx.machine.update({
      where: { id: session.machineId },
      data: {
        operationalState: 'AVAILABLE',
        totalRunCount: { increment: 1 },
        totalRunMinutes: { increment: durationMinutes },
      },
    });
    await tx.machineStatusHistory.create({
      data: {
        machineId: session.machineId,
        previousState: session.machine.operationalState,
        newState: 'AVAILABLE',
        source: 'BOOKING',
        reason: `Session ${session.id} completed`,
      },
    });
    await tx.customerProfile.updateMany({
      where: { userId: session.userId },
      data: {
        totalWashes: { increment: 1 },
        totalSpent: { increment: session.booking.finalAmountBdt },
      },
    });

    // Credit loyalty points (10 pts per ৳100)
    const loyalty = await tx.loyaltyAccount.findUnique({ where: { userId: session.userId } });
    const earnedPts = Math.floor((Number(session.booking.finalAmountBdt) / 100) * 10);
    if (loyalty && earnedPts > 0) {
      await tx.loyaltyAccount.update({
        where: { id: loyalty.id },
        data: {
          points: { increment: earnedPts },
          lifetimePts: { increment: earnedPts },
        },
      });
      await tx.loyaltyTransaction.create({
        data: {
          loyaltyAccountId: loyalty.id,
          pointsDelta: earnedPts,
          reason: `Completed booking ${session.booking.bookingNumber}`,
          bookingId: session.bookingId,
        },
      });
    }

    await tx.notification.create({
      data: {
        userId: session.userId,
        audience: 'USER',
        type: 'SESSION_COMPLETED',
        title: 'Washing Cycle Completed',
        titleBn: 'ওয়াশিং সাইকেল সম্পন্ন হয়েছে',
        body: `Your wash on ${session.machine.name} is complete. Please collect your laundry.`,
        bodyBn: `${session.machine.name}-এ আপনার ওয়াশ সম্পন্ন হয়েছে। অনুগ্রহ করে কাপড় সংগ্রহ করুন।`,
        metadata: { bookingId: session.bookingId, sessionId: session.id },
      },
    });

    // Queue Google Sheets updates via transactional outbox
    await tx.outboxEvent.create({
      data: {
        eventType: 'SHEETS_SYNC_BOOKING',
        aggregateType: 'Booking',
        aggregateId: session.bookingId,
        payload: { bookingId: session.bookingId },
      },
    });
    await tx.outboxEvent.create({
      data: {
        eventType: 'SHEETS_SYNC_USER',
        aggregateType: 'User',
        aggregateId: session.userId,
        payload: { userId: session.userId },
      },
    });
  });

  await emitRealtime?.('session:update', {
    sessionId: session.id,
    bookingId: session.bookingId,
    machineId: session.machineId,
    status: 'COMPLETED',
    completedAt: now.toISOString(),
  });
  await emitRealtime?.('machine:update', {
    machineId: session.machineId,
    machineCode: session.machine.machineCode,
    operationalState: 'AVAILABLE',
  });
}

/**
 * Mark devices offline if heartbeat exceeds threshold (default 30s).
 */
export async function checkOfflineDevices(
  prisma: PrismaClient,
  offlineThresholdSec = 30,
  emitRealtime?: RealtimeEmitter
) {
  const cutoff = new Date(Date.now() - offlineThresholdSec * 1000);
  const staleDevices = await prisma.machineDevice.findMany({
    where: {
      isOnline: true,
      OR: [{ lastHeartbeatAt: { lt: cutoff } }, { lastHeartbeatAt: null }],
    },
    include: { machine: true },
  });

  for (const dev of staleDevices) {
    const nextMachineState: MachineState =
      dev.machine.operationalState === 'MAINTENANCE_REQUIRED' ||
      dev.machine.operationalState === 'OUT_OF_SERVICE'
        ? dev.machine.operationalState
        : 'OFFLINE';

    await prisma.$transaction([
      prisma.machineDevice.update({
        where: { id: dev.id },
        data: { isOnline: false, reportedState: 'OFFLINE' },
      }),
      prisma.machine.update({
        where: { id: dev.machineId },
        data: { operationalState: nextMachineState },
      }),
      prisma.machineStatusHistory.create({
        data: {
          machineId: dev.machineId,
          previousState: dev.machine.operationalState,
          newState: nextMachineState,
          source: 'WATCHDOG',
          reason: `Heartbeat missing for > ${offlineThresholdSec}s`,
        },
      }),
      prisma.notification.create({
        data: {
          audience: 'ADMIN',
          type: 'ESP32_OFFLINE',
          title: `ESP32 Offline: ${dev.machine.machineCode}`,
          body: `Device ${dev.deviceId} stopped sending heartbeats (> ${offlineThresholdSec}s).`,
          metadata: { machineId: dev.machineId, deviceId: dev.deviceId },
        },
      }),
    ]);

    await emitRealtime?.('machine:update', {
      machineId: dev.machineId,
      machineCode: dev.machine.machineCode,
      isOnline: false,
      operationalState: nextMachineState,
    });
  }
  return staleDevices.length;
}

/**
 * Reconcile commands whose ACK deadline (default 20s) has elapsed without an ACK.
 * CRITICAL RULE: Do not auto-refund or send duplicate START; mark UNCERTAIN and alert admins.
 */
export async function reconcileTimedOutCommands(
  prisma: PrismaClient,
  emitRealtime?: RealtimeEmitter
) {
  const now = new Date();
  const timedOut = await prisma.deviceCommand.findMany({
    where: {
      status: 'PUBLISHED',
      ackDeadlineAt: { lt: now },
    },
    include: { machine: { include: { device: true } }, session: true },
  });

  for (const cmd of timedOut) {
    const deviceRelayActive = cmd.machine.device?.relayActive ?? false;
    const recentHeartbeat =
      cmd.machine.device?.lastHeartbeatAt &&
      cmd.publishedAt &&
      cmd.machine.device.lastHeartbeatAt > cmd.publishedAt;

    if (cmd.command === 'START' && recentHeartbeat && deviceRelayActive) {
      // Device actually activated relay even though ACK packet was lost!
      await prisma.$transaction([
        prisma.deviceCommand.update({
          where: { id: cmd.id },
          data: {
            status: 'EXECUTED',
            reconciledAt: now,
            failureReason: 'ACK missed, but heartbeat confirmed relay active',
          },
        }),
        ...(cmd.session
          ? [
              prisma.washingSession.update({
                where: { id: cmd.session.id },
                data: {
                  status: 'RUNNING',
                  startedAt: cmd.session.startedAt ?? now,
                  expectedEndAt:
                    cmd.session.expectedEndAt ??
                    new Date(now.getTime() + cmd.session.durationSeconds * 1000),
                },
              }),
            ]
          : []),
      ]);
    } else {
      await prisma.$transaction([
        prisma.deviceCommand.update({
          where: { id: cmd.id },
          data: {
            status: 'UNCERTAIN',
            reconciledAt: now,
            failureReason: 'ACK timeout exceeded; manual or telemetry reconciliation required before refund',
          },
        }),
        ...(cmd.session
          ? [
              prisma.washingSession.update({
                where: { id: cmd.session.id },
                data: {
                  status: 'UNCERTAIN' as SessionStatus,
                  faultReason: 'Command ACK timeout; state uncertain',
                },
              }),
            ]
          : []),
        prisma.notification.create({
          data: {
            audience: 'ADMIN',
            type: 'RECONCILIATION_REQUIRED',
            title: `Uncertain Command State: ${cmd.machine.machineCode}`,
            body: `Command ${cmd.command} (${cmd.commandId}) timed out without ACK. Verify relay state before refunding.`,
            metadata: { machineId: cmd.machineId, commandId: cmd.commandId },
          },
        }),
      ]);
    }

    await emitRealtime?.('command:uncertain', {
      commandId: cmd.commandId,
      machineId: cmd.machineId,
      reconciledAt: now.toISOString(),
    });
  }
  return timedOut.length;
}

export async function completeExpiredSessions(
  prisma: PrismaClient,
  emitRealtime?: RealtimeEmitter
) {
  const now = new Date();
  const expired = await prisma.washingSession.findMany({
    where: {
      status: 'RUNNING',
      expectedEndAt: { lte: now },
    },
    include: { machine: { include: { device: true } } },
  });
  let completedCount = 0;
  for (const s of expired) {
    const dev = s.machine.device;
    // Safety: never blindly mark completed if the ESP32 is offline or relay is still stuck active
    if (dev && (!dev.isOnline || dev.relayActive)) {
      await prisma.$transaction([
        prisma.washingSession.update({
          where: { id: s.id },
          data: {
            status: 'UNCERTAIN' as SessionStatus,
            faultReason: !dev.isOnline
              ? 'Expected end time reached while device is offline'
              : 'Expected end time reached while relay is still reported active',
          },
        }),
        prisma.notification.create({
          data: {
            audience: 'ADMIN',
            type: 'SESSION_COMPLETION_UNCERTAIN',
            title: `Verify Machine ${s.machine.machineCode} Cycle`,
            body: `Session ${s.id} passed expectedEndAt while ${
              !dev.isOnline ? 'device is offline' : 'relayActive is still true'
            }. Inspect before finalizing.`,
            metadata: { machineId: s.machineId, sessionId: s.id },
          },
        }),
      ]);
      await emitRealtime?.('command:uncertain', {
        machineId: s.machineId,
        branchId: s.machine.branchId,
        sessionId: s.id,
        reconciledAt: now.toISOString(),
      });
      continue;
    }

    await completeSessionTx(prisma, s.id, emitRealtime);
    completedCount++;
  }
  return completedCount;
}

export async function expireBookingHoldsAndWaitlist(prisma: PrismaClient) {
  const now = new Date();
  const activeHolds = await prisma.bookingHold.findMany({
    where: { status: 'ACTIVE', expiresAt: { lt: now } },
    include: { machine: true },
  });

  for (const hold of activeHolds) {
    await prisma.$transaction(async (tx) => {
      await tx.bookingHold.update({
        where: { id: hold.id },
        data: { status: 'EXPIRED' },
      });
      if (hold.machine.operationalState === 'TEMPORARILY_RESERVED') {
        await tx.machine.update({
          where: { id: hold.machineId },
          data: { operationalState: 'AVAILABLE' },
        });
      }
    });
  }

  // Expire stale waitlist offers
  await prisma.waitingListEntry.updateMany({
    where: { status: 'OFFERED', offerExpiresAt: { lt: now } },
    data: { status: 'EXPIRED' },
  });

  return activeHolds.length;
}
