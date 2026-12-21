export type Locale = 'en' | 'bn';

export interface TranslationDictionary {
  brandName: string;
  tagline: string;
  nav: {
    home: string;
    machines: string;
    pricing: string;
    howItWorks: string;
    dashboard: string;
    wallet: string;
    bookings: string;
    admin: string;
    login: string;
    register: string;
    logout: string;
  };
  hero: {
    badge: string;
    title: string;
    subtitle: string;
    ctaBook: string;
    ctaExplore: string;
    ctaScanQr: string;
  };
  howItWorks: {
    title: string;
    subtitle: string;
    steps: { title: string; desc: string }[];
  };
  machines: {
    title: string;
    subtitle: string;
    available: string;
    temporarilyReserved: string;
    booked: string;
    starting: string;
    running: string;
    paused: string;
    completing: string;
    outOfService: string;
    maintenanceRequired: string;
    offline: string;
    unknown: string;
    offlineNotice: string;
    scanQr: string;
    bookNow: string;
    startMachine: string;
    timerEstimated: string;
  };
  dashboard: {
    welcome: string;
    walletBalance: string;
    totalWashes: string;
    totalSpent: string;
    loyaltyPoints: string;
    activeBooking: string;
    nextReservation: string;
    recentTransactions: string;
    recentBookings: string;
    notifications: string;
    addMoney: string;
  };
  booking: {
    selectDate: string;
    selectSlot: string;
    selectMachine: string;
    selectCycle: string;
    holdNotice: string;
    confirmBooking: string;
    joinWaitlist: string;
    cancelBooking: string;
    reschedule: string;
    insufficientBalance: string;
  };
  wallet: {
    title: string;
    balance: string;
    topUp: string;
    gatewayBkash: string;
    gatewayNagad: string;
    gatewaySandbox: string;
    sandboxBanner: string;
    transactions: string;
  };
  footer: {
    rights: string;
    privacy: string;
    terms: string;
    safety: string;
    support: string;
  };
}

export const translations: Record<Locale, TranslationDictionary> = {
  en: {
    brandName: 'WashFlow BD',
    tagline: 'Smart Self-Service Laundromat & IoT Automation',
    nav: {
      home: 'Home',
      machines: 'Machines',
      pricing: 'Pricing',
      howItWorks: 'How It Works',
      dashboard: 'Dashboard',
      wallet: 'Wallet',
      bookings: 'Bookings',
      admin: 'Admin',
      login: 'Sign In',
      register: 'Get Started',
      logout: 'Sign Out',
    },
    hero: {
      badge: 'IoT-Automated Laundromat • Dhaka, Bangladesh',
      title: 'Book, Pay & Start Smart Washers from Your Phone',
      subtitle:
        'Reserve real-time washing machine slots, top up your BDT wallet via bKash or Nagad, scan the machine QR code, and monitor your wash cycle live.',
      ctaBook: 'Book a Machine',
      ctaExplore: 'Live Machine Status',
      ctaScanQr: 'Scan Machine QR',
    },
    howItWorks: {
      title: 'How Smart Self-Service Washing Works',
      subtitle: 'Four simple, cashless, server-verified steps from reservation to clean laundry.',
      steps: [
        {
          title: '1. Check Real-Time Availability',
          desc: 'See which washers are online, idle, or running at our Dhaka branch before you arrive.',
        },
        {
          title: '2. Reserve & Hold for 3 Minutes',
          desc: 'Pick your 30, 45, or 60-minute cycle and lock the slot with conflict-free booking.',
        },
        {
          title: '3. Pay via Wallet, bKash, or Nagad',
          desc: 'Use your BDT wallet balance or instant checkout with full server-verified ledger records.',
        },
        {
          title: '4. Scan QR & Start Remotely',
          desc: 'Scan the machine QR code at the branch to authorize ESP32 hardware activation safely.',
        },
      ],
    },
    machines: {
      title: 'Washing Machines',
      subtitle: 'Live operational status synced from ESP32 IoT controllers.',
      available: 'Available',
      temporarilyReserved: 'Temporarily Reserved',
      booked: 'Booked',
      starting: 'Starting',
      running: 'Running',
      paused: 'Paused',
      completing: 'Completing',
      outOfService: 'Out of Service',
      maintenanceRequired: 'Maintenance Required',
      offline: 'Offline',
      unknown: 'Unknown State',
      offlineNotice: 'Offline machines cannot accept new IoT-controlled sessions.',
      scanQr: 'Open QR Page',
      bookNow: 'Book Slot',
      startMachine: 'Authorize & Start Machine',
      timerEstimated: 'Timer-based estimated progress (no mechanical stage sensor installed)',
    },
    dashboard: {
      welcome: 'Welcome back',
      walletBalance: 'Wallet Balance',
      totalWashes: 'Total Wash Sessions',
      totalSpent: 'Total Spent',
      loyaltyPoints: 'Loyalty Points',
      activeBooking: 'Active Booking & Session',
      nextReservation: 'Next Reservation',
      recentTransactions: 'Recent Transactions',
      recentBookings: 'Recent Bookings',
      notifications: 'Notifications',
      addMoney: 'Add Money',
    },
    booking: {
      selectDate: 'Select Date',
      selectSlot: 'Select Time Slot',
      selectMachine: 'Select Machine',
      selectCycle: 'Select Wash Cycle',
      holdNotice: 'Slots are temporarily held for 3 minutes while you confirm payment.',
      confirmBooking: 'Confirm Booking & Pay from Wallet',
      joinWaitlist: 'Join Waiting List',
      cancelBooking: 'Cancel Booking',
      reschedule: 'Reschedule',
      insufficientBalance: 'Insufficient wallet balance. Please add money to continue.',
    },
    wallet: {
      title: 'Customer Wallet (BDT ৳)',
      balance: 'Available Balance',
      topUp: 'Add Money to Wallet',
      gatewayBkash: 'bKash Tokenized Checkout',
      gatewayNagad: 'Nagad Merchant Gateway',
      gatewaySandbox: 'Sandbox Payment Simulator (Test Mode)',
      sandboxBanner: 'Sandbox Mode Active: Simulated payments are clearly tagged and separated from production.',
      transactions: 'Wallet & Payment Ledger',
    },
    footer: {
      rights: 'All rights reserved.',
      privacy: 'Privacy Policy',
      terms: 'Terms & Booking Policy',
      safety: 'Hardware Safety Standards',
      support: 'Support',
    },
  },
  bn: {
    brandName: 'ওয়াশফ্লো বিডি',
    tagline: 'স্মার্ট সেলফ-সার্ভিস লন্ড্রোম্যাট ও আইওটি অটোমেশন',
    nav: {
      home: 'হোম',
      machines: 'মেশিনসমূহ',
      pricing: 'মূল্য তালিকা',
      howItWorks: 'কিভাবে কাজ করে',
      dashboard: 'ড্যাশবোর্ড',
      wallet: 'ওয়ালেট',
      bookings: 'বুকিং',
      admin: 'অ্যাডমিন',
      login: 'লগইন',
      register: 'নিবন্ধন করুন',
      logout: 'লগআউট',
    },
    hero: {
      badge: 'আইওটি-নিয়ন্ত্রিত লন্ড্রোম্যাট • ঢাকা, বাংলাদেশ',
      title: 'ফোন থেকেই বুকিং, পেমেন্ট এবং স্মার্ট ওয়াশিং মেশিন চালু করুন',
      subtitle:
        'রিয়েল-টাইম ওয়াশিং মেশিন স্লট বুক করুন, বিকাশ বা নগদের মাধ্যমে BDT ওয়ালেট রিচার্জ করুন, QR কোড স্ক্যান করুন এবং লাইভ সাইকেল দেখুন।',
      ctaBook: 'মেশিন বুক করুন',
      ctaExplore: 'লাইভ মেশিন স্ট্যাটাস',
      ctaScanQr: 'মেশিন QR দেখুন',
    },
    howItWorks: {
      title: 'স্মার্ট সেলফ-সার্ভিস ওয়াশিং কিভাবে কাজ করে',
      subtitle: 'রিজার্ভেশন থেকে পরিষ্কার কাপড় পাওয়া পর্যন্ত ৪টি সহজ, ক্যাশলেস এবং সুরক্ষিত ধাপ।',
      steps: [
        {
          title: '১. রিয়েল-টাইম স্ট্যাটাস দেখুন',
          desc: 'আসার আগেই দেখুন কোন ওয়াশিং মেশিনটি অনলাইন, খালি বা চালু আছে।',
        },
        {
          title: '২. ৩ মিনিটের হোল্ডসহ স্লট বুক করুন',
          desc: '৩০, ৪৫ বা ৬০ মিনিটের সাইকেল বেছে নিন এবং ডাবল-বুকিং ছাড়াই স্লট লক করুন।',
        },
        {
          title: '৩. ওয়ালেট, বিকাশ বা নগদে পেমেন্ট করুন',
          desc: 'সার্ভার-যাচাইকৃত লেজারসহ নিরাপদ BDT ওয়ালেট অথবা মোবাইল পেমেন্ট ব্যবহার করুন।',
        },
        {
          title: '৪. QR স্ক্যান করে মেশিন চালু করুন',
          desc: 'শাখায় গিয়ে মেশিনের QR কোড স্ক্যান করে ESP32 কন্ট্রোলার দিয়ে মেশিন চালু করুন।',
        },
      ],
    },
    machines: {
      title: 'ওয়াশিং মেশিনসমূহ',
      subtitle: 'ESP32 আইওটি কন্ট্রোলার থেকে সরাসরি আপডেটকৃত স্ট্যাটাস।',
      available: 'উপলব্ধ (খালি)',
      temporarilyReserved: 'সাময়িক সংরক্ষিত',
      booked: 'বুক করা হয়েছে',
      starting: 'চালু হচ্ছে',
      running: 'চলছে',
      paused: 'বিরতিতে আছে',
      completing: 'সম্পন্ন হচ্ছে',
      outOfService: 'সার্ভিসের বাইরে',
      maintenanceRequired: 'রক্ষণাবেক্ষণ প্রয়োজন',
      offline: 'অফলাইন',
      unknown: 'অজানা অবস্থা',
      offlineNotice: 'অফলাইন মেশিনে নতুন আইওটি সেশন শুরু করা যাবে না।',
      scanQr: 'QR পেজ খুলুন',
      bookNow: 'স্লট বুক করুন',
      startMachine: 'অনুমোদন ও মেশিন চালু করুন',
      timerEstimated: 'টাইমার-ভিত্তিক আনুমানিক অগ্রগতি (সরাসরি স্টেজ সেন্সর সংযুক্ত নয়)',
    },
    dashboard: {
      welcome: 'স্বাগতম',
      walletBalance: 'ওয়ালেট ব্যালেন্স',
      totalWashes: 'মোট ওয়াশ সেশন',
      totalSpent: 'মোট খরচ',
      loyaltyPoints: 'লয়্যালটি পয়েন্ট',
      activeBooking: 'চলমান বুকিং ও সেশন',
      nextReservation: 'পরবর্তী বুকিং',
      recentTransactions: 'সাম্প্রতিক লেনদেন',
      recentBookings: 'সাম্প্রতিক বুকিংসমূহ',
      notifications: 'নোটিফিকেশন',
      addMoney: 'টাকা যোগ করুন',
    },
    booking: {
      selectDate: 'তারিখ নির্বাচন করুন',
      selectSlot: 'সময় স্লট নির্বাচন করুন',
      selectMachine: 'মেশিন নির্বাচন করুন',
      selectCycle: 'ওয়াশ সাইকেল নির্বাচন করুন',
      holdNotice: 'পেমেন্ট নিশ্চিত করার সময় স্লটটি ৩ মিনিটের জন্য সংরক্ষিত থাকবে।',
      confirmBooking: 'বুকিং নিশ্চিত ও ওয়ালেট থেকে পেমেন্ট করুন',
      joinWaitlist: 'ওয়েটিং লিস্টে যুক্ত হোন',
      cancelBooking: 'বুকিং বাতিল করুন',
      reschedule: 'সময় পরিবর্তন করুন',
      insufficientBalance: 'ওয়ালেটে পর্যাপ্ত ব্যালেন্স নেই। অনুগ্রহ করে টাকা যোগ করুন।',
    },
    wallet: {
      title: 'কাস্টমার ওয়ালেট (BDT ৳)',
      balance: 'উপলব্ধ ব্যালেন্স',
      topUp: 'ওয়ালেটে টাকা যোগ করুন',
      gatewayBkash: 'বিকাশ টোকেনাইজড চেকআউট',
      gatewayNagad: 'নগদ মার্চেন্ট গেটওয়ে',
      gatewaySandbox: 'স্যান্ডবক্স পেমেন্ট সিমুলেটর (টেস্ট মোড)',
      sandboxBanner: 'স্যান্ডবক্স মোড সক্রিয়: টেস্ট লেনদেন প্রোডাকশন থেকে আলাদা হিসেবে চিহ্নিত।',
      transactions: 'ওয়ালেট ও পেমেন্ট লেজার',
    },
    footer: {
      rights: 'সর্বস্বত্ব সংরক্ষিত।',
      privacy: 'গোপনীয়তা নীতি',
      terms: 'শর্তাবলী ও বুকিং নীতি',
      safety: 'হার্ডওয়্যার নিরাপত্তা মানদণ্ড',
      support: 'সহায়তা',
    },
  },
};

export function getDictionary(locale: string | undefined): TranslationDictionary {
  return locale === 'bn' ? translations.bn : translations.en;
}
