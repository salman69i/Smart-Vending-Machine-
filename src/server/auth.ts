import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Redis } from 'ioredis';
import { SignJWT, jwtVerify } from 'jose';
import { cookies } from 'next/headers';
import { prisma } from '@/db';
import { getSupabaseConfig } from '@/lib/supabase/config';
import { createClient as createSupabaseServerClient } from '@/lib/supabase/server';
import { normalizeBdPhone, ROLES, type PermissionCode, type RoleName } from '@/lib/shared';

const SESSION_COOKIE = process.env.SESSION_COOKIE_NAME || 'washflow_session';
const SESSION_TTL_HOURS = Number(process.env.SESSION_TTL_HOURS || 168);

function getJwtSecret(): Uint8Array {
  const secret = (process.env.JWT_SECRET || '').trim();
  if (!secret || secret.startsWith('replace-with-')) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET must be configured with a strong secret in production');
    }
    return new TextEncoder().encode(
      'washflow-dev-jwt-secret-key-not-for-production-use-only-64-chars-min'
    );
  }
  return new TextEncoder().encode(secret);
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export interface SessionClaims {
  sub: string;
  sid: string;
  roles: string[];
  permissions: string[];
}

const SESSION_CACHE_TTL_MS = 15_000;
const verifiedSessionCache = new Map<string, { valid: boolean; expiresAt: number }>();

export function invalidateSessionCache(sessionId: string) {
  verifiedSessionCache.delete(sessionId);
}

export async function createAuthSession(
  userId: string,
  meta?: {
    userAgent?: string | null;
    ipAddress?: string | null;
    roles?: string[];
    permissions?: string[];
  }
): Promise<{ jwt: string; expiresAt: Date }> {
  let roles = meta?.roles;
  let permissions = meta?.permissions;

  if (!roles || !permissions) {
    const userRoles = await prisma.userRole.findMany({
      where: { userId },
      include: {
        role: {
          include: {
            permissions: { include: { permission: true } },
          },
        },
      },
    });
    roles = Array.from(new Set(userRoles.map((ur) => ur.role.name)));
    permissions = Array.from(
      new Set(userRoles.flatMap((ur) => ur.role.permissions.map((rp) => rp.permission.code)))
    );
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000);

  const [session] = await Promise.all([
    prisma.userSession.create({
      data: {
        userId,
        tokenHash: hashToken(rawToken),
        userAgent: meta?.userAgent ?? null,
        ipAddress: meta?.ipAddress ?? null,
        expiresAt,
      },
    }),
    prisma.user.update({
      where: { id: userId },
      data: { lastLoginAt: new Date(), lastActiveAt: new Date() },
    }),
  ]);

  const jwt = await new SignJWT({
    sid: session.id,
    roles,
    permissions,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(getJwtSecret());

  verifiedSessionCache.set(session.id, { valid: true, expiresAt: Date.now() + SESSION_CACHE_TTL_MS });
  return { jwt, expiresAt };
}

export async function verifySessionJwt(token: string): Promise<SessionClaims | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    if (!payload.sub || !payload.sid) return null;
    const sid = String(payload.sid);

    const nowMs = Date.now();
    const cached = verifiedSessionCache.get(sid);
    if (cached && cached.expiresAt > nowMs) {
      if (!cached.valid) return null;
      return {
        sub: String(payload.sub),
        sid,
        roles: Array.isArray(payload.roles) ? (payload.roles as string[]) : [],
        permissions: Array.isArray(payload.permissions) ? (payload.permissions as string[]) : [],
      };
    }

    const session = await prisma.userSession.findUnique({
      where: { id: sid },
      select: {
        revokedAt: true,
        expiresAt: true,
        user: { select: { status: true } },
      },
    });
    const isValid = Boolean(
      session &&
        !session.revokedAt &&
        session.expiresAt > new Date() &&
        session.user.status !== 'DISABLED' &&
        session.user.status !== 'SUSPENDED'
    );
    if (verifiedSessionCache.size > 5000) {
      verifiedSessionCache.clear();
    }
    verifiedSessionCache.set(sid, { valid: isValid, expiresAt: nowMs + SESSION_CACHE_TTL_MS });
    if (!isValid) return null;

    return {
      sub: String(payload.sub),
      sid,
      roles: Array.isArray(payload.roles) ? (payload.roles as string[]) : [],
      permissions: Array.isArray(payload.permissions) ? (payload.permissions as string[]) : [],
    };
  } catch {
    return null;
  }
}

export interface SupabaseAuthIdentity {
  sub: string;
  email: string | null;
  phone: string | null;
  fullName: string | null;
  emailVerified: boolean;
}

export async function getSupabaseIdentityFromServer(): Promise<SupabaseAuthIdentity | null> {
  if (!getSupabaseConfig()) return null;
  try {
    const supabase = await createSupabaseServerClient();
    // Always validate JWT signature via getClaims() on the server — never trust getSession().
    const { data, error } = await supabase.auth.getClaims();
    if (error || !data?.claims?.sub) return null;

    const claims = data.claims as Record<string, unknown>;
    const userMeta =
      claims.user_metadata && typeof claims.user_metadata === 'object'
        ? (claims.user_metadata as Record<string, unknown>)
        : null;

    const rawEmail = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : null;
    const rawPhone = typeof claims.phone === 'string' ? claims.phone.trim() : null;
    const rawName =
      typeof userMeta?.full_name === 'string' && userMeta.full_name.trim()
        ? userMeta.full_name.trim()
        : null;

    return {
      sub: String(claims.sub),
      email: rawEmail || null,
      phone: rawPhone ? normalizeBdPhone(rawPhone) || rawPhone : null,
      fullName: rawName,
      emailVerified: Boolean(claims.email_verified ?? rawEmail),
    };
  } catch {
    return null;
  }
}

export async function syncSupabaseUserToPrisma(
  identity: SupabaseAuthIdentity
): Promise<SessionClaims | null> {
  let user = identity.email
    ? await prisma.user.findUnique({ where: { email: identity.email } })
    : null;

  if (!user && identity.phone) {
    user = await prisma.user.findUnique({ where: { phone: identity.phone } });
  }

  if (!user) {
    const customerRole = await prisma.role.findUnique({ where: { name: ROLES.CUSTOMER } });
    const defaultBranch = await prisma.branch.findFirst({ where: { isDefault: true } });
    const fallbackPhone = `supa-${identity.sub.replace(/-/g, '').slice(0, 12)}`;
    const customerCode = `CUST-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const displayName =
      identity.fullName ||
      (identity.email ? identity.email.split('@')[0] : 'WashFlow Customer');

    user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          fullName: displayName,
          phone: identity.phone || fallbackPhone,
          email: identity.email,
          // Non-bcrypt sentinel so local password login can never match a Supabase-managed account.
          passwordHash: `supabase-managed:${crypto.randomBytes(24).toString('hex')}`,
          preferredLang: 'en',
          status: 'ACTIVE',
          phoneVerified: false,
          emailVerified: identity.emailVerified,
        },
      });

      await tx.customerProfile.create({
        data: {
          userId: created.id,
          customerCode,
          location: null,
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

      return created;
    });
  } else {
    if (user.status === 'DISABLED' || user.status === 'SUSPENDED') {
      return null;
    }
    await prisma.user.update({
      where: { id: user.id },
      data: {
        lastActiveAt: new Date(),
        ...(identity.emailVerified && !user.emailVerified ? { emailVerified: true } : {}),
      },
    });
  }

  const userRoles = await prisma.userRole.findMany({
    where: { userId: user.id },
    include: {
      role: {
        include: {
          permissions: { include: { permission: true } },
        },
      },
    },
  });

  // Always derive roles/permissions from Prisma (never from user-editable Supabase user_metadata).
  const roles = Array.from(new Set(userRoles.map((ur) => ur.role.name)));
  const permissions = Array.from(
    new Set(userRoles.flatMap((ur) => ur.role.permissions.map((rp) => rp.permission.code)))
  );

  return {
    sub: user.id,
    sid: `supabase:${identity.sub}`,
    roles,
    permissions,
  };
}

export async function getSessionFromRequest(req?: Request): Promise<SessionClaims | null> {
  let token: string | undefined;
  if (req) {
    const authHeader = req.headers.get('authorization');
    if (authHeader?.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    }
    if (!token) {
      const cookieHeader = req.headers.get('cookie') || '';
      const match = cookieHeader
        .split(';')
        .map((c) => c.trim())
        .find((c) => c.startsWith(`${SESSION_COOKIE}=`));
      if (match) {
        token = decodeURIComponent(match.split('=').slice(1).join('='));
      }
    }
  } else {
    const cookieStore = await cookies();
    token = cookieStore.get(SESSION_COOKIE)?.value;
  }

  if (token) {
    const legacy = await verifySessionJwt(token);
    if (legacy) return legacy;
  }

  // Coexistence fallback: resolve verified Supabase SSR session and sync to Prisma User.
  const supabaseIdentity = await getSupabaseIdentityFromServer();
  if (!supabaseIdentity) return null;
  return syncSupabaseUserToPrisma(supabaseIdentity);
}

export async function requireAuth(req?: Request): Promise<SessionClaims> {
  const session = await getSessionFromRequest(req);
  if (!session) {
    throw Object.assign(new Error('Authentication required'), { status: 401, code: 'UNAUTHORIZED' });
  }
  return session;
}

export function hasPermission(claims: SessionClaims, permission: PermissionCode): boolean {
  if (claims.roles.includes(ROLES.SUPER_ADMIN)) return true;
  return claims.permissions.includes(permission);
}

export function hasStaffRole(claims: SessionClaims): boolean {
  const staffSet = new Set<string>([
    ROLES.SUPER_ADMIN,
    ROLES.BRANCH_ADMIN,
    ROLES.MANAGER,
    ROLES.OPERATOR,
    ROLES.MAINTENANCE_TECH,
    ROLES.ACCOUNTANT,
    ROLES.SUPPORT,
  ]);
  return claims.roles.some((r) => staffSet.has(r));
}

export async function requirePermission(
  permission: PermissionCode,
  req?: Request
): Promise<SessionClaims> {
  const session = await requireAuth(req);
  if (!hasPermission(session, permission)) {
    throw Object.assign(new Error(`Missing required permission: ${permission}`), {
      status: 403,
      code: 'FORBIDDEN',
    });
  }
  return session;
}

export async function revokeSessionById(sessionId: string) {
  invalidateSessionCache(sessionId);
  await prisma.userSession.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export function resolveUserLookup(identifier: string) {
  const trimmed = identifier.trim();
  const normalizedPhone = normalizeBdPhone(trimmed);
  if (normalizedPhone) {
    return { phone: normalizedPhone };
  }
  return { email: trimmed.toLowerCase() };
}

export async function createPhoneOtpToken(userId: string): Promise<{ code: string; sandboxMode: boolean }> {
  const rawMode = (process.env.PHONE_VERIFICATION_MODE || '').trim();
  const sandboxMode =
    rawMode === 'sandbox'
      ? true
      : rawMode === 'sms_provider'
        ? false
        : process.env.NODE_ENV !== 'production';
  const code = sandboxMode
    ? '123456'
    : String(crypto.randomInt(100000, 999999));

  // Invalidate any prior unused PHONE_OTP tokens for this user before issuing a new one
  await prisma.$transaction([
    prisma.verificationToken.updateMany({
      where: { userId, purpose: 'PHONE_OTP', usedAt: null },
      data: { usedAt: new Date() },
    }),
    prisma.verificationToken.create({
      data: {
        userId,
        purpose: 'PHONE_OTP',
        tokenHash: hashToken(code),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    }),
  ]);

  return { code, sandboxMode };
}

// Lightweight sliding-window rate limiter (per IP/key) with periodic pruning.
// Uses Redis (INCR + EXPIRE) when REDIS_MODE=redis via checkRateLimitAsync().
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();
let rateLimitRedis: Redis | null = null;

function getRateLimitRedis(): Redis | null {
  if ((process.env.REDIS_MODE || '').trim() !== 'redis' || !(process.env.REDIS_URL || '').trim()) {
    return null;
  }
  if (!rateLimitRedis) {
    rateLimitRedis = new Redis(process.env.REDIS_URL!.trim(), {
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      lazyConnect: true,
    });
    rateLimitRedis.on('error', () => {
      // Fallback to in-memory limiter on transient Redis issues
    });
  }
  return rateLimitRedis;
}

export function checkRateLimit(key: string, maxRequests = 30, windowMs = 60_000): boolean {
  const now = Date.now();
  if (rateLimitBuckets.size > 10_000) {
    for (const [k, v] of rateLimitBuckets) {
      if (v.resetAt < now) rateLimitBuckets.delete(k);
    }
  }
  const bucket = rateLimitBuckets.get(key);
  if (!bucket || bucket.resetAt < now) {
    rateLimitBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= maxRequests) {
    return false;
  }
  bucket.count += 1;
  return true;
}

export async function checkRateLimitAsync(
  key: string,
  maxRequests = 30,
  windowMs = 60_000
): Promise<boolean> {
  const redis = getRateLimitRedis();
  if (!redis) return checkRateLimit(key, maxRequests, windowMs);
  try {
    const rKey = `rl:${key}`;
    const count = await redis.incr(rKey);
    if (count === 1) {
      await redis.pexpire(rKey, windowMs);
    }
    return count <= maxRequests;
  } catch {
    return checkRateLimit(key, maxRequests, windowMs);
  }
}

export function getCookieConfig(expiresAt: Date) {
  const appUrl = (process.env.APP_URL || '').trim().toLowerCase();
  const secure =
    process.env.COOKIE_SECURE === 'true' ||
    (process.env.NODE_ENV === 'production' && appUrl.startsWith('https://'));
  return {
    name: SESSION_COOKIE,
    options: {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure,
      path: '/',
      expires: expiresAt,
    },
  };
}

export type { RoleName };
