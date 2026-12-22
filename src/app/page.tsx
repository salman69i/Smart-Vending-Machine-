'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  QrCode,
  ShieldCheck,
  Clock,
  Wallet,
  Cpu,
  CheckCircle2,
  MapPin,
  HelpCircle,
  Sparkles,
  ArrowRight,
  AlertTriangle,
} from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { MachineStatusBadge } from '@/components/machines/status-badge';
import { formatBdt } from '@/lib/shared';

interface PublicMachine {
  id: string;
  machineCode: string;
  name: string;
  nameBn: string | null;
  modelName: string | null;
  capacityKg: string;
  operationalState: string;
  qrSlug: string;
  isDemo: boolean;
  device: {
    isOnline: boolean;
    isSimulated: boolean;
    lastHeartbeatAt: string | null;
  } | null;
}

interface PublicCycle {
  id: string;
  code: string;
  name: string;
  nameBn: string | null;
  description: string | null;
  descriptionBn: string | null;
  durationMinutes: number;
  priceBdt: string;
}

const DEMO_TESTIMONIALS = [
  {
    name: 'Demo Resident • Dhanmondi',
    quote:
      'Being able to see which washer is free before walking down and paying from my wallet saves 30 minutes every weekend.',
  },
  {
    name: 'Demo Student • Dhaka',
    quote:
      'Scanning the QR code on Machine 01 and watching the remaining time on my phone makes self-service laundry effortless.',
  },
  {
    name: 'Demo Family User • Kalabagan',
    quote:
      'Transparent BDT pricing, instant refund credit on early cancellation, and clean 10kg heavy-duty machines.',
  },
];

const FAQS = [
  {
    q: 'How does the 3-minute temporary booking hold work?',
    a: 'When you pick a machine and time slot, WashFlow locks that slot exclusively for 3 minutes so no other customer can book it while you confirm wallet payment.',
  },
  {
    q: 'Can I start an offline washing machine?',
    a: 'No. For safety and reliability, an ESP32 controller must maintain a live heartbeat (within 30 seconds) and pass all hardware interlock checks before a start command is authorized.',
  },
  {
    q: 'What happens if my bKash/Nagad payment is delayed or I cancel early?',
    a: 'Payments are verified strictly server-side with duplicate-callback protection. Eligible cancellations automatically credit refunds back to your BDT wallet according to branch policy.',
  },
  {
    q: 'Does WashFlow support Bangla and English?',
    a: 'Yes! Toggle EN / বাংলা anytime in the top navigation bar to switch the customer interface and notifications.',
  },
];

export default function HomePage() {
  const { dict, locale, socket, socketConnected } = useApp();
  const [machines, setMachines] = useState<PublicMachine[]>([]);
  const [cycles, setCycles] = useState<PublicCycle[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedError, setFeedError] = useState<string | null>(null);

  const loadMachines = async () => {
    try {
      const res = await fetch('/api/machines', { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setFeedError(
          res.status >= 500
            ? 'Live machine feed is temporarily unavailable (database disconnected).'
            : json?.error?.message || 'Unable to load machine status.'
        );
        return;
      }
      setFeedError(null);
      setMachines(json.data.machines || []);
      setCycles(json.data.cycles || []);
    } catch {
      setFeedError('Network error while connecting to live machine feed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMachines();
  }, []);

  useEffect(() => {
    if (socketConnected) return;
    // Serverless fallback: poll every 30s when Socket.IO is unavailable (paired with CDN s-maxage=5).
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadMachines();
      }
    }, 30_000);
    return () => clearInterval(interval);
  }, [socketConnected]);

  useEffect(() => {
    if (!socket) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handler = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        loadMachines();
      }, 2000);
    };
    socket.on('machine:update', handler);
    socket.on('session:update', handler);
    socket.on('booking:confirmed', handler);
    return () => {
      if (timer) clearTimeout(timer);
      socket.off('machine:update', handler);
      socket.off('session:update', handler);
      socket.off('booking:confirmed', handler);
    };
  }, [socket]);

  return (
    <div className="space-y-20 pb-12">
      {/* Hero Section */}
      <section className="relative overflow-hidden bg-gradient-to-b from-sky-50 via-white to-slate-50 border-b border-slate-200">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-10 sm:py-16 lg:py-24 grid lg:grid-cols-2 gap-8 lg:gap-12 items-center">
          <div className="space-y-5 sm:space-y-6 min-w-0">
            <Badge variant="info" className="px-3 py-1 text-xs">
              <Sparkles className="w-3.5 h-3.5" />
              {dict.hero.badge}
            </Badge>
            <h1 className="text-2xl sm:text-5xl font-extrabold tracking-tight text-slate-900 leading-[1.15]">
              {dict.hero.title}
            </h1>
            <p className="text-sm sm:text-lg text-slate-600 leading-relaxed max-w-xl">
              {dict.hero.subtitle}
            </p>
            <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2.5 sm:gap-3">
              <Button size="lg" className="w-full sm:w-auto" asChild>
                <Link href="/book">
                  {dict.hero.ctaBook}
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </Button>
              <Button size="lg" variant="outline" className="w-full sm:w-auto" asChild>
                <a href="#machines">{dict.hero.ctaExplore}</a>
              </Button>
              <Button size="lg" variant="secondary" className="w-full sm:w-auto" asChild>
                <Link href="/m/dhk01-machine-01">
                  <QrCode className="w-4 h-4" />
                  {dict.hero.ctaScanQr}
                </Link>
              </Button>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:gap-4 pt-4 border-t border-slate-200/80 max-w-lg">
              <div>
                <div className="text-base sm:text-xl font-bold text-slate-900">1–5</div>
                <div className="text-[11px] sm:text-xs text-slate-500">Smart Washers</div>
              </div>
              <div>
                <div className="text-base sm:text-xl font-bold text-slate-900">BDT (৳)</div>
                <div className="text-[11px] sm:text-xs text-slate-500">bKash / Nagad</div>
              </div>
              <div>
                <div className="text-base sm:text-xl font-bold text-slate-900">ESP32</div>
                <div className="text-[11px] sm:text-xs text-slate-500">Live Telemetry</div>
              </div>
            </div>
          </div>

          {/* Live Branch Snapshot Card */}
          <Card className="border-slate-200 shadow-md bg-white/95">
            <CardHeader className="border-b border-slate-100">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2">
                  <Cpu className="w-5 h-5 text-sky-600" />
                  Live Machine Feed • Dhanmondi
                </CardTitle>
                {feedError ? (
                  <Badge variant="warning">Unavailable</Badge>
                ) : socketConnected ? (
                  <Badge variant="success">Real-Time</Badge>
                ) : (
                  <Badge variant="info">Auto-Refresh</Badge>
                )}
              </div>
            </CardHeader>
            <CardContent className="pt-4 space-y-3">
              {loading ? (
                <div className="space-y-2.5">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-14 rounded-xl bg-slate-100 animate-pulse" />
                  ))}
                </div>
              ) : feedError ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-center space-y-3">
                  <div className="flex items-center justify-center gap-2 text-amber-800 font-medium text-sm">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{feedError}</span>
                  </div>
                  <Button size="sm" variant="outline" onClick={loadMachines}>
                    Retry
                  </Button>
                </div>
              ) : machines.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center text-sm text-slate-600 space-y-2">
                  <p>No machines are registered for this branch yet.</p>
                  <Button size="sm" variant="outline" onClick={loadMachines}>
                    Refresh
                  </Button>
                </div>
              ) : (
                machines.map((m) => (
                  <div
                    key={m.id}
                    className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 p-3 rounded-xl border border-slate-200/80 bg-slate-50/70"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-sm text-slate-900 truncate">
                        {locale === 'bn' && m.nameBn ? m.nameBn : m.name}
                      </div>
                      <div className="text-xs text-slate-500">
                        {m.machineCode} • {m.capacityKg}kg {m.isDemo ? '• Demo' : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <MachineStatusBadge
                        state={m.operationalState}
                        isOnline={m.device?.isOnline}
                        locale={locale}
                      />
                      <Button size="sm" variant="ghost" asChild>
                        <Link href={`/m/${m.qrSlug}`}>
                          <QrCode className="w-4 h-4" />
                        </Link>
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </section>

      {/* How It Works */}
      <section id="how-it-works" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-2xl mx-auto mb-10">
          <h2 className="text-2xl sm:text-3xl font-bold text-slate-900">{dict.howItWorks.title}</h2>
          <p className="text-slate-600 mt-2">{dict.howItWorks.subtitle}</p>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {dict.howItWorks.steps.map((step, idx) => (
            <Card key={idx} className="hover:border-sky-200 transition-colors">
              <CardHeader>
                <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center font-bold mb-2">
                  {idx + 1}
                </div>
                <CardTitle className="text-base">{step.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-slate-600 leading-relaxed">{step.desc}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* Machines Grid */}
      <section id="machines" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <h2 className="text-2xl sm:text-3xl font-bold text-slate-900">{dict.machines.title}</h2>
            <p className="text-slate-600 mt-1">{dict.machines.subtitle}</p>
          </div>
          <Button asChild>
            <Link href="/book">{dict.machines.bookNow}</Link>
          </Button>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {machines.map((m) => {
            const isAvailable = m.operationalState === 'AVAILABLE' && m.device?.isOnline;
            return (
              <Card key={m.id} className="flex flex-col justify-between">
                <CardHeader>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-xs font-mono text-sky-700 bg-sky-50 px-2 py-0.5 rounded">
                        {m.machineCode}
                      </span>
                      <CardTitle className="mt-2">
                        {locale === 'bn' && m.nameBn ? m.nameBn : m.name}
                      </CardTitle>
                    </div>
                    <MachineStatusBadge
                      state={m.operationalState}
                      isOnline={m.device?.isOnline}
                      locale={locale}
                    />
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="text-xs text-slate-500 space-y-1">
                    <div>Model: {m.modelName || 'Commercial Washer'}</div>
                    <div>Capacity: {m.capacityKg} kg</div>
                    <div>
                      Controller: {m.device?.isOnline ? 'ESP32 Online' : 'ESP32 Offline'}{' '}
                      {m.device?.isSimulated ? '(Simulated Mode)' : ''}
                    </div>
                  </div>
                  {!m.device?.isOnline && (
                    <div className="flex items-center gap-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{dict.machines.offlineNotice}</span>
                    </div>
                  )}
                  <div className="flex gap-2">
                    <Button className="flex-1" disabled={!isAvailable} asChild={isAvailable}>
                      {isAvailable ? (
                        <Link href={`/book?machineId=${m.id}`}>{dict.machines.bookNow}</Link>
                      ) : (
                        <span>{dict.machines.bookNow}</span>
                      )}
                    </Button>
                    <Button variant="outline" asChild>
                      <Link href={`/m/${m.qrSlug}`}>
                        <QrCode className="w-4 h-4" />
                        QR
                      </Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      {/* Pricing & Cycles */}
      <section id="pricing" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-2xl mx-auto mb-10">
          <h2 className="text-2xl sm:text-3xl font-bold text-slate-900">
            Transparent Wash Cycles & BDT Pricing
          </h2>
          <p className="text-slate-600 mt-2">
            Configurable cycle durations and pricing managed directly by branch administrators. Use
            promo code <code className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 font-mono">WASH10</code>{' '}
            for 10% off (demo welcome offer).
          </p>
        </div>
        <div className="grid md:grid-cols-3 gap-6">
          {cycles.map((c) => (
            <Card key={c.id} className="border-slate-200 flex flex-col justify-between">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <Badge variant="info">
                    <Clock className="w-3.5 h-3.5" />
                    {c.durationMinutes} min
                  </Badge>
                  <span className="text-xs font-mono text-slate-400">{c.code}</span>
                </div>
                <CardTitle className="mt-3 text-lg">
                  {locale === 'bn' && c.nameBn ? c.nameBn : c.name}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="text-3xl font-extrabold text-slate-900">
                  {formatBdt(c.priceBdt)}
                </div>
                <p className="text-sm text-slate-600">
                  {locale === 'bn' && c.descriptionBn ? c.descriptionBn : c.description}
                </p>
                <Button className="w-full" variant="secondary" asChild>
                  <Link href={`/book?cycleId=${c.id}`}>Select {c.durationMinutes}m Cycle</Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* Benefits + Location */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 grid lg:grid-cols-2 gap-8">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <ShieldCheck className="w-5 h-5 text-sky-600" />
              Why Smart Laundromat Automation
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-slate-600">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
              <span>
                <strong>Double-Booking Protection:</strong> Server-side PostgreSQL transactions and
                3-minute holds guarantee exclusive slot ownership.
              </span>
            </div>
            <div className="flex items-start gap-2.5">
              <Wallet className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
              <span>
                <strong>Immutable BDT Ledger:</strong> Double-entry accounting tracks wallet
                top-ups, bookings, and refunds with full auditability.
              </span>
            </div>
            <div className="flex items-start gap-2.5">
              <Cpu className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
              <span>
                <strong>Safety-First ESP32 Control:</strong> 10-point authorization, 20s command
                reconciliation, and hardware interlock checks before starting.
              </span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <MapPin className="w-5 h-5 text-sky-600" />
              Flagship Branch Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-slate-600">
            <p>
              <strong>Branch:</strong> WashFlow Dhanmondi Flagship (Code: <code>DHK-01</code>)
            </p>
            <p>
              <strong>Address:</strong> House 24, Road 9/A, Dhanmondi, Dhaka 1209, Bangladesh
            </p>
            <p>
              <strong>Operating Hours:</strong> 07:00 AM – 11:00 PM (Asia/Dhaka)
            </p>
            <p>
              <strong>Support Phone:</strong> +880 1700-000001
            </p>
          </CardContent>
        </Card>
      </section>

      {/* Demo Testimonials (Clearly Labelled) */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-2xl font-bold text-slate-900">Customer Experience Preview</h2>
            <p className="text-xs text-slate-500 mt-1">
              Clearly labelled demo showcase content — not live customer reviews.
            </p>
          </div>
          <Badge variant="warning">Demo Showcase Content</Badge>
        </div>
        <div className="grid md:grid-cols-3 gap-6">
          {DEMO_TESTIMONIALS.map((t, idx) => (
            <Card key={idx}>
              <CardContent className="pt-5 space-y-3">
                <p className="text-sm text-slate-700 italic">&ldquo;{t.quote}&rdquo;</p>
                <div className="text-xs font-semibold text-slate-500">{t.name}</div>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* FAQ */}
      <section className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
        <h2 className="text-2xl font-bold text-slate-900 text-center mb-8 flex items-center justify-center gap-2">
          <HelpCircle className="w-6 h-6 text-sky-600" />
          Frequently Asked Questions
        </h2>
        <div className="space-y-4">
          {FAQS.map((f, i) => (
            <Card key={i}>
              <CardHeader>
                <CardTitle className="text-sm font-semibold text-slate-900">{f.q}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-slate-600">{f.a}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
