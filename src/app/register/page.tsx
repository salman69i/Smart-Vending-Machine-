'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useApp } from '@/components/providers/app-provider';
import { createClient as createSupabaseClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

type RegisterMode = 'local' | 'supabase';

export default function RegisterPage() {
  const { refreshUser } = useApp();
  const router = useRouter();
  const [mode, setMode] = useState<RegisterMode>('local');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [location, setLocation] = useState('Dhanmondi, Dhaka');
  const [password, setPassword] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    if (!acceptTerms) {
      setError('Please agree to the Terms of Service and Privacy Policy to continue.');
      return;
    }
    setLoading(true);
    try {
      if (mode === 'supabase') {
        const supabase = createSupabaseClient();
        const emailRedirectTo =
          typeof window !== 'undefined'
            ? `${window.location.origin}/auth/callback?next=/dashboard`
            : undefined;
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim().toLowerCase(),
          password,
          options: {
            emailRedirectTo,
            data: {
              full_name: fullName.trim(),
            },
          },
        });
        if (signUpError) {
          setError(signUpError.message || 'Supabase sign up failed');
          return;
        }
        if (data.session) {
          await fetch('/api/auth/supabase-sync', { method: 'POST' });
          await refreshUser();
          router.push('/dashboard');
          return;
        }
        setMessage(
          'Check your email inbox to confirm your account. Once verified, you will be redirected to your dashboard.'
        );
        return;
      }

      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName, phone, email, location, password, acceptTerms }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error?.message || 'Registration failed');
        return;
      }
      await refreshUser();
      router.push(`/verify-phone?phone=${encodeURIComponent(json.data.user.phone)}`);
    } catch {
      setError('Network error during registration');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[75vh] flex items-center justify-center px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-xl">Create Customer Account</CardTitle>
          <CardDescription>
            {mode === 'supabase'
              ? 'Register with email and password using Supabase Auth.'
              : 'Register with your Bangladesh mobile number to book machines and manage your BDT wallet.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('local');
                setError('');
                setMessage('');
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
                setMessage('');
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
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700">Full Name</label>
              <Input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Ayesha Rahman"
                required
              />
            </div>

            {mode === 'local' && (
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Bangladesh Phone Number</label>
                <Input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="017XXXXXXXX or +88017XXXXXXXX"
                  required
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700">
                {mode === 'supabase' ? 'Email Address' : 'Email (Optional)'}
              </label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ayesha@example.com"
                required={mode === 'supabase'}
              />
            </div>

            {mode === 'local' && (
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Area / Location</label>
                <Input
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Dhanmondi, Dhaka"
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700">
                Password (8+ chars, letters & numbers)
              </label>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={acceptTerms}
                onChange={(e) => setAcceptTerms(e.target.checked)}
                className="mt-0.5 rounded border-slate-300"
                required
              />
              <span>
                I agree to the{' '}
                <Link href="/terms" className="text-sky-600 hover:underline">Terms of Service</Link>,{' '}
                <Link href="/privacy" className="text-sky-600 hover:underline">Privacy Policy</Link>, and{' '}
                <Link href="/refund-policy" className="text-sky-600 hover:underline">Refund Policy</Link>.
              </span>
            </label>

            {error && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">
                {error}
              </div>
            )}
            {message && (
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-700">
                {message}
              </div>
            )}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading
                ? 'Creating Account...'
                : mode === 'supabase'
                  ? 'Sign Up with Supabase'
                  : 'Register & Continue'}
            </Button>
          </form>
          <p className="text-xs text-center text-slate-500 mt-4">
            Already registered?{' '}
            <Link href="/login" className="text-sky-600 hover:underline">
              Sign in here
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
