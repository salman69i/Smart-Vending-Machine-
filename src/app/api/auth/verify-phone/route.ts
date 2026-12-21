import { prisma } from '@/db';
import { verifyPhoneSchema } from '@/lib/validation';
import { checkRateLimit, createPhoneOtpToken, hashToken, requireAuth } from '@/server/auth';
import { fail, getClientIp, handleApiError, ok } from '@/server/http';

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(`otp:${ip}`, 15, 60_000)) {
      return fail('RATE_LIMITED', 'Too many verification attempts. Please wait a minute.', 429);
    }
    const body = (await req.json()) as { action?: string; phone?: string; otpCode?: string };

    if (body.action === 'RESEND') {
      const session = await requireAuth(req);
      const isSandbox = (process.env.PHONE_VERIFICATION_MODE || 'sandbox') === 'sandbox';
      if (!isSandbox && !(process.env.SMS_API_KEY || '').trim()) {
        return fail(
          'SMS_PROVIDER_NOT_CONFIGURED',
          'Live SMS provider is not configured. Set PHONE_VERIFICATION_MODE=sandbox or configure SMS_API_KEY.',
          501
        );
      }
      const otp = await createPhoneOtpToken(session.sub);
      return ok({
        sent: true,
        sandboxHint: otp.sandboxMode ? 'Sandbox OTP code is 123456' : undefined,
      });
    }

    const input = verifyPhoneSchema.parse(body);
    const user = await prisma.user.findUnique({ where: { phone: input.phone } });
    if (!user) {
      return fail('NOT_FOUND', 'User not found for phone number', 404);
    }

    const token = await prisma.verificationToken.findFirst({
      where: {
        userId: user.id,
        purpose: 'PHONE_OTP',
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!token || token.tokenHash !== hashToken(input.otpCode)) {
      return fail('INVALID_OTP', 'Invalid or expired verification code', 400);
    }

    await prisma.$transaction([
      prisma.verificationToken.update({
        where: { id: token.id },
        data: { usedAt: new Date() },
      }),
      prisma.user.update({
        where: { id: user.id },
        data: { phoneVerified: true },
      }),
    ]);

    return ok({ phoneVerified: true, phone: user.phone });
  } catch (err) {
    return handleApiError(err);
  }
}
