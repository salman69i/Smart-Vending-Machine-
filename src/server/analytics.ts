import { prisma } from '@/db';
import { formatDhakaDate, roundMoney } from '@/lib/shared';

export async function getAdminAnalyticsOverview(branchId?: string, days = 30) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const todayStr = formatDhakaDate(new Date());
  const todayStart = new Date(`${todayStr}T00:00:00+06:00`);
  const monthStart = new Date(`${todayStr.slice(0, 7)}-01T00:00:00+06:00`);

  const branchFilter = branchId ? { branchId } : {};

  const [
    machines,
    totalCustomers,
    bookingsInPeriod,
    todayBookings,
    monthBookings,
    pendingPaymentsCount,
    refundsInPeriod,
    expensesInPeriod,
    openTickets,
    activeSessions,
  ] = await Promise.all([
    prisma.machine.findMany({ where: branchFilter, include: { device: true } }),
    prisma.customerProfile.count(),
    prisma.booking.findMany({
      where: { ...branchFilter, createdAt: { gte: since } },
      include: { machine: true, cycle: true },
    }),
    prisma.booking.findMany({
      where: { ...branchFilter, createdAt: { gte: todayStart } },
    }),
    prisma.booking.findMany({
      where: { ...branchFilter, createdAt: { gte: monthStart }, status: { in: ['CONFIRMED', 'ACTIVE', 'COMPLETED'] } },
    }),
    prisma.payment.count({ where: { status: { in: ['INITIATED', 'PENDING'] } } }),
    prisma.refund.findMany({ where: { createdAt: { gte: since }, status: 'PROCESSED' } }),
    prisma.businessExpense.findMany({ where: { ...branchFilter, incurredAt: { gte: since } } }),
    prisma.maintenanceTicket.count({ where: { ...branchFilter, status: { in: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] } } }),
    prisma.washingSession.count({ where: { status: { in: ['STARTING', 'RUNNING', 'PAUSED'] } } }),
  ]);

  const paidBookings = bookingsInPeriod.filter((b) =>
    ['CONFIRMED', 'ACTIVE', 'COMPLETED'].includes(b.status)
  );
  const grossRevenue = roundMoney(paidBookings.reduce((s, b) => s + Number(b.paidAmountBdt), 0));
  const totalRefunds = roundMoney(refundsInPeriod.reduce((s, r) => s + Number(r.amountBdt), 0));
  const totalExpenses = roundMoney(expensesInPeriod.reduce((s, e) => s + Number(e.amountBdt), 0));
  const netProfit = roundMoney(grossRevenue - totalRefunds - totalExpenses);

  const todayRevenue = roundMoney(
    todayBookings
      .filter((b) => ['CONFIRMED', 'ACTIVE', 'COMPLETED'].includes(b.status))
      .reduce((s, b) => s + Number(b.paidAmountBdt), 0)
  );
  const monthlyRevenue = roundMoney(monthBookings.reduce((s, b) => s + Number(b.paidAmountBdt), 0));

  // Daily breakdown series for Recharts
  const dailyMap = new Map<string, { date: string; revenue: number; bookings: number }>();
  for (const b of paidBookings) {
    const d = formatDhakaDate(b.createdAt);
    const curr = dailyMap.get(d) ?? { date: d, revenue: 0, bookings: 0 };
    curr.revenue = roundMoney(curr.revenue + Number(b.paidAmountBdt));
    curr.bookings += 1;
    dailyMap.set(d, curr);
  }

  // Machine & cycle popularity
  const machineUtil = machines.map((m) => ({
    machineCode: m.machineCode,
    name: m.name,
    totalRunCount: m.totalRunCount,
    totalRunMinutes: m.totalRunMinutes,
    state: m.operationalState,
    isOnline: m.device?.isOnline ?? false,
    predictiveMaintenanceHint:
      m.totalRunCount >= 100
        ? 'High cycle count — schedule preventive belt/bearing check'
        : 'Normal operating usage',
  }));

  const cancelledCount = bookingsInPeriod.filter((b) => b.status === 'CANCELLED').length;
  const cancellationRate =
    bookingsInPeriod.length > 0 ? roundMoney((cancelledCount / bookingsInPeriod.length) * 100) : 0;

  return {
    kpis: {
      totalMachines: machines.length,
      onlineMachines: machines.filter((m) => m.device?.isOnline).length,
      offlineMachines: machines.filter((m) => !m.device?.isOnline).length,
      availableMachines: machines.filter(
        (m) => m.operationalState === 'AVAILABLE' && m.device?.isOnline
      ).length,
      activeSessions,
      totalCustomers,
      todayBookingsCount: todayBookings.length,
      todayRevenueBdt: todayRevenue,
      monthlyRevenueBdt: monthlyRevenue,
      pendingPaymentsCount,
      refundsCount: refundsInPeriod.length,
      totalRefundsBdt: totalRefunds,
      totalExpensesBdt: totalExpenses,
      grossRevenueBdt: grossRevenue,
      netProfitBdt: netProfit,
      openMaintenanceAlerts: openTickets,
      cancellationRatePercent: cancellationRate,
      avgRevenuePerBookingBdt:
        paidBookings.length > 0 ? roundMoney(grossRevenue / paidBookings.length) : 0,
    },
    dailySeries: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    machineUtilization: machineUtil,
  };
}
