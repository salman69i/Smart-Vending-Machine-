import path from 'node:path';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

export interface LocalPostgresHandle {
  db: PGlite;
  server: PGLiteSocketServer;
  port: number;
  connectionString: string;
  applyMigrations: () => Promise<void>;
  stop: () => Promise<void>;
}

function cleanupStalePidLocks(resolvedDir: string) {
  for (const name of ['postmaster.pid', '.s.PGSQL.5432.lock.out', '.s.PGSQL.5432.lock']) {
    const p = path.join(resolvedDir, name);
    try {
      if (fs.existsSync(p)) {
        fs.unlinkSync(p);
      }
    } catch {
      // Ignore if locked or already removed
    }
  }
}

async function openPgliteWithRecovery(dataDir?: string): Promise<PGlite> {
  if (!dataDir) {
    const mem = new PGlite();
    await mem.waitReady;
    return mem;
  }

  const resolvedDir = path.resolve(dataDir);
  fs.mkdirSync(resolvedDir, { recursive: true });

  // Attempt 1: normal open
  let firstDb: PGlite | null = null;
  try {
    firstDb = new PGlite(resolvedDir);
    await firstDb.waitReady;
    return firstDb;
  } catch (firstErr) {
    await firstDb?.close().catch(() => {});
    console.warn(
      `[PGlite] Initial open of ${resolvedDir} failed (${
        firstErr instanceof Error ? firstErr.message : String(firstErr)
      }). Removing stale lock files and retrying...`
    );
  }

  // Attempt 2: remove stale postmaster.pid / socket lock files from abrupt crash
  cleanupStalePidLocks(resolvedDir);
  let secondDb: PGlite | null = null;
  try {
    secondDb = new PGlite(resolvedDir);
    await secondDb.waitReady;
    console.log('[PGlite] Recovered existing local database after clearing stale lock files.');
    return secondDb;
  } catch (secondErr) {
    await secondDb?.close().catch(() => {});
    // Attempt 3: back up corrupted local dev data dir and initialize a clean one
    const backupDir = `${resolvedDir}.bak-${Date.now()}`;
    console.warn(
      `[PGlite] Existing data dir appears corrupted (${
        secondErr instanceof Error ? secondErr.message : String(secondErr)
      }). Backing up to ${backupDir} and initializing a clean database...`
    );
    let targetDir = resolvedDir;
    try {
      fs.renameSync(resolvedDir, backupDir);
      fs.mkdirSync(resolvedDir, { recursive: true });
    } catch {
      targetDir = `${resolvedDir}-recovery-${Date.now()}`;
      console.warn(
        `[PGlite] Could not rename locked ${resolvedDir}; starting clean database in ${targetDir}.`
      );
      fs.mkdirSync(targetDir, { recursive: true });
    }
    const fresh = new PGlite(targetDir);
    await fresh.waitReady;
    return fresh;
  }
}

/**
 * Starts an embedded PGlite (PostgreSQL WASM) wire-protocol server on 127.0.0.1
 * for zero-install local development and integration/E2E testing when no external
 * PostgreSQL daemon is running.
 */
export async function startLocalPostgresServer(options?: {
  port?: number;
  dataDir?: string; // omit or pass undefined for in-memory ephemeral test DB
}): Promise<LocalPostgresHandle> {
  const port = options?.port ?? Number(process.env.PGLITE_PORT || 54329);
  const db = await openPgliteWithRecovery(options?.dataDir);

  const server = new PGLiteSocketServer({
    db,
    host: '127.0.0.1',
    port,
  });
  try {
    await server.start();
  } catch (err) {
    await db.close().catch(() => {});
    throw err;
  }

  const applyMigrations = async () => {
    const migrationsRoot = path.resolve(process.cwd(), 'prisma/migrations');
    const checkInit = await db.query<{ exists: boolean }>(
      `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'Branch') AS "exists";`
    );
    if (!checkInit.rows[0]?.exists) {
      const initSql = fs
        .readFileSync(path.join(migrationsRoot, '0001_init/migration.sql'), 'utf8')
        .replace(/^\uFEFF/, '');
      await db.exec(initSql);
    }

    const checkV2 = await db.query<{ exists: boolean }>(
      `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'PushSubscription') AS "exists";`
    );
    if (!checkV2.rows[0]?.exists) {
      const v2Path = path.join(migrationsRoot, '0002_commercial_readiness/migration.sql');
      if (fs.existsSync(v2Path)) {
        const v2Sql = fs.readFileSync(v2Path, 'utf8').replace(/^\uFEFF/, '');
        await db.exec(v2Sql);
      }
    }
  };

  const connectionString = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable&connection_limit=1&pgbouncer=true`;
  return {
    db,
    server,
    port,
    connectionString,
    applyMigrations,
    stop: async () => {
      await server.stop();
      await db.close();
    },
  };
}
