import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bkashRefundPayment,
  clearBkashTokenCache,
  getBkashBaseUrl,
  getNagadBaseUrl,
  getSslcommerzBaseUrl,
  isSandboxEnabled,
  sslcommerzInitSession,
  sslcommerzValidateOrder,
} from '@/server/payments';
import { formatBdMsisdnNoPlus, sendEmail, sendSms } from '@/server/notifications';
import { emitRealtimeEvent, setSocketServer } from '@/server/realtime';
import { handleAckMessage, handleStatusMessage } from '@/worker/iot-handlers';
import { pruneOldOperationalData } from '@/server/retention';
import type { PrismaClient } from '@/db';
import type { Server as SocketIOServer } from 'socket.io';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearBkashTokenCache();
});

describe('Commercial Readiness — Payments & Sandbox Fail-Closed', () => {
  it('fails closed on sandbox when NODE_ENV=production and flag is unset', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('PAYMENT_SANDBOX_ENABLED', '');
    expect(isSandboxEnabled()).toBe(false);
  });

  it('defaults sandbox enabled in development when flag is unset', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('PAYMENT_SANDBOX_ENABLED', '');
    expect(isSandboxEnabled()).toBe(true);
  });

  it('selects production gateway base URLs when *_ENV=production', () => {
    vi.stubEnv('BKASH_BASE_URL', '');
    vi.stubEnv('NAGAD_BASE_URL', '');
    vi.stubEnv('SSLCOMMERZ_BASE_URL', '');
    vi.stubEnv('BKASH_ENV', 'production');
    vi.stubEnv('NAGAD_ENV', 'production');
    vi.stubEnv('SSLCOMMERZ_ENV', 'production');

    expect(getBkashBaseUrl()).toBe('https://tokenized.pay.bka.sh/v1.2.0-beta/tokenized');
    expect(getNagadBaseUrl()).toBe('https://api.nagad.com.bd/remote-payment-gateway-1.0/api/dfs');
    expect(getSslcommerzBaseUrl()).toBe('https://securepay.sslcommerz.com');
  });

  it('retries bKash refund once on 401 with fresh token grant', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('BKASH_ENV', 'sandbox');
    vi.stubEnv('BKASH_BASE_URL', 'https://tokenized.sandbox.bka.sh/v1.2.0-beta/tokenized');
    vi.stubEnv('BKASH_APP_KEY', 'app-key');
    vi.stubEnv('BKASH_APP_SECRET', 'app-secret');
    vi.stubEnv('BKASH_USERNAME', 'user');
    vi.stubEnv('BKASH_PASSWORD', 'pass');

    const fetchMock = vi
      .fn()
      // 1st grant
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id_token: 'tok-1', statusCode: '0000' }), { status: 200 })
      )
      // 1st refund -> 401 expired
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'expired' }), { status: 401 }))
      // 2nd grant after cache clear
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id_token: 'tok-2', statusCode: '0000' }), { status: 200 })
      )
      // 2nd refund -> Completed
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            statusCode: '0000',
            transactionStatus: 'Completed',
            refundTrxID: 'RFD123',
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const result = await bkashRefundPayment({
      paymentID: 'PAY1',
      trxID: 'TRX1',
      amountBdt: 100,
      reason: 'Fault refund',
    });
    expect(result.refundTrxId).toBe('RFD123');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('initializes and validates SSLCommerz v4 sessions strictly on BDT + VALID', async () => {
    vi.stubEnv('SSLCOMMERZ_STORE_ID', 'store1');
    vi.stubEnv('SSLCOMMERZ_STORE_PASSWORD', 'pass1');
    vi.stubEnv('SSLCOMMERZ_ENV', 'sandbox');
    vi.stubEnv('SSLCOMMERZ_BASE_URL', '');

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'SUCCESS',
            GatewayPageURL: 'https://sandbox.sslcommerz.com/gw/pay',
            sessionkey: 'SESS-1',
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'VALID',
            currency_type: 'BDT',
            currency_amount: '250.00',
            tran_id: 'INV-1',
            bank_tran_id: 'BANK-99',
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'VALID',
            currency_type: 'USD',
            currency_amount: '250.00',
            tran_id: 'INV-1',
            bank_tran_id: 'BANK-100',
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const init = await sslcommerzInitSession({
      tranId: 'INV-1',
      amountBdt: 250,
      customerName: 'Ayesha',
      customerEmail: 'ayesha@example.com',
      customerPhone: '+8801711111111',
      appUrl: 'https://washflowbd.com',
    });
    expect(init.gatewayPageUrl).toContain('sslcommerz.com');

    const okVal = await sslcommerzValidateOrder('VAL-1');
    expect(okVal.ok).toBe(true);
    expect(okVal.amount).toBe(250);

    const wrongCurrency = await sslcommerzValidateOrder('VAL-2');
    expect(wrongCurrency.ok).toBe(false);
  });
});

describe('Commercial Readiness — Notifications', () => {
  it('formats Bangladesh phones without leading +', () => {
    expect(formatBdMsisdnNoPlus('+8801712345678')).toBe('8801712345678');
    expect(formatBdMsisdnNoPlus('01712345678')).toBe('8801712345678');
  });

  it('dispatches SSL Wireless SMS and Resend email via mocked fetch', async () => {
    vi.stubEnv('SMS_PROVIDER', 'sslwireless');
    vi.stubEnv('SMS_API_KEY', 'sms-key');
    vi.stubEnv('SMS_SENDER_ID', 'WashFlowBD');
    vi.stubEnv('EMAIL_PROVIDER', 'resend');
    vi.stubEnv('RESEND_API_KEY', 're-key');

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ status: 'SUCCESS', smsinfo: [{ reference_id: 'REF-1' }] }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'em-123' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const sms = await sendSms({ toPhone: '01712345678', message: 'OTP 654321' });
    expect(sms.ok).toBe(true);
    expect(sms.externalId).toBe('REF-1');

    const email = await sendEmail({
      toEmail: 'u@example.com',
      subject: 'Reset',
      text: 'Reset link',
    });
    expect(email.ok).toBe(true);
    expect(email.externalId).toBe('em-123');
  });
});

describe('Commercial Readiness — Socket.IO Room Isolation, LWT & ACK Safety', () => {
  it('scopes payment:completed strictly to user room and admin room (never global)', () => {
    const emitByRoom = new Map<string, ReturnType<typeof vi.fn>>();
    const mockIo = {
      to: vi.fn((room: string) => {
        if (!emitByRoom.has(room)) emitByRoom.set(room, vi.fn());
        return { emit: emitByRoom.get(room)! };
      }),
      emit: vi.fn(),
    } as unknown as SocketIOServer;

    setSocketServer(mockIo);
    emitRealtimeEvent('payment:completed', { userId: 'user-42', amountBdt: 500 });

    expect(mockIo.emit).not.toHaveBeenCalled();
    expect(emitByRoom.get('user:user-42')).toHaveBeenCalledWith('payment:completed', {
      userId: 'user-42',
      amountBdt: 500,
    });
    expect(emitByRoom.get('admin')).toHaveBeenCalled();
    expect(emitByRoom.has('public:machines')).toBe(false);
  });

  it('marks device offline immediately on MQTT LWT status message', async () => {
    const machineUpdate = vi.fn().mockResolvedValue({});
    const deviceUpdate = vi.fn().mockResolvedValue({});
    const historyCreate = vi.fn().mockResolvedValue({});
    const fakePrisma = {
      machine: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'm1',
          machineCode: 'MACHINE_01',
          branchId: 'b1',
          operationalState: 'AVAILABLE',
          branch: { code: 'DHK-01' },
          device: { id: 'd1' },
        }),
        update: machineUpdate,
      },
      machineDevice: { update: deviceUpdate },
      machineStatusHistory: { create: historyCreate },
      $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaClient;

    const emit = vi.fn();
    await handleStatusMessage(
      fakePrisma,
      'DHK-01',
      'MACHINE_01',
      { online: false, state: 'OFFLINE' },
      emit
    );

    expect(deviceUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { isOnline: false, reportedState: 'OFFLINE' } })
    );
    expect(emit).toHaveBeenCalledWith(
      'machine:update',
      expect.objectContaining({ isOnline: false, operationalState: 'OFFLINE' })
    );
  });

  it('rejects ACK nonce mismatch and preserves terminal command state', async () => {
    const ackCreate = vi.fn().mockResolvedValue({});
    const cmdUpdate = vi.fn().mockResolvedValue({});
    const fakePrisma = {
      deviceCommand: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'c1',
          commandId: 'CMD-1',
          nonce: 'expected-nonce',
          status: 'EXECUTED',
          command: 'STOP',
          machineId: 'm1',
          machine: { machineCode: 'MACHINE_01', branch: { code: 'DHK-01' } },
          session: null,
          booking: null,
        }),
        update: cmdUpdate,
      },
      deviceCommandAcknowledgement: { create: ackCreate },
    } as unknown as PrismaClient;

    await expect(
      handleAckMessage(fakePrisma, 'DHK-01', 'MACHINE_01', {
        commandId: 'CMD-1',
        machineCode: 'MACHINE_01',
        deviceId: 'ESP32_1',
        status: 'REJECTED',
        nonce: 'wrong-nonce',
      })
    ).rejects.toThrow('ACK nonce mismatch');

    // Valid nonce on already-EXECUTED command should log ACK but NOT overwrite terminal state
    await handleAckMessage(fakePrisma, 'DHK-01', 'MACHINE_01', {
      commandId: 'CMD-1',
      machineCode: 'MACHINE_01',
      deviceId: 'ESP32_1',
      status: 'REJECTED',
      nonce: 'expected-nonce',
    });
    expect(cmdUpdate).not.toHaveBeenCalled();
  });

  it('prunes old heartbeats/telemetry using cutoff date while sparing ledger tables', async () => {
    const delHb = vi.fn().mockResolvedValue({ count: 120 });
    const delTel = vi.fn().mockResolvedValue({ count: 80 });
    const delSess = vi.fn().mockResolvedValue({ count: 5 });
    const delTok = vi.fn().mockResolvedValue({ count: 9 });
    const delOutbox = vi.fn().mockResolvedValue({ count: 14 });
    const fakePrisma = {
      deviceHeartbeat: { deleteMany: delHb },
      deviceTelemetry: { deleteMany: delTel },
      userSession: { deleteMany: delSess },
      verificationToken: { deleteMany: delTok },
      outboxEvent: { deleteMany: delOutbox },
    } as unknown as PrismaClient;

    const summary = await pruneOldOperationalData(fakePrisma, 30);
    expect(summary.deletedHeartbeats).toBe(120);
    expect(summary.deletedTelemetry).toBe(80);
    expect(summary.retentionDays).toBe(30);
    expect(delHb.mock.calls[0][0].where.receivedAt.lt).toBeInstanceOf(Date);
  });

  it('clamps START ACK expectedEndAt strictly to booking.slotEnd even on late ACK', async () => {
    const slotEnd = new Date(Date.now() + 10 * 60 * 1000); // only 10 min left in booking slot
    const sessionUpdate = vi.fn().mockResolvedValue({});
    const fakePrisma = {
      deviceCommand: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'c2',
          commandId: 'CMD-START-1',
          nonce: 'n-ok',
          status: 'PUBLISHED',
          command: 'START',
          isManualOverride: false,
          machineId: 'm1',
          bookingId: 'b1',
          sessionId: 's1',
          machine: { machineCode: 'MACHINE_01', operationalState: 'STARTING', branch: { code: 'DHK-01' } },
          session: { id: 's1', durationSeconds: 45 * 60 },
          booking: { id: 'b1', slotEnd },
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      deviceCommandAcknowledgement: { create: vi.fn().mockResolvedValue({}) },
      washingSession: { update: sessionUpdate },
      machine: { update: vi.fn().mockResolvedValue({}) },
      machineStatusHistory: { create: vi.fn().mockResolvedValue({}) },
      $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaClient;

    await handleAckMessage(
      fakePrisma,
      'DHK-01',
      'MACHINE_01',
      {
        commandId: 'CMD-START-1',
        machineCode: 'MACHINE_01',
        deviceId: 'ESP32_1',
        status: 'EXECUTED',
        nonce: 'n-ok',
      },
      vi.fn()
    );

    const updateData = sessionUpdate.mock.calls[0][0].data;
    expect(updateData.expectedEndAt.getTime()).toBeLessThanOrEqual(slotEnd.getTime());
    expect(updateData.durationSeconds).toBeLessThanOrEqual(10 * 60);
  });
});
