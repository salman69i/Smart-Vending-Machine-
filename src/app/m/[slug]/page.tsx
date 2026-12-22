'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { QrCode, Play, AlertTriangle, ShieldCheck, Clock, ArrowRight } from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { MachineStatusBadge } from '@/components/machines/status-badge';
import { formatBdt, formatDhakaDateTime, getBookingStartWindowState } from '@/lib/shared';

interface QrMachineResponse {
  machine: {
    id: string;
    machineCode: string;
    name: string;
    nameBn: string | null;
    modelName: string | null;
    capacityKg: string;
    operationalState: string;
    isEnabled: boolean;
    qrSlug: string;
    branch: { name: string; code: string; address: string };
    device: {
      deviceId: string;
      isOnline: boolean;
      isSimulated: boolean;
      lastHeartbeatAt: string | null;
      eStopTriggered: boolean;
      faultCode: string | null;
    } | null;
  };
  qrTargetUrl: string;
  qrDataUrl: string;
  supportedCycles: Array<{
    id: string;
    code: string;
    name: string;
    durationMinutes: number;
    priceBdt: string;
  }>;
  myReadyBooking: {
    id: string;
    bookingNumber: string;
    status: string;
    slotStart: string;
    slotEnd: string;
    cycle: { name: string; durationMinutes: number };
    washingSession: { id: string; status: string } | null;
  } | null;
}

export default function MachineQrPage() {
  const { slug } = useParams<{ slug: string }>();
  const { user, dict, locale, socket } = useApp();
  const [data, setData] = useState<QrMachineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());

  const hasReadyBooking = Boolean(data?.myReadyBooking && !data.myReadyBooking.washingSession);
  useEffect(() => {
    if (!hasReadyBooking) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [hasReadyBooking]);

  const loadQrMachine = useCallback(async () => {
    try {
      const res = await fetch(`/api/machines/qr/${encodeURIComponent(slug)}`, { cache: 'no-store' });
      const json = await res.json();
      if (json.ok) setData(json.data);
      else setErr(json.error?.message || 'Machine not found');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    loadQrMachine();
  }, [loadQrMachine]);

  useEffect(() => {
    if (!socket) return;
    const h = () => loadQrMachine();
    socket.on('machine:update', h);
    socket.on('session:update', h);
    return () => {
      socket.off('machine:update', h);
      socket.off('session:update', h);
    };
  }, [socket, loadQrMachine]);

  const handleStart = async () => {
    if (!data?.myReadyBooking) return;
    setErr('');
    setMsg('');
    setBusy(true);
    try {
      const res = await fetch('/api/iot/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          machineId: data.machine.id,
          bookingId: data.myReadyBooking.id,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErr(json.error?.message || 'Machine start authorization failed');
        return;
      }
      setMsg('Machine start authorized! MQTT command dispatched to ESP32 controller.');
      loadQrMachine();
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <div className="p-8 text-center text-sm text-slate-500">Loading machine QR details...</div>;
  if (!data) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <h1 className="text-xl font-bold text-rose-700">{err || 'Machine Not Found'}</h1>
        <Button asChild>
          <Link href="/">Back Home</Link>
        </Button>
      </div>
    );
  }

  const m = data.machine;
  const isOnline = Boolean(m.device?.isOnline);
  const canBook = m.isEnabled && isOnline && m.operationalState === 'AVAILABLE';

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-xs font-mono text-sky-700 bg-sky-50 px-2 py-0.5 rounded">
            {m.machineCode} • {m.branch.code}
          </span>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">
            {locale === 'bn' && m.nameBn ? m.nameBn : m.name}
          </h1>
          <p className="text-xs text-slate-500">{m.branch.address}</p>
        </div>
        <MachineStatusBadge state={m.operationalState} isOnline={isOnline} locale={locale} />
      </div>

      {!isOnline && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-800 flex items-center gap-2.5">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span>{dict.machines.offlineNotice}</span>
        </div>
      )}

      {msg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-800">
          {msg}
        </div>
      )}
      {err && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-800">
          {err}
        </div>
      )}

      <div className="grid md:grid-cols-3 gap-6">
        <Card className="md:col-span-1 text-center">
          <CardHeader>
            <CardTitle className="flex items-center justify-center gap-1.5 text-sm">
              <QrCode className="w-4 h-4 text-sky-600" />
              Public Machine QR
            </CardTitle>
            <CardDescription className="text-xs">
              Contains no privileged tokens or start secrets
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={data.qrDataUrl}
              alt={`QR Code for ${m.machineCode}`}
              className="mx-auto w-44 h-44 rounded-lg border border-slate-200 p-1 bg-white"
            />
            <div className="text-[11px] font-mono text-slate-500 break-all">{data.qrTargetUrl}</div>
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle>Supported Cycles & Start Control</CardTitle>
            <CardDescription>
              ESP32 Device: {m.device?.deviceId || 'Unassigned'} •{' '}
              {m.device?.isSimulated ? 'Simulated Controller' : 'Hardware Controller'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid sm:grid-cols-3 gap-3">
              {data.supportedCycles.map((c) => (
                <div key={c.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                  <div className="font-semibold text-sm">{c.name}</div>
                  <div className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                    <Clock className="w-3.5 h-3.5" /> {c.durationMinutes} min
                  </div>
                  <div className="text-base font-bold text-sky-700 mt-1.5">
                    {formatBdt(c.priceBdt)}
                  </div>
                </div>
              ))}
            </div>

            {!user ? (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span className="text-sm text-slate-700">
                  Sign in to book this machine or start your confirmed reservation.
                </span>
                <Button className="w-full sm:w-auto" asChild>
                  <Link href="/login">Sign In</Link>
                </Button>
              </div>
            ) : data.myReadyBooking ? (
              (() => {
                const startWindow = getBookingStartWindowState(
                  data.myReadyBooking.slotStart,
                  data.myReadyBooking.slotEnd,
                  nowMs
                );
                return (
                  <div className="rounded-xl bg-sky-50 border border-sky-200 p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                      <div className="font-semibold text-sky-900 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 shrink-0" />
                        Confirmed Booking Ready: {data.myReadyBooking.bookingNumber}
                      </div>
                      <span className="text-xs font-medium text-sky-800">
                        {data.myReadyBooking.cycle.name}
                      </span>
                    </div>
                    <div className="text-xs text-sky-800">
                      Window: {formatDhakaDateTime(data.myReadyBooking.slotStart, locale)} –{' '}
                      {formatDhakaDateTime(data.myReadyBooking.slotEnd, locale)} ({startWindow.label})
                    </div>
                    {startWindow.phase === 'ACTIVE' &&
                      startWindow.secondsRemaining <
                        data.myReadyBooking.cycle.durationMinutes * 60 && (
                        <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                          Starting late: wash timer will stop at slot end (
                          {Math.floor(startWindow.secondsRemaining / 60)}m{' '}
                          {String(startWindow.secondsRemaining % 60).padStart(2, '0')}s left) so the
                          next booking is not overlapped.
                        </div>
                      )}
                    {data.myReadyBooking.washingSession ? (
                      <Button variant="secondary" className="w-full sm:w-auto" asChild>
                        <Link href="/dashboard">
                          View Live Session ({data.myReadyBooking.washingSession.status}) →
                        </Link>
                      </Button>
                    ) : (
                      <Button
                        className="w-full sm:w-auto"
                        disabled={!isOnline || busy || !startWindow.canStart}
                        onClick={handleStart}
                      >
                        <Play className="w-4 h-4" />
                        {busy
                          ? 'Authorizing...'
                          : startWindow.phase === 'BEFORE'
                            ? startWindow.label
                            : startWindow.phase === 'EXPIRED'
                              ? 'Slot Expired'
                              : dict.machines.startMachine}
                      </Button>
                    )}
                  </div>
                );
              })()
            ) : (
              <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2.5">
                <Button className="w-full sm:w-auto" disabled={!canBook} asChild={canBook}>
                  {canBook ? (
                    <Link href={`/book?machineId=${m.id}`}>
                      Book This Machine <ArrowRight className="w-4 h-4" />
                    </Link>
                  ) : (
                    <span>Machine Unavailable for Immediate Booking</span>
                  )}
                </Button>
                <Button variant="outline" className="w-full sm:w-auto" asChild>
                  <Link href="/book">Browse All Slots</Link>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
