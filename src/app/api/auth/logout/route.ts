import { NextResponse } from 'next/server';
import { getSessionFromRequest, revokeSessionById } from '@/server/auth';

export async function POST(req: Request) {
  const session = await getSessionFromRequest(req);
  if (session) {
    await revokeSessionById(session.sid);
  }
  const cookieName = process.env.SESSION_COOKIE_NAME || 'washflow_session';
  const res = NextResponse.json({ ok: true, data: { loggedOut: true } });
  res.cookies.set(cookieName, '', { path: '/', maxAge: 0 });
  return res;
}
