import crypto from 'node:crypto';
import { Redis } from 'ioredis';
import { prisma, PaymentGateway, type PrismaClient } from '../db/index.js';
import { formatNagadDateTime, roundMoney } from '../lib/shared.js';
import { postDoubleEntryTx } from './ledger.js';
import { creditWalletTx } from './wallet.js';

const GATEWAY_TIMEOUT_MS = 15_000;
const BKASH_TOKEN_EXPIRY_BUFFER_MS = 60_000;
const DEFAULT_BKASH_TOKEN_TTL_SEC = 3500;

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
  const flag = trimEnv('PAYMENT_SANDBOX_ENABLED').toLowerCase();
  if (flag === 'false') return false;
  if (flag === 'true') return true;
  // Fail closed in production when PAYMENT_SANDBOX_ENABLED is unset.
  return process.env.NODE_ENV !== 'production';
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

export function isSslcommerzConfigured(): boolean {
  return Boolean(trimEnv('SSLCOMMERZ_STORE_ID') && trimEnv('SSLCOMMERZ_STORE_PASSWORD'));
}

export function getGatewayFeePercent(gateway: PaymentGateway): number {
  const envName =
    gateway === 'BKASH'
      ? 'BKASH_FEE_PERCENT'
      : gateway === 'NAGAD'
        ? 'NAGAD_FEE_PERCENT'
        : gateway === 'SSLCOMMERZ'
          ? 'SSLCOMMERZ_FEE_PERCENT'
          : '';
  if (!envName) return 0;
  const raw = Number(trimEnv(envName));
  if (!Number.isFinite(raw) || raw < 0 || raw > 20) return 0;
  return raw;
}

export type GatewayAvailabilityMode = 'LIVE' | 'SANDBOX_FALLBACK' | 'DISABLED';

export function getPaymentGatewayStatus() {
  const sandboxEnabled = isSandboxEnabled();
  const bkashConfigured = isBkashConfigured();
  const nagadConfigured = isNagadConfigured();
  const sslcommerzConfigured = isSslcommerzConfigured();

  const resolveMode = (configured: boolean): GatewayAvailabilityMode =>
    configured ? 'LIVE' : sandboxEnabled ? 'SANDBOX_FALLBACK' : 'DISABLED';

  return {
    sandbox: {
      enabled: sandboxEnabled,
      mode: (sandboxEnabled ? 'SANDBOX' : 'DISABLED') as 'SANDBOX' | 'DISABLED',
    },
    bkash: {
      configured: bkashConfigured,
      env: trimEnv('BKASH_ENV') || (process.env.NODE_ENV === 'production' ? 'production' : 'sandbox'),
      mode: resolveMode(bkashConfigured),
    },
    nagad: {
      configured: nagadConfigured,
      env: trimEnv('NAGAD_ENV') || (process.env.NODE_ENV === 'production' ? 'production' : 'sandbox'),
      mode: resolveMode(nagadConfigured),
    },
    sslcommerz: {
      configured: sslcommerzConfigured,
      env:
        trimEnv('SSLCOMMERZ_ENV') ||
        (process.env.NODE_ENV === 'production' ? 'production' : 'sandbox'),
      mode: resolveMode(sslcommerzConfigured),
    },
  };
}

function parsePositiveAmount(val: unknown): number | undefined {
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? roundMoney(num) : undefined;
}

// ============================================================================
// Official bKash Tokenized Checkout API v1.2.0-beta Adapter (with Token Cache)
// ============================================================================

interface CachedBkashToken {
  idToken: string;
  refreshToken?: string;
  expiresAt: number;
}

const bkashTokenMemoryCache = new Map<string, CachedBkashToken>();
let sharedRedisClient: Redis | null = null;

function getOptionalRedis(): Redis | null {
  if (trimEnv('REDIS_MODE') !== 'redis' || !trimEnv('REDIS_URL')) return null;
  if (!sharedRedisClient) {
    sharedRedisClient = new Redis(trimEnv('REDIS_URL'), {
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      lazyConnect: true,
    });
    sharedRedisClient.on('error', () => {
      // Fall back gracefully to in-memory cache on transient Redis blips
    });
  }
  return sharedRedisClient;
}

export function clearBkashTokenCache() {
  bkashTokenMemoryCache.clear();
}

function getBkashCacheKey(): string {
  return `bkash:token:${getBkashBaseUrl()}|${trimEnv('BKASH_APP_KEY')}|${trimEnv('BKASH_USERNAME')}`;
}

export function getBkashBaseUrl(): string {
  const explicit = trimEnv('BKASH_BASE_URL');
  if (explicit) return stripTrailingSlash(explicit);
  return trimEnv('BKASH_ENV') === 'production'
    ? 'https://tokenized.pay.bka.sh/v1.2.0-beta/tokenized'
    : 'https://tokenized.sandbox.bka.sh/v1.2.0-beta/tokenized';
}

function isBkashSuccessCode(statusCode: unknown): boolean {
  return statusCode === undefined || String(statusCode) === '0000';
}

async function readCachedBkashToken(cacheKey: string): Promise<CachedBkashToken | null> {
  if (process.env.NODE_ENV === 'test') return null;
  const mem = bkashTokenMemoryCache.get(cacheKey);
  if (mem) return mem;

  const redis = getOptionalRedis();
  if (!redis) return null;
  try {
    const raw = await redis.get(cacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedBkashToken;
    if (parsed?.idToken && typeof parsed.expiresAt === 'number') {
      bkashTokenMemoryCache.set(cacheKey, parsed);
      return parsed;
    }
  } catch {
    // Ignore Redis read failures
  }
  return null;
}

async function writeCachedBkashToken(cacheKey: string, entry: CachedBkashToken): Promise<void> {
  if (process.env.NODE_ENV === 'test') return;
  bkashTokenMemoryCache.set(cacheKey, entry);

  const redis = getOptionalRedis();
  if (!redis) return;
  try {
    const ttlSec = Math.max(30, Math.floor((entry.expiresAt - Date.now()) / 1000));
    await redis.set(cacheKey, JSON.stringify(entry), 'EX', ttlSec);
  } catch {
    // Ignore Redis write failures
  }
}

async function bkashGrantTokenRequest(): Promise<CachedBkashToken> {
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
    refresh_token?: string;
    expires_in?: number;
    statusCode?: string;
    statusMessage?: string;
  };
  if (!res.ok || !isBkashSuccessCode(data.statusCode) || !data.id_token) {
    throw new Error(
      `bKash token grant failed: ${data.statusMessage || data.statusCode || res.status}`
    );
  }
  const ttlSec =
    typeof data.expires_in === 'number' && data.expires_in > 60
      ? data.expires_in
      : DEFAULT_BKASH_TOKEN_TTL_SEC;
  return {
    idToken: data.id_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + ttlSec * 1000,
  };
}

async function bkashRefreshTokenRequest(refreshToken: string): Promise<CachedBkashToken | null> {
  const baseUrl = getBkashBaseUrl();
  try {
    const res = await fetch(`${baseUrl}/checkout/token/refresh`, {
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
        refresh_token: refreshToken,
      }),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });
    const data = (await res.json()) as {
      id_token?: string;
      refresh_token?: string;
      expires_in?: number;
      statusCode?: string;
    };
    if (!res.ok || !isBkashSuccessCode(data.statusCode) || !data.id_token) {
      return null;
    }
    const ttlSec =
      typeof data.expires_in === 'number' && data.expires_in > 60
        ? data.expires_in
        : DEFAULT_BKASH_TOKEN_TTL_SEC;
    return {
      idToken: data.id_token,
      refreshToken: data.refresh_token || refreshToken,
      expiresAt: Date.now() + ttlSec * 1000,
    };
  } catch {
    return null;
  }
}

export async function bkashGrantToken(forceRefresh = false): Promise<string> {
  const cacheKey = getBkashCacheKey();
  if (!forceRefresh) {
    const cached = await readCachedBkashToken(cacheKey);
    if (cached && cached.expiresAt - BKASH_TOKEN_EXPIRY_BUFFER_MS > Date.now()) {
      return cached.idToken;
    }
    if (cached?.refreshToken) {
      const refreshed = await bkashRefreshTokenRequest(cached.refreshToken);
      if (refreshed) {
        await writeCachedBkashToken(cacheKey, refreshed);
        return refreshed.idToken;
      }
    }
  }

  const fresh = await bkashGrantTokenRequest();
  await writeCachedBkashToken(cacheKey, fresh);
  return fresh.idToken;
}

async function bkashAuthorizedPost(
  path: string,
  body: Record<string, unknown>
): Promise<{ res: Response; data: Record<string, unknown> }> {
  const baseUrl = getBkashBaseUrl();
  let idToken = await bkashGrantToken(false);

  const call = (token: string) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: token,
        'x-app-key': trimEnv('BKASH_APP_KEY'),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });

  let res = await call(idToken);
  if (res.status === 401) {
    clearBkashTokenCache();
    idToken = await bkashGrantToken(true);
    res = await call(idToken);
  }
  const data = (await res.json()) as Record<string, unknown>;
  return { res, data };
}

async function bkashCreatePayment(params: {
  amountBdt: number;
  merchantInvoiceNumber: string;
  payerReference: string;
  callbackUrl: string;
}) {
  const { res, data } = await bkashAuthorizedPost('/checkout/create', {
    mode: '0011',
    payerReference: params.payerReference,
    callbackURL: params.callbackUrl,
    amount: params.amountBdt.toFixed(2),
    currency: 'BDT',
    intent: 'sale',
    merchantInvoiceNumber: params.merchantInvoiceNumber,
  });

  if (!res.ok || !isBkashSuccessCode(data.statusCode) || !data.paymentID || !data.bkashURL) {
    throw new Error(
      `bKash create payment failed: ${String(data.statusMessage || data.statusCode || res.status)}`
    );
  }
  return data as { paymentID: string; bkashURL: string };
}

export async function bkashQueryStatus(paymentID: string) {
  const { res: qRes, data: qData } = await bkashAuthorizedPost('/checkout/payment/status', {
    paymentID,
  });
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

export async function bkashExecuteAndQuery(paymentID: string) {
  const baseUrl = getBkashBaseUrl();
  let idToken = await bkashGrantToken(false);

  const postWithToken = async (path: string) => {
    const call = (token: string) =>
      fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: token,
          'x-app-key': trimEnv('BKASH_APP_KEY'),
        },
        body: JSON.stringify({ paymentID }),
        signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      });

    let res = await call(idToken);
    if (res.status === 401) {
      clearBkashTokenCache();
      idToken = await bkashGrantToken(true);
      res = await call(idToken);
    }
    const data = (await res.json()) as Record<string, unknown>;
    return { res, data };
  };

  const { res, data: execData } = await postWithToken('/checkout/execute');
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

  // Reuse the same token for query/status fallback (handles timeout or statusCode 2062).
  const { res: qRes, data: qData } = await postWithToken('/checkout/payment/status');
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

export async function bkashRefundPayment(params: {
  paymentID: string;
  trxID: string;
  amountBdt: number;
  sku?: string;
  reason: string;
}) {
  const { res, data } = await bkashAuthorizedPost('/checkout/payment/refund', {
    paymentID: params.paymentID,
    amount: roundMoney(params.amountBdt).toFixed(2),
    trxID: params.trxID,
    sku: params.sku || 'WASHFLOW-REFUND',
    reason: params.reason.slice(0, 200),
  });
  if (
    !res.ok ||
    !isBkashSuccessCode(data.statusCode) ||
    data.transactionStatus !== 'Completed' ||
    !data.refundTrxID
  ) {
    throw new Error(
      `bKash refund failed: ${String(data.statusMessage || data.statusCode || res.status)}`
    );
  }
  return {
    refundTrxId: String(data.refundTrxID),
    raw: data,
  };
}

// ============================================================================
// Official Nagad Merchant Payment Gateway v-1.0.0 Adapter
// ============================================================================

export function getNagadBaseUrl(): string {
  const explicit = trimEnv('NAGAD_BASE_URL');
  if (explicit) return stripTrailingSlash(explicit);
  return trimEnv('NAGAD_ENV') === 'production'
    ? 'https://api.nagad.com.bd/remote-payment-gateway-1.0/api/dfs'
    : 'https://sandboxapi.nagad.com.bd/remote-payment-gateway-1.0/api/dfs';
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
    ok:
      res.ok &&
      data.status === 'Success' &&
      Boolean(data.issuerPaymentRefNo) &&
      amount !== undefined,
    trxId: data.issuerPaymentRefNo ? String(data.issuerPaymentRefNo) : undefined,
    amount,
    raw: data,
  };
}

// ============================================================================
// Official SSLCommerz API v4 Adapter (Cards, bKash, Nagad, Rocket, Upay, Bank)
// ============================================================================

export function getSslcommerzBaseUrl(): string {
  const explicit = trimEnv('SSLCOMMERZ_BASE_URL');
  if (explicit) return stripTrailingSlash(explicit);
  return trimEnv('SSLCOMMERZ_ENV') === 'production'
    ? 'https://securepay.sslcommerz.com'
    : 'https://sandbox.sslcommerz.com';
}

export async function sslcommerzInitSession(params: {
  tranId: string;
  amountBdt: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  appUrl: string;
}) {
  const baseUrl = getSslcommerzBaseUrl();
  const body = new URLSearchParams({
    store_id: trimEnv('SSLCOMMERZ_STORE_ID'),
    store_passwd: trimEnv('SSLCOMMERZ_STORE_PASSWORD'),
    total_amount: roundMoney(params.amountBdt).toFixed(2),
    currency: 'BDT',
    tran_id: params.tranId,
    success_url: `${params.appUrl}/api/payments/sslcommerz/callback?status=success`,
    fail_url: `${params.appUrl}/api/payments/sslcommerz/callback?status=failed`,
    cancel_url: `${params.appUrl}/api/payments/sslcommerz/callback?status=cancelled`,
    ipn_url: `${params.appUrl}/api/payments/sslcommerz/ipn`,
    cus_name: params.customerName,
    cus_email: params.customerEmail,
    cus_add1: 'Dhaka, Bangladesh',
    cus_city: 'Dhaka',
    cus_country: 'Bangladesh',
    cus_phone: params.customerPhone,
    shipping_method: 'NO',
    product_name: 'WashFlow Wallet Top-Up',
    product_category: 'Laundry Service',
    product_profile: 'non-physical-goods',
  });

  const res = await fetch(`${baseUrl}/gwprocess/v4/api.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
  });
  const data = (await res.json()) as {
    status?: string;
    GatewayPageURL?: string;
    sessionkey?: string;
    failedreason?: string;
  };
  if (!res.ok || data.status !== 'SUCCESS' || !data.GatewayPageURL) {
    throw new Error(`SSLCommerz init failed: ${data.failedreason || data.status || res.status}`);
  }
  return {
    gatewayPageUrl: data.GatewayPageURL,
    sessionKey: data.sessionkey || params.tranId,
    raw: data,
  };
}

export async function sslcommerzValidateOrder(valId: string) {
  const baseUrl = getSslcommerzBaseUrl();
  const url = new URL(`${baseUrl}/validator/api/validationserverAPI.php`);
  url.searchParams.set('val_id', valId);
  url.searchParams.set('store_id', trimEnv('SSLCOMMERZ_STORE_ID'));
  url.searchParams.set('store_passwd', trimEnv('SSLCOMMERZ_STORE_PASSWORD'));
  url.searchParams.set('format', 'json');

  const res = await fetch(url.toString(), {
    method: 'GET',
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
  });
  const data = (await res.json()) as Record<string, unknown>;
  const amount = parsePositiveAmount(data.currency_amount ?? data.amount);
  const status = String(data.status || '');
  const valid = status === 'VALID' || status === 'VALIDATED';
  const currency = String(data.currency_type ?? data.currency ?? '');

  return {
    ok: res.ok && valid && currency === 'BDT' && amount !== undefined && Boolean(data.bank_tran_id || data.val_id),
    tranId: data.tran_id ? String(data.tran_id) : undefined,
    trxId: String(data.bank_tran_id || data.val_id || ''),
    amount,
    currency,
    status,
    raw: data,
  };
}

// ============================================================================
// Unified Payment Initiation & Idempotent Server-Side Completion
// ============================================================================

export async function initiateWalletTopup(
  userId: string,
  amountBdt: number,
  requestedGateway: 'BKASH' | 'NAGAD' | 'SSLCOMMERZ' | 'SANDBOX',
  clientIp = '127.0.0.1'
) {
  const sandboxEnabled = isSandboxEnabled();
  const canUseLiveBkash = requestedGateway === 'BKASH' && isBkashConfigured();
  const canUseLiveNagad = requestedGateway === 'NAGAD' && isNagadConfigured();
  const canUseLiveSsl = requestedGateway === 'SSLCOMMERZ' && isSslcommerzConfigured();
  const isSandbox = !(canUseLiveBkash || canUseLiveNagad || canUseLiveSsl);

  if (requestedGateway === 'SANDBOX' && !sandboxEnabled) {
    throw Object.assign(new Error('Payment sandbox is disabled in this environment'), {
      status: 403,
      code: 'SANDBOX_DISABLED',
    });
  }
  if (isSandbox && !sandboxEnabled) {
    throw Object.assign(
      new Error(
        `${requestedGateway} gateway credentials are not configured and sandbox mode is disabled`
      ),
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
        mode: isSandbox
          ? requestedGateway === 'SANDBOX'
            ? 'SANDBOX'
            : 'SANDBOX_FALLBACK'
          : 'LIVE_GATEWAY',
      },
    },
  });

  if (canUseLiveBkash) {
    try {
      const created = await bkashCreatePayment({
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
        redirectUrl: created.bkashURL,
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

  if (canUseLiveSsl) {
    try {
      const init = await sslcommerzInitSession({
        tranId: merchantInvoiceNo,
        amountBdt: amount,
        customerName: user.fullName,
        customerEmail: user.email || `${user.phone.replace(/[^\d]/g, '')}@customer.washflow.local`,
        customerPhone: user.phone,
        appUrl,
      });
      const updated = await prisma.payment.update({
        where: { id: payment.id },
        data: {
          gatewayPaymentId: init.sessionKey,
          status: 'PENDING',
          metadata: { sessionKey: init.sessionKey },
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
        redirectUrl: init.gatewayPageUrl,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SSLCommerz initiation failed';
      await failPayment(payment.id, msg, `SSL-INIT-FAIL-${payment.id}`);
      throw Object.assign(new Error(msg), { status: 502, code: 'GATEWAY_ERROR' });
    }
  }

  // Sandbox Mode (only reachable when isSandboxEnabled() is true)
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
 * Automatically posts gateway fee journal entry (5100) for live gateway settlements.
 */
export async function finalizeVerifiedPayment(params: {
  paymentId: string;
  gatewayTrxId: string;
  verifiedAmountBdt: number;
  idempotencyKey: string;
  rawPayload?: Record<string, unknown>;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? prisma;
  return db.$transaction(async (tx) => {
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

    if (
      Math.abs(roundMoney(Number(payment.amountBdt)) - roundMoney(params.verifiedAmountBdt)) > 0.01
    ) {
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

    const feePercent = payment.isSandbox ? 0 : getGatewayFeePercent(payment.gateway);
    const gatewayFeeBdt =
      feePercent > 0 ? roundMoney((Number(payment.amountBdt) * feePercent) / 100) : 0;

    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: 'COMPLETED',
        gatewayTrxId: params.gatewayTrxId,
        gatewayFeeBdt,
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

    if (gatewayFeeBdt > 0) {
      const assetCode =
        payment.gateway === 'BKASH'
          ? '1010'
          : payment.gateway === 'NAGAD'
            ? '1020'
            : payment.gateway === 'SSLCOMMERZ'
              ? '1030'
              : '1000';
      await postDoubleEntryTx(tx, {
        referenceType: 'PAYMENT',
        referenceId: payment.id,
        gateway: payment.gateway,
        gatewayRef: params.gatewayTrxId,
        customerId: payment.userId,
        isSandbox: false,
        entries: [
          {
            accountCode: '5100',
            direction: 'DEBIT',
            amountBdt: gatewayFeeBdt,
            description: `${payment.gateway} gateway fee (${feePercent}%) on ${payment.merchantInvoiceNo}`,
          },
          {
            accountCode: assetCode,
            direction: 'CREDIT',
            amountBdt: gatewayFeeBdt,
            description: `Fee deducted from ${payment.gateway} receivable`,
          },
        ],
      });
    }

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

export async function failPayment(
  paymentId: string,
  reason: string,
  idempotencyKey?: string,
  prismaClient?: PrismaClient
) {
  const db = prismaClient ?? prisma;
  return db.$transaction(async (tx) => {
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

/**
 * Reconciles abandoned PENDING live payments (e.g. customer closed browser before callback redirect).
 * Checks bKash/Nagad status APIs for payments older than 2 minutes and expires unverified ones after 60 minutes.
 */
export async function reconcilePendingPayments(prismaClient?: PrismaClient) {
  const db = prismaClient ?? prisma;
  const now = Date.now();
  const minAge = new Date(now - 2 * 60 * 1000);
  const expireAge = new Date(now - 60 * 60 * 1000);

  const pending = await db.payment.findMany({
    where: {
      status: 'PENDING',
      isSandbox: false,
      gatewayPaymentId: { not: null },
      createdAt: { lt: minAge },
      gateway: { in: ['BKASH', 'NAGAD'] },
    },
    take: 25,
  });

  let reconciled = 0;
  let expired = 0;

  for (const payment of pending) {
    const refId = payment.gatewayPaymentId!;
    try {
      if (payment.gateway === 'BKASH' && isBkashConfigured()) {
        const check = await bkashQueryStatus(refId);
        if (check.ok && check.trxId && check.amount !== undefined) {
          await finalizeVerifiedPayment({
            paymentId: payment.id,
            gatewayTrxId: check.trxId,
            verifiedAmountBdt: check.amount,
            idempotencyKey: `RECON-BKASH-${refId}-${check.trxId}`,
            rawPayload: check.raw,
            prismaClient: db,
          });
          reconciled++;
          continue;
        }
      } else if (payment.gateway === 'NAGAD' && isNagadConfigured()) {
        const check = await nagadVerifyPayment(refId);
        if (check.ok && check.trxId && check.amount !== undefined) {
          await finalizeVerifiedPayment({
            paymentId: payment.id,
            gatewayTrxId: check.trxId,
            verifiedAmountBdt: check.amount,
            idempotencyKey: `RECON-NAGAD-${refId}-${check.trxId}`,
            rawPayload: check.raw,
            prismaClient: db,
          });
          reconciled++;
          continue;
        }
      }

      if (payment.createdAt < expireAge) {
        await failPayment(
          payment.id,
          'Abandoned payment expired after 60 minutes without gateway confirmation',
          `RECON-EXP-${payment.id}`,
          db
        );
        expired++;
      }
    } catch (err) {
      console.error(`[Payment Reconciliation] Error on payment ${payment.id}:`, err);
    }
  }

  return { checked: pending.length, reconciled, expired };
}
