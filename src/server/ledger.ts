import crypto from 'node:crypto';
import type { PrismaTransactionClient, PaymentGateway, LedgerDirection } from '@/db';
import { roundMoney } from '@/lib/shared';

export interface DoubleEntryLine {
  accountCode: string;
  direction: LedgerDirection;
  amountBdt: number;
  description: string;
}

export interface PostDoubleEntryInput {
  entries: DoubleEntryLine[];
  referenceType: 'PAYMENT' | 'BOOKING' | 'REFUND' | 'EXPENSE' | 'ADJUSTMENT';
  referenceId: string;
  gateway?: PaymentGateway;
  gatewayRef?: string;
  customerId?: string;
  bookingId?: string;
  isSandbox?: boolean;
  compensatingOfId?: string;
}

/**
 * Posts balanced immutable double-entry ledger lines inside a Prisma transaction.
 * Rejects unbalanced journals where total DEBIT != total CREDIT.
 */
export async function postDoubleEntryTx(
  tx: PrismaTransactionClient,
  input: PostDoubleEntryInput
) {
  if (input.entries.length < 2) {
    throw new Error('Double-entry journal requires at least 2 lines');
  }

  let totalDebit = 0;
  let totalCredit = 0;

  for (const line of input.entries) {
    if (line.amountBdt <= 0) {
      throw new Error('Ledger line amount must be positive');
    }
    if (line.direction === 'DEBIT') {
      totalDebit = roundMoney(totalDebit + line.amountBdt);
    } else {
      totalCredit = roundMoney(totalCredit + line.amountBdt);
    }
  }

  if (Math.abs(totalDebit - totalCredit) > 0.001) {
    throw new Error(`Unbalanced ledger entry: DEBIT ${totalDebit} != CREDIT ${totalCredit}`);
  }

  const accountCodes = Array.from(new Set(input.entries.map((e) => e.accountCode)));
  const accounts = await tx.financialAccount.findMany({
    where: { code: { in: accountCodes } },
  });
  const accountMap = new Map(accounts.map((a) => [a.code, a]));

  for (const code of accountCodes) {
    if (!accountMap.has(code)) {
      throw new Error(`Missing FinancialAccount with code ${code}`);
    }
  }

  const entryGroupId = `LED-${crypto.randomUUID()}`;
  const created = [];

  for (const line of input.entries) {
    const account = accountMap.get(line.accountCode)!;
    const row = await tx.ledgerEntry.create({
      data: {
        entryGroupId,
        accountId: account.id,
        direction: line.direction,
        amountBdt: roundMoney(line.amountBdt),
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        gateway: input.gateway ?? null,
        gatewayRef: input.gatewayRef ?? null,
        customerId: input.customerId ?? null,
        bookingId: input.bookingId ?? null,
        description: line.description,
        isSandbox: input.isSandbox ?? false,
        compensatingOfId: input.compensatingOfId ?? null,
      },
    });
    created.push(row);
  }

  return { entryGroupId, entries: created };
}
