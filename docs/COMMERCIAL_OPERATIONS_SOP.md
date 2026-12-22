# WashFlow BD — Commercial Operations, Safety & Launch SOP

## 1. Licensing, Banking & Merchant Onboarding
- [ ] Trade License, TIN, BIN (VAT registration if applicable), and Corporate Bank Account opened.
- [ ] Commercial lease permitting 3-phase power, drainage, and high-pressure water pump.
- [ ] Vendor written confirmation that external ESP32 pulse/contactor interface does **not** void washer/dryer warranty.
- [ ] Apply in parallel (longest lead time):
  - **bKash Tokenized Checkout** (live website with `/terms`, `/privacy`, `/refund-policy`, `/contact`)
  - **Nagad Merchant Gateway** (static public IP whitelisting mandatory!)
  - **SSLCommerz v4** (cards, Rocket, Upay, Nexus, MFS aggregator)
  - **BTRC Masking Sender ID** via SSL Wireless or BulkSMSBD (1–3 weeks lead time)

## 2. Commercial Electrical, Plumbing & Hardware Safety
- [ ] Licensed electrical engineer sign-off before any 220V/380V mains connection.
- [ ] Commercial **3-phase load sanction** (DESCO / DPDC / BREB) + WASA water supply.
- [ ] Dedicated MCB + **RCCB/ELCB ground-fault protection** + voltage stabilizer / AVR per bank.
- [ ] Hardwired latching **Emergency Stop** directly cutting contactor coil power (independent of ESP32).
- [ ] **IP65 waterproof enclosures** for ESP32 boards, external pull-up/pull-down resistors on GPIOs 34/35, opto-isolation, and water-leak pan sensors.
- [ ] Keep `TEST_MODE=1` for all benchtop testing. Never auto-restart a wash after power loss.
- [ ] Fire extinguisher, weatherproof QR stickers, laminated Bangla + English wall instructions, and CCTV installed.

## 3. Network & Site Reliability
- [ ] Industrial Wi-Fi router on **UPS/battery backup** + **4G/LTE failover SIM** so ISP drops do not stop active cycles.
- [ ] Test unplugging WAN cable: ESP32 stays connected to MQTT broker via LTE failover within 30s.

## 4. Production Hosting, TLS & Backups
- [ ] **Static public IP** VPS running `docker compose up -d --build` (Postgres 16, Redis 7, Mosquitto 2 TLS:8883, `web`, `worker`) behind Nginx/Caddy (Let's Encrypt HTTPS) + Cloudflare WAF.
- [ ] Separate **Staging** environment (`staging.washflowbd.com`) with sandbox gateway credentials.
- [ ] Mosquitto TLS listener enabled on port `8883`; plain `1883` blocked from public internet.
- [ ] Per-device `pwfile` generated with `mosquitto_passwd`; least-privilege `acl.conf` pasted from admin machine provisioning response.
- [ ] Daily encrypted `pg_dump` backup uploaded to off-site S3 / Cloudflare R2 + monthly test-restore to a scratch DB.
- [ ] Uptime monitor polling `GET /api/health` + Sentry alerts on errors and `OutboxEvent.status = 'DEAD_LETTER'`.

## 5. Unit Economics Worksheet (Verify Per Cycle)
| Cost Component | Estimated BDT / Wash |
|---|---|
| Electricity (kWh measured via PZEM-004T) | `___` |
| Water supply | `___` |
| Detergent / consumables (if included) | `___` |
| Rent & staff allocation | `___` |
| Maintenance & depreciation reserve | `___` |
| Payment gateway fee (1.5–2.0%) | `___` |
| SMS / OTP cost allocation | `___` |
| **Total Cost / Wash** | **`___`** |
| **Selling Price (BDT ৳)** | **`___`** |
| **Net Margin / Wash** | **`___`** |

## 6. Incident Runbook
- **bKash/Nagad deducted, wallet not credited:** Ask for invoice (`INV-...`) or `TrxID`. Reconciliation worker automatically checks pending payments every 2 minutes. If still pending after 60 minutes, verify in merchant portal and resolve manually.
- **Wi-Fi / ISP outage:** Verify LTE failover router LEDs. Check UPS power.
- **Machine fault / power loss mid-cycle:** Inspect physical door lock and drum safety first. Confirm `relayActive` is `false`. Issue wallet refund credit or direct bKash refund via `/admin`.
- **Gateway downtime / cash fallback:** Operator may accept cash/manual transfer only with an `AuditLog`-recorded manual booking/credit note.
- **Daily branch checklist:** Clean lint filters & detergent drawers, check floor pan leak sensors, wipe QR stickers, verify all machines show Online in `/admin`.
