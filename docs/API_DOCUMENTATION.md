# REST & Real-Time API Documentation

All APIs return consistent JSON envelopes:
- Success: `{ "ok": true, "data": ... }`
- Error: `{ "ok": false, "error": { "code": "...", "message": "..." } }`

## Endpoints

### Health & Realtime
- `GET /api/health` — Database & runtime status check
- `POST /api/internal/realtime` — Internal worker-to-Socket.IO bridge (`x-worker-secret`)

### Authentication
- `POST /api/auth/register` — Register customer with BD phone normalization (`+8801XXXXXXXXX`)
- `POST /api/auth/login` — Authenticate via phone or email; sets HTTP-only JWT session cookie
- `POST /api/auth/logout` — Revoke session & clear cookie
- `GET / PATCH /api/auth/me` — Fetch or update authenticated profile & language preference
- `POST /api/auth/verify-phone` — Verify 6-digit OTP (`123456` in sandbox mode) or resend OTP
- `POST /api/auth/password-reset` — Request or complete password reset

### Machines & QR
- `GET /api/machines` — List branches, machines, live device statuses, and active cycles
- `GET /api/machines/[id]/availability?date=YYYY-MM-DD&durationMinutes=45` — 30-min slot grid in `Asia/Dhaka`
- `GET /api/machines/qr/[slug]` — Public machine QR lookup (contains no privileged tokens)

### Bookings & Waiting List
- `GET /api/bookings` — Authenticated customer booking history
- `POST /api/bookings/holds` — Lock a machine slot for configurable 3 minutes (`BookingHold`)
- `POST /api/bookings/confirm` — Atomically debit BDT wallet & convert hold into `CONFIRMED` booking
- `POST /api/bookings/[id]/cancel` — Cancel booking with policy-based refund credit & waitlist promotion
- `POST /api/bookings/[id]/reschedule` — Reschedule confirmed booking with conflict validation
- `GET / POST /api/waitlist` — View or join waiting list for full slots

### Wallet & Payments
- `GET /api/wallet` — Wallet balance, immutable transactions, payments, refunds
- `POST /api/payments/initiate` — Initiate wallet top-up via `SANDBOX`, `BKASH`, or `NAGAD`
- `POST /api/payments/sandbox/simulate` — Simulate `SUCCESS`, `FAIL`, `DELAYED_SUCCESS`, or `DUPLICATE_CALLBACK`
- `GET /api/payments/bkash/callback` — bKash callback handler with server-side Execute/Query verification
- `GET /api/payments/nagad/callback` — Nagad callback handler with server-side Verify API check

### IoT Control
- `POST /api/iot/start` — Enforce 10-point authorization & dispatch `START` command via outbox
- `GET / POST /api/iot/commands` — Staff/operator command history & `STOP`, `RESET`, `EMERGENCY_STOP`, `STATUS_REQUEST`

### Administration (RBAC Permission Protected)
- `GET /api/admin/overview` — KPIs, gross vs net profit, daily Recharts series, utilization
- `GET / POST / PATCH /api/admin/machines` — Manage machines & provision ESP32 MQTT accounts
- `GET / POST / PATCH /api/admin/cycles` — Configure wash cycles & BDT pricing
- `GET /api/admin/bookings` — View all branch bookings
- `GET / PATCH /api/admin/customers` — Customer list & wallet freeze/unfreeze
- `GET / POST /api/admin/staff` — Staff directory & RBAC role creation
- `GET / POST /api/admin/payments` — Payments, double-entry ledger, manual refunds
- `GET / POST / PATCH /api/admin/maintenance` — Maintenance tickets & safety inspection sign-off
- `GET / POST / PATCH /api/admin/inventory` — Detergent/parts stock & low-stock alerts
- `GET / POST /api/admin/expenses` — Operating expenses posted to ledger
- `GET / PUT /api/admin/policies` — Configurable hold, refund cutoff, ACK timeout, offline thresholds
- `GET / POST /api/admin/sheets/sync` — Google Sheets sync status & manual full resync trigger
- `GET /api/admin/reports/export?format=csv|xlsx&dataset=bookings|payments` — Download CSV/XLSX reports
- `GET /api/admin/audit-logs` — Security & administrative override audit trail
