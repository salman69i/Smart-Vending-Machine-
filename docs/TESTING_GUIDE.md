# Testing & Quality Assurance Guide

## Test Suites (`Vitest`)
- `tests/unit`: Pure domain logic (price calculation, promo caps, refund cutoffs, BD phone normalization, MQTT topic parser, Zod validation, RBAC role permissions)
- `tests/integration`: Real database operations using local PostgreSQL (`PGlite` wire-protocol server), concurrent booking conflict prevention, atomic wallet debit concurrency, idempotent duplicate payment callbacks, double-entry ledger balance, outbox retries
- `tests/e2e`: Full end-to-end customer + admin + MQTT + simulated ESP32 journey and failure scenarios (device offline, missing ACK reconciliation, expired command, expired 3-minute hold, Google Sheets dry-run sync, unauthorized admin access)

## Running Tests
```bash
npm test
npm run test:unit
npm run test:integration
npm run test:e2e
```
