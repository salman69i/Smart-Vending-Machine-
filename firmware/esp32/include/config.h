#pragma once

// ============================================================================
// WashFlow BD — ESP32 Machine Controller Configuration
// ============================================================================
// Copy include/secrets.example.h to include/secrets.h and fill real values.
// NEVER commit include/secrets.h with production Wi-Fi or MQTT credentials.

#define FIRMWARE_VERSION "1.2.0"

// Device & Branch Identifiers
#define BRANCH_CODE "DHK-01"
#define MACHINE_CODE "MACHINE_01"
#define DEVICE_ID "ESP32_DHK01_M01"

// Operational Mode
// TEST_MODE = 1 drives an onboard/external low-voltage LED test load instead of
// an engineered contactor interface. ALWAYS keep TEST_MODE = 1 on benchtop!
// Connecting real mains hardware requires qualified electrical engineer sign-off.
#define TEST_MODE 1

// GPIO Mapping (Safe boot-strapping pins)
#define PIN_RELAY_CONTROL 26      // Output to opto-isolated control interface (or Test LED)
#define PIN_STATUS_LED 2          // Built-in status LED
#define PIN_ESTOP_INPUT 34        // Input-only pin, normally-closed physical E-Stop loop (LOW = E-Stop active)
#define PIN_DOOR_INTERLOCK 35     // Input-only pin, door/lid interlock sensor (HIGH = closed & locked)
#define PIN_WATER_LEAK 32         // Water leak pan sensor (HIGH = leak detected)
#define PIN_CURRENT_ADC 33        // Analog current transformer / Hall sensor input

// Timing & Watchdog Constants
#define HEARTBEAT_INTERVAL_MS 10000UL
#define TELEMETRY_INTERVAL_MS 15000UL
#define WATCHDOG_TIMEOUT_SEC 30
#define MAX_DEDUP_COMMANDS 16
#define MAX_CYCLE_DURATION_SEC 14400UL // Hard firmware safety cap: 4 hours
