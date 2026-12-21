# Project Plan — WashFlow BD Smart Laundromat & IoT Automation Platform

## Business Profile
- **Business Type**: Smart Self-Service Laundromat
- **Country / Currency / Timezone**: Bangladesh / BDT (`৳`) / `Asia/Dhaka`
- **Languages**: English (`en`) & Bangla (`bn`)
- **Initial Scale**: 1 Flagship Branch (`DHK-01`), 1–5 Washing Machines (multi-branch & expandable schema)

## Implementation Stages
1. Monorepo foundation (`apps/web`, `apps/worker`, `packages/database`, `packages/shared`, `packages/validation`)
2. PostgreSQL Prisma schema (40+ models, immutable financial ledger, transactional outbox)
3. Authentication, Bangladesh phone validation, OTP verification, and role-based access control (RBAC)
4. Customer website, responsive landing page, PWA, QR machine identification (`/m/[slug]`), and dashboard
5. Machine management, configurable wash cycles (30/45/60m+), 3-minute hold booking engine, waiting list, and policies
6. Wallet, bKash Tokenized Checkout adapter, Nagad Merchant API adapter, Payment Sandbox, and double-entry ledger
7. Persistent MQTT worker, ESP32 heartbeat/ACK/telemetry handlers, offline & ACK reconciliation watchdogs
8. Arduino/PlatformIO ESP32 firmware with test-LED mode and mandatory hardware safety interlocks
9. Administration dashboard with Recharts analytics, inventory, expenses, maintenance, CSV/XLSX exports
10. Google Sheets 9-tab asynchronous synchronization via transactional outbox + BullMQ
11. Automated unit, integration, E2E, and failure-scenario tests (`vitest`)
12. Docker, Docker Compose, Mosquitto ACL/TLS configuration, and full documentation
