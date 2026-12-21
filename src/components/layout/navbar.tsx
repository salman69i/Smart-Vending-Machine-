'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import {
  Waves,
  Menu,
  X,
  Globe,
  LayoutDashboard,
  Wallet,
  CalendarClock,
  ShieldCheck,
  LogOut,
  Wifi,
} from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Button } from '@/components/ui/button';
import { STAFF_ROLES, type RoleName } from '@/lib/shared';

export function Navbar() {
  const { user, locale, setLocale, dict, logout, socketConnected } = useApp();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isStaff = user?.roleNames?.some((r) => STAFF_ROLES.includes(r as RoleName)) ?? false;

  const navLinkClass = (href: string) =>
    `px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
      pathname === href
        ? 'bg-sky-50 text-sky-700'
        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
    }`;

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/90 backdrop-blur-md">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        <Link href="/" className="flex items-center gap-2.5 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-sky-600 text-white flex items-center justify-center shadow-xs">
            <Waves className="w-5 h-5" />
          </div>
          <div>
            <span className="font-bold text-slate-900 tracking-tight block leading-none">
              {dict.brandName}
            </span>
            <span className="text-[11px] text-slate-500 hidden sm:inline">
              Smart IoT Laundromat • BD
            </span>
          </div>
        </Link>

        {/* Desktop Nav */}
        <nav className="hidden md:flex items-center gap-1">
          <Link href="/" className={navLinkClass('/')}>
            {dict.nav.home}
          </Link>
          <Link href="/book" className={navLinkClass('/book')}>
            <span className="inline-flex items-center gap-1.5">
              <CalendarClock className="w-4 h-4" />
              {dict.nav.bookings}
            </span>
          </Link>
          {user && (
            <>
              <Link href="/dashboard" className={navLinkClass('/dashboard')}>
                <span className="inline-flex items-center gap-1.5">
                  <LayoutDashboard className="w-4 h-4" />
                  {dict.nav.dashboard}
                </span>
              </Link>
              <Link href="/wallet" className={navLinkClass('/wallet')}>
                <span className="inline-flex items-center gap-1.5">
                  <Wallet className="w-4 h-4" />
                  {dict.nav.wallet}
                </span>
              </Link>
            </>
          )}
          {isStaff && (
            <Link href="/admin" className={navLinkClass('/admin')}>
              <span className="inline-flex items-center gap-1.5 text-sky-700 font-semibold">
                <ShieldCheck className="w-4 h-4" />
                {dict.nav.admin}
              </span>
            </Link>
          )}
        </nav>

        {/* Right Controls */}
        <div className="hidden md:flex items-center gap-2.5">
          <span
            title={socketConnected ? 'Real-time Socket.IO connected' : 'Connecting real-time feed'}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium ${
              socketConnected ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
            }`}
          >
            <Wifi className="w-3 h-3" />
            {socketConnected ? 'Live' : 'Syncing'}
          </span>

          <button
            type="button"
            onClick={() => setLocale(locale === 'en' ? 'bn' : 'en')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5 text-sky-600" />
            {locale === 'en' ? 'বাংলা' : 'EN'}
          </button>

          {user ? (
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-slate-700 max-w-[140px] truncate">
                {user.fullName}
              </span>
              <Button variant="outline" size="sm" onClick={logout}>
                <LogOut className="w-3.5 h-3.5" />
                {dict.nav.logout}
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" asChild>
                <Link href="/login">{dict.nav.login}</Link>
              </Button>
              <Button size="sm" asChild>
                <Link href="/register">{dict.nav.register}</Link>
              </Button>
            </div>
          )}
        </div>

        {/* Mobile quick controls + menu toggle */}
        <div className="md:hidden flex items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-medium ${
              socketConnected ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
            }`}
          >
            <Wifi className="w-3 h-3" />
            {socketConnected ? 'Live' : '...'}
          </span>
          <button
            type="button"
            onClick={() => setLocale(locale === 'en' ? 'bn' : 'en')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
          >
            <Globe className="w-3.5 h-3.5 text-sky-600" />
            {locale === 'en' ? 'বাংলা' : 'EN'}
          </button>
          <button
            type="button"
            className="p-2 rounded-lg text-slate-600 hover:bg-slate-100"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label="Toggle Menu"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="md:hidden border-t border-slate-200 bg-white px-4 py-4 space-y-2">
          <Link href="/" onClick={() => setMobileOpen(false)} className="block py-2 text-sm font-medium">
            {dict.nav.home}
          </Link>
          <Link href="/book" onClick={() => setMobileOpen(false)} className="block py-2 text-sm font-medium">
            {dict.nav.bookings}
          </Link>
          {user && (
            <>
              <Link
                href="/dashboard"
                onClick={() => setMobileOpen(false)}
                className="block py-2 text-sm font-medium"
              >
                {dict.nav.dashboard}
              </Link>
              <Link
                href="/wallet"
                onClick={() => setMobileOpen(false)}
                className="block py-2 text-sm font-medium"
              >
                {dict.nav.wallet}
              </Link>
            </>
          )}
          {isStaff && (
            <Link
              href="/admin"
              onClick={() => setMobileOpen(false)}
              className="block py-2 text-sm font-semibold text-sky-700"
            >
              {dict.nav.admin}
            </Link>
          )}
          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setLocale(locale === 'en' ? 'bn' : 'en')}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium"
            >
              {locale === 'en' ? 'বাংলায় দেখুন' : 'Switch to English'}
            </button>
            {user ? (
              <Button size="sm" variant="outline" onClick={logout}>
                {dict.nav.logout}
              </Button>
            ) : (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" asChild>
                  <Link href="/login" onClick={() => setMobileOpen(false)}>
                    {dict.nav.login}
                  </Link>
                </Button>
                <Button size="sm" asChild>
                  <Link href="/register" onClick={() => setMobileOpen(false)}>
                    {dict.nav.register}
                  </Link>
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
