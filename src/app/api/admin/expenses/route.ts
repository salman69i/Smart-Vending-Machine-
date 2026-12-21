import { prisma } from '@/db';
import { expenseSchema } from '@/lib/validation';
import { PERMISSIONS } from '@/lib/shared';
import { requirePermission } from '@/server/auth';
import { postDoubleEntryTx } from '@/server/ledger';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.EXPENSES_MANAGE, req);
    const expenses = await prisma.businessExpense.findMany({
      include: { branch: { select: { code: true, name: true } } },
      orderBy: { incurredAt: 'desc' },
      take: 100,
    });
    return ok(expenses);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requirePermission(PERMISSIONS.EXPENSES_MANAGE, req);
    const body = await req.json();
    const input = expenseSchema.parse(body);

    const expense = await prisma.$transaction(async (tx) => {
      const created = await tx.businessExpense.create({
        data: {
          branchId: input.branchId,
          category: input.category,
          title: input.title,
          amountBdt: input.amountBdt,
          incurredAt: input.incurredAt ? new Date(input.incurredAt) : new Date(),
          notes: input.notes || null,
          createdBy: session.sub,
        },
      });

      await postDoubleEntryTx(tx, {
        referenceType: 'EXPENSE',
        referenceId: created.id,
        entries: [
          {
            accountCode: '5200',
            direction: 'DEBIT',
            amountBdt: input.amountBdt,
            description: `Operating expense (${input.category}): ${input.title}`,
          },
          {
            accountCode: '1000',
            direction: 'CREDIT',
            amountBdt: input.amountBdt,
            description: `Cash paid for ${input.title}`,
          },
        ],
      });

      await tx.outboxEvent.create({
        data: {
          eventType: 'SHEETS_SYNC_TAB',
          aggregateType: 'BusinessExpense',
          aggregateId: created.id,
          payload: { tabName: 'Expense_Reports' },
        },
      });

      return created;
    });

    return ok(expense, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
