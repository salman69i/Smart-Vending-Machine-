import type { PrismaClient } from '../db/index.js';
import type { RealtimeEmitter } from '../worker/iot-handlers.js';

/**
 * Deletes stale high-volume operational rows (heartbeats, telemetry, expired auth tokens/sessions,
 * and processed outbox events) while preserving immutable financial ledgers, payments, and bookings.
 */
export async function pruneOldOperationalData(
  prisma: PrismaClient,
  retentionDays = Number(process.env.DATA_RETENTION_DAYS || 30)
) {
  const safeDays = Number.isFinite(retentionDays) && retentionDays >= 1 ? retentionDays : 30;
  const now = new Date();
  const cutoff = new Date(now.getTime() - safeDays * 24 * 60 * 60 * 1000);
  const outboxCutoff = new Date(now.getTime() - Math.min(safeDays, 14) * 24 * 60 * 60 * 1000);

  const [heartbeats, telemetry, sessions, tokens, outbox] = await Promise.all([
    prisma.deviceHeartbeat.deleteMany({ where: { receivedAt: { lt: cutoff } } }),
    prisma.deviceTelemetry.deleteMany({ where: { recordedAt: { lt: cutoff } } }),
    prisma.userSession.deleteMany({
      where: {
        OR: [{ expiresAt: { lt: now } }, { revokedAt: { lt: cutoff } }],
      },
    }),
    prisma.verificationToken.deleteMany({
      where: {
        OR: [{ expiresAt: { lt: cutoff } }, { usedAt: { lt: cutoff } }],
      },
    }),
    prisma.outboxEvent.deleteMany({
      where: {
        status: 'PROCESSED',
        processedAt: { lt: outboxCutoff },
      },
    }),
  ]);

  return {
    retentionDays: safeDays,
    deletedHeartbeats: heartbeats.count,
    deletedTelemetry: telemetry.count,
    deletedSessions: sessions.count,
    deletedTokens: tokens.count,
    deletedOutboxEvents: outbox.count,
  };
}

/**
 * Marks CONFIRMED bookings as NO_SHOW when slotEnd + noShowGraceMinutes has elapsed
 * without a started washing session, freeing the machine state and notifying the customer.
 */
export async function sweepNoShowBookings(
  prisma: PrismaClient,
  graceMinutes = 10,
  emitRealtime?: RealtimeEmitter
) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - graceMinutes * 60 * 1000);

  const overdue = await prisma.booking.findMany({
    where: {
      status: 'CONFIRMED',
      slotEnd: { lt: cutoff },
      washingSession: null,
    },
    include: { machine: true },
    take: 50,
  });

  let marked = 0;
  for (const booking of overdue) {
    await prisma.$transaction(async (tx) => {
      const updated = await tx.booking.updateMany({
        where: { id: booking.id, status: 'CONFIRMED' },
        data: { status: 'NO_SHOW' },
      });
      if (updated.count !== 1) return;

      await tx.bookingStatusHistory.create({
        data: {
          bookingId: booking.id,
          previousStatus: 'CONFIRMED',
          newStatus: 'NO_SHOW',
          reason: `Booking exceeded slotEnd + ${graceMinutes}m grace period without starting`,
        },
      });

      if (booking.machine.operationalState === 'BOOKED') {
        await tx.machine.update({
          where: { id: booking.machineId },
          data: { operationalState: 'AVAILABLE' },
        });
      }

      await tx.notification.create({
        data: {
          userId: booking.userId,
          audience: 'USER',
          type: 'BOOKING_NO_SHOW',
          title: `Booking Marked No-Show (${booking.bookingNumber})`,
          titleBn: `বুকিং নো-শো হিসেবে চিহ্নিত (${booking.bookingNumber})`,
          body: `Your wash slot on ${booking.machine.name} expired without starting.`,
          bodyBn: `${booking.machine.name}-এ আপনার স্লট শুরু না হওয়ায় বাতিল হয়েছে।`,
          metadata: { bookingId: booking.id, bookingNumber: booking.bookingNumber },
        },
      });
      marked++;
    });

    await emitRealtime?.('machine:update', {
      machineId: booking.machineId,
      machineCode: booking.machine.machineCode,
      branchId: booking.branchId,
      operationalState: 'AVAILABLE',
    });
  }

  return { checked: overdue.length, markedNoShow: marked };
}
