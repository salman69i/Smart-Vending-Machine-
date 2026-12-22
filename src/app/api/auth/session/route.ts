import { prisma } from '@/db';
import { getSessionFromRequest } from '@/server/auth';
import { handleApiError, ok } from '@/server/http';

/**
 * Non-throwing session probe for browser hydration (returns HTTP 200 with user: null
 * when logged out so DevTools doesn't log noisy 401 errors on public pages).
 * Strict API consumers should keep using GET /api/auth/me (returns 401 when unauthenticated).
 */
export async function GET(req: Request) {
  try {
    // Fast-path: return instantly without touching DB/Supabase when no auth cookies or Bearer token exist.
    const cookieHeader = req.headers.get('cookie') || '';
    const authHeader = req.headers.get('authorization') || '';
    const sessionCookie = process.env.SESSION_COOKIE_NAME || 'washflow_session';
    if (
      !authHeader.startsWith('Bearer ') &&
      !cookieHeader.includes(`${sessionCookie}=`) &&
      !cookieHeader.includes('sb-')
    ) {
      return ok({ authenticated: false, user: null });
    }

    const session = await getSessionFromRequest(req);
    if (!session) {
      return ok({ authenticated: false, user: null });
    }

    const user = await prisma.user.findUnique({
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

    if (!user) {
      return ok({ authenticated: false, user: null });
    }

    return ok({
      authenticated: true,
      user: {
        ...user,
        roleNames: user.roles.map((r) => r.role.name),
        permissions: session.permissions,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
