import { NextResponse } from 'next/server';
import { getSupabaseConfig } from '@/lib/supabase/config';
import { createClient as createSupabaseServerClient } from '@/lib/supabase/server';
import { getSessionFromRequest, revokeSessionById } from '@/server/auth';

export async function POST(req: Request) {
  const session = await getSessionFromRequest(req);
  if (session && !session.sid.startsWith('supabase:')) {
    await revokeSessionById(session.sid);
  }

  if (getSupabaseConfig()) {
    try {
      const supabase = await createSupabaseServerClient();
      await supabase.auth.signOut();
    } catch {
      // Ignore if no Supabase session cookie is present
    }
  }

  const cookieName = process.env.SESSION_COOKIE_NAME || 'washflow_session';
  const res = NextResponse.json({ ok: true, data: { loggedOut: true } });
  res.cookies.set(cookieName, '', { path: '/', maxAge: 0 });
  return res;
}
