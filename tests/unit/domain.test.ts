import { describe, it, expect } from 'vitest';
import {
  normalizeBdPhone,
  isValidBdPhone,
  formatBdt,
  calculateCyclePrice,
  calculateRefundAmount,
  calculateCappedSessionDurationSeconds,
  getBookingStartWindowState,
  parseMqttTopic,
  MQTT_TOPICS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  ROLES,
} from '../../src/lib/shared.js';
import {
  registerSchema,
  initiateTopupSchema,
  mqttHeartbeatPayloadSchema,
  iotCommandSchema,
} from '../../src/lib/validation.js';

describe('Shared Domain Utilities & Validation', () => {
  it('normalizes valid Bangladesh mobile numbers and rejects invalid ones', () => {
    expect(normalizeBdPhone('01712345678')).toBe('+8801712345678');
    expect(normalizeBdPhone('+8801812-345678')).toBe('+8801812345678');
    expect(normalizeBdPhone('8801912345678')).toBe('+8801912345678');
    expect(isValidBdPhone('01212345678')).toBe(false);
    expect(isValidBdPhone('0171234567')).toBe(false);
  });

  it('formats BDT currency accurately', () => {
    expect(formatBdt(160)).toContain('৳');
    expect(formatBdt(160)).toContain('160.00');
  });

  it('calculates cycle prices with percentage, flat, and capped discounts', () => {
    const res1 = calculateCyclePrice({ basePriceBdt: 160, discountPercent: 10, maxDiscountBdt: 30 });
    expect(res1.discountAmountBdt).toBe(16);
    expect(res1.finalPriceBdt).toBe(144);

    const res2 = calculateCyclePrice({ basePriceBdt: 500, discountPercent: 20, maxDiscountBdt: 50 });
    expect(res2.discountAmountBdt).toBe(50);
    expect(res2.finalPriceBdt).toBe(450);

    const res3 = calculateCyclePrice({ basePriceBdt: 100, discountFlatBdt: 250 });
    expect(res3.discountAmountBdt).toBe(100);
    expect(res3.finalPriceBdt).toBe(0);
  });

  it('calculates policy-based refund eligibility accurately', () => {
    const full = calculateRefundAmount({
      paidAmountBdt: 160,
      minutesBeforeStart: 90,
      fullRefundCutoffMinutes: 60,
      partialRefundCutoffMinutes: 15,
      partialRefundPercent: 50,
    });
    expect(full.eligible).toBe(true);
    expect(full.refundAmountBdt).toBe(160);

    const partial = calculateRefundAmount({
      paidAmountBdt: 160,
      minutesBeforeStart: 30,
      fullRefundCutoffMinutes: 60,
      partialRefundCutoffMinutes: 15,
      partialRefundPercent: 50,
    });
    expect(partial.eligible).toBe(true);
    expect(partial.refundAmountBdt).toBe(80);

    const expired = calculateRefundAmount({
      paidAmountBdt: 160,
      minutesBeforeStart: 5,
      fullRefundCutoffMinutes: 60,
      partialRefundCutoffMinutes: 15,
      partialRefundPercent: 50,
    });
    expect(expired.eligible).toBe(false);
    expect(expired.refundAmountBdt).toBe(0);

    const fault = calculateRefundAmount({
      paidAmountBdt: 160,
      minutesBeforeStart: 0,
      fullRefundCutoffMinutes: 60,
      partialRefundCutoffMinutes: 15,
      partialRefundPercent: 50,
      isMachineFaultOrDowntime: true,
    });
    expect(fault.refundAmountBdt).toBe(160);
  });

  it('builds and parses MQTT topics safely', () => {
    const topic = MQTT_TOPICS.command('DHK-01', 'MACHINE_01');
    expect(topic).toBe('laundromat/DHK-01/MACHINE_01/command');
    expect(parseMqttTopic(topic)).toEqual({
      branchCode: 'DHK-01',
      machineCode: 'MACHINE_01',
      channel: 'command',
    });
    expect(parseMqttTopic('invalid/topic')).toBeNull();
    expect(parseMqttTopic('laundromat/DHK-01/MACHINE_01/unknown')).toBeNull();
  });

  it('enforces RBAC role permission boundaries', () => {
    expect(DEFAULT_ROLE_PERMISSIONS[ROLES.CUSTOMER]).toEqual([]);
    expect(DEFAULT_ROLE_PERMISSIONS[ROLES.SUPER_ADMIN]).toContain(PERMISSIONS.STAFF_MANAGE);
    expect(DEFAULT_ROLE_PERMISSIONS[ROLES.OPERATOR]).toContain(PERMISSIONS.MACHINES_COMMAND);
    expect(DEFAULT_ROLE_PERMISSIONS[ROLES.OPERATOR]).not.toContain(PERMISSIONS.STAFF_MANAGE);
    expect(DEFAULT_ROLE_PERMISSIONS[ROLES.ACCOUNTANT]).toContain(PERMISSIONS.PAYMENTS_RECONCILE);
    expect(DEFAULT_ROLE_PERMISSIONS[ROLES.ACCOUNTANT]).not.toContain(PERMISSIONS.MACHINES_COMMAND);
  });

  it('validates Zod payloads for registration, top-up, heartbeat, and IoT commands', () => {
    const reg = registerSchema.parse({
      fullName: 'Nadia Islam',
      phone: '01712345678',
      email: 'nadia@example.com',
      password: 'Password123',
    });
    expect(reg.phone).toBe('+8801712345678');

    expect(() =>
      initiateTopupSchema.parse({ amountBdt: 5, gateway: 'BKASH' })
    ).toThrow();

    const hb = mqttHeartbeatPayloadSchema.parse({
      deviceId: 'ESP32_DHK01_M01',
      machineCode: 'MACHINE_01',
      firmwareVersion: '1.2.0',
      state: 'AVAILABLE',
      relayActive: false,
    });
    expect(hb.relayActive).toBe(false);

    expect(() =>
      iotCommandSchema.parse({ machineId: 'not-a-cuid', command: 'START' })
    ).toThrow();
  });

  it('enforces strict [slotStart, slotEnd] start window boundaries', () => {
    const start = new Date('2026-12-22T09:00:00.000Z');
    const end = new Date('2026-12-22T09:45:00.000Z');

    const before = getBookingStartWindowState(start, end, start.getTime() - 1000);
    expect(before.canStart).toBe(false);
    expect(before.phase).toBe('BEFORE');
    expect(before.label).toContain('Available in');

    const atStart = getBookingStartWindowState(start, end, start.getTime());
    expect(atStart.canStart).toBe(true);
    expect(atStart.phase).toBe('ACTIVE');

    const mid = getBookingStartWindowState(start, end, start.getTime() + 15 * 60_000);
    expect(mid.canStart).toBe(true);
    expect(mid.phase).toBe('ACTIVE');

    const atEnd = getBookingStartWindowState(start, end, end.getTime());
    expect(atEnd.canStart).toBe(true);
    expect(atEnd.phase).toBe('ACTIVE');

    const after = getBookingStartWindowState(start, end, end.getTime() + 1000);
    expect(after.canStart).toBe(false);
    expect(after.phase).toBe('EXPIRED');
    expect(after.label).toBe('Slot window expired');
  });

  it('caps session duration strictly at booking slotEnd to prevent overlap', () => {
    const start = new Date('2026-12-22T09:00:00.000Z');
    const end = new Date('2026-12-22T09:45:00.000Z');
    const fullCycleSec = 45 * 60;

    // On-time start: full 45 minutes allowed, ends right at slotEnd
    const onTime = calculateCappedSessionDurationSeconds(fullCycleSec, end, start.getTime());
    expect(onTime.capped).toBe(false);
    expect(onTime.durationSeconds).toBe(2700);
    expect(onTime.expectedEndAt.getTime()).toBe(end.getTime());

    // Started 20 minutes late: capped to 25 minutes (1500s), ends strictly at slotEnd
    const late = calculateCappedSessionDurationSeconds(
      fullCycleSec,
      end,
      start.getTime() + 20 * 60_000
    );
    expect(late.capped).toBe(true);
    expect(late.durationSeconds).toBe(1500);
    expect(late.expectedEndAt.getTime()).toBe(end.getTime());

    // Past slotEnd: 0 seconds allowed
    const expired = calculateCappedSessionDurationSeconds(
      fullCycleSec,
      end,
      end.getTime() + 60_000
    );
    expect(expired.capped).toBe(true);
    expect(expired.durationSeconds).toBe(0);
    expect(expired.expectedEndAt.getTime()).toBeLessThanOrEqual(end.getTime());
  });
});
