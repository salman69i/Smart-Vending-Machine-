'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { Wallet, ShieldAlert, CheckCircle2, AlertCircle } from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { formatBdt, formatDhakaDateTime } from '@/lib/shared';

interface WalletData {
  wallet: { balanceBdt: number; isFrozen: boolean };
  sandboxEnabled: boolean;
  gateways?: {
    sandbox: { enabled: boolean; mode: 'SANDBOX' | 'DISABLED' };
    bkash: { configured: boolean; env: string; mode: 'LIVE' | 'SANDBOX_FALLBACK' | 'DISABLED' };
    nagad: { configured: boolean; env: string; mode: 'LIVE' | 'SANDBOX_FALLBACK' | 'DISABLED' };
  };
  transactions: Array<{
    id: string;
    type: string;
    amountBdt: string;
    balanceBeforeBdt: string;
    balanceAfterBdt: string;
    reference: string;
    description: string;
    isSandbox: boolean;
    createdAt: string;
  }>;
  payments: Array<{
    id: string;
    merchantInvoiceNo: string;
    gateway: string;
    amountBdt: string;
    status: string;
    isSandbox: boolean;
    gatewayTrxId: string | null;
    createdAt: string;
  }>;
}

export default function WalletPage() {
  const { user, loadingUser, dict, locale } = useApp();
  const [data, setData] = useState<WalletData | null>(null);
  const [amount, setAmount] = useState('300');
  const [gateway, setGateway] = useState<'SANDBOX' | 'BKASH' | 'NAGAD'>('SANDBOX');
  const [pendingSandboxPayment, setPendingSandboxPayment] = useState<{
    id: string;
    amountBdt: string;
    merchantInvoiceNo: string;
    gateway: string;
  } | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadWallet = useCallback(async () => {
    const res = await fetch('/api/wallet', { cache: 'no-store' });
    const json = await res.json();
    if (json.ok) {
      setData(json.data);
      return json.data as WalletData;
    }
    return null;
  }, []);

  useEffect(() => {
    if (loadingUser || !user) return;
    let cancelled = false;
    loadWallet().then((loaded) => {
      if (cancelled || typeof window === 'undefined') return;
      const params = new URLSearchParams(window.location.search);
      const paymentStatus = params.get('paymentStatus');
      const callbackError = params.get('error');
      const duplicate = params.get('duplicate') === 'true';
      const sandboxPaymentId = params.get('sandboxPaymentId');

      if (paymentStatus === 'success') {
        setMessage(
          duplicate
            ? 'Payment already verified and credited (duplicate callback ignored).'
            : 'Payment verified server-side and credited to your wallet!'
        );
      } else if (paymentStatus) {
        setError(`Payment ended with status: ${paymentStatus}. Wallet was NOT credited.`);
      } else if (callbackError) {
        const errorMap: Record<string, string> = {
          missing_payment_id: 'Payment callback was missing the bKash payment ID.',
          missing_payment_ref: 'Payment callback was missing the Nagad payment reference.',
          payment_not_found: 'Payment record could not be found.',
          bkash_not_configured: 'bKash live gateway credentials are not configured.',
          nagad_not_configured: 'Nagad live gateway credentials are not configured.',
        };
        setError(errorMap[callbackError] || `Payment gateway error: ${callbackError}`);
      } else if (sandboxPaymentId && loaded?.payments) {
        const found = loaded.payments.find(
          (p) => p.id === sandboxPaymentId && p.isSandbox && p.status === 'PENDING'
        );
        if (found) {
          setPendingSandboxPayment({
            id: found.id,
            amountBdt: found.amountBdt,
            merchantInvoiceNo: found.merchantInvoiceNo,
            gateway: found.gateway,
          });
          setMessage(
            `Sandbox payment ${found.merchantInvoiceNo} is ready. Choose a simulated outcome below.`
          );
        }
      }

      if (loaded?.gateways && !loaded.gateways.sandbox.enabled) {
        if (loaded.gateways.bkash.mode === 'LIVE') setGateway('BKASH');
        else if (loaded.gateways.nagad.mode === 'LIVE') setGateway('NAGAD');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadingUser, user, loadWallet]);

  const handleInitiate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await fetch('/api/payments/initiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountBdt: Number(amount), gateway }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error?.message || 'Could not initiate top-up');
        return;
      }
      if (json.data.checkoutMode === 'SANDBOX') {
        setPendingSandboxPayment(json.data.payment);
        setMessage(
          `Sandbox payment ${json.data.payment.merchantInvoiceNo} initiated. Choose a simulated outcome below.`
        );
      } else if (json.data.redirectUrl) {
        window.location.href = json.data.redirectUrl;
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSandboxOutcome = async (
    outcome: 'SUCCESS' | 'FAIL' | 'DELAYED_SUCCESS' | 'DUPLICATE_CALLBACK'
  ) => {
    if (!pendingSandboxPayment) return;
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/api/payments/sandbox/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentId: pendingSandboxPayment.id, outcome }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error?.message || 'Simulation failed');
        return;
      }
      setPendingSandboxPayment(null);
      if (outcome === 'FAIL') {
        setError('Simulated payment failed as requested. Wallet was NOT credited.');
      } else {
        setMessage(
          `Simulated ${outcome} verified server-side! ${
            json.data.duplicateIgnored
              ? 'Duplicate callback was safely ignored by idempotency guard.'
              : ''
          }`
        );
      }
      loadWallet();
    } finally {
      setBusy(false);
    }
  };

  if (loadingUser) return <div className="p-8 text-center text-sm text-slate-500">Loading wallet...</div>;
  if (!user) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <h1 className="text-xl font-bold">Sign In Required</h1>
        <Button asChild>
          <Link href="/login">Go to Sign In</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{dict.wallet.title}</h1>
          <p className="text-sm text-slate-500">
            Immutable double-entry wallet ledger with server-side payment verification.
          </p>
        </div>
        <Card className="px-5 py-3 bg-sky-600 text-white border-sky-600">
          <div className="text-xs opacity-90 flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5" /> {dict.wallet.balance}
          </div>
          <div className="text-2xl font-extrabold mt-0.5">
            {formatBdt(data?.wallet.balanceBdt ?? 0)}
          </div>
        </Card>
      </div>

      {data?.sandboxEnabled && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{dict.wallet.sandboxBanner}</span>
        </div>
      )}

      {message && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      <div className="grid lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>{dict.wallet.topUp}</CardTitle>
            <CardDescription>Minimum ৳20 • Maximum ৳50,000</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={handleInitiate} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700">Amount (BDT ৳)</label>
                <Input
                  type="number"
                  min={20}
                  max={50000}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                />
                <div className="flex gap-2 pt-1">
                  {['150', '300', '500', '1000'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAmount(preset)}
                      className="px-2.5 py-1 rounded border border-slate-200 text-xs hover:bg-slate-50 cursor-pointer"
                    >
                      ৳{preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700">Payment Gateway</label>
                <div className="space-y-2">
                  {(
                    [
                      {
                        id: 'SANDBOX' as const,
                        label: dict.wallet.gatewaySandbox,
                        mode: data?.gateways?.sandbox.mode ?? (data?.sandboxEnabled === false ? 'DISABLED' : 'SANDBOX'),
                      },
                      {
                        id: 'BKASH' as const,
                        label: dict.wallet.gatewayBkash,
                        mode: data?.gateways?.bkash.mode ?? 'SANDBOX_FALLBACK',
                      },
                      {
                        id: 'NAGAD' as const,
                        label: dict.wallet.gatewayNagad,
                        mode: data?.gateways?.nagad.mode ?? 'SANDBOX_FALLBACK',
                      },
                    ]
                  ).map((g) => {
                    const disabled = g.mode === 'DISABLED';
                    const badgeLabel =
                      g.mode === 'LIVE'
                        ? 'LIVE'
                        : g.mode === 'SANDBOX_FALLBACK'
                          ? 'SANDBOX'
                          : g.mode === 'SANDBOX'
                            ? 'TEST'
                            : 'OFF';
                    return (
                      <label
                        key={g.id}
                        className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border text-xs ${
                          disabled
                            ? 'border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed'
                            : gateway === g.id
                              ? 'border-sky-600 bg-sky-50 cursor-pointer'
                              : 'border-slate-200 cursor-pointer'
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <input
                            type="radio"
                            name="gateway"
                            disabled={disabled}
                            checked={gateway === g.id}
                            onChange={() => setGateway(g.id)}
                          />
                          <span className="font-medium">{g.label}</span>
                        </span>
                        <Badge
                          variant={
                            g.mode === 'LIVE'
                              ? 'success'
                              : g.mode === 'DISABLED'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {badgeLabel}
                        </Badge>
                      </label>
                    );
                  })}
                </div>
              </div>

              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? 'Processing...' : 'Proceed to Payment'}
              </Button>
            </form>

            {pendingSandboxPayment && (
              <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4 space-y-2.5">
                <div className="text-xs font-bold text-sky-900">
                  Sandbox Simulator: {pendingSandboxPayment.merchantInvoiceNo} (
                  {formatBdt(pendingSandboxPayment.amountBdt)})
                </div>
                <div className="grid grid-cols-1 gap-2">
                  <Button
                    size="sm"
                    onClick={() => handleSandboxOutcome('SUCCESS')}
                    disabled={busy}
                  >
                    Simulate Success
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => handleSandboxOutcome('DELAYED_SUCCESS')}
                    disabled={busy}
                  >
                    Simulate Delayed Confirmation
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleSandboxOutcome('DUPLICATE_CALLBACK')}
                    disabled={busy}
                  >
                    Simulate Duplicate Callback Test
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => handleSandboxOutcome('FAIL')}
                    disabled={busy}
                  >
                    Simulate Payment Failure
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{dict.wallet.transactions}</CardTitle>
            <CardDescription>Immutable record of wallet credits, debits, and refunds</CardDescription>
          </CardHeader>
          <CardContent>
            {/* Mobile Card List */}
            <div className="sm:hidden space-y-2.5">
              {(data?.transactions || []).length === 0 ? (
                <p className="text-xs text-slate-500">No wallet transactions yet.</p>
              ) : (
                (data?.transactions || []).map((tx) => (
                  <div key={tx.id} className="rounded-xl border border-slate-200 p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant={tx.isSandbox ? 'warning' : 'default'}>
                        {tx.type} {tx.isSandbox ? '(SBX)' : ''}
                      </Badge>
                      <span
                        className={`font-bold ${
                          Number(tx.amountBdt) >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {Number(tx.amountBdt) >= 0 ? '+' : ''}
                        {formatBdt(tx.amountBdt)}
                      </span>
                    </div>
                    <div className="text-slate-700">{tx.description}</div>
                    <div className="flex justify-between text-[11px] text-slate-500">
                      <span className="font-mono truncate max-w-[140px]">{tx.reference}</span>
                      <span>Bal: {formatBdt(tx.balanceAfterBdt)}</span>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Reference</th>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3">Description</th>
                    <th className="py-2 pr-3">Amount</th>
                    <th className="py-2 pr-3">Balance After</th>
                    <th className="py-2">Time (Dhaka)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.transactions || []).map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-2.5 pr-3 font-mono">{tx.reference}</td>
                      <td className="py-2.5 pr-3">
                        <Badge variant={tx.isSandbox ? 'warning' : 'default'}>
                          {tx.type} {tx.isSandbox ? '(SBX)' : ''}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600">{tx.description}</td>
                      <td
                        className={`py-2.5 pr-3 font-semibold ${
                          Number(tx.amountBdt) >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {Number(tx.amountBdt) >= 0 ? '+' : ''}
                        {formatBdt(tx.amountBdt)}
                      </td>
                      <td className="py-2.5 pr-3 font-medium">{formatBdt(tx.balanceAfterBdt)}</td>
                      <td className="py-2.5 text-slate-500">
                        {formatDhakaDateTime(tx.createdAt, locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
