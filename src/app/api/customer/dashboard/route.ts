import { prisma } from '@/db';
import { requireAuth } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    const session = await requireAuth(req);
    const now = new Date();

    const [
      user,
      activeBooking,
      nextReservation,
      recentBookings,
      recentTransactions,
      notifications,
      machines,
    ] = await Promise.all([
      prisma.user.findUniqueOrThrow({
        where: { id: session.sub },
        select: {
          id: true,
          fullName: true,
          phone: true,
          email: true,
          phoneVerified: true,
          preferredLang: true,
          customerProfile: {
            select: { customerCode: true, totalWashes: true, totalSpent: true },
          },
          wallet: { select: { balanceBdt: true, isFrozen: true } },
          loyaltyAccount: { select: { points: true, lifetimePts: true, tier: true } },
        },
      }),
      prisma.booking.findFirst({
        where: { userId: session.sub, status: 'ACTIVE' },
        include: { machine: { include: { device: true } }, cycle: true, washingSession: true },
        orderBy: { slotStart: 'asc' },
      }),
      prisma.booking.findFirst({
        where: { userId: session.sub, status: 'CONFIRMED', slotEnd: { gt: now } },
        include: { machine: { include: { device: true } }, cycle: true },
        orderBy: { slotStart: 'asc' },
      }),
      prisma.booking.findMany({
        where: { userId: session.sub },
        include: { machine: true, cycle: true, washingSession: true },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.walletTransaction.findMany({
        where: { wallet: { userId: session.sub } },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.notification.findMany({
        where: { userId: session.sub },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
      prisma.machine.findMany({
        select: {
          id: true,
          machineCode: true,
          name: true,
          nameBn: true,
          operationalState: true,
          qrSlug: true,
          device: {
            select: {
              isOnline: true,
            },
          },
        },
        orderBy: { machineCode: 'asc' },
      }),
    ]);

    return ok({
      user: {
        id: user.id,
        fullName: user.fullName,
        phone: user.phone,
        email: user.email,
        phoneVerified: user.phoneVerified,
        preferredLang: user.preferredLang,
        customerCode: user.customerProfile?.customerCode ?? null,
        totalWashes: user.customerProfile?.totalWashes ?? 0,
        totalSpentBdt: Number(user.customerProfile?.totalSpent ?? 0),
      },
      wallet: {
        balanceBdt: Number(user.wallet?.balanceBdt ?? 0),
        isFrozen: user.wallet?.isFrozen ?? false,
      },
      loyalty: {
        enabled: true,
        points: user.loyaltyAccount?.points ?? 0,
        lifetimePts: user.loyaltyAccount?.lifetimePts ?? 0,
        tier: user.loyaltyAccount?.tier ?? 'BRONZE',
      },
      activeBooking,
      nextReservation,
      recentBookings,
      recentTransactions,
      notifications,
      machines,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
