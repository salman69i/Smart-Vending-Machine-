import { CURRENCY_SYMBOL, DEFAULT_TIMEZONE } from './constants.js';

/**
 * Normalize Bangladesh mobile numbers into canonical E.164 format (+8801XXXXXXXXX).
 * Accepts: 01712345678, +8801712345678, 8801712345678, 01712-345678
 */
export function normalizeBdPhone(raw: string): string | null {
  const cleaned = raw.replace(/[\s\-()]/g, '');
  let local11 = '';

  if (/^\+8801[3-9]\d{8}$/.test(cleaned)) {
    local11 = cleaned.slice(3);
  } else if (/^8801[3-9]\d{8}$/.test(cleaned)) {
    local11 = cleaned.slice(2);
  } else if (/^01[3-9]\d{8}$/.test(cleaned)) {
    local11 = cleaned;
  } else {
    return null;
  }

  return `+88${local11}`;
}

export function isValidBdPhone(raw: string): boolean {
  return normalizeBdPhone(raw) !== null;
}

/**
 * Format numeric/string amount in BDT (e.g. ৳150.00 or ৳150)
 */
export function formatBdt(amount: number | string, decimals = 2): string {
  const num = typeof amount === 'string' ? Number(amount) : amount;
  if (!Number.isFinite(num)) return `${CURRENCY_SYMBOL}0.00`;
  return `${CURRENCY_SYMBOL}${num.toLocaleString('en-BD', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

/**
 * Format timestamp in Asia/Dhaka timezone.
 */
export function formatDhakaDateTime(
  input: Date | string | number,
  locale: 'en' | 'bn' = 'en'
): string {
  const date = input instanceof Date ? input : new Date(input);
  return new Intl.DateTimeFormat(locale === 'bn' ? 'bn-BD' : 'en-BD', {
    timeZone: DEFAULT_TIMEZONE,
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function formatDhakaDate(input: Date | string | number): string {
  const date = input instanceof Date ? input : new Date(input);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DEFAULT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  return parts; // YYYY-MM-DD
}

/**
 * Format YYYYMMDDHHmmss in Asia/Dhaka for Nagad APIs.
 */
export function formatNagadDateTime(date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: DEFAULT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${map.year}${map.month}${map.day}${hour}${map.minute}${map.second}`;
}

/**
 * Pure price calculation supporting base cycle price, promo discount, and wallet check.
 */
export interface PriceCalculationInput {
  basePriceBdt: number;
  discountPercent?: number;
  discountFlatBdt?: number;
  maxDiscountBdt?: number;
}

export interface PriceCalculationResult {
  basePriceBdt: number;
  discountAmountBdt: number;
  finalPriceBdt: number;
}

export function calculateCyclePrice(input: PriceCalculationInput): PriceCalculationResult {
  const base = Math.max(0, roundMoney(input.basePriceBdt));
  let discount = 0;

  if (input.discountPercent && input.discountPercent > 0) {
    discount += roundMoney((base * Math.min(100, input.discountPercent)) / 100);
  }
  if (input.discountFlatBdt && input.discountFlatBdt > 0) {
    discount += roundMoney(input.discountFlatBdt);
  }
  if (input.maxDiscountBdt !== undefined && input.maxDiscountBdt >= 0) {
    discount = Math.min(discount, roundMoney(input.maxDiscountBdt));
  }
  discount = Math.min(discount, base);
  const finalPriceBdt = roundMoney(base - discount);
  return {
    basePriceBdt: base,
    discountAmountBdt: discount,
    finalPriceBdt,
  };
}

export function roundMoney(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export type BookingStartWindowPhase = 'BEFORE' | 'ACTIVE' | 'EXPIRED';

export interface BookingStartWindowState {
  canStart: boolean;
  phase: BookingStartWindowPhase;
  label: string;
  secondsUntilStart: number;
  secondsRemaining: number;
}

function formatCompactDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  return `${seconds}s`;
}

/**
 * Strict start authorization window: ONLY usable when slotStart <= now <= slotEnd.
 */
export function getBookingStartWindowState(
  slotStart: Date | string | number,
  slotEnd: Date | string | number,
  nowMs = Date.now()
): BookingStartWindowState {
  const startMs = slotStart instanceof Date ? slotStart.getTime() : new Date(slotStart).getTime();
  const endMs = slotEnd instanceof Date ? slotEnd.getTime() : new Date(slotEnd).getTime();

  if (nowMs < startMs) {
    const secondsUntilStart = Math.ceil((startMs - nowMs) / 1000);
    return {
      canStart: false,
      phase: 'BEFORE',
      label: `Available in ${formatCompactDuration(secondsUntilStart)}`,
      secondsUntilStart,
      secondsRemaining: Math.ceil((endMs - startMs) / 1000),
    };
  }

  if (nowMs > endMs) {
    return {
      canStart: false,
      phase: 'EXPIRED',
      label: 'Slot window expired',
      secondsUntilStart: 0,
      secondsRemaining: 0,
    };
  }

  const secondsRemaining = Math.max(0, Math.ceil((endMs - nowMs) / 1000));
  return {
    canStart: true,
    phase: 'ACTIVE',
    label: `Window open (${formatCompactDuration(secondsRemaining)} left)`,
    secondsUntilStart: 0,
    secondsRemaining,
  };
}

/**
 * Clamps wash cycle duration so the session and ESP32 timer NEVER run past booking.slotEnd
 * and overlap the next customer's booking slot.
 */
export function calculateCappedSessionDurationSeconds(
  fullCycleSeconds: number,
  slotEnd: Date | string | number,
  nowMs = Date.now()
): { durationSeconds: number; expectedEndAt: Date; capped: boolean } {
  const endMs = slotEnd instanceof Date ? slotEnd.getTime() : new Date(slotEnd).getTime();
  const remainingSeconds = Math.max(0, Math.floor((endMs - nowMs) / 1000));
  const safeFullSeconds = Math.max(0, Math.floor(fullCycleSeconds));
  const durationSeconds = Math.min(safeFullSeconds, remainingSeconds);
  const capped = durationSeconds < safeFullSeconds;
  const expectedEndAt = new Date(Math.min(nowMs + durationSeconds * 1000, endMs));
  return { durationSeconds, expectedEndAt, capped };
}

/**
 * Pure refund calculator based on cancellation policy and minutes before slot start.
 */
export interface RefundPolicyInput {
  paidAmountBdt: number;
  minutesBeforeStart: number;
  fullRefundCutoffMinutes: number;
  partialRefundCutoffMinutes: number;
  partialRefundPercent: number;
  isMachineFaultOrDowntime?: boolean;
}

export interface RefundCalculationResult {
  eligible: boolean;
  refundPercent: number;
  refundAmountBdt: number;
  reason: string;
}

export function calculateRefundAmount(input: RefundPolicyInput): RefundCalculationResult {
  const paid = Math.max(0, roundMoney(input.paidAmountBdt));
  if (paid === 0) {
    return { eligible: false, refundPercent: 0, refundAmountBdt: 0, reason: 'No paid amount to refund' };
  }
  if (input.isMachineFaultOrDowntime) {
    return {
      eligible: true,
      refundPercent: 100,
      refundAmountBdt: paid,
      reason: 'Full refund due to verified machine fault or operational downtime',
    };
  }
  if (input.minutesBeforeStart >= input.fullRefundCutoffMinutes) {
    return {
      eligible: true,
      refundPercent: 100,
      refundAmountBdt: paid,
      reason: `Cancelled >= ${input.fullRefundCutoffMinutes} minutes before start`,
    };
  }
  if (input.minutesBeforeStart >= input.partialRefundCutoffMinutes) {
    const pct = Math.max(0, Math.min(100, input.partialRefundPercent));
    return {
      eligible: pct > 0,
      refundPercent: pct,
      refundAmountBdt: roundMoney((paid * pct) / 100),
      reason: `Cancelled between ${input.partialRefundCutoffMinutes} and ${input.fullRefundCutoffMinutes} minutes before start`,
    };
  }
  return {
    eligible: false,
    refundPercent: 0,
    refundAmountBdt: 0,
    reason: `Cancellation window (< ${input.partialRefundCutoffMinutes} minutes) expired`,
  };
}

export interface ApiSuccess<T> {
  ok: true;
  data: T;
  meta?: Record<string, unknown>;
}

export interface ApiError {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export type ApiResponse<T> = ApiSuccess<T> | ApiError;
