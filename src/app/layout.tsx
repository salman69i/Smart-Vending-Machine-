import type { Metadata, Viewport } from 'next';
import './globals.css';
import { AppProvider } from '@/components/providers/app-provider';
import { Navbar } from '@/components/layout/navbar';
import { Footer } from '@/components/layout/footer';
import { MobileBottomNav } from '@/components/layout/mobile-nav';

export const metadata: Metadata = {
  title: 'WashFlow BD — Smart Laundromat Management & IoT Automation',
  description:
    'Self-service smart washing machine booking, BDT wallet (bKash/Nagad), QR scan start, and ESP32 MQTT IoT automation in Dhaka, Bangladesh.',
  manifest: '/manifest.json',
  icons: {
    icon: '/icons/icon-192.svg',
    apple: '/icons/icon-192.svg',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'WashFlow BD',
  },
};

export const viewport: Viewport = {
  themeColor: '#0284c7',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const isDev = process.env.NODE_ENV !== 'production';
  return (
    <html lang="en">
      <head>
        {isDev && (
          <script
            dangerouslySetInnerHTML={{
              __html: `(function(){try{if('serviceWorker'in navigator){navigator.serviceWorker.getRegistrations().then(function(rs){var had=rs.length>0;Promise.all(rs.map(function(r){return r.unregister();})).then(function(){if('caches'in window){return caches.keys().then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k);}));});}}).then(function(){if(had&&navigator.serviceWorker.controller&&!sessionStorage.getItem('wf_sw_reset')){sessionStorage.setItem('wf_sw_reset','1');location.reload();}});});}}catch(e){}})();`,
            }}
          />
        )}
      </head>
      <body className="min-h-screen flex flex-col bg-slate-50 text-slate-900 pb-16 md:pb-0">
        <AppProvider>
          <Navbar />
          <main className="flex-1">{children}</main>
          <Footer />
          <MobileBottomNav />
        </AppProvider>
      </body>
    </html>
  );
}
