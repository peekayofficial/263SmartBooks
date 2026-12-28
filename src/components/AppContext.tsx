'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ModulePermissionMatrix, PermissionSet } from '@/lib/permissions';

export interface PrinterProfile {
  id: string;
  name: string;
  role: 'POS' | 'A4';
  connection: 'USB_SYSTEM' | 'NETWORK_IP' | 'BLUETOOTH' | 'PDF';
  address?: string;
  paperSize: '80mm' | '58mm' | 'A4' | 'A4_LANDSCAPE' | 'LETTER';
  copies: number;
  isDefaultPos?: boolean;
  isDefaultA4?: boolean;
}

export interface InvoiceTemplateSettings {
  accentColor?: string;
  secondaryColor?: string;
  headerStyle?: string;
  footerNote?: string;
  bankDetailsText?: string;
  showBankDetails?: boolean;
  a4PrinterName?: string;
  posPrinterName?: string;
  posPaperSize?: '80mm' | '58mm' | 'A4';
  a4PaperSize?: 'A4' | 'A4_LANDSCAPE' | 'LETTER';
  printCopies?: number;
  printMarginMm?: number;
  receiptFontScale?: 'COMPACT' | 'STANDARD' | 'LARGE';
  showLogoOnReceipt?: boolean;
  showTaxBreakdown?: boolean;
  autoPrintPosReceipt?: boolean;
  autoPrintInvoice?: boolean;
  autoOpenDrawer?: boolean;
  printers?: PrinterProfile[];
}

export interface AppSessionData {
  authenticated: boolean;
  user: {
    id: string;
    username: string | null;
    email: string;
    name: string;
    salesCode: string | null;
    mustChangePassword?: boolean;
  };
  company: {
    id: string;
    name: string;
    slug: string;
    tradingName: string | null;
    baseCurrencyCode: string;
    allowNegativeStock: boolean;
    vatEnabled: boolean;
    defaultTaxRate: number;
    taxNumber: string | null;
    vatNumber: string | null;
    address1: string | null;
    city: string | null;
    country: string;
    phone: string | null;
    email: string | null;
    website: string | null;
    logoUrl: string | null;
    zimraIntegrationMode: string;
    fiscalYearStartMonth: number;
    invoiceTemplateJson: InvoiceTemplateSettings | null;
  };
  role: string;
  customRoleId?: string | null;
  permissions: PermissionSet;
  moduleMatrix?: ModulePermissionMatrix;
  branchAccessMode?: string;
  allowedBranchIds?: string[];
  maxDiscountPct?: number;
  branches: { id: string; code: string; name: string; isDefault: boolean }[];
  warehouses: { id: string; code: string; name: string; branchId: string | null; isDefault: boolean }[];
  currencies: {
    id: string;
    code: string;
    name: string;
    symbol: string;
    isBase: boolean;
    unitsPerBase: number;
    rateToBase: number;
  }[];
  taxCodes: { id: string; code: string; name: string; rate: number; vatType: string; isDefault: boolean }[];
  bankAccounts: {
    id: string;
    bankName: string;
    accountName: string;
    accountNumber: string;
    currencyCode: string;
    currentBalance: number;
    isDefault: boolean;
  }[];
  companies: { id: string; name: string; baseCurrencyCode: string; role: string }[];
}

interface ToastMessage {
  id: number;
  type: 'success' | 'error' | 'info';
  text: string;
}

interface AppContextValue {
  session: AppSessionData | null;
  loading: boolean;
  darkMode: boolean;
  toggleDarkMode: () => void;
  refreshSession: () => Promise<void>;
  notify: (text: string, type?: 'success' | 'error' | 'info') => void;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<AppSessionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [darkMode, setDarkMode] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('sb263_theme') : null;
    if (saved === 'dark') {
      document.documentElement.classList.add('dark');
      Promise.resolve().then(() => setDarkMode(true));
    }
  }, []);

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      if (next) {
        document.documentElement.classList.add('dark');
        localStorage.setItem('sb263_theme', 'dark');
      } else {
        document.documentElement.classList.remove('dark');
        localStorage.setItem('sb263_theme', 'light');
      }
      return next;
    });
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as AppSessionData;
        setSession(data);
      } else if (res.status === 401) {
        setSession(null);
      }
    } catch {
      // Keep active session on transient network/offline errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/me', { cache: 'no-store' })
      .then((res) => {
        if (res.ok) return res.json();
        if (res.status === 401) return null;
        return undefined;
      })
      .then((data: AppSessionData | null | undefined) => {
        if (!active) return;
        if (data !== undefined) setSession(data);
      })
      .catch(() => {
        // Keep current session state on transient offline hiccup
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const notify = useCallback((text: string, type: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  return (
    <AppContext.Provider
      value={{ session, loading, darkMode, toggleDarkMode, refreshSession, notify }}
    >
      {children}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm no-print">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`px-4 py-3 rounded-lg border text-sm font-medium shadow-lg transition-all ${
              t.type === 'error'
                ? 'bg-red-600 text-white border-red-700'
                : t.type === 'info'
                ? 'bg-slate-800 text-white border-slate-700'
                : 'bg-emerald-600 text-white border-emerald-700'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
