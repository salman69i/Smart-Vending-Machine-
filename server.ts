import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { Server as SocketIOServer } from 'socket.io';
import { prisma } from './src/db/index.js';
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

  const io = new SocketIOServer(server, {
    path: '/socket.io',
    cors: { origin: '*' },
  });

  setSocketServer(io);

  io.on('connection', (socket) => {
    socket.emit('connected', { ts: new Date().toISOString() });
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
