import crypto from 'node:crypto';
import { prisma } from '@/db';
import { forgotPasswordSchema, resetPasswordSchema } from '@/lib/validation';
import { hashPassword, hashToken, resolveUserLookup, checkRateLimit } from '@/server/auth';
import { fail, getClientIp, handleApiError, ok } from '@/server/http';
import { sendEmail, sendSms } from '@/server/notifications';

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
    await prisma.verificationToken.updateMany({
      where: { userId: user.id, purpose: 'PASSWORD_RESET', usedAt: null },
      data: { usedAt: new Date() },
    });
    await prisma.verificationToken.create({
      data: {
        userId: user.id,
        purpose: 'PASSWORD_RESET',
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      },
    });
    const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const resetLink = `${appUrl}/login?resetToken=${encodeURIComponent(rawToken)}`;
    const isSandbox = (process.env.PHONE_VERIFICATION_MODE || 'sandbox') === 'sandbox';

    if (!isSandbox) {
      if (user.email && (process.env.EMAIL_PROVIDER || 'mock') !== 'mock') {
        await sendEmail({
          toEmail: user.email,
          subject: 'Reset your WashFlow BD password',
          text: `Use this link to reset your WashFlow BD password (valid for 30 minutes): ${resetLink}`,
        }).catch((err) => console.error('[Password Reset Email Error]', err));
      } else if ((process.env.SMS_PROVIDER || 'mock') !== 'mock') {
        await sendSms({
          toPhone: user.phone,
          message: `WashFlow BD password reset code (30m): ${rawToken.slice(0, 12)}`,
        }).catch((err) => console.error('[Password Reset SMS Error]', err));
      }
    }

    return ok({
      requested: true,
      ...(isSandbox && process.env.NODE_ENV !== 'production' ? { sandboxResetToken: rawToken } : {}),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
