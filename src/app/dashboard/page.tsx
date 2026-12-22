'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  Wallet,
  Sparkles,
  CalendarCheck,
  Bell,
  Play,
  QrCode,
  Clock,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { MachineStatusBadge } from '@/components/machines/status-badge';
import { formatBdt, formatDhakaDateTime, getBookingStartWindowState } from '@/lib/shared';

interface DashboardData {
  user: {
    id: string;
    fullName: string;
    phone: string;
    phoneVerified: boolean;
    customerCode: string | null;
    totalWashes: number;
    totalSpentBdt: number;
  };
  wallet: { balanceBdt: number; isFrozen: boolean };
  loyalty: { enabled: boolean; points: number; tier: string };
  activeBooking: {
    id: string;
    bookingNumber: string;
    slotEnd?: string;
    machine: { id: string; machineCode: string; name: string; qrSlug: string };
    cycle: { name: string; durationMinutes: number };
    washingSession: {
      id: string;
      status: string;
      startedAt: string | null;
      expectedEndAt: string | null;
      durationSeconds: number;
      isTimerBasedEstimate: boolean;
    } | null;
  } | null;
  nextReservation: {
    id: string;
    bookingNumber: string;
    slotStart: string;
    slotEnd: string;
    machine: { id: string; machineCode: string; name: string; qrSlug: string; device?: { isOnline: boolean } };
    cycle: { name: string; durationMinutes: number };
  } | null;
  recentBookings: Array<{
    id: string;
    bookingNumber: string;
    status: string;
    slotStart: string;
    finalAmountBdt: string;
    machine: { id: string; machineCode: string; name: string };
    cycle: { name: string; durationMinutes: number };
  }>;
  recentTransactions: Array<{
    id: string;
    type: string;
    amountBdt: string;
    reference: string;
    description: string;
    isSandbox: boolean;
    createdAt: string;
  }>;
  notifications: Array<{
    id: string;
    title: string;
    titleBn: string | null;
    body: string;
    bodyBn: string | null;
    status: string;
    createdAt: string;
  }>;
  machines: Array<{
    id: string;
    machineCode: string;
    name: string;
    nameBn: string | null;
    operationalState: string;
    qrSlug: string;
    device: { isOnline: boolean } | null;
  }>;
}

export default function CustomerDashboardPage() {
  const { user, loadingUser, dict, locale, socket } = useApp();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionMsg, setActionMsg] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());

  const loadDashboard = useCallback(async () => {
    try {
      const res = await fetch('/api/customer/dashboard', { cache: 'no-store' });
      const json = await res.json();
      if (json.ok) setData(json.data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!loadingUser && user) loadDashboard();
    else if (!loadingUser) setLoading(false);
  }, [loadingUser, user, loadDashboard]);

  const hasTimedCard = Boolean(data?.activeBooking || data?.nextReservation);
  useEffect(() => {
    if (!hasTimedCard) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [hasTimedCard]);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => loadDashboard();
    socket.on('machine:update', refresh);
    socket.on('session:update', refresh);
    socket.on('payment:completed', refresh);
    return () => {
      socket.off('machine:update', refresh);
      socket.off('session:update', refresh);
      socket.off('payment:completed', refresh);
    };
  }, [socket, loadDashboard]);

  const handleStartBooking = async (machineId: string, bookingId: string) => {
    setActionMsg('');
    const res = await fetch('/api/iot/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ machineId, bookingId }),
    });
    const json = await res.json();
    if (!json.ok) {
      setActionMsg(json.error?.message || 'Unable to authorize start');
    } else {
      setActionMsg('Machine start command authorized and queued to ESP32.');
      loadDashboard();
    }
  };

  const handleCancelBooking = async (bookingId: string) => {
    const res = await fetch(`/api/bookings/${bookingId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Cancelled from customer dashboard' }),
    });
    const json = await res.json();
    if (json.ok) {
      setActionMsg(
        `Booking cancelled. ${json.data.refundCalc?.eligible ? `Refunded ${formatBdt(json.data.refundCalc.refundAmountBdt)} to wallet.` : 'No refund eligible under cutoff policy.'}`
      );
      loadDashboard();
    } else {
      setActionMsg(json.error?.message || 'Cancel failed');
    }
  };

  const markAllRead = async () => {
    await fetch('/api/notifications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markAll: true }),
    });
    loadDashboard();
  };

  if (loadingUser || loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-10 space-y-4">
        <div className="h-10 w-64 bg-slate-200 rounded animate-pulse" />
        <div className="grid sm:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 bg-slate-200 rounded-2xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (!user || !data) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center space-y-4">
        <h1 className="text-2xl font-bold">Please Sign In</h1>
        <p className="text-sm text-slate-600">Sign in to view your wallet, bookings, and live washing sessions.</p>
        <Button asChild>
          <Link href="/login">Go to Sign In</Link>
        </Button>
      </div>
    );
  }

  // Compute timer-estimated progress for active session
  let progressPct = 0;
  let remainingLabel = '';
  const sess = data.activeBooking?.washingSession;
  if (sess && sess.startedAt && sess.expectedEndAt) {
    const startMs = new Date(sess.startedAt).getTime();
    const rawEndMs = new Date(sess.expectedEndAt).getTime();
    const slotEndMs = data.activeBooking?.slotEnd
      ? new Date(data.activeBooking.slotEnd).getTime()
      : rawEndMs;
    const endMs = Math.min(rawEndMs, slotEndMs);
    const total = Math.max(1, endMs - startMs);
    const elapsed = Math.max(0, nowMs - startMs);
    progressPct = Math.min(100, Math.round((elapsed / total) * 100));
    const remSec = Math.max(0, Math.ceil((endMs - nowMs) / 1000));
    const min = Math.floor(remSec / 60);
    const sec = remSec % 60;
    remainingLabel = `${min}m ${String(sec).padStart(2, '0')}s remaining`;
  }

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            {dict.dashboard.welcome}, {data.user.fullName}
          </h1>
          <p className="text-sm text-slate-500">
            {data.user.phone} • Customer ID: {data.user.customerCode || '—'}{' '}
            {!data.user.phoneVerified && (
              <Link href="/verify-phone" className="text-amber-700 font-medium underline ml-2">
                Verify Phone Now
              </Link>
            )}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" asChild>
            <Link href="/wallet">{dict.dashboard.addMoney}</Link>
          </Button>
          <Button asChild>
            <Link href="/book">{dict.machines.bookNow}</Link>
          </Button>
        </div>
      </div>

      {actionMsg && (
        <div className="rounded-xl bg-sky-50 border border-sky-200 px-4 py-3 text-sm text-sky-900">
          {actionMsg}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-1">
            <CardDescription className="flex items-center gap-1.5">
              <Wallet className="w-4 h-4 text-sky-600" />
              {dict.dashboard.walletBalance}
            </CardDescription>
            <CardTitle className="text-2xl font-extrabold">{formatBdt(data.wallet.balanceBdt)}</CardTitle>
          </CardHeader>
          <CardContent>
            <Link href="/wallet" className="text-xs text-sky-600 hover:underline">
              Top up via bKash / Nagad / Sandbox →
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardDescription className="flex items-center gap-1.5">
              <CalendarCheck className="w-4 h-4 text-emerald-600" />
              {dict.dashboard.totalWashes}
            </CardDescription>
            <CardTitle className="text-2xl font-extrabold">{data.user.totalWashes}</CardTitle>
          </CardHeader>
          <CardContent>
            <span className="text-xs text-slate-500">Completed self-service sessions</span>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardDescription>{dict.dashboard.totalSpent}</CardDescription>
            <CardTitle className="text-2xl font-extrabold">{formatBdt(data.user.totalSpentBdt)}</CardTitle>
          </CardHeader>
          <CardContent>
            <span className="text-xs text-slate-500">Verified session spend</span>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardDescription className="flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-500" />
              {dict.dashboard.loyaltyPoints}
            </CardDescription>
            <CardTitle className="text-2xl font-extrabold">{data.loyalty.points} pts</CardTitle>
          </CardHeader>
          <CardContent>
            <Badge variant="warning">{data.loyalty.tier} Tier</Badge>
          </CardContent>
        </Card>
      </div>

      {/* Active Session & Next Reservation */}
      <div className="grid lg:grid-cols-2 gap-6">
        <Card className="border-sky-200">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="w-5 h-5 text-sky-600" />
              {dict.dashboard.activeBooking}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data.activeBooking ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {data.activeBooking.machine.name} ({data.activeBooking.bookingNumber})
                    </div>
                    <div className="text-xs text-slate-500">
                      {data.activeBooking.cycle.name} • Status: {data.activeBooking.washingSession?.status}
                    </div>
                  </div>
                  <Badge variant="info">{progressPct}%</Badge>
                </div>
                <div className="w-full h-3 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-sky-600 transition-all duration-500"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>{remainingLabel || 'Awaiting ESP32 ACK...'}</span>
                  <span className="text-slate-400">{dict.machines.timerEstimated}</span>
                </div>
              </div>
            ) : data.nextReservation ? (
              (() => {
                const startWindow = getBookingStartWindowState(
                  data.nextReservation.slotStart,
                  data.nextReservation.slotEnd,
                  nowMs
                );
                return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold">{data.nextReservation.machine.name}</div>
                        <div className="text-xs text-slate-500">
                          {data.nextReservation.bookingNumber} • {data.nextReservation.cycle.name}
                        </div>
                        <div className="text-xs text-sky-700 mt-1">
                          Slot: {formatDhakaDateTime(data.nextReservation.slotStart, locale)} –{' '}
                          {formatDhakaDateTime(data.nextReservation.slotEnd, locale)}
                        </div>
                        <div className="mt-1.5">
                          <Badge
                            variant={
                              startWindow.phase === 'ACTIVE'
                                ? 'success'
                                : startWindow.phase === 'BEFORE'
                                  ? 'warning'
                                  : 'danger'
                            }
                          >
                            {startWindow.label}
                          </Badge>
                        </div>
                      </div>
                      <Badge variant="purple">CONFIRMED</Badge>
                    </div>
                    {startWindow.phase === 'ACTIVE' &&
                      startWindow.secondsRemaining <
                        data.nextReservation.cycle.durationMinutes * 60 && (
                        <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                          Starting late: wash timer will stop at slot end (
                          {Math.floor(startWindow.secondsRemaining / 60)}m{' '}
                          {String(startWindow.secondsRemaining % 60).padStart(2, '0')}s left) so the
                          next booking is not overlapped.
                        </div>
                      )}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={!startWindow.canStart}
                        title={
                          startWindow.canStart
                            ? 'Authorize and start your reserved machine'
                            : startWindow.label
                        }
                        onClick={() =>
                          handleStartBooking(
                            data.nextReservation!.machine.id,
                            data.nextReservation!.id
                          )
                        }
                      >
                        <Play className="w-4 h-4" />
                        {startWindow.phase === 'BEFORE'
                          ? startWindow.label
                          : startWindow.phase === 'EXPIRED'
                            ? 'Slot Expired'
                            : dict.machines.startMachine}
                      </Button>
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/m/${data.nextReservation.machine.qrSlug}`}>
                          <QrCode className="w-4 h-4" />
                          Open Machine QR
                        </Link>
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleCancelBooking(data.nextReservation!.id)}
                      >
                        <XCircle className="w-4 h-4 text-rose-600" />
                        Cancel
                      </Button>
                    </div>
                  </div>
                );
              })()
            ) : (
              <div className="text-sm text-slate-500 py-4">
                No active wash or upcoming reservation.{' '}
                <Link href="/book" className="text-sky-600 font-medium hover:underline">
                  Book a washing slot →
                </Link>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Live Machines Availability */}
        <Card>
          <CardHeader>
            <CardTitle>Live Machine Availability</CardTitle>
            <CardDescription>Real-time ESP32 state synced over Socket.IO</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {data.machines.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between p-2.5 rounded-xl border border-slate-100 bg-slate-50/70"
              >
                <div>
                  <div className="text-sm font-medium text-slate-900">
                    {locale === 'bn' && m.nameBn ? m.nameBn : m.name}
                  </div>
                  <div className="text-xs text-slate-500">{m.machineCode}</div>
                </div>
                <div className="flex items-center gap-2">
                  <MachineStatusBadge
                    state={m.operationalState}
                    isOnline={m.device?.isOnline}
                    locale={locale}
                  />
                  <Link
                    href={`/m/${m.qrSlug}`}
                    className="text-xs text-sky-600 hover:underline px-2"
                  >
                    QR
                  </Link>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* History + Notifications */}
      <div className="grid lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>{dict.dashboard.recentBookings}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.recentBookings.length === 0 ? (
              <p className="text-xs text-slate-500">No bookings yet.</p>
            ) : (
              data.recentBookings.slice(0, 6).map((b) => (
                <div key={b.id} className="border-b border-slate-100 pb-2.5 last:border-0 text-xs">
                  <div className="flex justify-between font-medium text-slate-900">
                    <span>{b.bookingNumber}</span>
                    <Badge variant="default">{b.status}</Badge>
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    {b.machine.machineCode} • {b.cycle.name} • {formatBdt(b.finalAmountBdt)}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>{dict.dashboard.recentTransactions}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.recentTransactions.length === 0 ? (
              <p className="text-xs text-slate-500">No wallet transactions yet.</p>
            ) : (
              data.recentTransactions.slice(0, 6).map((t) => (
                <div key={t.id} className="border-b border-slate-100 pb-2.5 last:border-0 text-xs">
                  <div className="flex justify-between font-medium">
                    <span className="text-slate-900">{t.type}</span>
                    <span
                      className={
                        Number(t.amountBdt) >= 0 ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'
                      }
                    >
                      {Number(t.amountBdt) >= 0 ? '+' : ''}
                      {formatBdt(t.amountBdt)}
                    </span>
                  </div>
                  <div className="text-slate-500 truncate">
                    {t.description} {t.isSandbox ? '(Sandbox)' : ''}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-1">
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle className="flex items-center gap-1.5">
              <Bell className="w-4 h-4 text-sky-600" />
              {dict.dashboard.notifications}
            </CardTitle>
            <button
              type="button"
              onClick={markAllRead}
              className="text-xs text-sky-600 hover:underline cursor-pointer"
            >
              Mark read
            </button>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.notifications.length === 0 ? (
              <p className="text-xs text-slate-500">No notifications.</p>
            ) : (
              data.notifications.slice(0, 6).map((n) => (
                <div
                  key={n.id}
                  className={`p-2.5 rounded-lg border text-xs ${
                    n.status === 'READ' ? 'bg-white border-slate-100' : 'bg-sky-50/60 border-sky-200'
                  }`}
                >
                  <div className="font-semibold text-slate-900 flex items-center gap-1">
                    {n.status === 'READ' && <CheckCircle2 className="w-3 h-3 text-slate-400" />}
                    {locale === 'bn' && n.titleBn ? n.titleBn : n.title}
                  </div>
                  <div className="text-slate-600 mt-0.5">
                    {locale === 'bn' && n.bodyBn ? n.bodyBn : n.body}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
