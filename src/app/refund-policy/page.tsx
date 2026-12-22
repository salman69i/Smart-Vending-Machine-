import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Refund & Cancellation Policy — WashFlow BD',
  description: 'Cancellation windows, machine-fault refunds, no-show rules, and refund processing SLA.',
};

export default function RefundPolicyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-6 py-12 space-y-6">
      <h1 className="text-3xl font-bold text-slate-900">Refund & Cancellation Policy</h1>
      <p className="text-sm text-slate-500">All refunds are calculated in BDT (৳) according to branch policy.</p>

      <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
        <h2 className="text-lg font-semibold text-slate-900">1. Early Customer Cancellation</h2>
        <ul className="list-disc pl-5 space-y-1">
          <li>Cancel before the branch full-refund cutoff window: <strong>100% wallet refund credit</strong>.</li>
          <li>Cancel within the partial-refund window: configured partial percentage credited to wallet.</li>
          <li>No-show after slot end plus grace period: slot forfeited unless caused by a branch/device fault.</li>
        </ul>
      </section>

      <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
        <h2 className="text-lg font-semibold text-slate-900">2. Machine Fault or Power-Loss Abort</h2>
        <p>
          If a washing machine cannot start due to an offline controller, door interlock/water leak fault,
          or unexpected power interruption during your cycle, our operations team verifies the device state
          and issues a full refund credit to your WashFlow wallet (or direct bKash refund when requested).
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
        <h2 className="text-lg font-semibold text-slate-900">3. Payment Gateway Deductions Without Credit</h2>
        <p>
          If money is deducted by bKash, Nagad, or SSLCommerz and your browser closes before confirmation,
          our automated reconciliation worker checks the gateway status within 2–3 minutes and credits your
          wallet automatically. If still unresolved after 1 hour, contact support with your TrxID.
        </p>
      </section>

      <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
        <h2 className="text-lg font-semibold text-slate-900">4. Refund SLA</h2>
        <p>
          Approved wallet credits appear <strong>immediately</strong>. Direct MFS/card refunds to bKash, Nagad,
          or SSLCommerz are processed within <strong>3–7 business days</strong> subject to the issuing bank or MFS provider.
        </p>
      </section>

      <p className="text-xs text-slate-500 pt-4 border-t border-slate-200">
        Need help with a refund? Contact us via{' '}
        <Link href="/contact" className="text-sky-600 hover:underline">Contact Support</Link>.
      </p>
    </div>
  );
}
