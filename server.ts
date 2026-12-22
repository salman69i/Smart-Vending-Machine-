import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { Server as SocketIOServer } from 'socket.io';
import { jwtVerify } from 'jose';
import { prisma } from './src/db/index.js';
import { STAFF_ROLES, type RoleName } from './src/lib/shared.js';
import { emitRealtimeEvent, setSocketServer } from './src/server/realtime.js';

try {
  process.loadEnvFile?.(path.resolve(process.cwd(), '.env'));
} catch {
  // Ignore if .env already loaded or absent
}

const require = createRequire(import.meta.url);
const next = require('next') as typeof import('next').default;

const dev = process.env.NODE_ENV !== 'production';
const hostname = process.env.HOSTNAME || '0.0.0.0';
const port = Number(process.env.PORT || 3000);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

interface WorkerHandle {
  stop: () => Promise<void>;
}

const DEV_SW_CLEANUP_SCRIPT = `
self.addEventListener('install', () => {
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch {}
    try {
      await self.registration.unregister();
    } catch {}
    try {
      const clients = await self.clients.matchAll({ type: 'window' });
      for (const client of clients) {
        client.navigate(client.url);
      }
    } catch {}
  })());
});
`;

app.prepare().then(async () => {
  const iconSvgPath = path.resolve(process.cwd(), 'public/icons/icon-192.svg');

  const server = http.createServer((req, res) => {
    const rawUrl = req.url || '/';
    const pathname = rawUrl.split('?')[0];

    if (pathname.startsWith('/socket.io')) return;

    // Serve a self-destructing service worker in dev so any old cached washflow-shell-v1 SW
    // immediately deletes caches, unregisters itself, and reloads open tabs.
    if (dev && pathname === '/sw.js') {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      });
      res.end(DEV_SW_CLEANUP_SCRIPT);
      return;
    }

    // Serve WashFlow SVG icon for direct /favicon.ico requests (prevents 404 console error)
    if (pathname === '/favicon.ico' && fs.existsSync(iconSvgPath)) {
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml',
        'Cache-Control': 'public, max-age=86400',
      });
      fs.createReadStream(iconSvgPath).pipe(res);
      return;
    }

    if (dev && !pathname.startsWith('/_next/') && !pathname.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
    }

    handle(req, res);
  });

  const allowedOrigin = dev
    ? true
    : (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '') || false;

  const io = new SocketIOServer(server, {
    path: '/socket.io',
    cors: { origin: allowedOrigin, credentials: true },
  });

  setSocketServer(io);

  io.use(async (socket, next) => {
    try {
      const cookieHeader = socket.handshake.headers.cookie || '';
      const cookieName = process.env.SESSION_COOKIE_NAME || 'washflow_session';
      const match = cookieHeader
        .split(';')
        .map((c) => c.trim())
        .find((c) => c.startsWith(`${cookieName}=`));
      const token = match ? decodeURIComponent(match.split('=').slice(1).join('=')) : null;

      if (token) {
        const secret = (process.env.JWT_SECRET || '').trim();
        const signingKey =
          secret ||
          (dev
            ? 'washflow-dev-jwt-secret-key-not-for-production-use-only-64-chars-min'
            : '');
        if (signingKey) {
          const { payload } = await jwtVerify(token, new TextEncoder().encode(signingKey));
          if (payload.sub && payload.sid) {
            const session = await prisma.userSession.findUnique({
              where: { id: String(payload.sid) },
              include: { user: { select: { status: true } } },
            });
            if (
              session &&
              !session.revokedAt &&
              session.expiresAt > new Date() &&
              session.user.status !== 'DISABLED' &&
              session.user.status !== 'SUSPENDED'
            ) {
              const roles = Array.isArray(payload.roles) ? (payload.roles as string[]) : [];
              socket.data.userId = String(payload.sub);
              socket.data.isStaff = roles.some((r) => STAFF_ROLES.includes(r as RoleName));
            }
          }
        }
      }
      next();
    } catch {
      next();
    }
  });

  io.on('connection', (socket) => {
    // Public room receives only non-PII machine operational states
    socket.join('public:machines');
    if (socket.data.userId) {
      socket.join(`user:${socket.data.userId}`);
    }
    if (socket.data.isStaff) {
      socket.join('admin');
    }
    socket.emit('connected', {
      ts: new Date().toISOString(),
      authenticated: Boolean(socket.data.userId),
    });
  });

  let workerHandle: WorkerHandle | null = null;

  let shuttingDown = false;
  const shutdown = async (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    await workerHandle?.stop().catch(() => {});
    await new Promise<void>((resolve) => io.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
    process.exit(exitCode);
  };

  process.on('SIGINT', () => void shutdown(0));
  process.on('SIGTERM', () => void shutdown(0));

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' || err.code === 'EACCES') {
      console.error(
        `[Web] Failed to bind port ${port} (${err.code}). ` +
          `Stop the process using port ${port} or set PORT=3001.`
      );
    } else {
      console.error('[Web] Server error:', err);
    }
    void shutdown(1);
  });

  if (process.env.EMBED_WORKER === 'true') {
    const workerEntry = path.resolve(
      process.cwd(),
      dev ? 'src/worker/index.ts' : 'dist-server/src/worker/index.js'
    );
    const workerMod = (await import(pathToFileURL(workerEntry).href)) as {
      startWorker: (opts: {
        prismaClient: typeof prisma;
        emitRealtime: typeof emitRealtimeEvent;
      }) => Promise<WorkerHandle>;
    };
    workerHandle = await workerMod.startWorker({
      prismaClient: prisma,
      emitRealtime: emitRealtimeEvent,
    });
  }

  server.listen(port, hostname, () => {
    const displayHost = hostname === '0.0.0.0' ? 'localhost' : hostname;
    console.log(`[Next.js] WashFlow BD listening on http://${displayHost}:${port} (dev=${dev})`);
  });
});
