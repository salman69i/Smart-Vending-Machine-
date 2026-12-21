import { prisma } from '@/db';
import { requireAuth } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    const session = await requireAuth(req);
    const now = new Date();

    const [
      user,
      wallet,
      loyalty,
      activeBooking,
      nextReservation,
      recentBookings,
      recentTransactions,
      notifications,
      machines,
    ] = await Promise.all([
      prisma.user.findUniqueOrThrow({
        where: { id: session.sub },
        include: { customerProfile: true },
      }),
      prisma.wallet.findUnique({ where: { userId: session.sub } }),
      prisma.loyaltyAccount.findUnique({ where: { userId: session.sub } }),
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
        include: {
          branch: true,
          device: {
            select: {
              deviceId: true,
              isOnline: true,
              lastHeartbeatAt: true,
              reportedState: true,
              relayActive: true,
              faultCode: true,
              isSimulated: true,
            },
          },
          cycleCompatibilities: { include: { cycle: true } },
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
        balanceBdt: Number(wallet?.balanceBdt ?? 0),
        isFrozen: wallet?.isFrozen ?? false,
      },
      loyalty: {
        enabled: true,
        points: loyalty?.points ?? 0,
        lifetimePts: loyalty?.lifetimePts ?? 0,
        tier: loyalty?.tier ?? 'BRONZE',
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
