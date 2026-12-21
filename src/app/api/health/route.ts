import { prisma } from '@/db';
import { ok } from '@/server/http';
import { getPaymentGatewayStatus } from '@/server/payments';

export async function GET() {
  let dbHealthy = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbHealthy = true;
  } catch {
    dbHealthy = false;
  }

  const paymentGateways = getPaymentGatewayStatus();

  return ok(
    {
      status: dbHealthy ? 'healthy' : 'degraded',
      database: dbHealthy ? 'connected' : 'disconnected',
      timezone: 'Asia/Dhaka',
      currency: 'BDT',
      paymentSandboxEnabled: paymentGateways.sandbox.enabled,
      gateways: {
        payments: paymentGateways,
        mqtt: {
          mode: process.env.MQTT_BROKER_MODE || 'embedded',
          host: process.env.MQTT_HOST || '127.0.0.1',
          port: Number(process.env.MQTT_PORT || 1883),
          tls: process.env.MQTT_USE_TLS === 'true',
        },
        googleSheets: {
          enabled: process.env.GOOGLE_SHEETS_ENABLED === 'true',
        },
        sms: {
          provider: process.env.SMS_PROVIDER || 'mock',
        },
        email: {
          provider: process.env.EMAIL_PROVIDER || 'mock',
        },
      },
      mqttMode: process.env.MQTT_BROKER_MODE || 'embedded',
      timestamp: new Date().toISOString(),
    },
    dbHealthy ? 200 : 503
  );
}
