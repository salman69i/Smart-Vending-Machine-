import ExcelJS from 'exceljs';
import { NextResponse } from 'next/server';
import { prisma } from '@/db';
import { formatDhakaDateTime, PERMISSIONS } from '@/lib/shared';
import { requirePermission } from '@/server/auth';
import { handleApiError } from '@/server/http';

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.REPORTS_EXPORT, req);
    const { searchParams } = new URL(req.url);
    const format = searchParams.get('format') === 'xlsx' ? 'xlsx' : 'csv';
    const dataset = searchParams.get('dataset') || 'bookings';

    let headers: string[] = [];
    let rows: (string | number)[][] = [];

    if (dataset === 'payments') {
      headers = ['Reference', 'Customer', 'Phone', 'Gateway', 'Type', 'AmountBDT', 'Sandbox', 'Timestamp'];
      const txs = await prisma.walletTransaction.findMany({
        include: { wallet: { include: { user: true } }, payment: true },
        orderBy: { createdAt: 'desc' },
        take: 1000,
      });
      rows = txs.map((t) => [
        t.reference,
        t.wallet.user.fullName,
        t.wallet.user.phone,
        t.payment?.gateway || 'WALLET',
        t.type,
        Number(t.amountBdt),
        t.isSandbox ? 'YES' : 'NO',
        formatDhakaDateTime(t.createdAt),
      ]);
    } else {
      headers = ['BookingNumber', 'Customer', 'Phone', 'Machine', 'Cycle', 'SlotStart', 'AmountBDT', 'Status'];
      const bookings = await prisma.booking.findMany({
        include: { user: true, machine: true, cycle: true },
        orderBy: { createdAt: 'desc' },
        take: 1000,
      });
      rows = bookings.map((b) => [
        b.bookingNumber,
        b.user.fullName,
        b.user.phone,
        b.machine.machineCode,
        b.cycle.code,
        formatDhakaDateTime(b.slotStart),
        Number(b.paidAmountBdt),
        b.status,
      ]);
    }

    if (format === 'xlsx') {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet(dataset.toUpperCase());
      sheet.addRow(headers);
      for (const r of rows) sheet.addRow(r);
      const buffer = await workbook.xlsx.writeBuffer();
      return new NextResponse(buffer, {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="washflow-${dataset}.xlsx"`,
        },
      });
    }

    const csvEscape = (cell: string | number) => {
      const str = String(cell);
      const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
      return `"${neutralized.replace(/"/g, '""')}"`;
    };
    const csvLines = [
      headers.join(','),
      ...rows.map((r) => r.map(csvEscape).join(',')),
    ];
    return new NextResponse(csvLines.join('\n'), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="washflow-${dataset}.csv"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
