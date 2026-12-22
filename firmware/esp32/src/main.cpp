/**
 * WashFlow BD — ESP32 Smart Washing Machine Controller Firmware
 *
 * SAFETY NOTICE:
 * - Never wire an ESP32 or generic relay module directly to AC mains or motor loads.
 * - Use an engineered, electrically isolated machine-control interface with rated contactors,
 *   interlocks, and an independent physical Emergency Stop loop.
 * - Never auto-restart a machine cycle after unexpected power loss.
 */

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <esp_task_wdt.h>
#include <time.h>

#include "config.h"
#if __has_include("secrets.h")
  #include "secrets.h"
#else
  #include "secrets.example.h"
#endif

// MQTT Clients
#if MQTT_USE_TLS
  WiFiClientSecure networkClient;
#else
  WiFiClient networkClient;
#endif
PubSubClient mqttClient(networkClient);
Preferences prefs;

// Topic Buffers
char topicStatus[128];
char topicHeartbeat[128];
char topicCommand[128];
char topicAck[128];
char topicTelemetry[128];
char topicEvent[128];

// Runtime State Machine
enum class MachineOpState {
  AVAILABLE,
  RUNNING,
  PAUSED,
  FAULTED,
  EMERGENCY_STOPPED
};

MachineOpState currentState = MachineOpState::AVAILABLE;
bool relayActive = false;
bool persistentFaultLatched = false;
String latchedFaultCode = "";
String activeCommandId = "";
String activeSessionId = "";
unsigned long cycleStartedMillis = 0;
unsigned long cycleDurationMillis = 0;
unsigned long lastHeartbeatMillis = 0;
unsigned long lastTelemetryMillis = 0;
unsigned long mqttReconnectDelayMs = 1000;

// Command Deduplication Ring Buffer
String recentCommandIds[MAX_DEDUP_COMMANDS];
uint8_t recentCmdHead = 0;

// ============================================================================
// Relay & Hardware Interlock Abstraction
// ============================================================================

bool isPhysicalEStopTriggered() {
  // In TEST_MODE without external pull-up wiring, return false unless latched.
  // On engineered hardware, NC E-Stop opens -> pin reads LOW.
  #if TEST_MODE
    return false;
  #else
    return digitalRead(PIN_ESTOP_INPUT) == LOW;
  #endif
}

bool isDoorClosed() {
  #if TEST_MODE
    return true;
  #else
    return digitalRead(PIN_DOOR_INTERLOCK) == HIGH;
  #endif
}

bool isWaterLeakDetected() {
  #if TEST_MODE
    return false;
  #else
    return digitalRead(PIN_WATER_LEAK) == HIGH;
  #endif
}

void setRelayOutput(bool active) {
  if (active && (persistentFaultLatched || isPhysicalEStopTriggered() || !isDoorClosed() || isWaterLeakDetected())) {
    active = false;
  }
  relayActive = active;
  digitalWrite(PIN_RELAY_CONTROL, active ? HIGH : LOW);
  digitalWrite(PIN_STATUS_LED, active ? HIGH : LOW);
}

const char* stateToString(MachineOpState s) {
  switch (s) {
    case MachineOpState::AVAILABLE: return "AVAILABLE";
    case MachineOpState::RUNNING: return "RUNNING";
    case MachineOpState::PAUSED: return "PAUSED";
    case MachineOpState::FAULTED: return "MAINTENANCE_REQUIRED";
    case MachineOpState::EMERGENCY_STOPPED: return "OUT_OF_SERVICE";
    default: return "UNKNOWN";
  }
}

bool isDuplicateCommand(const String& cmdId) {
  for (uint8_t i = 0; i < MAX_DEDUP_COMMANDS; i++) {
    if (recentCommandIds[i] == cmdId) return true;
  }
  return false;
}

void recordCommandId(const String& cmdId) {
  recentCommandIds[recentCmdHead] = cmdId;
  recentCmdHead = (recentCmdHead + 1) % MAX_DEDUP_COMMANDS;
}

void publishEvent(const char* eventType, const char* details) {
  JsonDocument doc;
  doc["deviceId"] = DEVICE_ID;
  doc["machineCode"] = MACHINE_CODE;
  doc["eventType"] = eventType;
  doc["details"] = details;
  doc["state"] = stateToString(currentState);
  doc["relayActive"] = relayActive;

  char buffer[512];
  size_t len = serializeJson(doc, buffer);
  mqttClient.publish(topicEvent, buffer, len);
}

void publishAck(const String& cmdId, const char* status, const char* reason, const String& nonce) {
  JsonDocument doc;
  doc["commandId"] = cmdId;
  doc["machineCode"] = MACHINE_CODE;
  doc["deviceId"] = DEVICE_ID;
  doc["status"] = status;
  doc["relayActive"] = relayActive;
  doc["reportedState"] = stateToString(currentState);
  doc["reason"] = reason;
  doc["nonce"] = nonce;

  char buffer[512];
  size_t len = serializeJson(doc, buffer);
  mqttClient.publish(topicAck, buffer, len);
}

void publishHeartbeat() {
  JsonDocument doc;
  doc["deviceId"] = DEVICE_ID;
  doc["machineCode"] = MACHINE_CODE;
  doc["firmwareVersion"] = FIRMWARE_VERSION;
  doc["state"] = stateToString(currentState);
  doc["relayActive"] = relayActive;
  doc["doorClosed"] = isDoorClosed();
  doc["eStopTriggered"] = isPhysicalEStopTriggered();
  if (latchedFaultCode.length() > 0) {
    doc["faultCode"] = latchedFaultCode;
  } else {
    doc["faultCode"] = nullptr;
  }
  doc["rssi"] = WiFi.RSSI();
  doc["uptimeSec"] = millis() / 1000UL;
  doc["freeHeap"] = ESP.getFreeHeap();
  doc["ipAddress"] = WiFi.localIP().toString();

  char buffer[512];
  size_t len = serializeJson(doc, buffer);
  mqttClient.publish(topicHeartbeat, buffer, len);
}

void publishTelemetry() {
  JsonDocument doc;
  doc["deviceId"] = DEVICE_ID;
  doc["machineCode"] = MACHINE_CODE;
  #if TEST_MODE
    doc["currentAmps"] = relayActive ? 0.05 : 0.00;
    doc["voltageVolts"] = 5.0;
  #else
    // Sample RMS AC current across multiple cycles (~40ms covers two 50Hz AC mains periods)
    // Calibrated for SCT-013 / ACS712 centered around mid-rail ADC bias (~2048).
    const unsigned long sampleWindowMs = 40UL;
    const unsigned long sampleStart = millis();
    unsigned long sampleCount = 0;
    double sumSq = 0.0;
    double sum = 0.0;
    double readings[120];
    while (millis() - sampleStart < sampleWindowMs && sampleCount < 120) {
      double adc = static_cast<double>(analogRead(PIN_CURRENT_ADC));
      readings[sampleCount++] = adc;
      sum += adc;
      delayMicroseconds(250);
    }
    double mean = sampleCount > 0 ? (sum / sampleCount) : 2048.0;
    for (unsigned long i = 0; i < sampleCount; i++) {
      double diff = readings[i] - mean;
      sumSq += diff * diff;
    }
    double rmsAdc = sampleCount > 0 ? sqrt(sumSq / sampleCount) : 0.0;
    // Scale factor depends on CT/burden resistor; replace with bench-calibrated constant or PZEM-004T reading.
    doc["currentAmps"] = (rmsAdc / 2048.0) * 15.0;
    doc["voltageVolts"] = 220.0; // Override with PZEM-004T UART voltage when fitted
  #endif
  doc["waterLeakDetected"] = isWaterLeakDetected();
  doc["doorLocked"] = isDoorClosed();

  char buffer[384];
  size_t len = serializeJson(doc, buffer);
  mqttClient.publish(topicTelemetry, buffer, len);
}

// ============================================================================
// ISO-8601 Expiration Check (requires NTP time sync)
// ============================================================================

bool isCommandExpired(const char* expiresAtIso) {
  if (!expiresAtIso || strlen(expiresAtIso) < 19) return true;
  time_t nowEpoch;
  time(&nowEpoch);
  if (nowEpoch < 1700000000) {
    // NTP not synced yet — fail safe by rejecting time-sensitive commands
    return true;
  }
  struct tm tmExpire = {};
  if (strptime(expiresAtIso, "%Y-%m-%dT%H:%M:%S", &tmExpire) == nullptr) {
    return true;
  }
  // Note: server sends UTC ISO-8601; ESP32 TZ configured to UTC
  time_t expireEpoch = mktime(&tmExpire);
  return nowEpoch > expireEpoch;
}

// ============================================================================
// MQTT Command Handler
// ============================================================================

void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  if (strcmp(topic, topicCommand) != 0) return;

  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, payload, length);
  if (err) {
    Serial.printf("[MQTT] Invalid JSON command: %s\n", err.c_str());
    return;
  }

  String cmdId = doc["commandId"] | "";
  String command = doc["command"] | "";
  String machineCode = doc["machineCode"] | "";
  String nonce = doc["nonce"] | "";
  const char* expiresAt = doc["expiresAt"] | "";

  if (cmdId.length() == 0 || machineCode != MACHINE_CODE) {
    return;
  }

  if (isDuplicateCommand(cmdId)) {
    Serial.printf("[MQTT] Duplicate command ignored: %s\n", cmdId.c_str());
    return;
  }
  recordCommandId(cmdId);

  if (isCommandExpired(expiresAt)) {
    publishAck(cmdId, "EXPIRED", "Command expired before processing", nonce);
    return;
  }

  if (command == "START") {
    if (persistentFaultLatched || isPhysicalEStopTriggered()) {
      publishAck(cmdId, "REJECTED", "Safety fault or E-Stop latched", nonce);
      return;
    }
    if (!isDoorClosed()) {
      publishAck(cmdId, "REJECTED", "Door interlock open", nonce);
      return;
    }
    if (relayActive || currentState == MachineOpState::RUNNING) {
      publishAck(cmdId, "REJECTED", "Machine session already active", nonce);
      return;
    }

    unsigned long durationSec = doc["durationSeconds"] | 0;
    if (durationSec == 0 || durationSec > MAX_CYCLE_DURATION_SEC) {
      publishAck(cmdId, "REJECTED", "Invalid cycle duration", nonce);
      return;
    }

    activeCommandId = cmdId;
    activeSessionId = doc["sessionId"] | "";
    cycleDurationMillis = durationSec * 1000UL;
    cycleStartedMillis = millis();
    currentState = MachineOpState::RUNNING;
    prefs.putBool("wasRunning", true);
    setRelayOutput(true);
    publishAck(cmdId, "EXECUTED", "Relay control interface activated", nonce);
    publishHeartbeat();
    return;
  }

  if (command == "PAUSE") {
    if (currentState != MachineOpState::RUNNING || cycleDurationMillis == 0) {
      publishAck(cmdId, "REJECTED", "No active running cycle to pause", nonce);
      return;
    }
    unsigned long elapsed = millis() - cycleStartedMillis;
    cycleDurationMillis = elapsed < cycleDurationMillis ? (cycleDurationMillis - elapsed) : 0;
    setRelayOutput(false);
    prefs.putBool("wasRunning", false);
    currentState = MachineOpState::PAUSED;
    publishAck(cmdId, "EXECUTED", "Cycle paused safely; relay de-energized", nonce);
    publishHeartbeat();
    return;
  }

  if (command == "RESUME") {
    if (currentState != MachineOpState::PAUSED || cycleDurationMillis == 0) {
      publishAck(cmdId, "REJECTED", "No paused cycle to resume", nonce);
      return;
    }
    if (persistentFaultLatched || isPhysicalEStopTriggered() || isWaterLeakDetected()) {
      publishAck(cmdId, "REJECTED", "Safety fault or leak interlock active", nonce);
      return;
    }
    if (!isDoorClosed()) {
      publishAck(cmdId, "REJECTED", "Door interlock open", nonce);
      return;
    }
    cycleStartedMillis = millis();
    currentState = MachineOpState::RUNNING;
    prefs.putBool("wasRunning", true);
    setRelayOutput(true);
    publishAck(cmdId, "EXECUTED", "Cycle resumed for remaining duration", nonce);
    publishHeartbeat();
    return;
  }

  if (command == "STOP" || command == "EMERGENCY_STOP") {
    setRelayOutput(false);
    prefs.putBool("wasRunning", false);
    activeSessionId = "";
    cycleDurationMillis = 0;
    if (command == "EMERGENCY_STOP") {
      persistentFaultLatched = true;
      latchedFaultCode = "SOFTWARE_ESTOP";
      prefs.putBool("fault", true);
      prefs.putString("faultCode", latchedFaultCode);
      currentState = MachineOpState::EMERGENCY_STOPPED;
      publishAck(cmdId, "EXECUTED", "Emergency stop latched", nonce);
    } else {
      currentState = MachineOpState::AVAILABLE;
      publishAck(cmdId, "EXECUTED", "Cycle stopped safely", nonce);
    }
    publishHeartbeat();
    return;
  }

  if (command == "RESET") {
    if (isPhysicalEStopTriggered() || isWaterLeakDetected()) {
      publishAck(cmdId, "REJECTED", "Physical safety interlock still active", nonce);
      return;
    }
    persistentFaultLatched = false;
    latchedFaultCode = "";
    prefs.putBool("fault", false);
    prefs.putString("faultCode", "");
    setRelayOutput(false);
    currentState = MachineOpState::AVAILABLE;
    publishAck(cmdId, "EXECUTED", "Fault cleared safely", nonce);
    publishHeartbeat();
    return;
  }

  if (command == "STATUS_REQUEST") {
    publishAck(cmdId, "EXECUTED", "Status reported", nonce);
    publishHeartbeat();
    return;
  }

  publishAck(cmdId, "REJECTED", "Unsupported command", nonce);
}

// ============================================================================
// Setup & Main Loop
// ============================================================================

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("[WiFi] Connecting");
  uint8_t attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 40) {
    delay(500);
    esp_task_wdt_reset();
    Serial.print(".");
    attempts++;
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[WiFi] Connected, IP: %s\n", WiFi.localIP().toString().c_str());
    configTime(0, 0, "pool.ntp.org", "time.google.com");
  }
}

void connectMqtt() {
  if (mqttClient.connected() || WiFi.status() != WL_CONNECTED) return;

  String clientId = String(DEVICE_ID) + "-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  Serial.printf("[MQTT] Connecting to %s:%d...\n", MQTT_BROKER_HOST, MQTT_BROKER_PORT);

  // Last Will and Testament (LWT) notifies backend immediately on ungraceful disconnect
  const char* lwtPayload = "{\"online\":false,\"state\":\"OFFLINE\"}";
  if (mqttClient.connect(clientId.c_str(), MQTT_USERNAME, MQTT_PASSWORD, topicStatus, 1, true, lwtPayload)) {
    Serial.println("[MQTT] Connected");
    mqttReconnectDelayMs = 1000;
    mqttClient.subscribe(topicCommand, 1);
    mqttClient.publish(topicStatus, "{\"online\":true}", true);
    publishHeartbeat();
  } else {
    Serial.printf("[MQTT] Failed rc=%d, retrying in %lu ms\n", mqttClient.state(), mqttReconnectDelayMs);
    delay(mqttReconnectDelayMs);
    mqttReconnectDelayMs = min(mqttReconnectDelayMs * 2, 30000UL);
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_RELAY_CONTROL, OUTPUT);
  pinMode(PIN_STATUS_LED, OUTPUT);
  pinMode(PIN_ESTOP_INPUT, INPUT);
  pinMode(PIN_DOOR_INTERLOCK, INPUT);
  pinMode(PIN_WATER_LEAK, INPUT);

  // SAFE POWER-RECOVERY: Always force relay OFF on boot. Never auto-resume!
  digitalWrite(PIN_RELAY_CONTROL, LOW);
  digitalWrite(PIN_STATUS_LED, LOW);

  esp_task_wdt_init(WATCHDOG_TIMEOUT_SEC, true);
  esp_task_wdt_add(NULL);

  prefs.begin("washflow", false);
  persistentFaultLatched = prefs.getBool("fault", false);
  latchedFaultCode = prefs.getString("faultCode", "");
  bool wasRunningBeforePowerLoss = prefs.getBool("wasRunning", false);
  if (wasRunningBeforePowerLoss) {
    prefs.putBool("wasRunning", false);
  }
  if (persistentFaultLatched) {
    currentState = MachineOpState::FAULTED;
  }

  snprintf(topicStatus, sizeof(topicStatus), "laundromat/%s/%s/status", BRANCH_CODE, MACHINE_CODE);
  snprintf(topicHeartbeat, sizeof(topicHeartbeat), "laundromat/%s/%s/heartbeat", BRANCH_CODE, MACHINE_CODE);
  snprintf(topicCommand, sizeof(topicCommand), "laundromat/%s/%s/command", BRANCH_CODE, MACHINE_CODE);
  snprintf(topicAck, sizeof(topicAck), "laundromat/%s/%s/ack", BRANCH_CODE, MACHINE_CODE);
  snprintf(topicTelemetry, sizeof(topicTelemetry), "laundromat/%s/%s/telemetry", BRANCH_CODE, MACHINE_CODE);
  snprintf(topicEvent, sizeof(topicEvent), "laundromat/%s/%s/event", BRANCH_CODE, MACHINE_CODE);

  #if MQTT_USE_TLS
    networkClient.setCACert(MQTT_ROOT_CA_PEM);
  #endif
  // PubSubClient defaults to 256 bytes, which silently drops heartbeats, ACKs, and START payloads.
  mqttClient.setBufferSize(1024);
  mqttClient.setServer(MQTT_BROKER_HOST, MQTT_BROKER_PORT);
  mqttClient.setCallback(onMqttMessage);

  connectWiFi();
  connectMqtt();

  if (wasRunningBeforePowerLoss) {
    publishEvent("POWER_RESTORED_ABORTED", "Unexpected power loss during cycle; relay kept OFF for safety.");
  }
}

void loop() {
  esp_task_wdt_reset();

  if (WiFi.status() != WL_CONNECTED) {
    connectWiFi();
  }
  if (!mqttClient.connected()) {
    connectMqtt();
  }
  mqttClient.loop();

  // Safety Interlock Polling
  if (isPhysicalEStopTriggered() && !persistentFaultLatched) {
    setRelayOutput(false);
    prefs.putBool("wasRunning", false);
    persistentFaultLatched = true;
    latchedFaultCode = "PHYSICAL_ESTOP";
    prefs.putBool("fault", true);
    prefs.putString("faultCode", latchedFaultCode);
    currentState = MachineOpState::EMERGENCY_STOPPED;
    publishEvent("EMERGENCY_STOP", "Physical Emergency Stop loop opened");
    publishHeartbeat();
  }

  if (isWaterLeakDetected() && !persistentFaultLatched) {
    setRelayOutput(false);
    prefs.putBool("wasRunning", false);
    persistentFaultLatched = true;
    latchedFaultCode = "WATER_LEAK";
    prefs.putBool("fault", true);
    prefs.putString("faultCode", latchedFaultCode);
    currentState = MachineOpState::FAULTED;
    publishEvent("FAULT", "Water leak sensor triggered");
    publishHeartbeat();
  }

  // Cycle Completion Timer
  if (currentState == MachineOpState::RUNNING && cycleDurationMillis > 0) {
    if (millis() - cycleStartedMillis >= cycleDurationMillis) {
      setRelayOutput(false);
      prefs.putBool("wasRunning", false);
      cycleDurationMillis = 0;
      activeSessionId = "";
      currentState = MachineOpState::AVAILABLE;
      publishEvent("CYCLE_COMPLETED", "Wash cycle duration finished");
      publishHeartbeat();
    }
  }

  unsigned long now = millis();
  if (now - lastHeartbeatMillis >= HEARTBEAT_INTERVAL_MS) {
    lastHeartbeatMillis = now;
    if (mqttClient.connected()) publishHeartbeat();
  }
  if (now - lastTelemetryMillis >= TELEMETRY_INTERVAL_MS) {
    lastTelemetryMillis = now;
    if (mqttClient.connected()) publishTelemetry();
  }
}
