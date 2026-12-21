import crypto from 'node:crypto';
import { prisma } from '@/db';
import { forgotPasswordSchema, resetPasswordSchema } from '@/lib/validation';
import { hashPassword, hashToken, resolveUserLookup, checkRateLimit } from '@/server/auth';
import { fail, getClientIp, handleApiError, ok } from '@/server/http';

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(`pwreset:${ip}`, 10, 60_000)) {
      return fail('RATE_LIMITED', 'Too many password reset requests. Please wait a minute.', 429);
    }
    const body = (await req.json()) as Record<string, unknown>;
    if ('newPassword' in body && 'token' in body) {
      const input = resetPasswordSchema.parse(body);
      const record = await prisma.verificationToken.findFirst({
        where: {
          purpose: 'PASSWORD_RESET',
          tokenHash: hashToken(input.token),
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      if (!record) {
        return fail('INVALID_TOKEN', 'Reset token is invalid or expired', 400);
      }
      const passwordHash = await hashPassword(input.newPassword);
      await prisma.$transaction([
        prisma.verificationToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
        prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
        prisma.userSession.updateMany({
          where: { userId: record.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        }),
      ]);
      return ok({ reset: true });
    }

    const input = forgotPasswordSchema.parse(body);
    const user = await prisma.user.findUnique({ where: resolveUserLookup(input.identifier) });
    if (!user) {
      // Never leak account existence
      return ok({ requested: true });
    }
    const rawToken = crypto.randomBytes(24).toString('hex');
    await prisma.verificationToken.create({
      data: {
        userId: user.id,
        purpose: 'PASSWORD_RESET',
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      },
    });
    const isSandbox = (process.env.PHONE_VERIFICATION_MODE || 'sandbox') === 'sandbox';
    return ok({
      requested: true,
      ...(isSandbox && process.env.NODE_ENV !== 'production' ? { sandboxResetToken: rawToken } : {}),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
