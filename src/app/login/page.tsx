'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Lock, Mail, Phone } from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { isSafeRedirectPath } from '@/lib/supabase/config';
import { createClient as createSupabaseClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

type AuthMode = 'local' | 'supabase';

function LoginInner() {
  const { refreshUser } = useApp();
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawNext = searchParams.get('next');
  const nextPath = isSafeRedirectPath(rawNext) ? rawNext : null;
  const queryError = searchParams.get('error');

  const [mode, setMode] = useState<AuthMode>('local');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(
    queryError === 'auth_callback_failed'
      ? 'Supabase authentication callback failed or expired. Please try signing in again.'
      : ''
  );
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (mode === 'supabase') {
        const supabase = createSupabaseClient();
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: identifier.trim().toLowerCase(),
          password,
        });
        if (signInError) {
          setError(signInError.message || 'Supabase sign in failed');
          return;
        }
        const syncRes = await fetch('/api/auth/supabase-sync', { method: 'POST' });
        const syncJson = await syncRes.json().catch(() => ({ ok: false }));
        if (!syncRes.ok || !syncJson.ok) {
          setError(syncJson.error?.message || 'Signed in, but account sync failed');
          return;
        }
        await refreshUser();
        const roles: string[] = syncJson.data?.user?.roles || [];
        if (nextPath) {
          router.push(nextPath);
        } else if (roles.some((r) => r !== 'CUSTOMER')) {
          router.push('/admin');
        } else {
          router.push('/dashboard');
        }
        return;
      }

      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error?.message || 'Sign in failed');
        return;
      }
      await refreshUser();
      const roles: string[] = json.data.user.roles || [];
      if (nextPath) {
        router.push(nextPath);
      } else if (roles.some((r) => r !== 'CUSTOMER')) {
        router.push('/admin');
      } else {
        router.push('/dashboard');
      }
    } catch {
      setError('Network error while signing in');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[75vh] flex items-center justify-center px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-xl">Sign In to WashFlow BD</CardTitle>
          <CardDescription>
            {mode === 'supabase'
              ? 'Sign in with your Supabase Auth email and password.'
              : 'Enter your Bangladesh phone number (e.g. 01711111111) or email address.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('local');
                setError('');
              }}
              className={`rounded-md py-1.5 text-xs font-medium transition-colors ${
                mode === 'local'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Phone / Local
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('supabase');
                setError('');
              }}
              className={`rounded-md py-1.5 text-xs font-medium transition-colors ${
                mode === 'supabase'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Supabase Email
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
                {mode === 'supabase' ? (
                  <>
                    <Mail className="w-3.5 h-3.5" /> Email Address
                  </>
                ) : (
                  <>
                    <Phone className="w-3.5 h-3.5" /> Phone or Email
                  </>
                )}
              </label>
              <Input
                type={mode === 'supabase' ? 'email' : 'text'}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={
                  mode === 'supabase'
                    ? 'you@example.com'
                    : '017XXXXXXXX or email@example.com'
                }
                required
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" /> Password
              </label>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
            </div>
            {error && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">
                {error}
              </div>
            )}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading
                ? 'Signing in...'
                : mode === 'supabase'
                  ? 'Sign In with Supabase'
                  : 'Sign In'}
            </Button>
          </form>

          {mode === 'local' &&
            (process.env.NODE_ENV !== 'production' ||
              process.env.NEXT_PUBLIC_ENABLE_DEMO_LOGIN === 'true') && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2">
              <div className="text-xs font-semibold text-slate-700">
                Development Demo Accounts (Seeded Locally)
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setIdentifier('01711111111');
                    setPassword('WashDemo!2026');
                  }}
                >
                  Fill Demo Customer
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setIdentifier('01700000000');
                    setPassword('AdminDemo!2026');
                  }}
                >
                  Fill Demo Admin
                </Button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between text-xs text-slate-500">
            <Link href="/register" className="text-sky-600 hover:underline">
              Create new customer account
            </Link>
            <Link href="/verify-phone" className="hover:underline">
              Verify phone OTP
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[75vh] flex items-center justify-center text-sm text-slate-500">
          Loading sign-in...
        </div>
      }
    >
      <LoginInner />
    </Suspense>
  );
}
