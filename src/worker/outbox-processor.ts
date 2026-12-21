import { PrismaClient, OutboxEvent } from '../db/index.js';
import { syncAllSheets, syncTabToGoogleSheets } from './sheets-sync.js';
import type { SheetsTabName } from '../lib/shared.js';
import type { RealtimeEmitter } from './iot-handlers.js';

export type MqttPublisher = (topic: string, payload: string) => Promise<void>;

const MAX_OUTBOX_ATTEMPTS = 5;

export async function processOutboxBatch(
  prisma: PrismaClient,
  publishMqtt: MqttPublisher,
  emitRealtime?: RealtimeEmitter
): Promise<number> {
  const now = new Date();
  const events = await prisma.outboxEvent.findMany({
    where: {
      status: { in: ['PENDING', 'FAILED'] },
      nextRetryAt: { lte: now },
    },
    orderBy: { createdAt: 'asc' },
    take: 25,
  });

  let processed = 0;
  for (const evt of events) {
    // Optimistically claim
    const claimed = await prisma.outboxEvent.updateMany({
      where: { id: evt.id, status: { in: ['PENDING', 'FAILED'] } },
      data: { status: 'PROCESSING', attempts: { increment: 1 } },
    });
    if (claimed.count === 0) continue;

    try {
      await dispatchOutboxEvent(prisma, evt, publishMqtt, emitRealtime);
      await prisma.outboxEvent.update({
        where: { id: evt.id },
        data: { status: 'PROCESSED', processedAt: new Date(), lastError: null },
      });
      processed++;
    } catch (err) {
      const nextAttempts = evt.attempts + 1;
      const isDead = nextAttempts >= MAX_OUTBOX_ATTEMPTS;
      const backoffMs = Math.min(300_000, Math.pow(2, nextAttempts) * 2000);
      await prisma.outboxEvent.update({
        where: { id: evt.id },
        data: {
          status: isDead ? 'DEAD_LETTER' : 'FAILED',
          nextRetryAt: new Date(Date.now() + backoffMs),
          lastError: err instanceof Error ? err.message : String(err),
        },
      });
    }
  }
  return processed;
}

async function dispatchOutboxEvent(
  prisma: PrismaClient,
  evt: OutboxEvent,
  publishMqtt: MqttPublisher,
  emitRealtime?: RealtimeEmitter
) {
  const payload = evt.payload as Record<string, unknown>;

  switch (evt.eventType) {
    case 'IOT_COMMAND_DISPATCH': {
      const topic = String(payload.topic || '');
      const commandId = String(payload.commandId || '');
      const commandPayload = payload.commandPayload;
      if (!topic || !commandId || !commandPayload) {
        throw new Error('Malformed IOT_COMMAND_DISPATCH outbox payload');
      }
      await publishMqtt(topic, JSON.stringify(commandPayload));
      const ackTimeoutSec = Number(payload.ackTimeoutSeconds || 20);
      await prisma.deviceCommand.updateMany({
        where: { commandId, status: 'QUEUED' },
        data: {
          status: 'PUBLISHED',
          publishedAt: new Date(),
          ackDeadlineAt: new Date(Date.now() + ackTimeoutSec * 1000),
        },
      });
      await emitRealtime?.('command:published', { commandId, topic });
      break;
    }

    case 'SHEETS_SYNC_USER':
      await syncTabToGoogleSheets(prisma, 'Users_Master', 'UPSERT');
      break;

    case 'SHEETS_SYNC_PAYMENT':
      await syncTabToGoogleSheets(prisma, 'Payment_Ledger', 'UPSERT');
      break;

    case 'SHEETS_SYNC_BOOKING':
      await syncTabToGoogleSheets(prisma, 'Booking_Logs', 'UPSERT');
      break;

    case 'SHEETS_FULL_RESYNC':
      await syncAllSheets(prisma);
      break;

    case 'SHEETS_SYNC_TAB': {
      const tabName = String(payload.tabName || 'Booking_Logs') as SheetsTabName;
      await syncTabToGoogleSheets(prisma, tabName, 'UPSERT');
      break;
    }

    case 'NOTIFICATION_DISPATCH': {
      const notificationId = String(payload.notificationId || '');
      if (notificationId) {
        // Mock SMS/Email/Push provider dispatch: mark SENT
        await prisma.notification.updateMany({
          where: { id: notificationId, status: 'PENDING' },
          data: { status: 'SENT', sentAt: new Date() },
        });
      }
      break;
    }

    default:
      // Unknown future event type — log and mark processed safely
      break;
  }
}
