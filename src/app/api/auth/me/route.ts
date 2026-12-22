import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { prisma } from '@/db';
import { profileUpdateSchema } from '@/lib/validation';
import { requireAuth } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

export async function GET(req: Request) {
  try {
    const session = await requireAuth(req);
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: session.sub },
      select: {
        id: true,
        fullName: true,
        phone: true,
        email: true,
        status: true,
        phoneVerified: true,
        emailVerified: true,
        preferredLang: true,
        createdAt: true,
        customerProfile: true,
        staffProfile: true,
        wallet: true,
        loyaltyAccount: true,
        roles: { include: { role: true } },
      },
    });

    return ok({
      ...user,
      roleNames: user.roles.map((r) => r.role.name),
      permissions: session.permissions,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireAuth(req);
    const body = await req.json();
    const input = profileUpdateSchema.parse(body);

    const updated = await prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: session.sub },
        data: {
          ...(input.fullName ? { fullName: input.fullName } : {}),
          ...(input.email !== undefined
            ? { email: input.email ? input.email.toLowerCase() : null }
            : {}),
          ...(input.preferredLang ? { preferredLang: input.preferredLang } : {}),
        },
        select: {
          id: true,
          fullName: true,
          phone: true,
          email: true,
          preferredLang: true,
          phoneVerified: true,
        },
      });
      if (input.location !== undefined) {
        await tx.customerProfile.updateMany({
          where: { userId: session.sub },
          data: { location: input.location || null },
        });
      }
      return user;
    });

    return ok(updated);
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * GDPR/privacy-compliant account deletion.
 * Anonymizes PII and revokes all sessions while preserving immutable LedgerEntry, Payment, and Booking records.
 */
export async function DELETE(req: Request) {
  try {
    const session = await requireAuth(req);
    const anonSuffix = crypto.randomBytes(6).toString('hex');
    const deletedAt = new Date();

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: session.sub },
        data: {
          fullName: 'Deleted User',
          phone: `deleted-${anonSuffix}`,
          email: null,
          passwordHash: `deleted:${crypto.randomBytes(24).toString('hex')}`,
          status: 'DISABLED',
          phoneVerified: false,
          emailVerified: false,
          totpEnabled: false,
          totpSecretEnc: null,
          deletedAt,
        },
      });

      await tx.customerProfile.updateMany({
        where: { userId: session.sub },
        data: { location: null, notes: null },
      });

      await tx.userSession.updateMany({
        where: { userId: session.sub, revokedAt: null },
        data: { revokedAt: deletedAt },
      });

      await tx.verificationToken.updateMany({
        where: { userId: session.sub, usedAt: null },
        data: { usedAt: deletedAt },
      });

      await tx.pushSubscription.deleteMany({
        where: { userId: session.sub },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: session.sub,
          action: 'USER_ACCOUNT_DELETED_ANONYMIZED',
          entityType: 'User',
          entityId: session.sub,
          details: { anonymizedAt: deletedAt.toISOString(), ledgerPreserved: true },
        },
      });
    });

    const cookieName = process.env.SESSION_COOKIE_NAME || 'washflow_session';
    const res = NextResponse.json({ ok: true, data: { deleted: true } });
    res.cookies.set(cookieName, '', { path: '/', maxAge: 0 });
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
