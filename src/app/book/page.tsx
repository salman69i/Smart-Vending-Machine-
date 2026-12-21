'use client';

import { Suspense, useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Calendar, Clock, CheckCircle2, AlertCircle, Timer } from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { MachineStatusBadge } from '@/components/machines/status-badge';
import { calculateCyclePrice, formatBdt, formatDhakaDate, formatDhakaDateTime } from '@/lib/shared';

interface MachineItem {
  id: string;
  branchId: string;
  machineCode: string;
  name: string;
  operationalState: string;
  device: { isOnline: boolean } | null;
}

interface CycleItem {
  id: string;
  code: string;
  name: string;
  durationMinutes: number;
  priceBdt: string;
}

interface SlotItem {
  slotStart: string;
  slotEnd: string;
  availability: 'AVAILABLE' | 'BOOKED' | 'HELD' | 'PAST' | 'UNAVAILABLE';
}

function BookInner() {
  const params = useSearchParams();
  const router = useRouter();
  const { user, dict, locale } = useApp();

  const [machines, setMachines] = useState<MachineItem[]>([]);
  const [cycles, setCycles] = useState<CycleItem[]>([]);
  const [selectedMachineId, setSelectedMachineId] = useState(params.get('machineId') || '');
  const [selectedCycleId, setSelectedCycleId] = useState(params.get('cycleId') || '');
  const [selectedDate, setSelectedDate] = useState(formatDhakaDate(new Date()));
  const [slots, setSlots] = useState<SlotItem[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<string>('');
  const [promoCode, setPromoCode] = useState('');
  const [activeHold, setActiveHold] = useState<{
    id: string;
    expiresAt: string;
    quotedAmountBdt: string;
    discountBdt: string;
  } | null>(null);
  const [holdSecondsLeft, setHoldSecondsLeft] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/machines')
      .then((r) => r.json())
      .then((json) => {
        if (json.ok) {
          const mList: MachineItem[] = json.data.machines || [];
          const cList: CycleItem[] = json.data.cycles || [];
          setMachines(mList);
          setCycles(cList);
          if (!selectedMachineId && mList.length > 0) {
            const firstOnline = mList.find((m) => m.device?.isOnline && m.operationalState === 'AVAILABLE');
            setSelectedMachineId((firstOnline || mList[0]).id);
          }
          if (!selectedCycleId && cList.length > 0) {
            setSelectedCycleId(cList[1]?.id || cList[0].id);
          }
        }
      });
  }, [selectedMachineId, selectedCycleId]);

  const selectedCycle = cycles.find((c) => c.id === selectedCycleId);
  const selectedMachine = machines.find((m) => m.id === selectedMachineId);

  const loadAvailability = useCallback(async () => {
    if (!selectedMachineId || !selectedCycle) return;
    const res = await fetch(
      `/api/machines/${selectedMachineId}/availability?date=${selectedDate}&durationMinutes=${selectedCycle.durationMinutes}`,
      { cache: 'no-store' }
    );
    const json = await res.json();
    if (json.ok) {
      setSlots(json.data.slots || []);
    }
  }, [selectedMachineId, selectedDate, selectedCycle]);

  useEffect(() => {
    loadAvailability();
  }, [loadAvailability]);

  useEffect(() => {
    if (!activeHold) return;
    const timer = setInterval(() => {
      const diff = Math.max(0, Math.floor((new Date(activeHold.expiresAt).getTime() - Date.now()) / 1000));
      setHoldSecondsLeft(diff);
      if (diff === 0) {
        setActiveHold(null);
        setErrorMsg('Your 3-minute hold expired. Please select a slot again.');
        loadAvailability();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [activeHold, loadAvailability]);

  const handleHoldSlot = async () => {
    if (!user) {
      router.push('/login');
      return;
    }
    if (!selectedMachine || !selectedCycle || !selectedSlot) return;
    setErrorMsg('');
    setStatusMsg('');
    setBusy(true);
    try {
      const res = await fetch('/api/bookings/holds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          branchId: selectedMachine.branchId,
          machineId: selectedMachine.id,
          cycleId: selectedCycle.id,
          slotStart: selectedSlot,
          promoCode: promoCode.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json.error?.message || 'Unable to hold slot');
        loadAvailability();
        return;
      }
      setActiveHold(json.data);
      setHoldSecondsLeft(
        Math.max(1, Math.floor((new Date(json.data.expiresAt).getTime() - Date.now()) / 1000))
      );
      setStatusMsg('Slot temporarily locked for 3 minutes. Confirm below using your BDT wallet.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmBooking = async () => {
    if (!activeHold) return;
    setErrorMsg('');
    setBusy(true);
    try {
      const res = await fetch('/api/bookings/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ holdId: activeHold.id }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json.error?.message || 'Confirmation failed');
        return;
      }
      setActiveHold(null);
      setStatusMsg(`Booking ${json.data.bookingNumber} confirmed! Redirecting to dashboard...`);
      setTimeout(() => router.push('/dashboard'), 1200);
    } finally {
      setBusy(false);
    }
  };

  const handleJoinWaitlist = async (slotStart: string) => {
    if (!user) {
      router.push('/login');
      return;
    }
    if (!selectedMachine || !selectedCycle) return;
    const res = await fetch('/api/waitlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branchId: selectedMachine.branchId,
        machineId: selectedMachine.id,
        cycleId: selectedCycle.id,
        preferredDate: selectedDate,
        preferredStart: slotStart,
      }),
    });
    const json = await res.json();
    if (json.ok) {
      setStatusMsg('Added to waiting list! You will be notified if this slot opens up.');
    } else {
      setErrorMsg(json.error?.message || 'Could not join waiting list');
    }
  };

  const previewPrice = selectedCycle
    ? calculateCyclePrice({ basePriceBdt: Number(selectedCycle.priceBdt) })
    : null;

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Book a Smart Washing Machine</h1>
        <p className="text-sm text-slate-500 mt-1">{dict.booking.holdNotice}</p>
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-800 flex items-center justify-between gap-4">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {errorMsg}
          </span>
          {errorMsg.toLowerCase().includes('balance') && (
            <Button size="sm" variant="outline" asChild>
              <Link href="/wallet">Top Up Wallet</Link>
            </Button>
          )}
        </div>
      )}

      {statusMsg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {statusMsg}
        </div>
      )}

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Left: Machine, Cycle, Date */}
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>1. {dict.booking.selectMachine}</CardTitle>
            </CardHeader>
            <CardContent className="grid sm:grid-cols-2 gap-3">
              {machines.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setSelectedMachineId(m.id);
                    setSelectedSlot('');
                  }}
                  className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                    selectedMachineId === m.id
                      ? 'border-sky-600 bg-sky-50/70 ring-1 ring-sky-600'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-slate-900">{m.machineCode}</span>
                    <MachineStatusBadge
                      state={m.operationalState}
                      isOnline={m.device?.isOnline}
                      locale={locale}
                    />
                  </div>
                  <div className="text-xs text-slate-600 mt-1">{m.name}</div>
                </button>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>2. {dict.booking.selectCycle}</CardTitle>
            </CardHeader>
            <CardContent className="grid sm:grid-cols-3 gap-3">
              {cycles.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setSelectedCycleId(c.id);
                    setSelectedSlot('');
                  }}
                  className={`text-left p-3.5 rounded-xl border cursor-pointer ${
                    selectedCycleId === c.id
                      ? 'border-sky-600 bg-sky-50/70 ring-1 ring-sky-600'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="font-semibold text-sm">{c.name}</div>
                  <div className="text-xs text-slate-500 mt-0.5">{c.durationMinutes} min</div>
                  <div className="text-base font-bold text-sky-700 mt-2">{formatBdt(c.priceBdt)}</div>
                </button>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle>3. {dict.booking.selectSlot}</CardTitle>
                <CardDescription>All times shown in Asia/Dhaka (BST)</CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-slate-500 shrink-0" />
                <Input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => {
                    if (e.target.value) setSelectedDate(e.target.value);
                    setSelectedSlot('');
                  }}
                  className="w-full sm:w-auto"
                />
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {slots.map((s) => {
                  const isFree = s.availability === 'AVAILABLE';
                  const isBusy = s.availability === 'BOOKED' || s.availability === 'HELD';
                  const label = new Intl.DateTimeFormat('en-BD', {
                    timeZone: 'Asia/Dhaka',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: true,
                  }).format(new Date(s.slotStart));

                  return (
                    <div key={s.slotStart} className="flex flex-col gap-1">
                      <button
                        type="button"
                        disabled={!isFree}
                        onClick={() => setSelectedSlot(s.slotStart)}
                        className={`p-2.5 rounded-lg border text-xs font-medium transition-colors ${
                          selectedSlot === s.slotStart
                            ? 'bg-sky-600 text-white border-sky-600 cursor-pointer'
                            : isFree
                              ? 'bg-white border-slate-200 hover:border-sky-400 text-slate-800 cursor-pointer'
                              : 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                        }`}
                      >
                        <div>{label}</div>
                        <div className="text-[10px] opacity-80">{s.availability}</div>
                      </button>
                      {isBusy && (
                        <button
                          type="button"
                          onClick={() => handleJoinWaitlist(s.slotStart)}
                          className="text-[10px] text-sky-600 hover:underline cursor-pointer"
                        >
                          + {dict.booking.joinWaitlist}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right: Summary & 3-Min Hold Confirmation */}
        <div className="space-y-4">
          <Card className="sticky top-24">
            <CardHeader>
              <CardTitle>Booking Summary</CardTitle>
              <CardDescription>Server-verified slot allocation</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="space-y-1.5 border-b border-slate-100 pb-3">
                <div className="flex justify-between">
                  <span className="text-slate-500">Machine</span>
                  <span className="font-medium">{selectedMachine?.machineCode || '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Cycle</span>
                  <span className="font-medium">{selectedCycle?.name || '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Slot Start</span>
                  <span className="font-medium">
                    {selectedSlot ? formatDhakaDateTime(selectedSlot, locale) : 'Select a slot'}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-600">Promo Code (Optional)</label>
                <Input
                  value={promoCode}
                  onChange={(e) => setPromoCode(e.target.value)}
                  placeholder="Try WASH10"
                  disabled={Boolean(activeHold)}
                />
              </div>

              {previewPrice && (
                <div className="flex justify-between items-center pt-2">
                  <span className="text-slate-600 font-medium">Quoted Total</span>
                  <span className="text-xl font-extrabold text-slate-900">
                    {formatBdt(activeHold ? activeHold.quotedAmountBdt : previewPrice.finalPriceBdt)}
                  </span>
                </div>
              )}

              {activeHold ? (
                <div className="space-y-3 rounded-xl bg-amber-50 border border-amber-200 p-3.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-amber-900">
                    <span className="flex items-center gap-1.5">
                      <Timer className="w-4 h-4" />
                      3-Min Hold Active
                    </span>
                    <span>
                      {Math.floor(holdSecondsLeft / 60)}:
                      {String(holdSecondsLeft % 60).padStart(2, '0')}
                    </span>
                  </div>
                  <Button className="w-full" onClick={handleConfirmBooking} disabled={busy}>
                    {busy ? 'Confirming...' : dict.booking.confirmBooking}
                  </Button>
                </div>
              ) : (
                <Button
                  className="w-full"
                  disabled={!selectedSlot || busy}
                  onClick={handleHoldSlot}
                >
                  <Clock className="w-4 h-4" />
                  {busy ? 'Locking Slot...' : 'Lock Slot (3-Min Hold)'}
                </Button>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function BookPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">Loading booking engine...</div>}>
      <BookInner />
    </Suspense>
  );
}
