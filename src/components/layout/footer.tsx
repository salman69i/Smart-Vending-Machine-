'use client';

import Link from 'next/link';
import { ShieldAlert, MapPin, Phone, Clock } from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';

export function Footer() {
  const { dict } = useApp();
  return (
    <footer className="border-t border-slate-200 bg-white mt-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-10 grid grid-cols-1 md:grid-cols-4 gap-8">
        <div>
          <h4 className="font-bold text-slate-900 mb-2">{dict.brandName}</h4>
          <p className="text-sm text-slate-600">{dict.tagline}</p>
          <p className="text-xs text-slate-400 mt-3">
            Timezone: Asia/Dhaka • Currency: BDT (৳)
          </p>
        </div>

        <div>
          <h5 className="text-sm font-semibold text-slate-900 mb-3">Dhanmondi Branch (DHK-01)</h5>
          <ul className="space-y-2 text-xs text-slate-600">
            <li className="flex items-start gap-2">
              <MapPin className="w-4 h-4 text-sky-600 shrink-0" />
              House 24, Road 9/A, Dhanmondi, Dhaka 1209
            </li>
            <li className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-sky-600 shrink-0" />
              Daily 07:00 AM – 11:00 PM (BST)
            </li>
            <li className="flex items-center gap-2">
              <Phone className="w-4 h-4 text-sky-600 shrink-0" />
              +880 1700-000001
            </li>
          </ul>
        </div>

        <div>
          <h5 className="text-sm font-semibold text-slate-900 mb-3">Platform Links</h5>
          <ul className="space-y-2 text-xs text-slate-600">
            <li><Link href="/book" className="hover:text-sky-600">Book a Washing Slot</Link></li>
            <li><Link href="/m/dhk01-machine-01" className="hover:text-sky-600">Sample Machine QR Page</Link></li>
            <li><Link href="/wallet" className="hover:text-sky-600">Wallet & Top-Up</Link></li>
            <li><Link href="/admin" className="hover:text-sky-600">Administration Portal</Link></li>
            <li><Link href="/terms" className="hover:text-sky-600">Terms of Service</Link></li>
            <li><Link href="/privacy" className="hover:text-sky-600">Privacy Policy</Link></li>
            <li><Link href="/refund-policy" className="hover:text-sky-600">Refund Policy</Link></li>
            <li><Link href="/contact" className="hover:text-sky-600">Contact Support</Link></li>
          </ul>
        </div>

        <div>
          <h5 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-amber-600" />
            {dict.footer.safety}
          </h5>
          <p className="text-xs text-slate-600 leading-relaxed">
            Industrial machine control requires qualified electrical engineer sign-off,
            opto-isolated contactor interfaces, door interlocks, and independent physical E-Stop
            protection.
          </p>
        </div>
      </div>
      <div className="border-t border-slate-100 py-4 px-4 text-center text-xs text-slate-500">
        © {new Date().getFullYear()} {dict.brandName}. {dict.footer.rights}
      </div>
    </footer>
  );
}
