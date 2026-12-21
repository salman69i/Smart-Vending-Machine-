import { google } from 'googleapis';
import { PrismaClient } from '../db/index.js';
import { formatDhakaDateTime, formatDhakaDate, SHEETS_TABS, type SheetsTabName } from '../lib/shared.js';
import { workerConfig } from './config.js';

function getSheetsClient() {
  if (
    !workerConfig.googleSheetsEnabled ||
    !workerConfig.googleSheetsSpreadsheetId ||
    !workerConfig.googleServiceAccountEmail ||
    !workerConfig.googleServiceAccountPrivateKey
  ) {
    return null;
  }

  const auth = new google.auth.JWT({
    email: workerConfig.googleServiceAccountEmail,
    key: workerConfig.googleServiceAccountPrivateKey,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  return google.sheets({ version: 'v4', auth });
}

const TAB_HEADERS: Record<SheetsTabName, string[]> = {
  Users_Master: [
    'CustomerID',
    'FullName',
    'Phone',
    'Location',
    'Email',
    'WalletBalance',
    'TotalWashes',
    'TotalSpent',
    'JoinedAt',
    'LastActive',
  ],
  Payment_Ledger: [
    'Timestamp',
    'TransactionID',
    'CustomerID',
    'Phone',
    'Gateway',
    'Type',
    'Amount',
    'Status',
  ],
  Booking_Logs: [
    'BookingID',
    'Date',
    'SlotWindow',
    'MachineID',
    'CustomerID',
    'Phone',
    'CycleMode',
    'AmountDeducted',
    'FinalStatus',
  ],
  Machine_Reports: [
    'MachineID',
    'Name',
    'Branch',
    'OperationalState',
    'Online',
    'TotalRunCount',
    'TotalRunMinutes',
    'LastMaintenanceAt',
  ],
  Daily_Revenue: ['Date', 'CompletedBookings', 'GrossRevenueBDT', 'RefundsBDT', 'ExpensesBDT', 'NetProfitBDT'],
  Monthly_Analytics: ['Month', 'Bookings', 'RevenueBDT', 'RefundsBDT', 'ExpensesBDT', 'NetProfitBDT'],
  Maintenance_Logs: ['TicketID', 'MachineID', 'Title', 'Type', 'Priority', 'Status', 'DowntimeMinutes', 'CreatedAt'],
  Expense_Reports: ['ExpenseID', 'Category', 'Title', 'AmountBDT', 'IncurredAt', 'Branch'],
  Inventory_Reports: ['SKU', 'Name', 'Category', 'Quantity', 'ReorderLevel', 'UnitCostBDT', 'Status'],
};

async function buildRowsForTab(prisma: PrismaClient, tabName: SheetsTabName): Promise<string[][]> {
  switch (tabName) {
    case 'Users_Master': {
      const users = await prisma.user.findMany({
        where: { customerProfile: { isNot: null } },
        include: { customerProfile: true, wallet: true },
        orderBy: { createdAt: 'asc' },
      });
      return users.map((u) => [
        u.customerProfile?.customerCode || u.id,
        u.fullName,
        u.phone,
        u.customerProfile?.location || '',
        u.email || '',
        Number(u.wallet?.balanceBdt ?? 0).toFixed(2),
        String(u.customerProfile?.totalWashes ?? 0),
        Number(u.customerProfile?.totalSpent ?? 0).toFixed(2),
        formatDhakaDateTime(u.createdAt),
        u.lastActiveAt ? formatDhakaDateTime(u.lastActiveAt) : '',
      ]);
    }
    case 'Payment_Ledger': {
      const txs = await prisma.walletTransaction.findMany({
        include: { wallet: { include: { user: { include: { customerProfile: true } } } }, payment: true },
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      return txs.map((t) => [
        formatDhakaDateTime(t.createdAt),
        t.reference,
        t.wallet.user.customerProfile?.customerCode || t.wallet.userId,
        t.wallet.user.phone,
        t.payment?.gateway || 'WALLET',
        t.type,
        Number(t.amountBdt).toFixed(2),
        t.isSandbox ? 'SANDBOX_COMPLETED' : 'COMPLETED',
      ]);
    }
    case 'Booking_Logs': {
      const bookings = await prisma.booking.findMany({
        include: {
          machine: true,
          cycle: true,
          user: { include: { customerProfile: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      return bookings.map((b) => [
        b.bookingNumber,
        formatDhakaDate(b.slotStart),
        `${formatDhakaDateTime(b.slotStart)} - ${formatDhakaDateTime(b.slotEnd)}`,
        b.machine.machineCode,
        b.user.customerProfile?.customerCode || b.userId,
        b.user.phone,
        b.cycle.code,
        Number(b.paidAmountBdt).toFixed(2),
        b.status,
      ]);
    }
    case 'Machine_Reports': {
      const machines = await prisma.machine.findMany({
        include: { branch: true, device: true },
        orderBy: { machineCode: 'asc' },
      });
      return machines.map((m) => [
        m.machineCode,
        m.name,
        m.branch.code,
        m.operationalState,
        m.device?.isOnline ? 'ONLINE' : 'OFFLINE',
        String(m.totalRunCount),
        String(m.totalRunMinutes),
        m.lastMaintenanceAt ? formatDhakaDateTime(m.lastMaintenanceAt) : 'Never',
      ]);
    }
    case 'Daily_Revenue': {
      const today = formatDhakaDate(new Date());
      const dayStart = new Date(`${today}T00:00:00+06:00`);
      const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
      const [bookings, refunds, expenses] = await Promise.all([
        prisma.booking.findMany({
          where: {
            status: { in: ['CONFIRMED', 'ACTIVE', 'COMPLETED'] },
            createdAt: { gte: dayStart, lt: dayEnd },
          },
        }),
        prisma.refund.findMany({
          where: { status: 'PROCESSED', createdAt: { gte: dayStart, lt: dayEnd } },
        }),
        prisma.businessExpense.findMany({
          where: { incurredAt: { gte: dayStart, lt: dayEnd } },
        }),
      ]);
      const gross = bookings.reduce((s, b) => s + Number(b.paidAmountBdt), 0);
      const refTotal = refunds.reduce((s, r) => s + Number(r.amountBdt), 0);
      const expTotal = expenses.reduce((s, e) => s + Number(e.amountBdt), 0);
      return [
        [
          today,
          String(bookings.length),
          gross.toFixed(2),
          refTotal.toFixed(2),
          expTotal.toFixed(2),
          (gross - refTotal - expTotal).toFixed(2),
        ],
      ];
    }
    case 'Monthly_Analytics': {
      const month = formatDhakaDate(new Date()).slice(0, 7);
      const monthStart = new Date(`${month}-01T00:00:00+06:00`);
      const nextMonthDate = new Date(monthStart);
      nextMonthDate.setUTCMonth(nextMonthDate.getUTCMonth() + 1);
      const [bookings, refunds, expenses] = await Promise.all([
        prisma.booking.findMany({
          where: {
            status: { in: ['CONFIRMED', 'ACTIVE', 'COMPLETED'] },
            createdAt: { gte: monthStart, lt: nextMonthDate },
          },
        }),
        prisma.refund.findMany({
          where: { status: 'PROCESSED', createdAt: { gte: monthStart, lt: nextMonthDate } },
        }),
        prisma.businessExpense.findMany({
          where: { incurredAt: { gte: monthStart, lt: nextMonthDate } },
        }),
      ]);
      const gross = bookings.reduce((s, b) => s + Number(b.paidAmountBdt), 0);
      const refTotal = refunds.reduce((s, r) => s + Number(r.amountBdt), 0);
      const expTotal = expenses.reduce((s, e) => s + Number(e.amountBdt), 0);
      return [
        [month, String(bookings.length), gross.toFixed(2), refTotal.toFixed(2), expTotal.toFixed(2), (gross - refTotal - expTotal).toFixed(2)],
      ];
    }
    case 'Maintenance_Logs': {
      const tickets = await prisma.maintenanceTicket.findMany({
        include: { machine: true },
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      return tickets.map((t) => [
        t.id,
        t.machine.machineCode,
        t.title,
        t.type,
        t.priority,
        t.status,
        String(t.downtimeMinutes),
        formatDhakaDateTime(t.createdAt),
      ]);
    }
    case 'Expense_Reports': {
      const expenses = await prisma.businessExpense.findMany({
        include: { branch: true },
        orderBy: { incurredAt: 'desc' },
        take: 200,
      });
      return expenses.map((e) => [
        e.id,
        e.category,
        e.title,
        Number(e.amountBdt).toFixed(2),
        formatDhakaDateTime(e.incurredAt),
        e.branch.code,
      ]);
    }
    case 'Inventory_Reports': {
      const items = await prisma.inventoryItem.findMany({ orderBy: { sku: 'asc' } });
      return items.map((i) => [
        i.sku,
        i.name,
        i.category,
        Number(i.quantity).toFixed(2),
        Number(i.reorderLevel).toFixed(2),
        Number(i.unitCostBdt).toFixed(2),
        Number(i.quantity) <= Number(i.reorderLevel) ? 'LOW_STOCK' : 'OK',
      ]);
    }
  }
}

export async function syncTabToGoogleSheets(
  prisma: PrismaClient,
  tabName: SheetsTabName,
  operation: 'UPSERT' | 'FULL_RESYNC' = 'UPSERT'
) {
  const rows = await buildRowsForTab(prisma, tabName);
  const values = [TAB_HEADERS[tabName], ...rows];
  const sheets = getSheetsClient();

  if (!sheets) {
    // Safe local audit log when Google Sheets credentials are not configured
    await prisma.googleSheetsSyncLog.create({
      data: {
        tabName,
        rowKey: `${tabName}:${operation}:${rows.length}`,
        operation,
        status: 'SUCCESS',
        attempts: 1,
        errorMessage: 'Dry-run mode (GOOGLE_SHEETS_ENABLED=false; payload validated without external credentials)',
        syncedAt: new Date(),
      },
    });
    return { mode: 'dry_run' as const, tabName, rowCount: rows.length };
  }

  try {
    const spreadsheetId = workerConfig.googleSheetsSpreadsheetId;
    await sheets.spreadsheets.values.clear({
      spreadsheetId,
      range: `${tabName}!A:Z`,
    });
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${tabName}!A1`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values },
    });

    await prisma.googleSheetsSyncLog.create({
      data: {
        tabName,
        rowKey: `${tabName}:${operation}:${rows.length}`,
        operation,
        status: 'SUCCESS',
        attempts: 1,
        syncedAt: new Date(),
      },
    });
    return { mode: 'live' as const, tabName, rowCount: rows.length };
  } catch (err) {
    await prisma.googleSheetsSyncLog.create({
      data: {
        tabName,
        rowKey: `${tabName}:${operation}`,
        operation,
        status: 'FAILED',
        attempts: 1,
        errorMessage: err instanceof Error ? err.message : String(err),
      },
    });
    throw err;
  }
}

export async function syncAllSheets(prisma: PrismaClient) {
  const results = [];
  for (const tab of SHEETS_TABS) {
    results.push(await syncTabToGoogleSheets(prisma, tab, 'FULL_RESYNC'));
  }
  return results;
}
