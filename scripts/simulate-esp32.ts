import dotenv from 'dotenv';
import path from 'node:path';
import { SimulatedEsp32Device } from '../src/worker/esp32-simulator.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const machineCode = process.env.SIM_MACHINE_CODE || 'MACHINE_01';
const suffix = machineCode.slice(-2);
const device = new SimulatedEsp32Device({
  mqttUrl: process.env.MQTT_URL || 'mqtt://127.0.0.1:1883',
  branchCode: process.env.SIM_BRANCH_CODE || 'DHK-01',
  machineCode,
  deviceId: process.env.SIM_DEVICE_ID || `ESP32_DHK01_M${suffix}`,
  username: process.env.SIM_MQTT_USER || `device_dhk01_m${suffix.toLowerCase()}`,
  password: process.env.SIM_MQTT_PASS || 'dev-sim-secret-change-in-prod',
  heartbeatIntervalMs: 10000,
});

device
  .connect()
  .then(() => {
    console.log(`[ESP32 Simulator] Connected as ${machineCode}. Sending 10s heartbeats...`);
  })
  .catch((err) => {
    console.error('[ESP32 Simulator] Failed to connect:', err);
    process.exit(1);
  });
