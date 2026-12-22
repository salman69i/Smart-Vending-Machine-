# Payment Gateway Integration — bKash, Nagad & Sandbox

## 1. Payment Sandbox Mode (Local Development)
When `PAYMENT_SANDBOX_ENABLED=true` and live merchant credentials are absent:
- Wallet top-ups enter Sandbox mode (`isSandbox: true` on `Payment`, `WalletTransaction`, and `LedgerEntry`).
- `/wallet` displays an explicit **Sandbox Simulator** allowing you to test:
  - `SUCCESS` (server-side verification + wallet credit + double-entry ledger)
  - `FAIL` (marks payment failed; wallet unchanged)
  - `DELAYED_SUCCESS` (simulates callback latency)
  - `DUPLICATE_CALLBACK` (verifies idempotency guard ignores replay)

## 2. bKash Tokenized Checkout API (v1.2.0-beta)
Required environment variables (obtained after bKash merchant onboarding):
- `BKASH_ENV=sandbox` or `production`
- `BKASH_BASE_URL` (`https://tokenized.sandbox.bka.sh/v1.2.0-beta/tokenized` or live URL)
- `BKASH_APP_KEY`, `BKASH_APP_SECRET`, `BKASH_USERNAME`, `BKASH_PASSWORD`
Workflow implemented in `apps/web/src/server/payments.ts`:
1. `POST /checkout/token/grant` (cached with `POST /checkout/token/refresh`)
2. `POST /checkout/create`
3. Customer authorizes on bKash URL → redirects to `/api/payments/bkash/callback`
4. Backend executes `POST /checkout/execute` and falls back to `POST /checkout/payment/status` before crediting wallet.
5. Background watchdog reconciles abandoned `PENDING` payments older than 2 minutes.

## 3. Nagad Merchant Payment Gateway API (v-1.0.0)
Required environment variables (obtained after Nagad merchant onboarding):
- `NAGAD_ENV=sandbox` or `production`
- `NAGAD_BASE_URL`
- `NAGAD_MERCHANT_ID`, `NAGAD_MERCHANT_NUMBER`
- `NAGAD_PUBLIC_KEY` (Nagad Gateway RSA-2048 Public Key PEM)
- `NAGAD_PRIVATE_KEY` (Merchant RSA-2048 Private Key PEM)
Cryptographic implementation:
- Encrypts `sensitiveData` JSON (`merchantId`, `orderId`, `currencyCode: "050"`, `amount`, `challenge`) using RSA/ECB/PKCS1Padding.
- Signs plaintext payload using `SHA256withRSA`.
- Formats `dateTime` (`yyyyMMddHHmmss`) strictly in `Asia/Dhaka` timezone.
- Verifies completion server-side via `GET /verify/payment/{paymentRefId}` before crediting wallet.
