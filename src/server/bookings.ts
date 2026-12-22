import crypto from 'node:crypto';
import { prisma, BookingStatus, type PrismaTransactionClient } from '@/db';
import {
  BOOKING_HOLD_DEFAULT_SEC,
  calculateCyclePrice,
  calculateRefundAmount,
  roundMoney,
} from '@/lib/shared';
import { creditWalletTx, debitWalletForBookingTx } from './wallet.js';

export interface BranchPolicy {
  holdDurationSeconds: number;
  fullRefundCutoffMinutes: number;
  partialRefundCutoffMinutes: number;
  partialRefundPercent: number;
  noShowGraceMinutes: number;
  maxActiveBookingsPerUser: number;
  waitlistOfferExpiryMinutes: number;
  ackTimeoutSeconds: number;
  offlineThresholdSeconds: number;
}

const DEFAULT_POLICY: BranchPolicy = {
  holdDurationSeconds: BOOKING_HOLD_DEFAULT_SEC,
  fullRefundCutoffMinutes: 60,
  partialRefundCutoffMinutes: 15,
  partialRefundPercent: 50,
  noShowGraceMinutes: 10,
  maxActiveBookingsPerUser: 3,
  waitlistOfferExpiryMinutes: 10,
  ackTimeoutSeconds: 20,
  offlineThresholdSeconds: 30,
};

export async function getBranchBookingPolicy(
  branchId: string,
  db: PrismaTransactionClient = prisma
): Promise<BranchPolicy> {
  const setting = await db.systemSetting.findUnique({
    where: { branchId_key: { branchId, key: 'BOOKING_POLICY' } },
  });
  if (!setting || typeof setting.valueJson !== 'object' || !setting.valueJson) {
    return DEFAULT_POLICY;
  }
  return { ...DEFAULT_POLICY, ...(setting.valueJson as Partial<BranchPolicy>) };
}

export async function getMachineTimeSlots(machineId: string, dateYmd: string, durationMinutes = 45) {
  const machine = await prisma.machine.findUnique({
    where: { id: machineId },
    include: { branch: true, device: true },
  });
  if (!machine) {
    throw Object.assign(new Error('Machine not found'), { status: 404, code: 'NOT_FOUND' });
  }

  // Generate slots in Asia/Dhaka (+06:00)
  const dayStart = new Date(`${dateYmd}T${String(machine.branch.openHour).padStart(2, '0')}:00:00+06:00`);
  const dayEnd = new Date(`${dateYmd}T${String(machine.branch.closeHour).padStart(2, '0')}:00:00+06:00`);
  const now = new Date();

  const [bookings, activeHolds] = await Promise.all([
    prisma.booking.findMany({
      where: {
        machineId,
        status: { in: ['HELD', 'CONFIRMED', 'ACTIVE'] },
        slotEnd: { gt: dayStart },
        slotStart: { lt: dayEnd },
      },
    }),
    prisma.bookingHold.findMany({
      where: {
        machineId,
        status: 'ACTIVE',
        expiresAt: { gt: now },
        slotEnd: { gt: dayStart },
        slotStart: { lt: dayEnd },
      },
    }),
  ]);

  const slots = [];
  const stepMs = 30 * 60 * 1000;
  const durMs = durationMinutes * 60 * 1000;

  for (let t = dayStart.getTime(); t + durMs <= dayEnd.getTime(); t += stepMs) {
    const start = new Date(t);
    const end = new Date(t + durMs);

    const hasBookingConflict = bookings.some((b) => b.slotStart < end && b.slotEnd > start);
    const hasHoldConflict = activeHolds.some((h) => h.slotStart < end && h.slotEnd > start);
    const isPast = end.getTime() <= now.getTime();
    const machineBlocked =
      !machine.isEnabled ||
      machine.operationalState === 'OUT_OF_SERVICE' ||
      machine.operationalState === 'MAINTENANCE_REQUIRED';

    let availability: 'AVAILABLE' | 'BOOKED' | 'HELD' | 'PAST' | 'UNAVAILABLE' = 'AVAILABLE';
    if (isPast) availability = 'PAST';
    else if (machineBlocked) availability = 'UNAVAILABLE';
    else if (hasBookingConflict) availability = 'BOOKED';
    else if (hasHoldConflict) availability = 'HELD';

    slots.push({
      slotStart: start.toISOString(),
      slotEnd: end.toISOString(),
      availability,
    });
  }

  return {
    machine,
    slots,
  };
}

export async function createBookingHold(
  userId: string,
  input: {
    branchId: string;
    machineId: string;
    cycleId: string;
    slotStart: string;
    promoCode?: string;
  }
) {
  const policy = await getBranchBookingPolicy(input.branchId);
  const slotStartDate = new Date(input.slotStart);
  if (Number.isNaN(slotStartDate.getTime())) {
    throw Object.assign(new Error('Invalid slot start date'), { status: 400, code: 'INVALID_DATE' });
  }

  return prisma.$transaction(async (tx) => {
    const now = new Date();
    // Clean expired holds on this machine first
    await tx.bookingHold.updateMany({
      where: { machineId: input.machineId, status: 'ACTIVE', expiresAt: { lt: now } },
      data: { status: 'EXPIRED' },
    });

    const machine = await tx.machine.findUnique({
      where: { id: input.machineId },
      include: { device: true },
    });
    if (!machine || machine.branchId !== input.branchId) {
      throw Object.assign(new Error('Machine not found in branch'), { status: 404, code: 'NOT_FOUND' });
    }
    if (
      !machine.isEnabled ||
      machine.operationalState === 'OUT_OF_SERVICE' ||
      machine.operationalState === 'MAINTENANCE_REQUIRED'
    ) {
      throw Object.assign(new Error('Machine is currently out of service or under maintenance'), {
        status: 409,
        code: 'MACHINE_UNAVAILABLE',
      });
    }

    const cycle = await tx.machineCycle.findUnique({
      where: { id: input.cycleId },
      include: { compatibilities: true },
    });
    if (!cycle || !cycle.isActive || cycle.branchId !== input.branchId) {
      throw Object.assign(new Error('Selected washing cycle is unavailable'), {
        status: 400,
        code: 'CYCLE_UNAVAILABLE',
      });
    }
    if (
      cycle.compatibilities.length > 0 &&
      !cycle.compatibilities.some((c) => c.machineId === machine.id)
    ) {
      throw Object.assign(new Error('Cycle is not compatible with selected machine'), {
        status: 400,
        code: 'CYCLE_INCOMPATIBLE',
      });
    }

    const slotEndDate = new Date(slotStartDate.getTime() + cycle.durationMinutes * 60 * 1000);
    if (slotEndDate <= now) {
      throw Object.assign(new Error('Cannot book a time slot in the past'), {
        status: 400,
        code: 'PAST_SLOT',
      });
    }

    const activeUserBookings = await tx.booking.count({
      where: { userId, status: { in: ['CONFIRMED', 'ACTIVE', 'HELD'] } },
    });
    if (activeUserBookings >= policy.maxActiveBookingsPerUser) {
      throw Object.assign(
        new Error(`Maximum active bookings (${policy.maxActiveBookingsPerUser}) reached`),
        { status: 409, code: 'MAX_BOOKINGS_EXCEEDED' }
      );
    }

    // Acquire per-machine transaction advisory lock (works on both PostgreSQL 16 and PGlite)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${machine.id}))`;

    // Conflict check inside DB transaction
    const conflictingBooking = await tx.booking.findFirst({
      where: {
        machineId: machine.id,
        status: { in: ['HELD', 'CONFIRMED', 'ACTIVE'] },
        slotStart: { lt: slotEndDate },
        slotEnd: { gt: slotStartDate },
      },
    });
    if (conflictingBooking) {
      throw Object.assign(new Error('Selected time slot is already booked'), {
        status: 409,
        code: 'SLOT_CONFLICT',
      });
    }

    const conflictingHold = await tx.bookingHold.findFirst({
      where: {
        machineId: machine.id,
        status: 'ACTIVE',
        expiresAt: { gt: now },
        slotStart: { lt: slotEndDate },
        slotEnd: { gt: slotStartDate },
      },
    });
    if (conflictingHold) {
      throw Object.assign(new Error('Selected time slot is temporarily held by another customer'), {
        status: 409,
        code: 'SLOT_HELD',
      });
    }

    let discountPercent = 0;
    let discountFlatBdt = 0;
    let maxDiscountBdt: number | undefined;
    let appliedPromo: string | undefined;

    if (input.promoCode && input.promoCode.trim()) {
      const normalizedCode = input.promoCode.trim().toUpperCase();
      const coupon = await tx.coupon.findUnique({
        where: { code: normalizedCode },
        include: { promotion: true },
      });
      if (
        !coupon ||
        !coupon.isActive ||
        !coupon.promotion.isActive ||
        coupon.promotion.startsAt > now ||
        coupon.promotion.endsAt < now ||
        (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit)
      ) {
        throw Object.assign(
          new Error(`Promo code "${normalizedCode}" is invalid, expired, or reached its usage limit`),
          { status: 400, code: 'INVALID_PROMO_CODE' }
        );
      }
      discountPercent = Number(coupon.promotion.discountPercent ?? 0);
      discountFlatBdt = Number(coupon.promotion.discountFlatBdt ?? 0);
      maxDiscountBdt = coupon.promotion.maxDiscountBdt
        ? Number(coupon.promotion.maxDiscountBdt)
        : undefined;
      appliedPromo = coupon.code;
    }

    const price = calculateCyclePrice({
      basePriceBdt: Number(cycle.priceBdt),
      discountPercent,
      discountFlatBdt,
      maxDiscountBdt,
    });

    const expiresAt = new Date(now.getTime() + policy.holdDurationSeconds * 1000);
    const hold = await tx.bookingHold.create({
      data: {
        userId,
        branchId: input.branchId,
        machineId: machine.id,
        cycleId: cycle.id,
        slotStart: slotStartDate,
        slotEnd: slotEndDate,
        quotedAmountBdt: price.finalPriceBdt,
        discountBdt: price.discountAmountBdt,
        promoCode: appliedPromo ?? null,
        status: 'ACTIVE',
        expiresAt,
      },
    });

    if (machine.operationalState === 'AVAILABLE') {
      await tx.machine.update({
        where: { id: machine.id },
        data: { operationalState: 'TEMPORARILY_RESERVED' },
      });
    }

    return hold;
  });
}

export async function confirmBookingFromHold(
  userId: string,
  input: { holdId: string; useLoyaltyPoints?: boolean }
) {
  return prisma.$transaction(async (tx) => {
    const now = new Date();
    const hold = await tx.bookingHold.findUnique({
      where: { id: input.holdId },
      include: { machine: true, cycle: true },
    });

    if (!hold || hold.userId !== userId) {
      throw Object.assign(new Error('Booking hold not found'), { status: 404, code: 'HOLD_NOT_FOUND' });
    }
    if (hold.status !== 'ACTIVE') {
      throw Object.assign(new Error(`Booking hold is ${hold.status}`), {
        status: 409,
        code: 'HOLD_INVALID',
      });
    }
    if (hold.expiresAt <= now) {
      await tx.bookingHold.update({ where: { id: hold.id }, data: { status: 'EXPIRED' } });
      if (hold.machine.operationalState === 'TEMPORARILY_RESERVED') {
        await tx.machine.update({
          where: { id: hold.machineId },
          data: { operationalState: 'AVAILABLE' },
        });
      }
      throw Object.assign(new Error('3-minute booking hold has expired'), {
        status: 410,
        code: 'HOLD_EXPIRED',
      });
    }

    // Acquire per-machine transaction advisory lock to eliminate confirm race conditions
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${hold.machineId}))`;

    // Re-check for any overlapping confirmed booking
    const conflict = await tx.booking.findFirst({
      where: {
        machineId: hold.machineId,
        status: { in: ['CONFIRMED', 'ACTIVE'] },
        slotStart: { lt: hold.slotEnd },
        slotEnd: { gt: hold.slotStart },
      },
    });
    if (conflict) {
      throw Object.assign(new Error('Slot became unavailable before confirmation'), {
        status: 409,
        code: 'SLOT_CONFLICT',
      });
    }

    // Re-verify promo coupon atomically at confirmation time
    if (hold.promoCode) {
      const coupon = await tx.coupon.findUnique({
        where: { code: hold.promoCode },
        include: { promotion: true },
      });
      if (
        !coupon ||
        !coupon.isActive ||
        !coupon.promotion.isActive ||
        coupon.promotion.startsAt > now ||
        coupon.promotion.endsAt < now
      ) {
        throw Object.assign(
          new Error(`Promo code "${hold.promoCode}" is no longer valid or active`),
          { status: 409, code: 'COUPON_NO_LONGER_VALID' }
        );
      }
      if (coupon.usageLimit !== null) {
        const incremented = await tx.coupon.updateMany({
          where: { id: coupon.id, usedCount: { lt: coupon.usageLimit } },
          data: { usedCount: { increment: 1 } },
        });
        if (incremented.count !== 1) {
          throw Object.assign(
            new Error(`Promo code "${hold.promoCode}" reached its usage limit`),
            { status: 409, code: 'COUPON_LIMIT_REACHED' }
          );
        }
      } else {
        await tx.coupon.update({
          where: { id: coupon.id },
          data: { usedCount: { increment: 1 } },
        });
      }
    }

    const baseAmount = roundMoney(Number(hold.cycle.priceBdt));
    let finalAmount = roundMoney(Number(hold.quotedAmountBdt));
    let totalDiscount = roundMoney(Number(hold.discountBdt));
    let redeemedPoints = 0;

    if (input.useLoyaltyPoints && finalAmount > 0) {
      const loyalty = await tx.loyaltyAccount.findUnique({ where: { userId } });
      if (loyalty && loyalty.points >= 10) {
        // 10 points = ৳1 discount, capped at 50% of quoted price
        const maxDiscountByPrice = Math.floor(finalAmount * 0.5);
        const maxDiscountByPoints = Math.floor(loyalty.points / 10);
        const loyaltyDiscount = Math.min(maxDiscountByPrice, maxDiscountByPoints);
        if (loyaltyDiscount > 0) {
          const candidatePoints = loyaltyDiscount * 10;
          // Atomic conditional decrement prevents concurrent double-spend of loyalty points
          const decremented = await tx.loyaltyAccount.updateMany({
            where: { id: loyalty.id, points: { gte: candidatePoints } },
            data: { points: { decrement: candidatePoints } },
          });
          if (decremented.count === 1) {
            redeemedPoints = candidatePoints;
            finalAmount = roundMoney(finalAmount - loyaltyDiscount);
            totalDiscount = roundMoney(totalDiscount + loyaltyDiscount);
          }
        }
      }
    }

    const bookingNumber = `BK-${Date.now().toString().slice(-6)}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;

    const booking = await tx.booking.create({
      data: {
        bookingNumber,
        userId,
        branchId: hold.branchId,
        machineId: hold.machineId,
        cycleId: hold.cycleId,
        holdId: hold.id,
        slotStart: hold.slotStart,
        slotEnd: hold.slotEnd,
        baseAmountBdt: baseAmount,
        discountBdt: totalDiscount,
        finalAmountBdt: finalAmount,
        paidAmountBdt: finalAmount,
        promoCode: hold.promoCode,
        status: 'CONFIRMED',
        confirmedAt: now,
      },
    });

    if (redeemedPoints > 0) {
      const loyalty = await tx.loyaltyAccount.findUnique({ where: { userId } });
      if (loyalty) {
        await tx.loyaltyTransaction.create({
          data: {
            loyaltyAccountId: loyalty.id,
            pointsDelta: -redeemedPoints,
            reason: `Redeemed for booking ${bookingNumber}`,
            bookingId: booking.id,
          },
        });
      }
    }

    if (finalAmount > 0) {
      await debitWalletForBookingTx(tx, {
        userId,
        amountBdt: finalAmount,
        bookingId: booking.id,
        bookingNumber,
      });
    }

    await tx.bookingHold.update({
      where: { id: hold.id },
      data: { status: 'CONVERTED' },
    });

    await tx.bookingStatusHistory.create({
      data: {
        bookingId: booking.id,
        newStatus: 'CONFIRMED',
        reason: 'Confirmed and paid from customer wallet',
        actorUserId: userId,
      },
    });

    if (
      hold.machine.operationalState === 'AVAILABLE' ||
      hold.machine.operationalState === 'TEMPORARILY_RESERVED'
    ) {
      await tx.machine.update({
        where: { id: hold.machineId },
        data: { operationalState: 'BOOKED' },
      });
    }

    await tx.notification.create({
      data: {
        userId,
        audience: 'USER',
        type: 'BOOKING_CONFIRMED',
        title: `Booking Confirmed (${bookingNumber})`,
        titleBn: `বুকিং নিশ্চিত হয়েছে (${bookingNumber})`,
        body: `Your wash on ${hold.machine.name} (${hold.cycle.name}) is confirmed.`,
        bodyBn: `${hold.machine.name}-এ আপনার ওয়াশ বুকিং নিশ্চিত হয়েছে।`,
        metadata: { bookingId: booking.id, bookingNumber },
      },
    });

    await tx.outboxEvent.create({
      data: {
        eventType: 'SHEETS_SYNC_BOOKING',
        aggregateType: 'Booking',
        aggregateId: booking.id,
        payload: { bookingId: booking.id },
      },
    });

    return booking;
  });
}

export async function cancelBooking(
  actorUserId: string,
  bookingId: string,
  reason = 'Customer cancelled booking',
  isAdminOverride = false
) {
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: { machine: { include: { device: true } } },
  });
  if (!booking) {
    throw Object.assign(new Error('Booking not found'), { status: 404, code: 'NOT_FOUND' });
  }
  if (!isAdminOverride && booking.userId !== actorUserId) {
    throw Object.assign(new Error('Forbidden'), { status: 403, code: 'FORBIDDEN' });
  }
  if (!['CONFIRMED', 'HELD'].includes(booking.status)) {
    throw Object.assign(new Error(`Cannot cancel booking in status ${booking.status}`), {
      status: 409,
      code: 'INVALID_BOOKING_STATE',
    });
  }

  const policy = await getBranchBookingPolicy(booking.branchId);
  const now = new Date();
  const minutesBeforeStart = (booking.slotStart.getTime() - now.getTime()) / 60000;

  const refundCalc = calculateRefundAmount({
    paidAmountBdt: Number(booking.paidAmountBdt),
    minutesBeforeStart,
    fullRefundCutoffMinutes: policy.fullRefundCutoffMinutes,
    partialRefundCutoffMinutes: policy.partialRefundCutoffMinutes,
    partialRefundPercent: policy.partialRefundPercent,
    isMachineFaultOrDowntime: isAdminOverride,
  });

  return prisma.$transaction(async (tx) => {
    const updated = await tx.booking.update({
      where: { id: booking.id },
      data: {
        status: 'CANCELLED',
        cancellationReason: reason,
        cancelledAt: now,
      },
    });

    await tx.bookingStatusHistory.create({
      data: {
        bookingId: booking.id,
        previousStatus: booking.status as BookingStatus,
        newStatus: 'CANCELLED',
        reason,
        actorUserId,
      },
    });

    if (booking.machine.operationalState === 'BOOKED') {
      await tx.machine.update({
        where: { id: booking.machineId },
        data: { operationalState: booking.machine.device?.isOnline === false ? 'OFFLINE' : 'AVAILABLE' },
      });
    }

    let refundRecord = null;
    if (refundCalc.eligible && refundCalc.refundAmountBdt > 0) {
      const refCode = `RFD-${booking.bookingNumber}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      refundRecord = await tx.refund.create({
        data: {
          refundReference: refCode,
          userId: booking.userId,
          bookingId: booking.id,
          amountBdt: refundCalc.refundAmountBdt,
          reason: refundCalc.reason,
          status: 'PROCESSED',
          approvedByUserId: isAdminOverride ? actorUserId : null,
          processedAt: now,
        },
      });

      await creditWalletTx(tx, {
        userId: booking.userId,
        amountBdt: refundCalc.refundAmountBdt,
        type: 'REFUND_CREDIT',
        reference: refCode,
        description: `Cancellation refund (${refundCalc.refundPercent}%) for ${booking.bookingNumber}`,
        refundId: refundRecord.id,
        bookingId: booking.id,
      });
    }

    // Notify next waiting-list entry if slot opened in the future
    if (booking.slotStart > now) {
      const nextWait = await tx.waitingListEntry.findFirst({
        where: {
          branchId: booking.branchId,
          status: 'WAITING',
          OR: [{ machineId: booking.machineId }, { machineId: null }],
        },
        orderBy: { createdAt: 'asc' },
      });
      if (nextWait) {
        await tx.waitingListEntry.update({
          where: { id: nextWait.id },
          data: {
            status: 'OFFERED',
            machineId: booking.machineId,
            offeredSlotEnd: booking.slotEnd,
            offerExpiresAt: new Date(now.getTime() + policy.waitlistOfferExpiryMinutes * 60000),
          },
        });
        await tx.notification.create({
          data: {
            userId: nextWait.userId,
            audience: 'USER',
            type: 'WAITLIST_OFFER',
            title: 'A Washing Slot Opened Up!',
            titleBn: 'একটি ওয়াশিং স্লট খালি হয়েছে!',
            body: `A slot on ${booking.machine.name} is now available for ${policy.waitlistOfferExpiryMinutes} minutes.`,
            metadata: { waitlistId: nextWait.id, machineId: booking.machineId },
          },
        });
      }
    }

    await tx.outboxEvent.create({
      data: {
        eventType: 'SHEETS_SYNC_BOOKING',
        aggregateType: 'Booking',
        aggregateId: booking.id,
        payload: { bookingId: booking.id },
      },
    });

    return { booking: updated, refund: refundRecord, refundCalc };
  });
}

export async function rescheduleBooking(
  userId: string,
  bookingId: string,
  newSlotStartIso: string,
  newMachineId?: string
) {
  const newStart = new Date(newSlotStartIso);
  if (Number.isNaN(newStart.getTime()) || newStart <= new Date()) {
    throw Object.assign(new Error('New slot must be in the future'), { status: 400, code: 'INVALID_SLOT' });
  }

  return prisma.$transaction(async (tx) => {
    const booking = await tx.booking.findUnique({
      where: { id: bookingId },
      include: { cycle: true },
    });
    if (!booking || booking.userId !== userId) {
      throw Object.assign(new Error('Booking not found'), { status: 404, code: 'NOT_FOUND' });
    }
    if (booking.status !== 'CONFIRMED') {
      throw Object.assign(new Error('Only CONFIRMED bookings can be rescheduled'), {
        status: 409,
        code: 'INVALID_STATE',
      });
    }

    const targetMachineId = newMachineId || booking.machineId;
    const newEnd = new Date(newStart.getTime() + booking.cycle.durationMinutes * 60000);

    const conflict = await tx.booking.findFirst({
      where: {
        id: { not: booking.id },
        machineId: targetMachineId,
        status: { in: ['CONFIRMED', 'ACTIVE', 'HELD'] },
        slotStart: { lt: newEnd },
        slotEnd: { gt: newStart },
      },
    });
    if (conflict) {
      throw Object.assign(new Error('Target slot is already booked'), { status: 409, code: 'SLOT_CONFLICT' });
    }

    const updated = await tx.booking.update({
      where: { id: booking.id },
      data: {
        machineId: targetMachineId,
        slotStart: newStart,
        slotEnd: newEnd,
      },
    });

    await tx.bookingStatusHistory.create({
      data: {
        bookingId: booking.id,
        previousStatus: 'CONFIRMED',
        newStatus: 'CONFIRMED',
        reason: `Rescheduled to ${newStart.toISOString()}`,
        actorUserId: userId,
      },
    });

    return updated;
  });
}
