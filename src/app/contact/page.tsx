import type { Metadata } from 'next';
import { Clock, Mail, MapPin, MessageCircle, Phone } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export const metadata: Metadata = {
  title: 'Contact Us — WashFlow BD',
  description: 'Registered address, customer hotline, WhatsApp support, email, and operating hours.',
};

export default function ContactPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-6 py-12 space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-slate-900">Contact & Support</h1>
        <p className="text-sm text-slate-600 mt-1">
          Reach our operations team for booking help, payment TrxID verification, or machine faults.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">WashFlow BD — Registered Branch (DHK-01)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-slate-700">
          <div className="flex items-start gap-2.5">
            <MapPin className="w-4 h-4 text-sky-600 mt-0.5 shrink-0" />
            <span>House 24, Road 9/A, Dhanmondi, Dhaka 1209, Bangladesh</span>
          </div>
          <div className="flex items-center gap-2.5">
            <Phone className="w-4 h-4 text-sky-600 shrink-0" />
            <span>Hotline: +880 1700-000001 (replace with commercial support SIM before launch)</span>
          </div>
          <div className="flex items-center gap-2.5">
            <MessageCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>WhatsApp Support: +880 1700-000001</span>
          </div>
          <div className="flex items-center gap-2.5">
            <Mail className="w-4 h-4 text-sky-600 shrink-0" />
            <span>Email: support@washflowbd.com</span>
          </div>
          <div className="flex items-center gap-2.5">
            <Clock className="w-4 h-4 text-sky-600 shrink-0" />
            <span>Daily 07:00 AM – 11:00 PM (Asia/Dhaka • BST)</span>
          </div>
        </CardContent>
      </Card>

      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-1">
        <p className="font-semibold text-slate-800">Payment Dispute Checklist</p>
        <p>
          When reporting a payment deduction or machine issue, include your registered phone number,
          booking number (<code>BK-...</code>) or invoice number (<code>INV-...</code>), and gateway TrxID.
        </p>
      </div>
    </div>
  );
}
