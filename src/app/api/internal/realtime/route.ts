import crypto from 'node:crypto';
import { fail, ok } from '@/server/http';
import { emitRealtimeEvent } from '@/server/realtime';

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function POST(req: Request) {
  const secret = req.headers.get('x-worker-secret') || '';
  const configured = (process.env.INTERNAL_WORKER_SECRET || '').trim();
  const expected =
    configured && !configured.startsWith('replace-with-')
      ? configured
      : process.env.NODE_ENV === 'production'
        ? ''
        : 'washflow-dev-internal-worker-secret';

  if (!expected || !secret || !safeEqual(secret, expected)) {
    return fail('UNAUTHORIZED', 'Invalid worker secret', 401);
  }
  const body = (await req.json()) as { event?: string; payload?: unknown };
  if (!body.event) {
    return fail('BAD_REQUEST', 'Missing event name', 400);
  }
  emitRealtimeEvent(body.event, body.payload ?? {});
  return ok({ broadcasted: true });
}
