import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { STAFF_ROLES, type RoleName } from '@/lib/constants';
import { getSupabaseConfig } from './config';

const PROTECTED_PREFIXES = ['/dashboard', '/wallet', '/book', '/admin'];
const SESSION_COOKIE = process.env.SESSION_COOKIE_NAME || 'washflow_session';

function getJwtSecretString(): string | null {
  const secret = (process.env.JWT_SECRET || '').trim();
  if (!secret || secret.startsWith('replace-with-')) {
    if (process.env.NODE_ENV === 'production') {
      return null;
    }
    return 'washflow-dev-jwt-secret-key-not-for-production-use-only-64-chars-min';
  }
  return secret;
}

function base64UrlToUint8Array(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJwtJson(segment: string): Record<string, unknown> | null {
  try {
    const text = new TextDecoder().decode(base64UrlToUint8Array(segment));
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function isAdminPath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

function hasStaffRoleInList(roles: unknown): boolean {
  if (!Array.isArray(roles)) return false;
  return roles.some((role) => typeof role === 'string' && STAFF_ROLES.includes(role as RoleName));
}

function extractAppMetadataRoles(claims: Record<string, unknown> | undefined): unknown {
  const appMeta = claims?.app_metadata;
  if (appMeta && typeof appMeta === 'object' && 'roles' in appMeta) {
    return (appMeta as { roles?: unknown }).roles;
  }
  return undefined;
}

async function verifyLegacySessionCookie(
  request: NextRequest
): Promise<{ valid: boolean; roles: unknown }> {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return { valid: false, roles: [] };
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return { valid: false, roles: [] };
    const [headerB64, payloadB64, sigB64] = parts;

    const header = decodeJwtJson(headerB64);
    if (!header || header.alg !== 'HS256') return { valid: false, roles: [] };

    const secret = getJwtSecretString();
    if (!secret) return { valid: false, roles: [] };

    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const data = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const signature = base64UrlToUint8Array(sigB64);
    const verified = await crypto.subtle.verify('HMAC', key, signature, data);
    if (!verified) return { valid: false, roles: [] };

    const payload = decodeJwtJson(payloadB64);
    if (!payload || !payload.sub || !payload.sid) return { valid: false, roles: [] };

    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp <= now) {
      return { valid: false, roles: [] };
    }
    if (typeof payload.nbf === 'number' && payload.nbf > now) {
      return { valid: false, roles: [] };
    }

    return { valid: true, roles: payload.roles };
  } catch {
    return { valid: false, roles: [] };
  }
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const config = getSupabaseConfig();
  const hasSupabaseCookie = request.cookies
    .getAll()
    .some((cookie) => cookie.name.startsWith('sb-'));
  let supabaseClaims: Record<string, unknown> | null = null;

  // Skip Supabase SSR client instantiation + getClaims() when no Supabase cookie is present.
  if (config && hasSupabaseCookie) {
    const supabase = createServerClient(config.url, config.publishableKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
          if (headers) {
            Object.entries(headers).forEach(([key, value]) =>
              supabaseResponse.headers.set(key, value)
            );
          }
        },
      },
    });

    // Always validate JWT signature with getClaims() instead of getSession() on the server.
    const { data } = await supabase.auth.getClaims();
    supabaseClaims = (data?.claims as Record<string, unknown> | undefined) ?? null;
  }

  const pathname = request.nextUrl.pathname;
  if (!isProtectedPath(pathname)) {
    return supabaseResponse;
  }

  // Coexistence: accept either a verified Supabase session OR a valid legacy washflow_session JWT.
  const hasSupabaseUser = Boolean(supabaseClaims?.sub);
  const legacySession = hasSupabaseUser
    ? { valid: false, roles: [] as unknown }
    : await verifyLegacySessionCookie(request);

  if (!hasSupabaseUser && !legacySession.valid) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = '/login';
    const nextPath = `${pathname}${request.nextUrl.search}`;
    loginUrl.search = '';
    loginUrl.searchParams.set('next', nextPath);
    const redirectResponse = NextResponse.redirect(loginUrl);
    // Preserve any refreshed Supabase cookie deletions/updates on redirect.
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      redirectResponse.cookies.set(cookie);
    });
    return redirectResponse;
  }

  if (isAdminPath(pathname)) {
    // Only trust app_metadata (never user_metadata) for Supabase authorization checks.
    const roles = hasSupabaseUser
      ? extractAppMetadataRoles(supabaseClaims ?? undefined)
      : legacySession.roles;
    if (!hasStaffRoleInList(roles)) {
      const forbiddenUrl = request.nextUrl.clone();
      forbiddenUrl.pathname = '/dashboard';
      forbiddenUrl.search = '';
      forbiddenUrl.searchParams.set('error', 'forbidden');
      const redirectResponse = NextResponse.redirect(forbiddenUrl);
      supabaseResponse.cookies.getAll().forEach((cookie) => {
        redirectResponse.cookies.set(cookie);
      });
      return redirectResponse;
    }
  }

  return supabaseResponse;
}
