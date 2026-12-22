import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Terms of Service — WashFlow BD',
  description: 'Terms and conditions for using WashFlow BD smart self-service laundromat platform.',
};

export default function TermsPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-6 py-12 space-y-6">
      <h1 className="text-3xl font-bold text-slate-900">Terms of Service</h1>
      <p className="text-sm text-slate-500">Effective Date: 2026 • Currency: BDT (৳) • Timezone: Asia/Dhaka</p>

      <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
        <h2 className="text-lg font-semibold text-slate-900">1. Service Overview</h2>
        <p>
          WashFlow BD provides automated self-service washing machine booking, BDT wallet management,
          and IoT-verified wash cycle control across participating branches in Bangladesh.
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
        <h2 className="text-lg font-semibold text-slate-900">2. Accounts & Verification</h2>
        <p>
          You must provide accurate contact information and keep your login credentials confidential.
          Abuse, tampering with machines, or bypassing payment verification results in immediate account suspension.
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
        <h2 className="text-lg font-semibold text-slate-900">3. Bookings, Holds & Pricing</h2>
        <p>
          All cycle prices are displayed in Bangladeshi Taka (BDT ৳) before confirmation.
          Temporary slot holds expire automatically after the configured hold window if unpaid.
          Machines only start when hardware safety interlocks (door closed, E-stop clear, online heartbeat) pass.
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
        <h2 className="text-lg font-semibold text-slate-900">4. Payments & Wallet Ledger</h2>
        <p>
          Wallet top-ups via bKash, Nagad, or SSLCommerz are verified strictly server-to-server before credit.
          All wallet credits, booking debits, and refunds are recorded in an immutable double-entry ledger.
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
        <h2 className="text-lg font-semibold text-slate-900">5. Safety & Prohibited Items</h2>
        <p>
          Do not load flammable liquids, sharp metallic objects, overly heavy items exceeding rated capacity,
          or hazardous materials. Follow posted Bangla and English branch safety instructions at all times.
        </p>
      </section>

      <p className="text-xs text-slate-500 pt-4 border-t border-slate-200">
        See also our{' '}
        <Link href="/privacy" className="text-sky-600 hover:underline">Privacy Policy</Link>,{' '}
        <Link href="/refund-policy" className="text-sky-600 hover:underline">Refund Policy</Link>, and{' '}
        <Link href="/contact" className="text-sky-600 hover:underline">Contact Information</Link>.
      </p>
    </div>
  );
}
