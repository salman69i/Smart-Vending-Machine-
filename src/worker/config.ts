import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

export const workerConfig = {
  nodeEnv: process.env.NODE_ENV || 'development',
  databaseUrl: process.env.DATABASE_URL || '',
  redisMode: (process.env.REDIS_MODE || 'memory') as 'redis' | 'memory',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  mqttBrokerMode: (process.env.MQTT_BROKER_MODE || 'embedded') as 'embedded' | 'external',
  mqttHost: process.env.MQTT_HOST || '127.0.0.1',
  mqttPort: Number(process.env.MQTT_PORT || 1883),
  mqttUrl: process.env.MQTT_URL || 'mqtt://127.0.0.1:1883',
  mqttBackendUsername: process.env.MQTT_BACKEND_USERNAME || 'washflow_backend',
  mqttBackendPassword: process.env.MQTT_BACKEND_PASSWORD || 'washflow_dev_mqtt_password',
  googleSheetsEnabled: process.env.GOOGLE_SHEETS_ENABLED === 'true',
  googleSheetsSpreadsheetId: process.env.GOOGLE_SHEETS_SPREADSHEET_ID || '',
  googleServiceAccountEmail: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '',
  googleServiceAccountPrivateKey: (process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
  webInternalNotifyUrl: (process.env.APP_URL || 'http://localhost:3000') + '/api/internal/realtime',
  internalWorkerSecret: process.env.INTERNAL_WORKER_SECRET || 'washflow-dev-internal-worker-secret',
};
