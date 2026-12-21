import crypto from 'node:crypto';
import { prisma, PaymentGateway } from '@/db';
import { formatNagadDateTime, roundMoney } from '@/lib/shared';
import { creditWalletTx } from './wallet.js';

const GATEWAY_TIMEOUT_MS = 15_000;

function trimEnv(name: string): string {
  return (process.env[name] || '').trim();
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function getAppUrl(): string {
  return stripTrailingSlash(trimEnv('APP_URL') || 'http://localhost:3000');
}

export function isSandboxEnabled(): boolean {
  return process.env.PAYMENT_SANDBOX_ENABLED !== 'false';
}

export function isBkashConfigured(): boolean {
  return Boolean(
    trimEnv('BKASH_APP_KEY') &&
      trimEnv('BKASH_APP_SECRET') &&
      trimEnv('BKASH_USERNAME') &&
      trimEnv('BKASH_PASSWORD')
  );
}

export function isNagadConfigured(): boolean {
  return Boolean(
    trimEnv('NAGAD_MERCHANT_ID') &&
      trimEnv('NAGAD_PUBLIC_KEY') &&
      trimEnv('NAGAD_PRIVATE_KEY')
  );
}

export type GatewayAvailabilityMode = 'LIVE' | 'SANDBOX_FALLBACK' | 'DISABLED';

export function getPaymentGatewayStatus() {
  const sandboxEnabled = isSandboxEnabled();
  const bkashConfigured = isBkashConfigured();
  const nagadConfigured = isNagadConfigured();

  const bkashMode: GatewayAvailabilityMode = bkashConfigured
    ? 'LIVE'
    : sandboxEnabled
      ? 'SANDBOX_FALLBACK'
      : 'DISABLED';
  const nagadMode: GatewayAvailabilityMode = nagadConfigured
    ? 'LIVE'
    : sandboxEnabled
      ? 'SANDBOX_FALLBACK'
      : 'DISABLED';

  return {
    sandbox: {
      enabled: sandboxEnabled,
      mode: (sandboxEnabled ? 'SANDBOX' : 'DISABLED') as 'SANDBOX' | 'DISABLED',
    },
    bkash: {
      configured: bkashConfigured,
      env: trimEnv('BKASH_ENV') || 'sandbox',
      mode: bkashMode,
    },
    nagad: {
      configured: nagadConfigured,
      env: trimEnv('NAGAD_ENV') || 'sandbox',
      mode: nagadMode,
    },
  };
}

function parsePositiveAmount(val: unknown): number | undefined {
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? roundMoney(num) : undefined;
}

// ============================================================================
// Official bKash Tokenized Checkout API v1.2.0-beta Adapter
// ============================================================================

function getBkashBaseUrl(): string {
  return stripTrailingSlash(
    trimEnv('BKASH_BASE_URL') || 'https://tokenized.sandbox.bka.sh/v1.2.0-beta/tokenized'
  );
}

function isBkashSuccessCode(statusCode: unknown): boolean {
  return statusCode === undefined || String(statusCode) === '0000';
}

async function bkashGrantToken(): Promise<string> {
  const baseUrl = getBkashBaseUrl();
  const res = await fetch(`${baseUrl}/checkout/token/grant`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      username: trimEnv('BKASH_USERNAME'),
      password: trimEnv('BKASH_PASSWORD'),
    },
    body: JSON.stringify({
      app_key: trimEnv('BKASH_APP_KEY'),
      app_secret: trimEnv('BKASH_APP_SECRET'),
    }),
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
  });
  const data = (await res.json()) as {
    id_token?: string;
    statusCode?: string;
    statusMessage?: string;
  };
  if (!res.ok || !isBkashSuccessCode(data.statusCode) || !data.id_token) {
    throw new Error(
      `bKash token grant failed: ${data.statusMessage || data.statusCode || res.status}`
    );
  }
  return data.id_token;
}

async function bkashCreatePayment(params: {
  idToken: string;
  amountBdt: number;
  merchantInvoiceNumber: string;
  payerReference: string;
  callbackUrl: string;
}) {
  const baseUrl = getBkashBaseUrl();
  const res = await fetch(`${baseUrl}/checkout/create`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: params.idToken,
      'x-app-key': trimEnv('BKASH_APP_KEY'),
    },
    body: JSON.stringify({
      mode: '0011',
      payerReference: params.payerReference,
      callbackURL: params.callbackUrl,
      amount: params.amountBdt.toFixed(2),
      currency: 'BDT',
      intent: 'sale',
      merchantInvoiceNumber: params.merchantInvoiceNumber,
    }),
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
  });
  const data = (await res.json()) as {
    paymentID?: string;
    bkashURL?: string;
    statusCode?: string;
    statusMessage?: string;
  };
  if (!res.ok || !isBkashSuccessCode(data.statusCode) || !data.paymentID || !data.bkashURL) {
    throw new Error(
      `bKash create payment failed: ${data.statusMessage || data.statusCode || res.status}`
    );
  }
  return data;
}

export async function bkashExecuteAndQuery(paymentID: string) {
  const baseUrl = getBkashBaseUrl();
  const idToken = await bkashGrantToken();
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Authorization: idToken,
    'x-app-key': trimEnv('BKASH_APP_KEY'),
  };

  const res = await fetch(`${baseUrl}/checkout/execute`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ paymentID }),
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
  });
  const execData = (await res.json()) as Record<string, unknown>;
  const execAmount = parsePositiveAmount(execData.amount);
  if (
    res.ok &&
    isBkashSuccessCode(execData.statusCode) &&
    execData.transactionStatus === 'Completed' &&
    execData.trxID &&
    execAmount !== undefined
  ) {
    return {
      ok: true,
      trxId: String(execData.trxID),
      amount: execAmount,
      raw: execData,
    };
  }

  // Tokenized Checkout v1.2.0-beta query/status endpoint for reconciliation
  // (e.g. if execute timed out or returned statusCode 2062 "already completed").
  const qRes = await fetch(`${baseUrl}/checkout/payment/status`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ paymentID }),
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
  });
  const qData = (await qRes.json()) as Record<string, unknown>;
  const qAmount = parsePositiveAmount(qData.amount);
  return {
    ok:
      qRes.ok &&
      isBkashSuccessCode(qData.statusCode) &&
      qData.transactionStatus === 'Completed' &&
      Boolean(qData.trxID) &&
      qAmount !== undefined,
    trxId: qData.trxID ? String(qData.trxID) : undefined,
    amount: qAmount,
    raw: qData,
  };
}

// ============================================================================
// Official Nagad Merchant Payment Gateway v-1.0.0 Adapter
// ============================================================================

function getNagadBaseUrl(): string {
  return stripTrailingSlash(
    trimEnv('NAGAD_BASE_URL') ||
      'https://sandboxapi.nagad.com.bd/remote-payment-gateway-1.0/api/dfs'
  );
}

export function normalizePemKey(raw: string, type: 'PUBLIC KEY' | 'PRIVATE KEY'): string {
  const unescaped = raw.replace(/\\n/g, '\n').trim();
  if (unescaped.includes('-----BEGIN ')) {
    return unescaped;
  }
  const cleanB64 = unescaped.replace(/\s+/g, '');
  const lines = cleanB64.match(/.{1,64}/g) ?? [cleanB64];
  return `-----BEGIN ${type}-----\n${lines.join('\n')}\n-----END ${type}-----`;
}

export function encryptNagadSensitiveData(plaintextJson: string, nagadPublicKeyPem: string): string {
  const key = normalizePemKey(nagadPublicKeyPem, 'PUBLIC KEY');
  const encrypted = crypto.publicEncrypt(
    {
      key,
      padding: crypto.constants.RSA_PKCS1_PADDING,
    },
    Buffer.from(plaintextJson, 'utf8')
  );
  return encrypted.toString('base64');
}

export function decryptNagadSensitiveData(
  ciphertextBase64: string,
  merchantPrivateKeyPem: string
): string {
  const key = normalizePemKey(merchantPrivateKeyPem, 'PRIVATE KEY');
  const decrypted = crypto.privateDecrypt(
    {
      key,
      padding: crypto.constants.RSA_PKCS1_PADDING,
    },
    Buffer.from(ciphertextBase64, 'base64')
  );
  return decrypted.toString('utf8');
}

export function signNagadPayload(plaintextJson: string, merchantPrivateKeyPem: string): string {
  const key = normalizePemKey(merchantPrivateKeyPem, 'PRIVATE KEY');
  const sign = crypto.createSign('SHA256');
  sign.update(plaintextJson);
  sign.end();
  return sign.sign(key, 'base64');
}

export function verifyNagadSignature(
  plaintextJson: string,
  signatureBase64: string,
  nagadPublicKeyPem: string
): boolean {
  const key = normalizePemKey(nagadPublicKeyPem, 'PUBLIC KEY');
  const verify = crypto.createVerify('SHA256');
  verify.update(plaintextJson);
  verify.end();
  return verify.verify(key, signatureBase64, 'base64');
}

async function nagadInitializePayment(params: {
  orderId: string;
  amountBdt: number;
  clientIp: string;
  callbackUrl: string;
}) {
  const baseUrl = getNagadBaseUrl();
  const merchantId = trimEnv('NAGAD_MERCHANT_ID');
  const publicKey = trimEnv('NAGAD_PUBLIC_KEY');
  const privateKey = trimEnv('NAGAD_PRIVATE_KEY');
  const dateTime = formatNagadDateTime(new Date());

  const headers = {
    'Content-Type': 'application/json',
    'X-KM-Api-Version': 'v-1.0.0',
    'X-KM-IP-V4': params.clientIp,
    'X-KM-Client-Type': 'PC_WEB',
  };

  // Step 1: Initialize checkout session
  const challenge = crypto.randomBytes(16).toString('hex');
  const initPayload = JSON.stringify({
    merchantId,
    datetime: dateTime,
    orderId: params.orderId,
    challenge,
  });

  const initRes = await fetch(
    `${baseUrl}/check-out/initialize/${encodeURIComponent(merchantId)}/${encodeURIComponent(params.orderId)}`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        accountNumber: trimEnv('NAGAD_MERCHANT_NUMBER'),
        dateTime,
        sensitiveData: encryptNagadSensitiveData(initPayload, publicKey),
        signature: signNagadPayload(initPayload, privateKey),
      }),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    }
  );
  const initData = (await initRes.json()) as {
    sensitiveData?: string;
    signature?: string;
    paymentReferenceId?: string;
    challenge?: string;
    message?: string;
    reason?: string;
  };
  if (!initRes.ok) {
    throw new Error(`Nagad initialize failed: ${initData.message || initData.reason || initRes.status}`);
  }

  let paymentReferenceId = initData.paymentReferenceId;
  let serverChallenge = initData.challenge || challenge;

  if (initData.sensitiveData) {
    const decryptedJson = decryptNagadSensitiveData(initData.sensitiveData, privateKey);
    if (initData.signature && !verifyNagadSignature(decryptedJson, initData.signature, publicKey)) {
      throw new Error('Nagad initialize response signature verification failed');
    }
    const decrypted = JSON.parse(decryptedJson) as {
      paymentReferenceId?: string;
      challenge?: string;
    };
    paymentReferenceId = decrypted.paymentReferenceId;
    if (decrypted.challenge) {
      serverChallenge = decrypted.challenge;
    }
  }

  if (!paymentReferenceId) {
    throw new Error(
      `Nagad initialize missing paymentReferenceId: ${initData.message || initData.reason || 'unknown error'}`
    );
  }

  // Step 2: Complete checkout initialization to receive redirect callBackUrl
  const completePayload = JSON.stringify({
    merchantId,
    orderId: params.orderId,
    currencyCode: '050',
    amount: params.amountBdt.toFixed(2),
    challenge: serverChallenge,
  });

  const completeRes = await fetch(
    `${baseUrl}/check-out/complete/${encodeURIComponent(paymentReferenceId)}`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sensitiveData: encryptNagadSensitiveData(completePayload, publicKey),
        signature: signNagadPayload(completePayload, privateKey),
        merchantCallbackURL: params.callbackUrl,
      }),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    }
  );
  const completeData = (await completeRes.json()) as {
    status?: string;
    callBackUrl?: string;
    acceptUrl?: string;
    message?: string;
    reason?: string;
  };
  const redirectUrl = completeData.callBackUrl || completeData.acceptUrl;
  if (!completeRes.ok || completeData.status !== 'Success' || !redirectUrl) {
    throw new Error(
      `Nagad complete init failed: ${completeData.message || completeData.reason || completeRes.status}`
    );
  }

  return {
    paymentReferenceId,
    callBackUrl: redirectUrl,
    challenge: serverChallenge,
    raw: completeData,
  };
}

export async function nagadVerifyPayment(paymentRefId: string, clientIp = '127.0.0.1') {
  const baseUrl = getNagadBaseUrl();
  const res = await fetch(`${baseUrl}/verify/payment/${encodeURIComponent(paymentRefId)}`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'X-KM-Api-Version': 'v-1.0.0',
      'X-KM-IP-V4': clientIp,
      'X-KM-Client-Type': 'PC_WEB',
    },
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
  });
  const data = (await res.json()) as Record<string, unknown>;
  const amount = parsePositiveAmount(data.amount);
  return {
    ok: res.ok && data.status === 'Success' && Boolean(data.issuerPaymentRefNo) && amount !== undefined,
    trxId: data.issuerPaymentRefNo ? String(data.issuerPaymentRefNo) : undefined,
    amount,
    raw: data,
  };
}

// ============================================================================
// Unified Payment Initiation & Idempotent Server-Side Completion
// ============================================================================

export async function initiateWalletTopup(
  userId: string,
  amountBdt: number,
  requestedGateway: 'BKASH' | 'NAGAD' | 'SANDBOX',
  clientIp = '127.0.0.1'
) {
  const sandboxEnabled = isSandboxEnabled();
  const canUseLiveBkash = requestedGateway === 'BKASH' && isBkashConfigured();
  const canUseLiveNagad = requestedGateway === 'NAGAD' && isNagadConfigured();
  const isSandbox = !(canUseLiveBkash || canUseLiveNagad);

  if (requestedGateway === 'SANDBOX' && !sandboxEnabled) {
    throw Object.assign(new Error('Payment sandbox is disabled in this environment'), {
      status: 403,
      code: 'SANDBOX_DISABLED',
    });
  }
  if (isSandbox && !sandboxEnabled) {
    throw Object.assign(
      new Error(`${requestedGateway} gateway credentials are not configured and sandbox mode is disabled`),
      { status: 503, code: 'GATEWAY_NOT_CONFIGURED' }
    );
  }

  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const amount = roundMoney(amountBdt);
  const merchantInvoiceNo = `INV-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const appUrl = getAppUrl();

  const payment = await prisma.payment.create({
    data: {
      merchantInvoiceNo,
      userId,
      gateway: requestedGateway as PaymentGateway,
      purpose: 'WALLET_TOPUP',
      amountBdt: amount,
      status: 'INITIATED',
      isSandbox,
      verifiedServerSide: false,
      metadata: {
        requestedGateway,
        mode: isSandbox ? (requestedGateway === 'SANDBOX' ? 'SANDBOX' : 'SANDBOX_FALLBACK') : 'LIVE_GATEWAY',
      },
    },
  });

  if (canUseLiveBkash) {
    try {
      const idToken = await bkashGrantToken();
      const created = await bkashCreatePayment({
        idToken,
        amountBdt: amount,
        merchantInvoiceNumber: merchantInvoiceNo,
        payerReference: user.phone,
        callbackUrl: `${appUrl}/api/payments/bkash/callback`,
      });
      const updated = await prisma.payment.update({
        where: { id: payment.id },
        data: { gatewayPaymentId: created.paymentID, status: 'PENDING' },
      });
      await prisma.paymentAttempt.create({
        data: {
          paymentId: payment.id,
          eventType: 'INITIATE',
          isSuccess: true,
          responsePayload: created as object,
        },
      });
      return {
        payment: updated,
        checkoutMode: 'REDIRECT' as const,
        redirectUrl: created.bkashURL!,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'bKash initiation failed';
      await failPayment(payment.id, msg, `BKASH-INIT-FAIL-${payment.id}`);
      throw Object.assign(new Error(msg), { status: 502, code: 'GATEWAY_ERROR' });
    }
  }

  if (canUseLiveNagad) {
    try {
      const init = await nagadInitializePayment({
        orderId: merchantInvoiceNo,
        amountBdt: amount,
        clientIp,
        callbackUrl: `${appUrl}/api/payments/nagad/callback`,
      });
      const updated = await prisma.payment.update({
        where: { id: payment.id },
        data: {
          gatewayPaymentId: init.paymentReferenceId,
          status: 'PENDING',
          metadata: { challenge: init.challenge },
        },
      });
      await prisma.paymentAttempt.create({
        data: {
          paymentId: payment.id,
          eventType: 'INITIATE',
          isSuccess: true,
          responsePayload: init.raw as object,
        },
      });
      return {
        payment: updated,
        checkoutMode: 'REDIRECT' as const,
        redirectUrl: init.callBackUrl,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Nagad initiation failed';
      await failPayment(payment.id, msg, `NAGAD-INIT-FAIL-${payment.id}`);
      throw Object.assign(new Error(msg), { status: 502, code: 'GATEWAY_ERROR' });
    }
  }

  // Sandbox Mode
  const sandboxGatewayId = `SBX-PAY-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const updated = await prisma.payment.update({
    where: { id: payment.id },
    data: { gatewayPaymentId: sandboxGatewayId, status: 'PENDING', isSandbox: true },
  });
  await prisma.paymentAttempt.create({
    data: {
      paymentId: payment.id,
      eventType: 'INITIATE',
      isSuccess: true,
      responsePayload: { sandboxGatewayId, note: 'Sandbox simulation ready' },
    },
  });

  return {
    payment: updated,
    checkoutMode: 'SANDBOX' as const,
    redirectUrl: `${appUrl}/wallet?sandboxPaymentId=${payment.id}`,
  };
}

/**
 * Idempotently verifies and completes a payment server-side before crediting wallet.
 * Duplicate callbacks with the same idempotencyKey or already-completed payment are safely ignored.
 */
export async function finalizeVerifiedPayment(params: {
  paymentId: string;
  gatewayTrxId: string;
  verifiedAmountBdt: number;
  idempotencyKey: string;
  rawPayload?: Record<string, unknown>;
}) {
  return prisma.$transaction(async (tx) => {
    const existingAttempt = await tx.paymentAttempt.findUnique({
      where: { idempotencyKey: params.idempotencyKey },
    });
    if (existingAttempt) {
      const payment = await tx.payment.findUniqueOrThrow({ where: { id: params.paymentId } });
      return { payment, duplicate: true };
    }

    const payment = await tx.payment.findUniqueOrThrow({ where: { id: params.paymentId } });
    if (payment.status === 'COMPLETED') {
      await tx.paymentAttempt.create({
        data: {
          paymentId: payment.id,
          eventType: 'DUPLICATE_CALLBACK',
          idempotencyKey: params.idempotencyKey,
          isSuccess: true,
          requestPayload: (params.rawPayload ?? {}) as object,
        },
      });
      return { payment, duplicate: true };
    }

    if (Math.abs(roundMoney(Number(payment.amountBdt)) - roundMoney(params.verifiedAmountBdt)) > 0.01) {
      await tx.paymentAttempt.create({
        data: {
          paymentId: payment.id,
          eventType: 'VERIFY',
          idempotencyKey: params.idempotencyKey,
          isSuccess: false,
          errorMessage: `Amount mismatch: expected ${payment.amountBdt}, got ${params.verifiedAmountBdt}`,
        },
      });
      throw Object.assign(new Error('Payment amount verification mismatch'), {
        status: 400,
        code: 'PAYMENT_AMOUNT_MISMATCH',
      });
    }

    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: 'COMPLETED',
        gatewayTrxId: params.gatewayTrxId,
        verifiedServerSide: true,
        completedAt: new Date(),
      },
    });

    await tx.paymentAttempt.create({
      data: {
        paymentId: payment.id,
        eventType: 'VERIFY',
        idempotencyKey: params.idempotencyKey,
        httpStatus: 200,
        isSuccess: true,
        responsePayload: (params.rawPayload ?? { trxId: params.gatewayTrxId }) as object,
      },
    });

    const walletRes = await creditWalletTx(tx, {
      userId: payment.userId,
      amountBdt: Number(payment.amountBdt),
      type: 'TOP_UP',
      reference: `TOPUP-${payment.merchantInvoiceNo}`,
      description: `${payment.gateway} ${payment.isSandbox ? '(Sandbox) ' : ''}Wallet Top-Up`,
      gateway: payment.gateway,
      gatewayRef: params.gatewayTrxId,
      paymentId: payment.id,
      isSandbox: payment.isSandbox,
    });

    await tx.notification.create({
      data: {
        userId: payment.userId,
        audience: 'USER',
        type: 'PAYMENT_SUCCESS',
        title: 'Wallet Top-Up Successful',
        titleBn: 'ওয়ালেট রিচার্জ সফল হয়েছে',
        body: `৳${Number(payment.amountBdt).toFixed(2)} credited via ${payment.gateway}${payment.isSandbox ? ' (Sandbox)' : ''}.`,
        bodyBn: `${payment.gateway} এর মাধ্যমে ৳${Number(payment.amountBdt).toFixed(2)} যোগ হয়েছে।`,
        metadata: { paymentId: payment.id, trxId: params.gatewayTrxId },
      },
    });

    return { payment: updatedPayment, wallet: walletRes.wallet, duplicate: false };
  });
}

export async function failPayment(paymentId: string, reason: string, idempotencyKey?: string) {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
    if (payment.status === 'COMPLETED') {
      return payment;
    }
    const updated = await tx.payment.update({
      where: { id: paymentId },
      data: { status: 'FAILED', failedAt: new Date() },
    });
    await tx.paymentAttempt.create({
      data: {
        paymentId,
        eventType: 'CALLBACK',
        idempotencyKey: idempotencyKey ?? `FAIL-${paymentId}-${Date.now()}`,
        isSuccess: false,
        errorMessage: reason,
      },
    });
    return updated;
  });
}
