import { prisma } from '@/db';
import { getSupabaseIdentityFromServer, syncSupabaseUserToPrisma } from '@/server/auth';
import { fail, handleApiError, ok } from '@/server/http';

export async function POST() {
  try {
    const identity = await getSupabaseIdentityFromServer();
    if (!identity) {
      return fail('UNAUTHORIZED', 'Valid Supabase session required', 401);
    }

    const claims = await syncSupabaseUserToPrisma(identity);
    if (!claims) {
      return fail('ACCOUNT_RESTRICTED', 'Account is suspended or disabled', 403);
    }

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: claims.sub },
      select: {
        id: true,
        fullName: true,
        phone: true,
        email: true,
        phoneVerified: true,
        emailVerified: true,
        preferredLang: true,
      },
    });

    return ok({
      user: {
        ...user,
        roles: claims.roles,
        permissions: claims.permissions,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
