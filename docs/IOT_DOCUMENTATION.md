# IoT & MQTT Communication Documentation

## Topic Hierarchy
All topics use the namespace:
- `laundromat/{branchCode}/{machineCode}/status` (LWT online/offline)
- `laundromat/{branchCode}/{machineCode}/heartbeat` (ESP32 → Backend every ~10s)
- `laundromat/{branchCode}/{machineCode}/command` (Backend → ESP32 QoS 1)
- `laundromat/{branchCode}/{machineCode}/ack` (ESP32 → Backend)
- `laundromat/{branchCode}/{machineCode}/telemetry` (ESP32 → Backend optional sensors)
- `laundromat/{branchCode}/{machineCode}/event` (ESP32 → Backend lifecycle & safety events)

## 10-Point Machine Start Authorization
Before publishing a `START` command, `apps/web/src/server/iot-auth.ts` verifies:
1. Authenticated user session
2. Booking belongs to user (or authorized staff override)
3. Booking status is `CONFIRMED`
4. Current time is within authorized booking window
5. Payment is confirmed (`paidAmountBdt >= finalAmountBdt`)
6. Machine matches booking assignment
7. Machine is enabled and ESP32 heartbeat is online (`<= 30s`)
8. No conflicting active `WashingSession` exists
9. No active safety fault, door-open, or E-Stop condition
10. Backend atomically creates `WashingSession`, `DeviceCommand` (with `commandId`, `nonce`, `expiresAt`), and `OutboxEvent`.

## Command Acknowledgement & Uncertainty Handling
- Commands expire after `60s` (`expiresAt`) and are deduplicated by `commandId` on ESP32.
- If no ACK arrives within `20s` (`ackDeadlineAt`), the worker runs `reconcileTimedOutCommands`:
  - Checks if a fresher heartbeat reports `relayActive = true` (reconciles as `EXECUTED` if confirmed).
  - Otherwise marks command & session `UNCERTAIN` and alerts administrators (`RECONCILIATION_REQUIRED`).
  - **Never** automatically refunds or sends a duplicate `START` simply because an ACK packet was delayed or dropped.
