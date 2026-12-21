import { fail, ok } from '@/server/http';
import { emitRealtimeEvent } from '@/server/realtime';

export async function POST(req: Request) {
  const secret = req.headers.get('x-worker-secret');
  const expected = process.env.INTERNAL_WORKER_SECRET || 'washflow-dev-internal-worker-secret';
  if (secret !== expected) {
    return fail('UNAUTHORIZED', 'Invalid worker secret', 401);
  }
  const body = (await req.json()) as { event?: string; payload?: unknown };
  if (!body.event) {
    return fail('BAD_REQUEST', 'Missing event name', 400);
  }
  emitRealtimeEvent(body.event, body.payload ?? {});
  return ok({ broadcasted: true });
}
