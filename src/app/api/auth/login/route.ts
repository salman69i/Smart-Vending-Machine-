import { NextResponse } from 'next/server';
import { prisma } from '@/db';
import { loginSchema } from '@/lib/validation';
import {
  checkRateLimit,
  createAuthSession,
  getCookieConfig,
  resolveUserLookup,
  verifyPassword,
} from '@/server/auth';
import { fail, getClientIp, handleApiError } from '@/server/http';

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(`login:${ip}`, 25, 60_000)) {
      return fail('RATE_LIMITED', 'Too many login attempts. Please wait a minute.', 429);
    }

    const body = await req.json();
    const input = loginSchema.parse(body);

    const where = resolveUserLookup(input.identifier);
    const user = await prisma.user.findUnique({
      where,
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });

    if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
      return fail('INVALID_CREDENTIALS', 'Invalid phone/email or password', 401);
    }

    if (user.status === 'DISABLED' || user.status === 'SUSPENDED') {
      return fail('ACCOUNT_RESTRICTED', `Account is ${user.status.toLowerCase()}`, 403);
    }

    const roles = Array.from(new Set(user.roles.map((r) => r.role.name)));
    const permissions = Array.from(
      new Set(user.roles.flatMap((r) => r.role.permissions.map((rp) => rp.permission.code)))
    );

    const { jwt, expiresAt } = await createAuthSession(user.id, {
      userAgent: req.headers.get('user-agent'),
      ipAddress: ip,
      roles,
      permissions,
    });

    const cookieCfg = getCookieConfig(expiresAt);
    const res = NextResponse.json({
      ok: true,
      data: {
        user: {
          id: user.id,
          fullName: user.fullName,
          phone: user.phone,
          email: user.email,
          phoneVerified: user.phoneVerified,
          preferredLang: user.preferredLang,
          roles: user.roles.map((r) => r.role.name),
        },
        token: jwt,
      },
    });
    res.cookies.set(cookieCfg.name, jwt, cookieCfg.options);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
