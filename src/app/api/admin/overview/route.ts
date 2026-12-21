import { PERMISSIONS } from '@/lib/shared';
import { prisma } from '@/db';
import { requirePermission } from '@/server/auth';
import { getAdminAnalyticsOverview } from '@/server/analytics';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    await requirePermission(PERMISSIONS.ADMIN_DASHBOARD_VIEW, req);
    const { searchParams } = new URL(req.url);
    const branchId = searchParams.get('branchId') || undefined;
    const days = Number(searchParams.get('days') || 30);

    const [overview, adminAlerts, recentSyncLogs] = await Promise.all([
      getAdminAnalyticsOverview(branchId, days),
      prisma.notification.findMany({
        where: { audience: 'ADMIN' },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
      prisma.googleSheetsSyncLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

    return ok({
      ...overview,
      adminAlerts,
      recentSyncLogs,
      environmentFlags: {
        paymentSandboxEnabled: process.env.PAYMENT_SANDBOX_ENABLED !== 'false',
        googleSheetsLive: process.env.GOOGLE_SHEETS_ENABLED === 'true',
        mqttBrokerMode: process.env.MQTT_BROKER_MODE || 'embedded',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
