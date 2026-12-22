import crypto from 'node:crypto';
import type { PrismaTransactionClient, PaymentGateway, WalletTxType } from '../db/index.js';
import { roundMoney } from '../lib/shared.js';
import { postDoubleEntryTx } from './ledger.js';

export async function creditWalletTx(
  tx: PrismaTransactionClient,
  params: {
    userId: string;
    amountBdt: number;
    type: Extract<WalletTxType, 'TOP_UP' | 'REFUND_CREDIT' | 'COMPENSATING_ADJUSTMENT' | 'PROMO_CREDIT'>;
    reference: string;
    description: string;
    gateway?: PaymentGateway;
    gatewayRef?: string;
    paymentId?: string;
    refundId?: string;
    bookingId?: string;
    isSandbox?: boolean;
  }
) {
  const amount = roundMoney(params.amountBdt);
  if (amount <= 0) {
    throw new Error('Credit amount must be greater than zero');
  }

  let wallet = await tx.wallet.findUnique({ where: { userId: params.userId } });
  if (!wallet) {
    wallet = await tx.wallet.create({ data: { userId: params.userId, balanceBdt: 0 } });
  }
  if (wallet.isFrozen) {
    throw Object.assign(new Error('Wallet is frozen'), { status: 403, code: 'WALLET_FROZEN' });
  }

  const before = roundMoney(Number(wallet.balanceBdt));
  const updated = await tx.wallet.update({
    where: { id: wallet.id },
    data: { balanceBdt: { increment: amount } },
  });
  const after = roundMoney(Number(updated.balanceBdt));

  const walletTx = await tx.walletTransaction.create({
    data: {
      walletId: wallet.id,
      type: params.type,
      amountBdt: amount,
      balanceBeforeBdt: before,
      balanceAfterBdt: after,
      reference: params.reference,
      description: params.description,
      paymentId: params.paymentId ?? null,
      refundId: params.refundId ?? null,
      bookingId: params.bookingId ?? null,
      isSandbox: params.isSandbox ?? false,
    },
  });

  // Double-entry accounting
  const assetAccount =
    params.isSandbox || params.gateway === 'SANDBOX'
      ? '1090'
      : params.gateway === 'BKASH'
        ? '1010'
        : params.gateway === 'NAGAD'
          ? '1020'
          : params.gateway === 'SSLCOMMERZ'
            ? '1030'
            : '1000';

  if (params.type === 'TOP_UP') {
    await postDoubleEntryTx(tx, {
      referenceType: 'PAYMENT',
      referenceId: params.paymentId || walletTx.id,
      gateway: params.gateway,
      gatewayRef: params.gatewayRef,
      customerId: params.userId,
      isSandbox: params.isSandbox ?? false,
      entries: [
        {
          accountCode: assetAccount,
          direction: 'DEBIT',
          amountBdt: amount,
          description: `Wallet top-up receivable (${params.gateway || 'CASH'})`,
        },
        {
          accountCode: '2000',
          direction: 'CREDIT',
          amountBdt: amount,
          description: `Customer wallet liability credited: ${params.reference}`,
        },
      ],
    });
  } else if (params.type === 'REFUND_CREDIT') {
    await postDoubleEntryTx(tx, {
      referenceType: 'REFUND',
      referenceId: params.refundId || walletTx.id,
      customerId: params.userId,
      bookingId: params.bookingId,
      isSandbox: params.isSandbox ?? false,
      entries: [
        {
          accountCode: '5000',
          direction: 'DEBIT',
          amountBdt: amount,
          description: `Refund contra expense: ${params.description}`,
        },
        {
          accountCode: '2000',
          direction: 'CREDIT',
          amountBdt: amount,
          description: `Customer wallet refunded: ${params.reference}`,
        },
      ],
    });
  }

  await tx.outboxEvent.createMany({
    data: [
      {
        eventType: 'SHEETS_SYNC_USER',
        aggregateType: 'User',
        aggregateId: params.userId,
        payload: { userId: params.userId },
      },
      {
        eventType: 'SHEETS_SYNC_PAYMENT',
        aggregateType: 'WalletTransaction',
        aggregateId: walletTx.id,
        payload: { walletTxId: walletTx.id },
      },
    ],
  });

  return { wallet: updated, transaction: walletTx };
}

export async function debitWalletForBookingTx(
  tx: PrismaTransactionClient,
  params: {
    userId: string;
    amountBdt: number;
    bookingId: string;
    bookingNumber: string;
  }
) {
  const amount = roundMoney(params.amountBdt);
  if (amount <= 0) {
    throw new Error('Booking debit amount must be positive');
  }

  const wallet = await tx.wallet.findUnique({ where: { userId: params.userId } });
  if (!wallet) {
    throw Object.assign(new Error('Insufficient wallet balance'), {
      status: 402,
      code: 'INSUFFICIENT_BALANCE',
    });
  }
  if (wallet.isFrozen) {
    throw Object.assign(new Error('Wallet is frozen'), { status: 403, code: 'WALLET_FROZEN' });
  }

  // Atomic conditional decrement prevents race conditions / negative balance
  const debited = await tx.wallet.updateMany({
    where: {
      id: wallet.id,
      balanceBdt: { gte: amount },
      isFrozen: false,
    },
    data: {
      balanceBdt: { decrement: amount },
    },
  });

  if (debited.count === 0) {
    throw Object.assign(new Error('Insufficient wallet balance'), {
      status: 402,
      code: 'INSUFFICIENT_BALANCE',
    });
  }

  const updatedWallet = await tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
  const after = roundMoney(Number(updatedWallet.balanceBdt));
  const before = roundMoney(after + amount);
  const reference = `WDEBIT-${params.bookingNumber}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const walletTx = await tx.walletTransaction.create({
    data: {
      walletId: wallet.id,
      type: 'BOOKING_DEBIT',
      amountBdt: -amount,
      balanceBeforeBdt: before,
      balanceAfterBdt: after,
      reference,
      description: `Booking payment for ${params.bookingNumber}`,
      bookingId: params.bookingId,
      isSandbox: false,
    },
  });

  await postDoubleEntryTx(tx, {
    referenceType: 'BOOKING',
    referenceId: params.bookingId,
    gateway: 'WALLET',
    customerId: params.userId,
    bookingId: params.bookingId,
    entries: [
      {
        accountCode: '2000',
        direction: 'DEBIT',
        amountBdt: amount,
        description: `Wallet liability reduced for booking ${params.bookingNumber}`,
      },
      {
        accountCode: '4000',
        direction: 'CREDIT',
        amountBdt: amount,
        description: `Washing service revenue recognized for ${params.bookingNumber}`,
      },
    ],
  });

  await tx.outboxEvent.create({
    data: {
      eventType: 'SHEETS_SYNC_PAYMENT',
      aggregateType: 'WalletTransaction',
      aggregateId: walletTx.id,
      payload: { walletTxId: walletTx.id },
    },
  });

  return { wallet: updatedWallet, transaction: walletTx };
}
