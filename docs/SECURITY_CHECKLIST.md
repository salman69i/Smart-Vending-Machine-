# Security & Data Protection Checklist

## Implemented Protections
- [x] Password hashing with `bcryptjs` (cost factor 12)
- [x] HTTP-only `SameSite=Lax` JWT sessions backed by revocable `UserSession` database records
- [x] Role-based & permission-based access control (`requirePermission`) on every admin & IoT control endpoint
- [x] Zod input validation (`@laundromat/validation`) on all API payloads
- [x] Parameterized ORM queries via Prisma (SQL injection protection)
- [x] Sliding-window rate limiting on auth & payment initiation endpoints
- [x] Payment callback idempotency & server-side verification before wallet credit
- [x] Atomic conditional wallet debits & balanced double-entry immutable ledger
- [x] Per-device MQTT credentials, topic ACLs, command expiration, `commandId` deduplication, and nonces
- [x] Public QR codes contain only slug URLs—never credentials or unrestricted start tokens
- [x] Audit trail (`AuditLog`) for administrative overrides & sensitive updates
- [x] Sensitive secrets excluded from client bundles, logs, and Google Sheets exports

## Remaining Production Hardening Requirements
- [ ] Replace all `.env` secrets (`JWT_SECRET`, `INTERNAL_WORKER_SECRET`, `MQTT_BACKEND_PASSWORD`, `ESP32_PROVISIONING_KEY`) with high-entropy 256-bit+ values
- [ ] Enable `HTTPS` reverse proxy (Nginx/Caddy/Cloudflare) and `Secure` cookies (`NODE_ENV=production`)
- [ ] Generate real CA & server certificates (`scripts/generate-mqtt-certs.sh`) and enable Mosquitto TLS port `8883`
- [ ] Configure automated encrypted PostgreSQL backups (`pg_dump`) & off-site retention
- [ ] Restrict Redis & PostgreSQL ports to private VPC/Docker internal network only
- [ ] Disable `PAYMENT_SANDBOX_ENABLED` and remove/rotate demo seed accounts before production launch
