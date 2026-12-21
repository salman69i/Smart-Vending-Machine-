import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { startLocalPostgresServer } from '../src/db/pglite-server.js';
import { seedDatabase } from '../src/db/seed.js';

try {
  process.loadEnvFile?.(path.resolve(process.cwd(), '.env'));
} catch {
  // Ignore if absent
}

function isPortListening(port, host = '127.0.0.1', timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', (err) => {
      if (err && err.code === 'ECONNREFUSED') finish(false);
      else finish(true);
    });
  });
}

function isPortBindable(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', (err) => {
      resolve({ ok: false, code: err?.code || 'UNKNOWN' });
    });
    tester.listen(port, host, () => {
      tester.close(() => resolve({ ok: true, code: null }));
    });
  });
}

async function findFreePort(preferredPort, host = '127.0.0.1', maxOffset = 40) {
  for (let offset = 0; offset <= maxOffset; offset++) {
    const candidate = preferredPort + offset;
    const check = await isPortBindable(candidate, host);
    if (check.ok) {
      return { port: candidate, switched: offset > 0 };
    }
  }
  // Last resort: ask OS for an ephemeral free port
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, host, () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : preferredPort;
      srv.close(() => resolve({ port, switched: true }));
    });
  });
}

async function isHealthyPostgres(connectionString) {
  const client = new PrismaClient({ datasources: { db: { url: connectionString } } });
  try {
    await Promise.race([
      client.$queryRaw`SELECT 1`,
      new Promise((_, reject) => setTimeout(() => reject(new Error('DB probe timeout')), 3000)),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    await client.$disconnect().catch(() => {});
  }
}

function buildPgliteUrl(port) {
  return `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable&connection_limit=1&pgbouncer=true`;
}

function killProcessTree(proc) {
  if (!proc || proc.killed || !proc.pid) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
        stdio: 'ignore',
      });
    } catch {
      try {
        proc.kill('SIGTERM');
      } catch {
        // Already exited
      }
    }
    return;
  }
  try {
    proc.kill('SIGTERM');
  } catch {
    // Already exited
  }
}

async function ensureSeeded(connectionString) {
  const seedClient = new PrismaClient({ datasources: { db: { url: connectionString } } });
  try {
    const branchCount = await seedClient.branch.count();
    if (branchCount === 0) {
      console.log('[Dev] Seeding initial demo data...');
      const summary = await seedDatabase(seedClient);
      console.log('[Dev] Seed completed:', summary);
    }
  } finally {
    await seedClient.$disconnect().catch(() => {});
  }
}

const LOCK_FILE = path.resolve(process.cwd(), '.dev-orchestrator.lock');

function isPidAlive(pid) {
  if (!pid || !Number.isFinite(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function acquireInstanceLock() {
  if (fs.existsSync(LOCK_FILE)) {
    try {
      const raw = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
      if (raw?.pid && raw.pid !== process.pid && isPidAlive(Number(raw.pid))) {
        throw new Error(
          `WashFlow BD dev server is already running (PID ${raw.pid}) at ${raw.url || 'http://localhost:3000'}.\n` +
            `Running a second Next.js dev server against the same .next folder causes ENOENT errors.\n` +
            `Use the running server, or stop PID ${raw.pid} first.`
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('already running')) {
        throw err;
      }
      // Stale/malformed lock file — overwrite safely
    }
  }
  fs.writeFileSync(
    LOCK_FILE,
    JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }, null, 2)
  );
}

function updateInstanceLock(url) {
  try {
    fs.writeFileSync(
      LOCK_FILE,
      JSON.stringify({ pid: process.pid, url, startedAt: new Date().toISOString() }, null, 2)
    );
  } catch {
    // Non-fatal
  }
}

function releaseInstanceLock() {
  try {
    if (fs.existsSync(LOCK_FILE)) {
      const raw = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
      if (!raw?.pid || Number(raw.pid) === process.pid) {
        fs.unlinkSync(LOCK_FILE);
      }
    }
  } catch {
    // Non-fatal
  }
}

async function main() {
  acquireInstanceLock();
  process.on('exit', releaseInstanceLock);

  const dbUrl = process.env.DATABASE_URL || '';
  const preferredPglitePort = Number(process.env.PGLITE_PORT || 54329);
  const usePglite =
    process.env.USE_PGLITE === 'true' ||
    dbUrl.includes(`127.0.0.1:${preferredPglitePort}`) ||
    dbUrl.includes(`localhost:${preferredPglitePort}`) ||
    dbUrl.includes('127.0.0.1:54329');

  let pgHandle = null;
  let activeDbUrl = dbUrl;
  let activePglitePort = preferredPglitePort;

  if (usePglite) {
    const candidateUrl = buildPgliteUrl(preferredPglitePort);
    const bindCheck = await isPortBindable(preferredPglitePort, '127.0.0.1');
    let reusedExisting = false;

    if (!bindCheck.ok && bindCheck.code === 'EADDRINUSE') {
      const listening = await isPortListening(preferredPglitePort, '127.0.0.1');
      if (listening && (await isHealthyPostgres(candidateUrl))) {
        console.log(
          `[Dev] Port ${preferredPglitePort} already has a healthy local PostgreSQL server — reusing existing instance.`
        );
        activeDbUrl = candidateUrl;
        reusedExisting = true;
        await ensureSeeded(activeDbUrl);
      } else {
        const nextFree = await findFreePort(preferredPglitePort + 1, '127.0.0.1');
        console.warn(
          `[Dev] Port 127.0.0.1:${preferredPglitePort} is busy (${bindCheck.code}); switching local PostgreSQL to free port ${nextFree.port}.`
        );
        activePglitePort = nextFree.port;
      }
    } else if (!bindCheck.ok) {
      const nextFree = await findFreePort(preferredPglitePort + 1, '127.0.0.1');
      console.warn(
        `[Dev] Port 127.0.0.1:${preferredPglitePort} is unavailable (${bindCheck.code}); switching local PostgreSQL to free port ${nextFree.port}.`
      );
      activePglitePort = nextFree.port;
    }

    if (!reusedExisting) {
      console.log(`[Dev] Starting local embedded PostgreSQL (PGlite) on 127.0.0.1:${activePglitePort}...`);
      const dataDir = process.env.PGLITE_DATA_DIR || './.local-pgdata';
      pgHandle = await startLocalPostgresServer({
        port: activePglitePort,
        dataDir,
      });
      activeDbUrl = pgHandle.connectionString;
      console.log(`[Dev] Local PostgreSQL ready at ${pgHandle.connectionString}`);

      await pgHandle.applyMigrations();
      await ensureSeeded(activeDbUrl);
    }
  }

  // Resolve free Web / Socket.IO port
  const preferredWebPort = Number(process.env.PORT || 3000);
  const webPortChoice = await findFreePort(preferredWebPort, '0.0.0.0');
  if (webPortChoice.switched) {
    console.warn(
      `[Dev] Web port ${preferredWebPort} is busy; switching Next.js & Socket.IO to free port ${webPortChoice.port}.`
    );
  }
  const activeWebPort = webPortChoice.port;
  const activeAppUrl = `http://localhost:${activeWebPort}`;

  // Resolve free MQTT port when using embedded Aedes broker
  const mqttMode = process.env.MQTT_BROKER_MODE || 'embedded';
  const preferredMqttPort = Number(process.env.MQTT_PORT || 1883);
  let activeMqttPort = preferredMqttPort;
  let activeMqttUrl = process.env.MQTT_URL || `mqtt://127.0.0.1:${activeMqttPort}`;

  if (mqttMode === 'embedded') {
    const mqttPortChoice = await findFreePort(preferredMqttPort, '127.0.0.1');
    if (mqttPortChoice.switched) {
      console.warn(
        `[Dev] Embedded MQTT port 127.0.0.1:${preferredMqttPort} is busy; switching Aedes broker to free port ${mqttPortChoice.port}.`
      );
    }
    activeMqttPort = mqttPortChoice.port;
    activeMqttUrl = `mqtt://127.0.0.1:${activeMqttPort}`;
  }

  const webEnv = {
    ...process.env,
    PORT: String(activeWebPort),
    APP_URL: activeAppUrl,
    NEXT_PUBLIC_APP_URL: activeAppUrl,
    DATABASE_URL: activeDbUrl,
    PGLITE_PORT: String(activePglitePort),
    MQTT_PORT: String(activeMqttPort),
    MQTT_URL: activeMqttUrl,
    EMBED_WORKER: process.env.EMBED_WORKER ?? (usePglite ? 'true' : 'false'),
    ENABLE_SIMULATED_DEVICES: process.env.ENABLE_SIMULATED_DEVICES || 'true',
  };

  // Clear stale production .next build output before launching `next dev` so CSS/JS chunk hashes match.
  const nextDir = path.resolve(process.cwd(), '.next');
  const buildIdFile = path.join(nextDir, 'BUILD_ID');
  if (fs.existsSync(buildIdFile)) {
    console.log('[Dev] Detected previous production build in .next; clearing cache for clean dev startup...');
    fs.rmSync(nextDir, { recursive: true, force: true });
  }

  updateInstanceLock(activeAppUrl);

  console.log('[Dev] Local Gateways Configured:');
  console.log(`  - Web & Socket.IO : ${activeAppUrl}`);
  console.log(`  - PostgreSQL      : ${usePglite ? `127.0.0.1:${activePglitePort} (PGlite)` : 'External DATABASE_URL'}`);
  console.log(`  - MQTT Broker     : ${activeMqttUrl} (${mqttMode})`);
  console.log(`  - Payments        : ${process.env.PAYMENT_SANDBOX_ENABLED === 'false' ? 'LIVE ONLY' : 'SANDBOX ENABLED'}`);

  const tsxCli = path.resolve(process.cwd(), 'node_modules/tsx/dist/cli.mjs');
  const webProc = spawn(process.execPath, [tsxCli, 'server.ts'], {
    stdio: 'inherit',
    env: webEnv,
  });

  let workerProc = null;
  if (webEnv.EMBED_WORKER !== 'true') {
    workerProc = spawn(process.execPath, [tsxCli, 'watch', 'src/worker/index.ts'], {
      stdio: 'inherit',
      env: webEnv,
    });
  }

  let shuttingDown = false;
  const shutdown = async (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\n[Dev] Shutting down Next.js server & services...');
    killProcessTree(workerProc);
    killProcessTree(webProc);
    if (pgHandle) {
      await pgHandle.stop().catch((err) => {
        console.error('[Dev] Error stopping local PostgreSQL:', err);
      });
    }
    releaseInstanceLock();
    process.exit(exitCode);
  };

  webProc.on('exit', (code) => {
    if (!shuttingDown) void shutdown(code ?? 0);
  });
  workerProc?.on('exit', (code) => {
    if (!shuttingDown && code && code !== 0) {
      console.error(`[Dev] Worker exited with code ${code}`);
    }
  });

  process.on('SIGINT', () => void shutdown(0));
  process.on('SIGTERM', () => void shutdown(0));
  process.on('SIGBREAK', () => void shutdown(0));
}

main().catch((err) => {
  console.error('[Dev] Startup failed:', err);
  process.exit(1);
});
