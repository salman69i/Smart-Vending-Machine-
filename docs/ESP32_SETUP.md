# ESP32 Hardware & Simulator Setup Guide

## Option A: Simulated ESP32 Mode (Zero Hardware Required)
1. Start the platform in embedded mode (`npm run dev` or worker with `ENABLE_SIMULATED_DEVICES=true`).
2. Or run the standalone simulator script:
   ```bash
   npx tsx scripts/simulate-esp32.ts
   ```
3. The simulator connects over real MQTT as `MACHINE_01`, sends 10-second heartbeats, validates `commandId` & `expiresAt`, responds with `ack`, and emits `CYCLE_COMPLETED`.

## Option B: Real ESP32 Hardware (Benchtop Test-LED Mode)
1. Install **PlatformIO** (VS Code extension) or **Arduino IDE 2.x** with the Espressif ESP32 board package.
2. Open `firmware/esp32/`.
3. Copy `firmware/esp32/include/secrets.example.h` to `firmware/esp32/include/secrets.h`.
4. Configure:
   - `WIFI_SSID` / `WIFI_PASSWORD`
   - `MQTT_BROKER_HOST` (use TLS port `8883` in production)
   - `MQTT_USERNAME` / `MQTT_PASSWORD` (provisioned per machine in Admin Portal)
   - `MQTT_ROOT_CA_PEM` (from `infrastructure/mqtt/certs/ca.crt`)
5. Verify `#define TEST_MODE 1` in `include/config.h` and connect a 330Ω resistor + LED to `GPIO 26`.
6. Flash via USB and monitor serial output at `115200` baud.
7. Before connecting to an actual washing machine, complete every item in `docs/HARDWARE_SAFETY.md`.
