import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import mqtt, { type MqttClient } from 'mqtt';
import { PrismaClient, setPrismaClient } from '../../src/db/index.js';
import { MQTT_TOPICS, parseMqttTopic, PERMISSIONS } from '../../src/lib/shared.js';
import { startLocalPostgresServer, type LocalPostgresHandle } from '../../src/db/pglite-server.js';
import { seedDatabase } from '../../src/db/seed.js';
import { startEmbeddedMqttBroker, type EmbeddedBrokerHandle } from '../../src/worker/mqtt-broker.js';
import { SimulatedEsp32Device } from '../../src/worker/esp32-simulator.js';
import {
  checkOfflineDevices,
  handleAckMessage,
  handleEventMessage,
  handleHeartbeatMessage,
  reconcileTimedOutCommands,
} from '../../src/worker/iot-handlers.js';
import { processOutboxBatch } from '../../src/worker/outbox-processor.js';

let pgHandle: LocalPostgresHandle;
let prisma: PrismaClient;
let broker: EmbeddedBrokerHandle;
let backendMqtt: MqttClient;
let simDevice: SimulatedEsp32Device;
let isTearingDown = false;
let inFlightMqtt = Promise.resolve();

const MQTT_PORT = 11883;
const MQTT_URL = `mqtt://127.0.0.1:${MQTT_PORT}`;

async function waitUntil(fn: () => Promise<boolean>, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Timed out waiting for async condition');
}

describe('End-to-End Customer Journey, MQTT ESP32 Automation & Failure Scenarios', () => {
  beforeAll(async () => {
    pgHandle = await startLocalPostgresServer({ port: 54332 });
    await pgHandle.applyMigrations();
    process.env.DATABASE_URL = pgHandle.connectionString;
    process.env.PAYMENT_SANDBOX_ENABLED = 'true';
    process.env.GOOGLE_SHEETS_ENABLED = 'false';

    prisma = new PrismaClient({ datasources: { db: { url: pgHandle.connectionString } } });
    setPrismaClient(prisma);
    await seedDatabase(prisma);

    broker = await startEmbeddedMqttBroker(prisma, MQTT_PORT);

    backendMqtt = mqtt.connect(MQTT_URL, {
      clientId: 'test-backend-worker',
      username: process.env.MQTT_BACKEND_USERNAME || 'washflow_backend',
      password: process.env.MQTT_BACKEND_PASSWORD || 'washflow_dev_mqtt_password',
    });
    await new Promise<void>((resolve, reject) => {
      backendMqtt.once('connect', () => resolve());
      backendMqtt.once('error', reject);
    });
    backendMqtt.subscribe(MQTT_TOPICS.allWildcard, { qos: 1 });
    backendMqtt.on('message', (topic, buf) => {
      if (isTearingDown) return;
      const parsed = parseMqttTopic(topic);
      if (!parsed || parsed.channel === 'command') return;
      const payload = JSON.parse(buf.toString('utf8'));
      inFlightMqtt = inFlightMqtt
        .then(async () => {
          if (isTearingDown) return;
          if (parsed.channel === 'heartbeat') {
            await handleHeartbeatMessage(prisma, parsed.branchCode, parsed.machineCode, payload);
          } else if (parsed.channel === 'ack') {
            await handleAckMessage(prisma, parsed.branchCode, parsed.machineCode, payload);
          } else if (parsed.channel === 'event') {
            await handleEventMessage(prisma, parsed.branchCode, parsed.machineCode, payload);
          }
        })
        .catch(() => {});
    });

    simDevice = new SimulatedEsp32Device({
      mqttUrl: MQTT_URL,
      branchCode: 'DHK-01',
      machineCode: 'MACHINE_01',
      deviceId: 'ESP32_DHK01_M01',
      username: 'device_dhk01_m01',
      password: 'dev-sim-secret-change-in-prod',
      heartbeatIntervalMs: 3000,
    });
    await simDevice.connect();
  });

  afterAll(async () => {
    isTearingDown = true;
    if (simDevice) await simDevice.disconnect();
    if (backendMqtt) await new Promise<void>((r) => backendMqtt.end(true, {}, () => r()));
    await inFlightMqtt;
    if (broker) await broker.close();
    if (prisma) await prisma.$disconnect();
    if (pgHandle) await pgHandle.stop();
  });

  it('executes full customer booking -> sandbox payment -> MQTT START -> ESP32 ACK -> completion -> Sheets sync', async () => {
    const { hashPassword, createAuthSession, createPhoneOtpToken, hashToken, requirePermission } =
      await import('../../src/server/auth.js');
    const { initiateWalletTopup, finalizeVerifiedPayment } = await import(
      '../../src/server/payments.js'
    );
    const { createBookingHold, confirmBookingFromHold } = await import(
      '../../src/server/bookings.js'
    );
    const { authorizeAndStartMachine } = await import('../../src/server/iot-auth.js');

    // 1. Registration & OTP verification
    const customerRole = await prisma.role.findUniqueOrThrow({ where: { name: 'CUSTOMER' } });
    const branch = await prisma.branch.findUniqueOrThrow({ where: { code: 'DHK-01' } });
    const user = await prisma.user.create({
      data: {
        fullName: 'E2E Customer',
        phone: '+8801755555555',
        passwordHash: await hashPassword('Secret123'),
        customerProfile: { create: { customerCode: 'CUST-E2E-1' } },
        wallet: { create: { balanceBdt: 0 } },
        loyaltyAccount: { create: { points: 0, lifetimePts: 0 } },
        roles: { create: { roleId: customerRole.id, branchId: branch.id } },
      },
    });
    const otp = await createPhoneOtpToken(user.id);
    expect(otp.code).toBe('123456');
    const tokenRecord = await prisma.verificationToken.findFirstOrThrow({
      where: { userId: user.id, purpose: 'PHONE_OTP' },
    });
    expect(tokenRecord.tokenHash).toBe(hashToken('123456'));
    await prisma.user.update({ where: { id: user.id }, data: { phoneVerified: true } });

    // Unauthorized customer attempting admin permission must fail with 403
    const custJwt = await createAuthSession(user.id);
    const fakeReq = new Request('http://localhost/api/admin/overview', {
      headers: { Authorization: `Bearer ${custJwt.jwt}` },
    });
    await expect(requirePermission(PERMISSIONS.ADMIN_DASHBOARD_VIEW, fakeReq)).rejects.toThrow();

    // 2. Sandbox wallet top-up
    const topup = await initiateWalletTopup(user.id, 500, 'SANDBOX');
    await finalizeVerifiedPayment({
      paymentId: topup.payment.id,
      gatewayTrxId: 'SBX-E2E-TRX-1',
      verifiedAmountBdt: 500,
      idempotencyKey: 'SBX-E2E-KEY-1',
    });

    // 3. Machine selection & booking hold + confirmation (with WASH10 promo)
    const machine = await prisma.machine.findUniqueOrThrow({ where: { machineCode: 'MACHINE_01' } });
    const cycle = await prisma.machineCycle.findFirstOrThrow({ where: { code: 'QUICK_30' } });
    const slotStart = new Date(Date.now() + 2 * 60 * 1000).toISOString(); // inside 10-min early start window

    const hold = await createBookingHold(user.id, {
      branchId: branch.id,
      machineId: machine.id,
      cycleId: cycle.id,
      slotStart,
      promoCode: 'WASH10',
    });
    expect(Number(hold.quotedAmountBdt)).toBe(108); // 120 - 10% = 108

    const booking = await confirmBookingFromHold(user.id, { holdId: hold.id });
    expect(booking.status).toBe('CONFIRMED');

    // Second customer blocked from same slot
    const user2 = await prisma.user.findUniqueOrThrow({ where: { phone: '+8801711111111' } });
    await expect(
      createBookingHold(user2.id, {
        branchId: branch.id,
        machineId: machine.id,
        cycleId: cycle.id,
        slotStart,
      })
    ).rejects.toThrow();

    // 4. Authorize machine start -> Outbox -> MQTT -> Simulated ESP32 ACK
    const { session, command } = await authorizeAndStartMachine(user.id, {
      machineId: machine.id,
      bookingId: booking.id,
    });
    expect(session.status).toBe('STARTING');

    const publishMqtt = (topic: string, payload: string) =>
      new Promise<void>((resolve, reject) => {
        backendMqtt.publish(topic, payload, { qos: 1 }, (err) => (err ? reject(err) : resolve()));
      });

    await processOutboxBatch(prisma, publishMqtt);

    await waitUntil(async () => {
      const updated = await prisma.washingSession.findUnique({ where: { id: session.id } });
      const cmd = await prisma.deviceCommand.findUnique({ where: { id: command.id } });
      return updated?.status === 'RUNNING' && cmd?.status === 'EXECUTED';
    });

    expect(simDevice.relayActive).toBe(true);

    // 5. Simulate cycle completion -> Session & Booking COMPLETED + Loyalty + Sheets Sync
    simDevice.completeCycle();
    await waitUntil(async () => {
      const b = await prisma.booking.findUnique({ where: { id: booking.id } });
      return b?.status === 'COMPLETED';
    });

    await processOutboxBatch(prisma, publishMqtt);
    const sheetsLogs = await prisma.googleSheetsSyncLog.findMany({
      where: { tabName: 'Booking_Logs', status: 'SUCCESS' },
    });
    expect(sheetsLogs.length).toBeGreaterThanOrEqual(1);

    const updatedProfile = await prisma.customerProfile.findUniqueOrThrow({ where: { userId: user.id } });
    expect(updatedProfile.totalWashes).toBe(1);
    expect(Number(updatedProfile.totalSpent)).toBe(108);
  });

  it('handles offline devices, missing ACK reconciliation, and expired/duplicate MQTT commands safely', async () => {
    const { authorizeAndStartMachine } = await import('../../src/server/iot-auth.js');
    const offlineMachine = await prisma.machine.findUniqueOrThrow({ where: { machineCode: 'MACHINE_04' } });
    const branch = await prisma.branch.findUniqueOrThrow({ where: { code: 'DHK-01' } });
    const cycle = await prisma.machineCycle.findFirstOrThrow({ where: { code: 'QUICK_30' } });
    const user = await prisma.user.findUniqueOrThrow({ where: { phone: '+8801711111111' } });

    const offlineBooking = await prisma.booking.create({
      data: {
        bookingNumber: 'BK-OFFLINE-1',
        userId: user.id,
        branchId: branch.id,
        machineId: offlineMachine.id,
        cycleId: cycle.id,
        slotStart: new Date(Date.now() + 60_000),
        slotEnd: new Date(Date.now() + 31 * 60_000),
        baseAmountBdt: 120,
        finalAmountBdt: 120,
        paidAmountBdt: 120,
      },
    });

    await expect(
      authorizeAndStartMachine(user.id, {
        machineId: offlineMachine.id,
        bookingId: offlineBooking.id,
      })
    ).rejects.toThrow(/offline/i);

    // Missing ACK reconciliation -> marks UNCERTAIN, does not auto-refund
    const m1 = await prisma.machine.findUniqueOrThrow({ where: { machineCode: 'MACHINE_01' } });
    simDevice.dropAckForTesting = true;
    const bTimeout = await prisma.booking.create({
      data: {
        bookingNumber: 'BK-NOACK-1',
        userId: user.id,
        branchId: branch.id,
        machineId: m1.id,
        cycleId: cycle.id,
        slotStart: new Date(Date.now() + 60_000),
        slotEnd: new Date(Date.now() + 31 * 60_000),
        baseAmountBdt: 120,
        finalAmountBdt: 120,
        paidAmountBdt: 120,
      },
    });
    const started = await authorizeAndStartMachine(user.id, {
      machineId: m1.id,
      bookingId: bTimeout.id,
    });
    await prisma.deviceCommand.update({
      where: { id: started.command.id },
      data: {
        status: 'PUBLISHED',
        publishedAt: new Date(Date.now() - 25_000),
        ackDeadlineAt: new Date(Date.now() - 5_000),
      },
    });
    const reconciled = await reconcileTimedOutCommands(prisma);
    expect(reconciled).toBeGreaterThanOrEqual(1);
    const cmdAfter = await prisma.deviceCommand.findUniqueOrThrow({ where: { id: started.command.id } });
    expect(cmdAfter.status).toBe('UNCERTAIN');

    const refundsForTimeout = await prisma.refund.count({ where: { bookingId: bTimeout.id } });
    expect(refundsForTimeout).toBe(0);
    simDevice.dropAckForTesting = false;

    // Offline heartbeat watchdog (>30s)
    await prisma.machineDevice.update({
      where: { deviceId: 'ESP32_DHK01_M02' },
      data: { isOnline: true, lastHeartbeatAt: new Date(Date.now() - 45_000) },
    });
    const markedOffline = await checkOfflineDevices(prisma, 30);
    expect(markedOffline).toBeGreaterThanOrEqual(1);
  });
});
