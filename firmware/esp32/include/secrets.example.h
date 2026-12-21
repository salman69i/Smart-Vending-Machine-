#pragma once

// Copy this file to `secrets.h` and configure before flashing.
// NEVER hardcode production credentials in tracked files.

#define WIFI_SSID "YOUR_WIFI_SSID"
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"

// MQTT Broker (Use TLS port 8883 in production!)
#define MQTT_BROKER_HOST "mqtt.washflow.example.com"
#define MQTT_BROKER_PORT 8883
#define MQTT_USE_TLS 1

// Device-specific MQTT credentials (provisioned per machine)
#define MQTT_USERNAME "device_dhk01_m01"
#define MQTT_PASSWORD "REPLACE_WITH_DEVICE_SPECIFIC_MQTT_PASSWORD"

// Root CA Certificate PEM for MQTT over TLS verification
static const char MQTT_ROOT_CA_PEM[] PROGMEM = R"EOF(
-----BEGIN CERTIFICATE-----
REPLACE_WITH_YOUR_CA_CERTIFICATE_PEM
-----END CERTIFICATE-----
)EOF";
