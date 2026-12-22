import mqtt from 'mqtt';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { prisma as defaultPrisma, type PrismaClient } from '../db/index.js';
import { MQTT_TOPICS, parseMqttTopic } from '../lib/shared.js';
import { workerConfig } from './config.js';
import { startEmbeddedMqttBroker, type EmbeddedBrokerHandle } from './mqtt-broker.js';
import {
  checkOfflineDevices,
  completeExpiredSessions,
  expireBookingHoldsAndWaitlist,
  handleAckMessage,
  handleEventMessage,
  handleHeartbeatMessage,
  handleStatusMessage,
  handleTelemetryMessage,
  reconcileTimedOutCommands,
  type RealtimeEmitter,
} from './iot-handlers.js';
import { reconcilePendingPayments } from '../server/payments.js';
import { pruneOldOperationalData, sweepNoShowBookings } from '../server/retention.js';
import { processOutboxBatch } from './outbox-processor.js';
import { SimulatedEsp32Device } from './esp32-simulator.js';

export interface WorkerHandle {
  stop: () => Promise<void>;
}

const globalForWorker = globalThis as unknown as {
  __washflowWorkerHandle?: WorkerHandle;
};

const defaultEmitRealtime: RealtimeEmitter = async (event, payload) => {
  try {
    await fetch(workerConfig.webInternalNotifyUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-worker-secret': workerConfig.internalWorkerSecret,
      },
      body: JSON.stringify({ event, payload }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Web server might be starting up; never crash worker on realtime push failure
  }
};

export async function startWorker(options?: {
  prismaClient?: PrismaClient;
  emitRealtime?: RealtimeEmitter;
}): Promise<WorkerHandle> {
  if (globalForWorker.__washflowWorkerHandle) {
    console.log('[Worker] Already running in this process; reusing active worker handle.');
    return globalForWorker.__washflowWorkerHandle;
  }

  const prisma = options?.prismaClient ?? defaultPrisma;
  const emitRealtime = options?.emitRealtime ?? defaultEmitRealtime;

  console.log('[Worker] Starting WashFlow BD IoT & Background Worker...');
  console.log(`[Worker] Mode: MQTT=${workerConfig.mqttBrokerMode}, Redis=${workerConfig.redisMode}`);

  let embeddedBroker: EmbeddedBrokerHandle | null = null;
  let bullWorker: Worker | null = null;
  let outboxQueue: Queue | null = null;
  let redisConnection: Redis | null = null;
  let outboxTimer: NodeJS.Timeout | null = null;
  let watchdogTimer: NodeJS.Timeout | null = null;
  let reconTimer: NodeJS.Timeout | null = null;
  let retentionTimer: NodeJS.Timeout | null = null;
  const simDevices: SimulatedEsp32Device[] = [];

  // 1. Optionally start embedded MQTT broker for local dev without Mosquitto binary
  if (workerConfig.mqttBrokerMode === 'embedded') {
    try {
      embeddedBroker = await startEmbeddedMqttBroker(prisma, workerConfig.mqttPort);
      console.log(`[Worker] Embedded Aedes MQTT broker listening on 127.0.0.1:${workerConfig.mqttPort}`);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'EADDRINUSE') {
        console.warn(
          `[Worker] Embedded MQTT port 127.0.0.1:${workerConfig.mqttPort} already in use; attempting to reuse existing broker at ${workerConfig.mqttUrl}.`
        );
      } else {
        throw err;
      }
    }
  }

  // 2. Connect persistent MQTT backend client
  const mqttClient = mqtt.connect(workerConfig.mqttUrl, {
    clientId: `washflow-worker-${process.pid}`,
    username: workerConfig.mqttBackendUsername,
    password: workerConfig.mqttBackendPassword,
    clean: true,
    reconnectPeriod: 2000,
    connectTimeout: 8000,
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const onConnect = () => {
        mqttClient.removeListener('error', onError);
        resolve();
      };
      const onError = (err: Error) => {
        mqttClient.removeListener('connect', onConnect);
        reject(err);
      };
      mqttClient.once('connect', onConnect);
      mqttClient.once('error', onError);
    });
  } catch (err) {
    await new Promise<void>((resolve) => mqttClient.end(true, {}, () => resolve()));
    if (embeddedBroker) await embeddedBroker.close().catch(() => {});
    throw new Error(
      `Failed to connect to MQTT broker at ${workerConfig.mqttUrl}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
  console.log(`[Worker] Connected to MQTT broker at ${workerConfig.mqttUrl}`);

  mqttClient.on('error', (err) => {
    console.error('[Worker] MQTT client error:', err.message);
  });

  mqttClient.subscribe(MQTT_TOPICS.allWildcard, { qos: 1 });

  mqttClient.on('message', async (topic, buf) => {
    const parsed = parseMqttTopic(topic);
    if (!parsed || parsed.channel === 'command') return;
    try {
      const payload = JSON.parse(buf.toString('utf8'));
      switch (parsed.channel) {
        case 'status':
          await handleStatusMessage(prisma, parsed.branchCode, parsed.machineCode, payload, emitRealtime);
          break;
        case 'heartbeat':
          await handleHeartbeatMessage(prisma, parsed.branchCode, parsed.machineCode, payload, emitRealtime);
          break;
        case 'ack':
          await handleAckMessage(prisma, parsed.branchCode, parsed.machineCode, payload, emitRealtime);
          break;
        case 'telemetry':
          await handleTelemetryMessage(prisma, parsed.branchCode, parsed.machineCode, payload);
          break;
        case 'event':
          await handleEventMessage(prisma, parsed.branchCode, parsed.machineCode, payload, emitRealtime);
          break;
      }
    } catch (err) {
      console.error(`[Worker] Error handling MQTT ${topic}:`, err);
    }
  });

  const publishMqtt = async (topic: string, payload: string) => {
    await new Promise<void>((resolve, reject) => {
      mqttClient.publish(topic, payload, { qos: 1 }, (err) => (err ? reject(err) : resolve()));
    });
  };

  // 3. Configure BullMQ if Redis is enabled; otherwise run reliable transactional outbox loop
  if (workerConfig.redisMode === 'redis') {
    redisConnection = new Redis(workerConfig.redisUrl, { maxRetriesPerRequest: null });
    outboxQueue = new Queue('washflow-outbox', { connection: redisConnection });
    bullWorker = new Worker(
      'washflow-outbox',
      async () => {
        await processOutboxBatch(prisma, publishMqtt, emitRealtime);
      },
      { connection: redisConnection }
    );
    await outboxQueue.upsertJobScheduler('outbox-poll', { every: 2000 }, { name: 'poll-outbox' });
    console.log('[Worker] BullMQ + Redis scheduler active');
  } else {
    outboxTimer = setInterval(async () => {
      try {
        await processOutboxBatch(prisma, publishMqtt, emitRealtime);
      } catch (err) {
        console.error('[Worker] Outbox loop error:', err);
      }
    }, 1500);
  }

  // 4. Periodic IoT Watchdogs (offline detection, ACK reconciliation, hold expiry, cycle completion, no-show)
  watchdogTimer = setInterval(async () => {
    try {
      await checkOfflineDevices(prisma, 30, emitRealtime);
      await reconcileTimedOutCommands(prisma, emitRealtime);
      await completeExpiredSessions(prisma, emitRealtime);
      await expireBookingHoldsAndWaitlist(prisma);
      await sweepNoShowBookings(prisma, 10, emitRealtime);
    } catch (err) {
      console.error('[Worker] Watchdog tick error:', err);
    }
  }, 5000);

  // 4b. Abandoned payment reconciliation (every 2 minutes)
  reconTimer = setInterval(async () => {
    try {
      const res = await reconcilePendingPayments(prisma);
      if (res.reconciled > 0 || res.expired > 0) {
        console.log('[Worker] Payment reconciliation:', res);
      }
    } catch (err) {
      console.error('[Worker] Payment reconciliation error:', err);
    }
  }, 120_000);

  // 4c. Daily operational data retention pruning (keeps immutable financial ledgers intact)
  retentionTimer = setInterval(async () => {
    try {
      const res = await pruneOldOperationalData(prisma);
      console.log('[Worker] Daily retention pruning:', res);
    } catch (err) {
      console.error('[Worker] Retention pruning error:', err);
    }
  }, 24 * 60 * 60 * 1000);

  // 5. In embedded dev mode, optionally spawn simulated ESP32 devices for online demo machines
  if (process.env.ENABLE_SIMULATED_DEVICES === 'true') {
    const simMachines = ['MACHINE_01', 'MACHINE_02', 'MACHINE_03'];
    for (let i = 0; i < simMachines.length; i++) {
      const code = simMachines[i];
      const num = `0${i + 1}`;
      const sim = new SimulatedEsp32Device({
        mqttUrl: workerConfig.mqttUrl,
        branchCode: 'DHK-01',
        machineCode: code,
        deviceId: `ESP32_DHK01_M${num}`,
        username: `device_dhk01_m${num}`,
        password: 'dev-sim-secret-change-in-prod',
      });
      await sim.connect();
      simDevices.push(sim);
      console.log(`[Worker] Simulated ESP32 connected for ${code}`);
    }
  }

  let stopped = false;
  const handle: WorkerHandle = {
    stop: async () => {
      if (stopped) return;
      stopped = true;
      if (outboxTimer) clearInterval(outboxTimer);
      if (watchdogTimer) clearInterval(watchdogTimer);
      if (reconTimer) clearInterval(reconTimer);
      if (retentionTimer) clearInterval(retentionTimer);
      await Promise.all(simDevices.map((d) => d.disconnect().catch(() => {})));
      if (bullWorker) await bullWorker.close().catch(() => {});
      if (outboxQueue) await outboxQueue.close().catch(() => {});
      if (redisConnection) await redisConnection.quit().catch(() => {});
      await new Promise<void>((resolve) => mqttClient.end(true, {}, () => resolve()));
      if (embeddedBroker) await embeddedBroker.close().catch(() => {});
      globalForWorker.__washflowWorkerHandle = undefined;
    },
  };

  globalForWorker.__washflowWorkerHandle = handle;
  return handle;
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('src/worker/index.ts') ||
    process.argv[1].endsWith('src\\worker\\index.ts') ||
    process.argv[1].endsWith('src/worker/index.js') ||
    process.argv[1].endsWith('src\\worker\\index.js'));

if (isDirectExecution) {
  let workerHandle: WorkerHandle | null = null;
  const shutdown = async () => {
    await workerHandle?.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  startWorker()
    .then((h) => {
      workerHandle = h;
    })
    .catch((err) => {
      console.error('[Worker] Fatal error:', err);
      process.exit(1);
    });
}
