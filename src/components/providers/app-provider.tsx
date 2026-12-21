'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { io, type Socket } from 'socket.io-client';
import { getDictionary, type Locale, type TranslationDictionary } from '@/lib/shared';

export interface AuthUserSummary {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  phoneVerified: boolean;
  preferredLang: string;
  roleNames: string[];
  permissions: string[];
}

interface AppContextValue {
  user: AuthUserSummary | null;
  loadingUser: boolean;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
  locale: Locale;
  setLocale: (l: Locale) => void;
  dict: TranslationDictionary;
  socket: Socket | null;
  socketConnected: boolean;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUserSummary | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);
  const [locale, setLocaleState] = useState<Locale>('en');
  const [socket, setSocket] = useState<Socket | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);

  const refreshUser = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json.ok) {
          setUser(json.data);
          if (json.data.preferredLang === 'bn' || json.data.preferredLang === 'en') {
            setLocaleState(json.data.preferredLang);
          }
          return;
        }
      }
      setUser(null);
    } catch {
      setUser(null);
    } finally {
      setLoadingUser(false);
    }
  }, []);

  useEffect(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem('washflow_lang') : null;
    if (saved === 'bn' || saved === 'en') {
      setLocaleState(saved);
    }
    refreshUser();

    if ('serviceWorker' in navigator) {
      if (process.env.NODE_ENV === 'production') {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      } else {
        // Auto-clean stale service workers/caches in local dev so /_next chunks never hit 503 Offline
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .catch(() => {});
        if ('caches' in window) {
          window.caches
            .keys()
            .then((keys) => Promise.all(keys.filter((k) => k.startsWith('washflow-')).map((k) => window.caches.delete(k))))
            .catch(() => {});
        }
      }
    }

    const s = io({ path: '/socket.io', transports: ['websocket', 'polling'] });
    s.on('connect', () => setSocketConnected(true));
    s.on('disconnect', () => setSocketConnected(false));
    setSocket(s);

    return () => {
      s.disconnect();
    };
  }, [refreshUser]);

  const setLocale = (next: Locale) => {
    setLocaleState(next);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('washflow_lang', next);
    }
    if (user) {
      fetch('/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferredLang: next }),
      }).catch(() => {});
    }
  };

  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
    window.location.href = '/';
  };

  return (
    <AppContext.Provider
      value={{
        user,
        loadingUser,
        refreshUser,
        logout,
        locale,
        setLocale,
        dict: getDictionary(locale),
        socket,
        socketConnected,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
