import { z } from 'zod';
import { prisma } from '@/db';
import { requireAuth } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

const pushSubSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({
    p256dh: z.string().min(10).max(500),
    auth: z.string().min(8).max(500),
  }),
});

export async function POST(req: Request) {
  try {
    const session = await requireAuth(req);
    const body = await req.json();
    const input = pushSubSchema.parse(body);

    const sub = await prisma.pushSubscription.upsert({
      where: { endpoint: input.endpoint },
      update: {
        userId: session.sub,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        userAgent: req.headers.get('user-agent') || null,
      },
      create: {
        userId: session.sub,
        endpoint: input.endpoint,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        userAgent: req.headers.get('user-agent') || null,
      },
    });
    return ok({ subscribed: true, id: sub.id }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireAuth(req);
    const { searchParams } = new URL(req.url);
    const endpoint = searchParams.get('endpoint');
    if (endpoint) {
      await prisma.pushSubscription.deleteMany({
        where: { userId: session.sub, endpoint },
      });
    } else {
      await prisma.pushSubscription.deleteMany({ where: { userId: session.sub } });
    }
    return ok({ unsubscribed: true });
  } catch (err) {
    return handleApiError(err);
  }
}
