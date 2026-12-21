'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Home,
  CalendarClock,
  QrCode,
  Wallet,
  LayoutDashboard,
  ShieldCheck,
  LogIn,
} from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { STAFF_ROLES, type RoleName } from '@/lib/shared';

export function MobileBottomNav() {
  const pathname = usePathname();
  const { user, dict } = useApp();
  const isStaff = user?.roleNames?.some((r) => STAFF_ROLES.includes(r as RoleName)) ?? false;

  const items = [
    { href: '/', label: dict.nav.home, icon: Home },
    { href: '/book', label: dict.nav.bookings, icon: CalendarClock },
    { href: '/m/dhk01-machine-01', label: 'QR', icon: QrCode },
    ...(user
      ? [
          { href: '/dashboard', label: dict.nav.dashboard, icon: LayoutDashboard },
          { href: '/wallet', label: dict.nav.wallet, icon: Wallet },
        ]
      : [{ href: '/login', label: dict.nav.login, icon: LogIn }]),
    ...(isStaff ? [{ href: '/admin', label: dict.nav.admin, icon: ShieldCheck }] : []),
  ].slice(0, 5);

  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid grid-flow-col auto-cols-fr h-16">
        {items.map((item) => {
          const Icon = item.icon;
          const active =
            item.href === '/'
              ? pathname === '/'
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium px-1 transition-colors ${
                active ? 'text-sky-600' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="truncate max-w-full">{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
