import { initiateTopupSchema } from '@/lib/validation';
import { checkRateLimit, requireAuth } from '@/server/auth';
import { fail, getClientIp, handleApiError, ok } from '@/server/http';
import { initiateWalletTopup } from '@/server/payments';

export async function POST(req: Request) {
  try {
    const session = await requireAuth(req);
    const ip = getClientIp(req);
    if (!checkRateLimit(`pay-init:${session.sub}`, 20, 60_000)) {
      return fail('RATE_LIMITED', 'Too many payment attempts. Please wait a minute.', 429);
    }

    const body = await req.json();
    const input = initiateTopupSchema.parse(body);
    const result = await initiateWalletTopup(session.sub, input.amountBdt, input.gateway, ip);
    return ok(result, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
