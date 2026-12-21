import { describe, it, expect, vi, afterEach } from 'vitest';
import crypto from 'node:crypto';
import { formatNagadDateTime } from '../../src/lib/shared.js';
import {
  bkashExecuteAndQuery,
  decryptNagadSensitiveData,
  encryptNagadSensitiveData,
  getPaymentGatewayStatus,
  initiateWalletTopup,
  isBkashConfigured,
  isNagadConfigured,
  nagadVerifyPayment,
  normalizePemKey,
  signNagadPayload,
  verifyNagadSignature,
} from '../../src/server/payments.js';

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
});

describe('Payment Gateways (bKash, Nagad, Sandbox)', () => {
  it('formats Nagad timestamps at midnight Dhaka time as 00 (never 24)', () => {
    // 2026-12-21T18:05:09Z is 2026-12-22 00:05:09 in Asia/Dhaka (+06:00)
    const midnightDhaka = new Date('2026-12-21T18:05:09Z');
    expect(formatNagadDateTime(midnightDhaka)).toBe('20261222000509');
  });

  it('normalizes PEM keys and round-trips Nagad RSA encryption and SHA256 signing', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const rawPublicB64 = publicKey
      .replace(/-----BEGIN PUBLIC KEY-----/, '')
      .replace(/-----END PUBLIC KEY-----/, '')
      .replace(/\s+/g, '');
    const escapedPrivate = privateKey.replace(/\n/g, '\\n');

    expect(normalizePemKey(rawPublicB64, 'PUBLIC KEY')).toContain('-----BEGIN PUBLIC KEY-----');
    expect(normalizePemKey(escapedPrivate, 'PRIVATE KEY')).toContain('\n');

    const payload = JSON.stringify({ merchantId: 'M1', orderId: 'INV-1', amount: '150.00' });
    const encrypted = encryptNagadSensitiveData(payload, rawPublicB64);
    const decrypted = decryptNagadSensitiveData(encrypted, escapedPrivate);
    expect(decrypted).toBe(payload);

    const sig = signNagadPayload(payload, escapedPrivate);
    expect(verifyNagadSignature(payload, sig, rawPublicB64)).toBe(true);
    expect(verifyNagadSignature(payload + 'x', sig, rawPublicB64)).toBe(false);
  });

  it('treats whitespace-only credentials as unconfigured and reports gateway modes accurately', () => {
    process.env.PAYMENT_SANDBOX_ENABLED = 'true';
    process.env.BKASH_APP_KEY = '   ';
    process.env.BKASH_APP_SECRET = 'secret';
    process.env.BKASH_USERNAME = 'user';
    process.env.BKASH_PASSWORD = 'pass';
    process.env.NAGAD_MERCHANT_ID = '';
    process.env.NAGAD_PUBLIC_KEY = 'pub';
    process.env.NAGAD_PRIVATE_KEY = 'priv';

    expect(isBkashConfigured()).toBe(false);
    expect(isNagadConfigured()).toBe(false);
    expect(getPaymentGatewayStatus().bkash.mode).toBe('SANDBOX_FALLBACK');
    expect(getPaymentGatewayStatus().nagad.mode).toBe('SANDBOX_FALLBACK');

    process.env.PAYMENT_SANDBOX_ENABLED = 'false';
    expect(getPaymentGatewayStatus().bkash.mode).toBe('DISABLED');
    expect(getPaymentGatewayStatus().nagad.mode).toBe('DISABLED');
    expect(getPaymentGatewayStatus().sandbox.mode).toBe('DISABLED');
  });

  it('refuses silent sandbox fallback when PAYMENT_SANDBOX_ENABLED=false', async () => {
    process.env.PAYMENT_SANDBOX_ENABLED = 'false';
    process.env.BKASH_APP_KEY = '';
    process.env.NAGAD_MERCHANT_ID = '';

    await expect(initiateWalletTopup('user-1', 200, 'SANDBOX')).rejects.toMatchObject({
      code: 'SANDBOX_DISABLED',
      status: 403,
    });
    await expect(initiateWalletTopup('user-1', 200, 'BKASH')).rejects.toMatchObject({
      code: 'GATEWAY_NOT_CONFIGURED',
      status: 503,
    });
    await expect(initiateWalletTopup('user-1', 200, 'NAGAD')).rejects.toMatchObject({
      code: 'GATEWAY_NOT_CONFIGURED',
      status: 503,
    });
  });

  it('checks bKash statusCode and reconciles via POST /checkout/payment/status', async () => {
    process.env.BKASH_BASE_URL = 'https://tokenized.sandbox.bka.sh/v1.2.0-beta/tokenized/';
    process.env.BKASH_APP_KEY = 'k';
    process.env.BKASH_APP_SECRET = 's';
    process.env.BKASH_USERNAME = 'u';
    process.env.BKASH_PASSWORD = 'p';

    const calls: Array<{ url: string; method?: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, method: init?.method });
        if (url.endsWith('/checkout/token/grant')) {
          return new Response(JSON.stringify({ statusCode: '0000', id_token: 'tok-123' }), {
            status: 200,
          });
        }
        if (url.endsWith('/checkout/execute')) {
          // Simulate HTTP 200 error code 2062 (already completed)
          return new Response(
            JSON.stringify({ statusCode: '2062', statusMessage: 'Already completed' }),
            { status: 200 }
          );
        }
        if (url.endsWith('/checkout/payment/status')) {
          return new Response(
            JSON.stringify({
              statusCode: '0000',
              transactionStatus: 'Completed',
              trxID: 'BKTRX999',
              amount: '300.00',
            }),
            { status: 200 }
          );
        }
        return new Response('{}', { status: 404 });
      })
    );

    const res = await bkashExecuteAndQuery('PAY-123');
    expect(res).toMatchObject({ ok: true, trxId: 'BKTRX999', amount: 300 });
    expect(calls[2]).toEqual({
      url: 'https://tokenized.sandbox.bka.sh/v1.2.0-beta/tokenized/checkout/payment/status',
      method: 'POST',
    });
  });

  it('verifies Nagad payments via GET /verify/payment/{paymentRefId}', async () => {
    process.env.NAGAD_BASE_URL =
      'https://sandboxapi.nagad.com.bd/remote-payment-gateway-1.0/api/dfs/';

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          status: 'Success',
          issuerPaymentRefNo: 'NGDTRX001',
          amount: '450.50',
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await nagadVerifyPayment('REF-ABC', '127.0.0.1');
    expect(res).toMatchObject({ ok: true, trxId: 'NGDTRX001', amount: 450.5 });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://sandboxapi.nagad.com.bd/remote-payment-gateway-1.0/api/dfs/verify/payment/REF-ABC',
      expect.objectContaining({ method: 'GET' })
    );
  });
});
