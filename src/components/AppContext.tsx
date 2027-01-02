'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ModulePermissionMatrix, PermissionSet } from '@/lib/permissions';
import { idbGetStorageSummary } from '@/lib/offline/db';
import {
  cacheLastActiveSession,
  flushSyncQueue,
  getCachedLastSession,
  getOrCreateDeviceIdentitySync,
  pullOfflineSnapshot,
  subscribeSyncUpdates,
  type DeviceIdentity,
} from '@/lib/offline/sync-client';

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
    emailVerifiedAt?: string | null;
  };
  company: {
    id: string;
    name: string;
    slug: string;
    databaseName?: string | null;
    companyGroupKey?: string | null;
    fiscalYear?: number;
    isCurrentFiscalYear?: boolean;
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
    planCode?: string;
    planBillingCycle?: string;
    planTrialEndsAt?: string | null;
    planActivatedByLicense?: boolean;
    planLicenseExpiresAt?: string | null;
    termsText?: string;
    termsList?: {
      id?: string;
      sortOrder: number;
      title: string;
      body: string;
      isSystemDefault?: boolean;
    }[];
    invoiceTemplateJson: InvoiceTemplateSettings | null;
    backupScheduleJson?: {
      frequency?: 'MANUAL' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
      reminderEnabled?: boolean;
      lastBackupAt?: string | null;
      destinationHint?: string | null;
    } | null;
  };
  role: string;
  customRoleId?: string | null;
  permissions: PermissionSet;
  moduleMatrix?: ModulePermissionMatrix;
  branchAccessMode?: string;
  allowedBranchIds?: string[];
  maxDiscountPct?: number;
  isPlatformAdmin?: boolean;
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
  companies: {
    id: string;
    name: string;
    databaseName?: string | null;
    fiscalYear?: number;
    isCurrentFiscalYear?: boolean;
    baseCurrencyCode: string;
    role: string;
  }[];
  deviceUid?: string | null;
}

export type NetworkStatusMode = 'ONLINE' | 'OFFLINE' | 'SYNCING';
export type AppearanceMode = 'system' | 'light' | 'dark';

interface AppContextValue {
  session: AppSessionData | null;
  loading: boolean;
  darkMode: boolean;
  appearanceMode: AppearanceMode;
  setAppearanceMode: (mode: AppearanceMode) => void;
  toggleDarkMode: () => void;
  hideFigures: boolean;
  setHideFigures: (hide: boolean) => void;
  refreshSession: () => Promise<void>;
  notify: (text: string, type?: 'success' | 'error' | 'info') => void;
  networkStatus: NetworkStatusMode;
  isOffline: boolean;
  pendingSyncCount: number;
  conflictCount: number;
  failedSyncCount: number;
  lastSyncAt: string | null;
  deviceIdentity: DeviceIdentity;
  triggerSync: (silent?: boolean) => Promise<{ synced: number; conflicts: number; failed: number }>;
  refreshSyncStats: () => Promise<void>;
}

interface ToastMessage {
  id: number;
  type: 'success' | 'error' | 'info';
  text: string;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<AppSessionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [appearanceMode, setAppearanceModeState] = useState<AppearanceMode>('system');
  const [darkMode, setDarkMode] = useState(false);
  const [hideFigures, setHideFiguresState] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [networkStatus, setNetworkStatus] = useState<NetworkStatusMode>('ONLINE');
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [conflictCount, setConflictCount] = useState(0);
  const [failedSyncCount, setFailedSyncCount] = useState(0);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [deviceIdentity, setDeviceIdentity] = useState<DeviceIdentity>({
    deviceUid: 'pending',
    deviceName: 'Terminal',
    platform: 'WEB',
  });
  const sessionCompanyIdRef = useRef<string | null>(null);

  const notify = useCallback((text: string, type: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const refreshSyncStats = useCallback(async () => {
    const cid = sessionCompanyIdRef.current ?? undefined;
    const summary = await idbGetStorageSummary(cid).catch(() => null);
    if (!summary) return;
    setPendingSyncCount(summary.pendingCount);
    setConflictCount(summary.conflictCount);
    setFailedSyncCount(summary.failedCount);
    if (summary.lastSyncedAt) {
      setLastSyncAt(summary.lastSyncedAt);
    }
  }, []);

  const triggerSync = useCallback(
    async (silent = false) => {
      const cid = sessionCompanyIdRef.current;
      if (!cid || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        if (!silent) {
          notify('Device is currently offline. Transactions remain safely stored locally.', 'info');
        }
        return { synced: 0, conflicts: 0, failed: 0 };
      }

      setNetworkStatus('SYNCING');
      try {
        const res = await flushSyncQueue(cid);
        await pullOfflineSnapshot(cid);
        await refreshSyncStats();
        if (!silent) {
          if (res.conflicts > 0) {
            notify(
              `Synced ${res.synced} item(s), with ${res.conflicts} conflict(s) needing review in Sync Dashboard.`,
              'error'
            );
          } else if (res.synced > 0) {
            notify(`Synchronised ${res.synced} offline transaction(s) cleanly.`);
          } else {
            notify('Central company database & offline storage are up to date.');
          }
        }
        return res;
      } finally {
        setNetworkStatus(
          typeof navigator !== 'undefined' && !navigator.onLine ? 'OFFLINE' : 'ONLINE'
        );
      }
    },
    [notify, refreshSyncStats]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const dev = getOrCreateDeviceIdentitySync();
    Promise.resolve().then(() => {
      setDeviceIdentity(dev);
      setNetworkStatus(navigator.onLine ? 'ONLINE' : 'OFFLINE');
    });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // ignore SW registration failure in non-HTTPS contexts
      });
      const onSwMessage = (ev: MessageEvent) => {
        if (ev.data?.type === 'SB263_FLUSH_SYNC') {
          void triggerSync(true);
        }
      };
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    let lastVisibleSyncAt = Date.now();
    const onOnline = () => {
      setNetworkStatus('ONLINE');
      lastVisibleSyncAt = Date.now();
      void triggerSync(false);
    };
    const onOffline = () => {
      setNetworkStatus('OFFLINE');
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        const now = Date.now();
        if (now - lastVisibleSyncAt < 120_000) return;
        lastVisibleSyncAt = now;
        void triggerSync(true);
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);
    const unsubSync = subscribeSyncUpdates(() => {
      void refreshSyncStats();
    });

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisible);
      unsubSync();
    };
  }, [refreshSyncStats, triggerSync]);

  const applyThemeChoice = useCallback((mode: AppearanceMode) => {
    if (typeof window === 'undefined') return;
    const prefersDark =
      mode === 'dark' ||
      (mode === 'system' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (prefersDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    setDarkMode(prefersDark);
  }, []);

  const setAppearanceMode = useCallback(
    (mode: AppearanceMode) => {
      setAppearanceModeState(mode);
      if (typeof window !== 'undefined') {
        localStorage.setItem('sb263_theme', mode);
      }
      applyThemeChoice(mode);
    },
    [applyThemeChoice]
  );

  const setHideFigures = useCallback((hide: boolean) => {
    setHideFiguresState(hide);
    if (typeof window !== 'undefined') {
      localStorage.setItem('sb263_hide_figures', hide ? '1' : '0');
      document.documentElement.classList.toggle('sb263-blur-figures', hide);
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const saved = localStorage.getItem('sb263_theme');
    const initialMode: AppearanceMode =
      saved === 'dark' ? 'dark' : saved === 'light' ? 'light' : 'system';
    const savedHide = localStorage.getItem('sb263_hide_figures') === '1';

    Promise.resolve().then(() => {
      setAppearanceModeState(initialMode);
      applyThemeChoice(initialMode);
      setHideFiguresState(savedHide);
      document.documentElement.classList.toggle('sb263-blur-figures', savedHide);
    });

    if (typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => {
        const cur = localStorage.getItem('sb263_theme');
        if (!cur || cur === 'system') {
          applyThemeChoice('system');
        }
      };
      mq.addEventListener?.('change', onChange);
      return () => mq.removeEventListener?.('change', onChange);
    }
  }, [applyThemeChoice]);

  const toggleDarkMode = useCallback(() => {
    const nextMode: AppearanceMode = darkMode ? 'light' : 'dark';
    setAppearanceMode(nextMode);
  }, [darkMode, setAppearanceMode]);

  const refreshSession = useCallback(async () => {
    try {
      const dev = getOrCreateDeviceIdentitySync();
      const res = await fetch('/api/auth/me', {
        cache: 'no-store',
        headers: { 'x-sb263-device-uid': dev.deviceUid },
      });
      if (res.ok) {
        const data = (await res.json()) as AppSessionData;
        sessionCompanyIdRef.current = data.company.id;
        setSession(data);
        await cacheLastActiveSession(data as unknown as Record<string, unknown>);
        await refreshSyncStats();
        if (typeof navigator === 'undefined' || navigator.onLine) {
          void flushSyncQueue(data.company.id).then(() => pullOfflineSnapshot(data.company.id));
        }
      } else if (res.status === 401) {
        sessionCompanyIdRef.current = null;
        setSession(null);
      } else if (res.status === 503) {
        const cached = (await getCachedLastSession()) as AppSessionData | null;
        if (cached) {
          sessionCompanyIdRef.current = cached.company.id;
          setSession(cached);
          await refreshSyncStats();
        }
      }
    } catch {
      // Offline fallback from IndexedDB cached session
      const cached = (await getCachedLastSession()) as AppSessionData | null;
      if (cached) {
        sessionCompanyIdRef.current = cached.company.id;
        setSession(cached);
        await refreshSyncStats();
      }
    } finally {
      setLoading(false);
    }
  }, [refreshSyncStats]);

  useEffect(() => {
    let active = true;
    const dev = getOrCreateDeviceIdentitySync();
    fetch('/api/auth/me', {
      cache: 'no-store',
      headers: { 'x-sb263-device-uid': dev.deviceUid },
    })
      .then(async (res) => {
        if (res.ok) return (await res.json()) as AppSessionData;
        if (res.status === 401) return null;
        if (res.status === 503) {
          return ((await getCachedLastSession()) as AppSessionData | null) ?? undefined;
        }
        return undefined;
      })
      .then(async (data) => {
        if (!active) return;
        if (data !== undefined) {
          setSession(data);
          if (data?.company?.id) {
            sessionCompanyIdRef.current = data.company.id;
            await cacheLastActiveSession(data as unknown as Record<string, unknown>);
            await refreshSyncStats();
            if (typeof navigator === 'undefined' || navigator.onLine) {
              void flushSyncQueue(data.company.id).then(() => pullOfflineSnapshot(data.company.id));
            }
          }
        }
      })
      .catch(async () => {
        if (!active) return;
        const cached = (await getCachedLastSession()) as AppSessionData | null;
        if (cached) {
          sessionCompanyIdRef.current = cached.company.id;
          setSession(cached);
          await refreshSyncStats();
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshSyncStats]);

  return (
    <AppContext.Provider
      value={{
        session,
        loading,
        darkMode,
        appearanceMode,
        setAppearanceMode,
        toggleDarkMode,
        hideFigures,
        setHideFigures,
        refreshSession,
        notify,
        networkStatus,
        isOffline: networkStatus === 'OFFLINE',
        pendingSyncCount,
        conflictCount,
        failedSyncCount,
        lastSyncAt,
        deviceIdentity,
        triggerSync,
        refreshSyncStats,
      }}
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
