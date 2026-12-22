import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { prisma } from '@/db';
import { registerSchema } from '@/lib/validation';
import { ROLES } from '@/lib/shared';
import {
  checkRateLimit,
  createAuthSession,
  createPhoneOtpToken,
  getCookieConfig,
  hashPassword,
} from '@/server/auth';
import { fail, getClientIp, handleApiError } from '@/server/http';
import { sendSms } from '@/server/notifications';

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(`register:${ip}`, 15, 60_000)) {
      return fail('RATE_LIMITED', 'Too many registration attempts. Please try again shortly.', 429);
    }

    const body = await req.json();
    const input = registerSchema.parse(body);

    const existingPhone = await prisma.user.findUnique({ where: { phone: input.phone } });
    if (existingPhone) {
      return fail('PHONE_EXISTS', 'An account with this phone number already exists', 409);
    }
    if (input.email) {
      const existingEmail = await prisma.user.findUnique({
        where: { email: input.email.toLowerCase() },
      });
      if (existingEmail) {
        return fail('EMAIL_EXISTS', 'An account with this email already exists', 409);
      }
    }

    const customerRole = await prisma.role.findUnique({ where: { name: ROLES.CUSTOMER } });
    const defaultBranch = await prisma.branch.findFirst({ where: { isDefault: true } });
    const passwordHash = await hashPassword(input.password);
    const customerCode = `CUST-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          fullName: input.fullName,
          phone: input.phone,
          email: input.email ? input.email.toLowerCase() : null,
          passwordHash,
          preferredLang: input.preferredLang,
          status: 'ACTIVE',
          phoneVerified: false,
          ...(input.acceptTerms
            ? { acceptedTermsAt: new Date(), acceptedPrivacyAt: new Date() }
            : {}),
        },
      });

      await tx.customerProfile.create({
        data: {
          userId: created.id,
          customerCode,
          location: input.location || null,
        },
      });

      await tx.wallet.create({
        data: { userId: created.id, balanceBdt: 0 },
      });

      await tx.loyaltyAccount.create({
        data: { userId: created.id, points: 0, lifetimePts: 0, tier: 'BRONZE' },
      });

      if (customerRole) {
        await tx.userRole.create({
          data: {
            userId: created.id,
            roleId: customerRole.id,
            branchId: defaultBranch?.id ?? null,
          },
        });
      }

      await tx.outboxEvent.create({
        data: {
          eventType: 'SHEETS_SYNC_USER',
          aggregateType: 'User',
          aggregateId: created.id,
          payload: { userId: created.id },
        },
      });

      return created;
    });

    const otp = await createPhoneOtpToken(user.id);
    if (!otp.sandboxMode) {
      await sendSms({
        toPhone: user.phone,
        message: `Your WashFlow BD verification code is ${otp.code}. It expires in 10 minutes.`,
      }).catch((err) => {
        console.error('[Register SMS OTP Error]', err);
      });
    }
    const { jwt, expiresAt } = await createAuthSession(user.id, {
      userAgent: req.headers.get('user-agent'),
      ipAddress: ip,
    });

    const cookieCfg = getCookieConfig(expiresAt);
    const res = NextResponse.json(
      {
        ok: true,
        data: {
          user: {
            id: user.id,
            fullName: user.fullName,
            phone: user.phone,
            email: user.email,
            phoneVerified: user.phoneVerified,
            preferredLang: user.preferredLang,
            roles: [ROLES.CUSTOMER],
          },
          token: jwt,
          phoneVerification: {
            required: true,
            sandboxHint: otp.sandboxMode ? 'Sandbox OTP code is 123456' : undefined,
          },
        },
      },
      { status: 201 }
    );
    res.cookies.set(cookieCfg.name, jwt, cookieCfg.options);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
