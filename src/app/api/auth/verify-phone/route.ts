import { prisma } from '@/db';
import { verifyPhoneSchema } from '@/lib/validation';
import { checkRateLimit, createPhoneOtpToken, hashToken, requireAuth } from '@/server/auth';
import { fail, getClientIp, handleApiError, ok } from '@/server/http';
import { sendSms } from '@/server/notifications';

const MAX_OTP_ATTEMPTS = 5;
const OTP_LOCKOUT_MS = 15 * 60 * 1000;

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(`otp:${ip}`, 15, 60_000)) {
      return fail('RATE_LIMITED', 'Too many verification attempts. Please wait a minute.', 429);
    }
    const body = (await req.json()) as { action?: string; phone?: string; otpCode?: string };

    if (body.action === 'RESEND') {
      const session = await requireAuth(req);
      const user = await prisma.user.findUniqueOrThrow({ where: { id: session.sub } });
      const isSandbox = (process.env.PHONE_VERIFICATION_MODE || 'sandbox') === 'sandbox';
      if (!isSandbox && !(process.env.SMS_API_KEY || '').trim()) {
        return fail(
          'SMS_PROVIDER_NOT_CONFIGURED',
          'Live SMS provider is not configured. Set PHONE_VERIFICATION_MODE=sandbox or configure SMS_API_KEY.',
          501
        );
      }
      const otp = await createPhoneOtpToken(session.sub);
      if (!otp.sandboxMode) {
        const smsRes = await sendSms({
          toPhone: user.phone,
          message: `Your WashFlow BD verification code is ${otp.code}. It expires in 10 minutes.`,
        });
        if (!smsRes.ok) {
          return fail('SMS_DISPATCH_FAILED', smsRes.error || 'Failed to send verification SMS', 502);
        }
      }
      return ok({
        sent: true,
        sandboxHint: otp.sandboxMode ? 'Sandbox OTP code is 123456' : undefined,
      });
    }

    const input = verifyPhoneSchema.parse(body);
    if (!checkRateLimit(`otp-lock:${input.phone}`, MAX_OTP_ATTEMPTS, OTP_LOCKOUT_MS)) {
      return fail(
        'OTP_LOCKED',
        'Too many invalid OTP attempts for this phone number. Please wait 15 minutes.',
        429
      );
    }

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

    if (!token) {
      return fail('INVALID_OTP', 'Invalid or expired verification code', 400);
    }

    if (token.attempts >= MAX_OTP_ATTEMPTS) {
      await prisma.verificationToken.update({
        where: { id: token.id },
        data: { usedAt: new Date() },
      });
      return fail(
        'OTP_LOCKED',
        'Maximum verification attempts exceeded. Please request a new OTP code.',
        429
      );
    }

    if (token.tokenHash !== hashToken(input.otpCode)) {
      const updated = await prisma.verificationToken.update({
        where: { id: token.id },
        data: {
          attempts: { increment: 1 },
          ...(token.attempts + 1 >= MAX_OTP_ATTEMPTS ? { usedAt: new Date() } : {}),
        },
      });
      if (updated.attempts >= MAX_OTP_ATTEMPTS) {
        return fail(
          'OTP_LOCKED',
          'Maximum verification attempts exceeded. Please request a new OTP code.',
          429
        );
      }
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
