import { Redis } from 'ioredis';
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

  let redisStatus: 'connected' | 'disconnected' | 'memory' = 'memory';
  if (process.env.REDIS_MODE === 'redis' && process.env.REDIS_URL) {
    let client: Redis | null = null;
    try {
      client = new Redis(process.env.REDIS_URL, {
        connectTimeout: 2000,
        maxRetriesPerRequest: 1,
        lazyConnect: true,
      });
      await client.connect();
      const pong = await client.ping();
      redisStatus = pong === 'PONG' ? 'connected' : 'disconnected';
    } catch {
      redisStatus = 'disconnected';
    } finally {
      if (client) client.disconnect();
    }
  }

  const paymentGateways = getPaymentGatewayStatus();
  const isProd = process.env.NODE_ENV === 'production';
  const healthy = dbHealthy && redisStatus !== 'disconnected';

  return ok(
    {
      status: healthy ? 'healthy' : 'degraded',
      database: dbHealthy ? 'connected' : 'disconnected',
      redis: redisStatus,
      timezone: 'Asia/Dhaka',
      currency: 'BDT',
      paymentSandboxEnabled: paymentGateways.sandbox.enabled,
      gateways: {
        payments: paymentGateways,
        mqtt: {
          mode: process.env.MQTT_BROKER_MODE || (isProd ? 'external' : 'embedded'),
          tls: process.env.MQTT_USE_TLS === 'true',
          ...(isProd
            ? {}
            : {
                host: process.env.MQTT_HOST || '127.0.0.1',
                port: Number(process.env.MQTT_PORT || 1883),
              }),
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
      mqttMode: process.env.MQTT_BROKER_MODE || (isProd ? 'external' : 'embedded'),
      timestamp: new Date().toISOString(),
    },
    healthy ? 200 : 503
  );
}
