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
