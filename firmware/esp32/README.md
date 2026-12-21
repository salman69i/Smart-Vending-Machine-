# ESP32 Firmware (`firmware/esp32`)

Complete Arduino/PlatformIO firmware for the WashFlow BD Smart Laundromat controller.

## Safety First (Mandatory)
- Keep `#define TEST_MODE 1` in `include/config.h` for benchtop LED/low-voltage testing.
- NEVER connect a generic relay module directly to AC mains or motor loads.
- See `docs/HARDWARE_SAFETY.md` and `docs/ESP32_SETUP.md` before connecting any physical washer.

## Quick Setup
1. Copy `include/secrets.example.h` to `include/secrets.h`.
2. Fill in Wi-Fi credentials, MQTT broker host, TLS CA certificate, and provisioned device credentials.
3. Build & flash using PlatformIO (`pio run -t upload`) or Arduino IDE (`Espressif ESP32` board package + `PubSubClient` + `ArduinoJson`).
