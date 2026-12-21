import Link from 'next/link';
import { WifiOff } from 'lucide-react';

export default function OfflinePage() {
  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4">
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8 text-center shadow-sm">
        <div className="mx-auto w-14 h-14 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mb-4">
          <WifiOff className="w-7 h-7" />
        </div>
        <h1 className="text-xl font-bold text-slate-900 mb-2">You Are Currently Offline</h1>
        <p className="text-sm text-slate-600 mb-6">
          For security and financial integrity, WashFlow BD does not permit offline booking
          confirmations, wallet payments, or IoT machine start commands. Please reconnect to the
          internet to continue.
        </p>
        <Link
          href="/"
          className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-sky-600 text-white text-sm font-medium hover:bg-sky-700"
        >
          Retry Connection
        </Link>
      </div>
    </div>
  );
}
