import { spawn } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { startLocalPostgresServer } from '../dist-server/src/db/pglite-server.js';
import { seedDatabase } from '../dist-server/src/db/seed.js';

async function waitForHealth(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return r.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Server failed to become healthy');
}

const pg = await startLocalPostgresServer({ port: 54333 });
await pg.applyMigrations();
const prisma = new PrismaClient({ datasources: { db: { url: pg.connectionString } } });
await seedDatabase(prisma);
await prisma.$disconnect();

const srv = spawn(process.execPath, ['dist-server/server.js'], {
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: '3099',
    HOSTNAME: '127.0.0.1',
    DATABASE_URL: pg.connectionString,
    EMBED_WORKER: 'false',
    APP_URL: 'http://127.0.0.1:3099',
  },
  stdio: 'inherit',
});

const results = [];
async function check(label, fn) {
  try {
    const info = await fn();
    results.push({ label, ok: true, info });
  } catch (err) {
    results.push({ label, ok: false, info: err instanceof Error ? err.message : String(err) });
  }
}

try {
  const base = 'http://127.0.0.1:3099';
  const health = await waitForHealth(`${base}/api/health`);
  console.log('HEALTH:', JSON.stringify(health));

  await check('GET /', async () => {
    const r = await fetch(`${base}/`);
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    return r.status;
  });

  for (const p of ['/book', '/wallet', '/dashboard', '/admin', '/login', '/register', '/verify-phone', '/offline', '/m/dhk01-machine-01']) {
    await check(`GET ${p}`, async () => {
      const r = await fetch(`${base}${p}`);
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      return r.status;
    });
  }

  let firstMachineId = '';
  await check('GET /api/machines', async () => {
    const r = await fetch(`${base}/api/machines`);
    const j = await r.json();
    if (!r.ok || !j.ok || !j.data.machines.length) throw new Error(`HTTP ${r.status}`);
    firstMachineId = j.data.machines[0].id;
    return `machines=${j.data.machines.length}, cycles=${j.data.cycles.length}`;
  });

  await check('GET /api/machines/:id/availability', async () => {
    const r = await fetch(`${base}/api/machines/${firstMachineId}/availability?durationMinutes=30`);
    const j = await r.json();
    if (!r.ok || !j.ok) throw new Error(`HTTP ${r.status}`);
    return `slots=${j.data.slots.length}`;
  });

  await check('GET /api/machines/qr/dhk01-machine-01', async () => {
    const r = await fetch(`${base}/api/machines/qr/dhk01-machine-01`);
    const j = await r.json();
    if (!r.ok || !j.ok) throw new Error(`HTTP ${r.status}`);
    return `${j.data.machine.machineCode}, qrLen=${j.data.qrDataUrl.length}`;
  });

  // Auth-protected routes should cleanly return 401 when unauthenticated
  for (const ep of [
    '/api/auth/me',
    '/api/wallet',
    '/api/bookings',
    '/api/customer/dashboard',
    '/api/notifications',
    '/api/waitlist',
    '/api/admin/overview',
    '/api/admin/machines',
    '/api/admin/cycles',
    '/api/admin/bookings',
    '/api/admin/payments',
    '/api/admin/expenses',
    '/api/admin/customers',
    '/api/admin/staff',
    '/api/admin/maintenance',
    '/api/admin/inventory',
    '/api/admin/policies',
    '/api/admin/sheets/sync',
    '/api/admin/audit-logs',
    '/api/admin/reports/export',
    '/api/iot/commands',
  ]) {
    await check(`AUTH_GUARD GET ${ep}`, async () => {
      const r = await fetch(`${base}${ep}`);
      if (r.status !== 401) throw new Error(`expected 401, got ${r.status}`);
      return '401 OK';
    });
  }

  // Internal worker secret guard
  await check('SECRET_GUARD POST /api/internal/realtime', async () => {
    const r = await fetch(`${base}/api/internal/realtime`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'ping' }),
    });
    if (r.status !== 401) throw new Error(`expected 401, got ${r.status}`);
    return '401 OK';
  });

  // Callback redirects when missing params
  await check('GET /api/payments/bkash/callback (missing ID)', async () => {
    const r = await fetch(`${base}/api/payments/bkash/callback`, { redirect: 'manual' });
    if (r.status !== 307 && r.status !== 302) throw new Error(`expected redirect, got ${r.status}`);
    return `${r.status} -> ${r.headers.get('location')}`;
  });
  await check('GET /api/payments/nagad/callback (missing ref)', async () => {
    const r = await fetch(`${base}/api/payments/nagad/callback`, { redirect: 'manual' });
    if (r.status !== 307 && r.status !== 302) throw new Error(`expected redirect, got ${r.status}`);
    return `${r.status} -> ${r.headers.get('location')}`;
  });

  const failed = results.filter((x) => !x.ok);
  console.log(`\nSMOKE SUMMARY: ${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.log('FAILURES:', JSON.stringify(failed, null, 2));
    process.exitCode = 1;
  }
} finally {
  srv.kill();
  await pg.stop();
}
