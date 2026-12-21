import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { PrismaClient, setPrismaClient } from '../../src/db/index.js';
import { startLocalPostgresServer, type LocalPostgresHandle } from '../../src/db/pglite-server.js';
import { seedDatabase } from '../../src/db/seed.js';

let pgHandle: LocalPostgresHandle;
let prisma: PrismaClient;

describe('Database Integration: Bookings, Wallet, Payment Sandbox, Ledger & Outbox', () => {
  beforeAll(async () => {
    pgHandle = await startLocalPostgresServer({ port: 54331 }); // ephemeral in-memory PGlite
    await pgHandle.applyMigrations();
    process.env.DATABASE_URL = pgHandle.connectionString;
    process.env.PAYMENT_SANDBOX_ENABLED = 'true';

    prisma = new PrismaClient({ datasources: { db: { url: pgHandle.connectionString } } });
    setPrismaClient(prisma);
    await seedDatabase(prisma);
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
    if (pgHandle) await pgHandle.stop();
  });

  it('prevents concurrent booking hold conflicts on the same machine and slot', async () => {
    const { createBookingHold } = await import('../../src/server/bookings.js');
    const branch = await prisma.branch.findFirstOrThrow({ where: { code: 'DHK-01' } });
    const machine = await prisma.machine.findUniqueOrThrow({ where: { machineCode: 'MACHINE_01' } });
    const cycle = await prisma.machineCycle.findFirstOrThrow({ where: { code: 'QUICK_30' } });
    const customer1 = await prisma.user.findUniqueOrThrow({ where: { phone: '+8801711111111' } });
    const customer2 = await prisma.user.create({
      data: {
        fullName: 'Concurrent Test Customer',
        phone: '+8801722222222',
        passwordHash: 'hash',
        wallet: { create: { balanceBdt: 1000 } },
      },
    });

    const futureSlot = new Date(Date.now() + 2 * 3600 * 1000).toISOString();

    const results = await Promise.allSettled([
      createBookingHold(customer1.id, {
        branchId: branch.id,
        machineId: machine.id,
        cycleId: cycle.id,
        slotStart: futureSlot,
      }),
      createBookingHold(customer2.id, {
        branchId: branch.id,
        machineId: machine.id,
        cycleId: cycle.id,
        slotStart: futureSlot,
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
  });

  it('enforces idempotent duplicate payment callbacks and balanced double-entry ledger', async () => {
    const { initiateWalletTopup, finalizeVerifiedPayment, failPayment } = await import(
      '../../src/server/payments.js'
    );
    const customer = await prisma.user.findUniqueOrThrow({ where: { phone: '+8801711111111' } });
    const beforeWallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: customer.id } });
    const initialBal = Number(beforeWallet.balanceBdt);

    // 1. Successful topup + duplicate callback replay
    const init = await initiateWalletTopup(customer.id, 300, 'SANDBOX');
    const trxId = `SBX-TRX-${crypto.randomBytes(4).toString('hex')}`;
    const first = await finalizeVerifiedPayment({
      paymentId: init.payment.id,
      gatewayTrxId: trxId,
      verifiedAmountBdt: 300,
      idempotencyKey: `IDEM-${init.payment.id}`,
    });
    const second = await finalizeVerifiedPayment({
      paymentId: init.payment.id,
      gatewayTrxId: trxId,
      verifiedAmountBdt: 300,
      idempotencyKey: `IDEM-${init.payment.id}`,
    });

    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);

    const afterWallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: customer.id } });
    expect(Number(afterWallet.balanceBdt)).toBe(initialBal + 300);

    // 2. Failed payment must NOT credit wallet
    const initFail = await initiateWalletTopup(customer.id, 200, 'SANDBOX');
    await failPayment(initFail.payment.id, 'Simulated failure');
    const afterFailWallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: customer.id } });
    expect(Number(afterFailWallet.balanceBdt)).toBe(initialBal + 300);

    // 3. Verify every LedgerEntry group balances DEBIT == CREDIT
    const entries = await prisma.ledgerEntry.findMany();
    const groups = new Map<string, { debit: number; credit: number }>();
    for (const e of entries) {
      const g = groups.get(e.entryGroupId) ?? { debit: 0, credit: 0 };
      if (e.direction === 'DEBIT') g.debit += Number(e.amountBdt);
      else g.credit += Number(e.amountBdt);
      groups.set(e.entryGroupId, g);
    }
    for (const [, sums] of groups) {
      expect(Math.abs(sums.debit - sums.credit)).toBeLessThan(0.001);
    }
  });

  it('prevents wallet overdraft under concurrent booking debits and handles expired holds', async () => {
    const { debitWalletForBookingTx } = await import('../../src/server/wallet.js');
    const { expireBookingHoldsAndWaitlist } = await import('../../src/worker/iot-handlers.js');

    const user = await prisma.user.create({
      data: {
        fullName: 'Low Balance User',
        phone: '+8801733333333',
        passwordHash: 'hash',
        wallet: { create: { balanceBdt: 150 } },
      },
    });
    const branch = await prisma.branch.findFirstOrThrow({ where: { code: 'DHK-01' } });
    const machine2 = await prisma.machine.findUniqueOrThrow({ where: { machineCode: 'MACHINE_02' } });
    const cycle = await prisma.machineCycle.findFirstOrThrow({ where: { code: 'QUICK_30' } });

    const b1 = await prisma.booking.create({
      data: {
        bookingNumber: 'BK-RACE-1',
        userId: user.id,
        branchId: branch.id,
        machineId: machine2.id,
        cycleId: cycle.id,
        slotStart: new Date(Date.now() + 5 * 3600 * 1000),
        slotEnd: new Date(Date.now() + 5.5 * 3600 * 1000),
        baseAmountBdt: 120,
        finalAmountBdt: 120,
        paidAmountBdt: 120,
      },
    });
    const b2 = await prisma.booking.create({
      data: {
        bookingNumber: 'BK-RACE-2',
        userId: user.id,
        branchId: branch.id,
        machineId: machine2.id,
        cycleId: cycle.id,
        slotStart: new Date(Date.now() + 6 * 3600 * 1000),
        slotEnd: new Date(Date.now() + 6.5 * 3600 * 1000),
        baseAmountBdt: 120,
        finalAmountBdt: 120,
        paidAmountBdt: 120,
      },
    });

    const attempts = await Promise.allSettled([
      prisma.$transaction((tx) =>
        debitWalletForBookingTx(tx, {
          userId: user.id,
          amountBdt: 120,
          bookingId: b1.id,
          bookingNumber: b1.bookingNumber,
        })
      ),
      prisma.$transaction((tx) =>
        debitWalletForBookingTx(tx, {
          userId: user.id,
          amountBdt: 120,
          bookingId: b2.id,
          bookingNumber: b2.bookingNumber,
        })
      ),
    ]);

    expect(attempts.filter((a) => a.status === 'fulfilled').length).toBe(1);
    expect(attempts.filter((a) => a.status === 'rejected').length).toBe(1);

    const w = await prisma.wallet.findUniqueOrThrow({ where: { userId: user.id } });
    expect(Number(w.balanceBdt)).toBe(30);

    // Expired hold cleanup
    await prisma.bookingHold.create({
      data: {
        userId: user.id,
        branchId: branch.id,
        machineId: machine2.id,
        cycleId: cycle.id,
        slotStart: new Date(Date.now() + 8 * 3600 * 1000),
        slotEnd: new Date(Date.now() + 8.5 * 3600 * 1000),
        quotedAmountBdt: 120,
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() - 5000),
      },
    });
    const expiredCount = await expireBookingHoldsAndWaitlist(prisma);
    expect(expiredCount).toBeGreaterThanOrEqual(1);
  });
});
