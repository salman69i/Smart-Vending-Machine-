import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Privacy Policy — WashFlow BD',
  description: 'How WashFlow BD collects, protects, retains, and anonymizes customer personal data.',
};

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-6 py-12 space-y-6">
      <h1 className="text-3xl font-bold text-slate-900">Privacy Policy</h1>
      <p className="text-sm text-slate-500">Effective Date: 2026 • Bangladesh Data Protection Practices</p>

      <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
        <h2 className="text-lg font-semibold text-slate-900">1. Data We Collect</h2>
        <p>
          We collect your name, Bangladesh mobile number, optional email, area/location, booking history,
          and payment verification references (never raw card numbers or MFS PINs).
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
        <h2 className="text-lg font-semibold text-slate-900">2. How We Use Data</h2>
        <p>
          Your information is used strictly to verify accounts (OTP), process bookings and refunds,
          send cycle alerts (in-app, SMS, email, or web push), prevent fraud, and maintain financial audit compliance.
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
        <h2 className="text-lg font-semibold text-slate-900">3. Data Security & Retention</h2>
        <p>
          Sessions use HTTP-only cookies and encrypted transport (TLS). High-volume raw IoT telemetry and heartbeat
          logs are pruned automatically after the configured retention window (default 30 days).
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
        <h2 className="text-lg font-semibold text-slate-900">4. Account Deletion & Ledger Retention</h2>
        <p>
          You may request account deletion via your account settings (<code>DELETE /api/auth/me</code>).
          Personal identifiers (name, phone, email, location) are permanently anonymized and all active sessions
          are revoked. For tax and financial compliance, anonymized accounting records in our immutable double-entry
          ledger are retained.
        </p>
      </section>

      <p className="text-xs text-slate-500 pt-4 border-t border-slate-200">
        Questions about your privacy? Visit{' '}
        <Link href="/contact" className="text-sky-600 hover:underline">Contact Support</Link>.
      </p>
    </div>
  );
}
