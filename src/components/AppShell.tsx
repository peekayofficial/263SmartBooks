'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Home,
  FileText,
  FilePlus2,
  Users,
  Receipt,
  BarChart3,
  ShoppingCart,
  Package,
  ArrowLeftRight,
  Truck,
  ClipboardList,
  Wallet,
  BookOpen,
  Landmark,
  Building2,
  UserCheck,
  Coins,
  ShieldCheck,
  ShieldAlert,
  Settings,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
  FileSpreadsheet,
  ChevronDown,
  Bell,
  KeyRound,
  Link2,
  RefreshCw,
  HardDriveDownload,
  Wifi,
  WifiOff,
  Store,
  Crown,
  Scale,
  LayoutGrid,
} from 'lucide-react';
import { useApp } from './AppContext';
import { BrandLoadingScreen, BrandLogo } from './BrandLogo';
import { PwaInstallControl } from './PwaInstallControl';
import { type ModuleKey } from '@/lib/permissions';
import { resolveEffectivePlanState } from '@/lib/plans';

interface MenuGroup {
  id: string;
  label: string;
  items: {
    label: string;
    href: string;
    icon: React.ComponentType<{ className?: string }>;
    hidden?: boolean;
  }[];
}

export function AppShell({
  title,
  subtitle: _subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  void _subtitle;
  const pathname = usePathname();
  const router = useRouter();
  const {
    session,
    loading,
    darkMode,
    toggleDarkMode,
    refreshSession,
    notify,
    networkStatus,
    pendingSyncCount,
    conflictCount,
    failedSyncCount,
    triggerSync,
  } = useApp();

  React.useEffect(() => {
    if (!loading && !session) {
      router.replace('/login');
    }
  }, [loading, session, router]);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [drawerSwipeOffset, setDrawerSwipeOffset] = useState(0);
  const drawerTouchStartRef = React.useRef<number | null>(null);
  const [hasAppUpdate, setHasAppUpdate] = useState(false);
  const [updatingApp, setUpdatingApp] = useState(false);
  const [dismissedExpiryPopup, setDismissedExpiryPopup] = useState(false);
  const [moreModulesOpen, setMoreModulesOpen] = useState(false);
  const [showAlerts, setShowAlerts] = useState(false);
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const [alerts, setAlerts] = useState<
    { id: string; category: string; severity: string; title: string; message: string; isRead: boolean; createdAt: string }[]
  >([]);
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [pwdForm, setPwdForm] = useState({ currentPassword: '', newPassword: '' });
  const [todaySalesPopup, setTodaySalesPopup] = useState<{
    today: string;
    txCount: number;
    dailyTotal: number;
    baseCurrencyCode: string;
    summaryText: string;
  } | null>(null);
  const [pushPerm, setPushPerm] = useState<string>('default');

  const lastAlertIdRef = React.useRef<string | null>(null);
  const pushDailyNativeNotification = React.useCallback(
    async (title: string, bodyText: string) => {
      if (typeof window === 'undefined' || !('Notification' in window)) return;
      if (window.Notification.permission !== 'granted') return;
      try {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg && typeof reg.showNotification === 'function') {
            await reg.showNotification(title, {
              body: bodyText,
              icon: '/icons/icon-192.png?v=4',
              badge: '/icons/icon-192.png?v=4',
              tag: 'sb263-daily-sales',
            });
            return;
          }
        }
        new window.Notification(title, {
          body: bodyText,
          icon: '/icons/icon-192.png?v=4',
        });
      } catch {}
    },
    []
  );

  React.useEffect(() => {
    Promise.resolve().then(() => {
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setPushPerm(window.Notification.permission);
      }
    });
  }, []);

  const syncNotifications = React.useCallback(
    async (evaluate = true) => {
      try {
        const res = await fetch(`/api/notifications?evaluate=${evaluate ? 'true' : 'false'}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const d = await res.json();
        const list = (d.notifications ?? []) as {
          id: string;
          category: string;
          severity: string;
          title: string;
          message: string;
          isRead: boolean;
          createdAt: string;
        }[];
        setUnreadAlerts(d.unreadCount ?? 0);
        setAlerts(list);

        if (d.todaySales && typeof window !== 'undefined') {
          const ts = d.todaySales as {
            today: string;
            txCount: number;
            dailyTotal: number;
            baseCurrencyCode: string;
            summaryText: string;
          };
          const compKey = `${session?.company.id || 'shop'}:${ts.today}:${ts.dailyTotal.toFixed(2)}:${ts.txCount}`;
          const dismissedKey = `sb263_daily_sales_dismissed_${compKey}`;
          if (!window.sessionStorage.getItem(dismissedKey)) {
            setTodaySalesPopup(ts);
          }
          const localHour = new Date().getHours();
          const fivePmPushKey = `sb263_5pm_sales_push_${session?.company.id || 'shop'}_${ts.today}`;
          if (localHour >= 17 && !window.localStorage.getItem(fivePmPushKey)) {
            window.localStorage.setItem(fivePmPushKey, '1');
            lastAlertIdRef.current = compKey;
            setTodaySalesPopup(ts);
            void pushDailyNativeNotification(
              `5:00 PM Sales Update (${ts.today}) — ${session?.company.tradingName || session?.company.name || '263 Smartbooks'}`,
              ts.summaryText
            );
          } else if (lastAlertIdRef.current !== compKey) {
            lastAlertIdRef.current = compKey;
            void pushDailyNativeNotification(
              `Sales Today (${ts.today})`,
              ts.summaryText
            );
          }
        }
      } catch {}
    },
    [session, pushDailyNativeNotification]
  );

  React.useEffect(() => {
    if (!session) return;
    let active = true;
    Promise.resolve().then(() => {
      if (active && (typeof navigator === 'undefined' || navigator.onLine)) {
        void syncNotifications(true);
      }
    });
    const timer = setInterval(() => {
      if (
        active &&
        (typeof document === 'undefined' || document.visibilityState === 'visible') &&
        (typeof navigator === 'undefined' || navigator.onLine)
      ) {
        void syncNotifications(false);
      }
    }, 180_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [session, syncNotifications]);

  // Listen for Service Worker updates so user sees an instant "Update App" button when changes ship
  React.useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    let regRef: ServiceWorkerRegistration | null = null;
    navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (!reg) return;
        regRef = reg;
        if (reg.waiting) setHasAppUpdate(true);
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              setHasAppUpdate(true);
            }
          });
        });
        void reg.update().catch(() => {});
      })
      .catch(() => {});
    const onFocusCheck = () => {
      void regRef?.update().catch(() => {});
    };
    window.addEventListener('focus', onFocusCheck);
    return () => window.removeEventListener('focus', onFocusCheck);
  }, []);

  const handleUpdateAppNow = async () => {
    setUpdatingApp(true);
    try {
      if (typeof window !== 'undefined' && 'caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg?.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        } else if (reg) {
          await reg.update();
          if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      }
      notify('App updated to the latest version! Reloading...');
      setTimeout(() => window.location.reload(), 350);
    } catch {
      window.location.reload();
    } finally {
      setUpdatingApp(false);
    }
  };

  const loadNotifications = async () => {
    await syncNotifications(true);
  };

  const sendDailySalesAlertNow = async () => {
    const res = await fetch('/api/notifications', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'SEND_DAILY_SUMMARY' }),
    });
    const d = await res.json();
    if (res.ok) {
      notify(
        `Daily sales alert sent: ${d.txCount} transaction(s), Net ${session?.company.baseCurrencyCode ?? 'USD'} ${Number(d.dailyTotal ?? 0).toFixed(2)}.`
      );
      if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        window.Notification.permission === 'granted'
      ) {
        try {
          new window.Notification('Daily Sales Summary', {
            body: `${d.txCount} sale(s) • Total ${session?.company.baseCurrencyCode ?? 'USD'} ${Number(d.dailyTotal ?? 0).toFixed(2)}`,
            icon: '/icons/icon-192.png?v=4',
          });
        } catch {}
      }
      await syncNotifications(false);
    } else {
      notify(d.error ?? 'Failed to send daily sales notification', 'error');
    }
  };

  const enableBrowserNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      notify('Browser notifications are not supported on this device.', 'info');
      return;
    }
    const perm = await window.Notification.requestPermission();
    setPushPerm(perm);
    if (perm === 'granted') {
      notify('Desktop/mobile push alerts enabled for Daily Sales & stock notifications.');
      if (todaySalesPopup) {
        void pushDailyNativeNotification(
          `Sales Today (${todaySalesPopup.today})`,
          todaySalesPopup.summaryText
        );
      }
    } else {
      notify('Notification permission was not granted.', 'info');
    }
  };

  const markAllAlertsRead = async () => {
    const res = await fetch('/api/notifications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markAllRead: true }),
    });
    if (res.ok) {
      setUnreadAlerts(0);
      setAlerts((prev) => prev.map((a) => ({ ...a, isRead: true })));
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/auth/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CHANGE_PASSWORD', ...pwdForm }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to change password', 'error');
      return;
    }
    notify('Password updated cleanly.');
    setPwdForm({ currentPassword: '', newPassword: '' });
    setShowPwdModal(false);
    await refreshSession();
  };

  if (loading || !session) {
    return (
      <BrandLoadingScreen
        message={loading ? 'Loading 263smartbooks...' : 'Redirecting to secure login...'}
      />
    );
  }

  const perms = session.permissions;
  const matrix = session.moduleMatrix;
  const canViewMod = (mod: ModuleKey, fallback = true) => {
    if (session.role === 'SYSTEM_ADMIN' || session.role === 'BUSINESS_OWNER') return true;
    return matrix ? Boolean(matrix[mod]?.VIEW) : fallback;
  };

  const menuGroups: MenuGroup[] = [
    {
      id: 'process',
      label: 'Process',
      items: [
        { label: '263 POS (Everyday Till)', href: '/pos', icon: ShoppingCart, hidden: !perms.canAccessPos || !canViewMod('POS', perms.canAccessPos) },
        { label: '263 Accounts (Quotes & Invoices)', href: '/sales', icon: FileText, hidden: !canViewMod('TAX_INVOICES') && !canViewMod('QUOTATIONS') },
        { label: 'Customer Receipts', href: '/sales/receipts', icon: Receipt, hidden: !canViewMod('RECEIPTS') },
        { label: 'Suppliers & Purchasing', href: '/purchasing', icon: ClipboardList, hidden: !canViewMod('PURCHASES') },
        { label: 'Operating Expenses', href: '/expenses', icon: Wallet, hidden: !canViewMod('JOURNALS') },
        { label: 'General Ledger Journals', href: '/accounting', icon: BookOpen, hidden: !canViewMod('JOURNALS') && !canViewMod('GENERAL_LEDGER') },
      ],
    },
    {
      id: 'edit',
      label: 'Maintain',
      items: [
        { label: 'Customers & Statements', href: '/customers', icon: Users, hidden: !canViewMod('CUSTOMER_ACCOUNTS') },
        { label: 'Suppliers & Payments', href: '/suppliers', icon: Truck, hidden: !canViewMod('SUPPLIER_ACCOUNTS') },
        { label: 'Inventory Items', href: '/inventory', icon: Package, hidden: !canViewMod('INVENTORY') },
        { label: 'Stock Transfers & Stock Take', href: '/inventory/operations', icon: ArrowLeftRight, hidden: !canViewMod('STOCK_ADJUSTMENTS') && !canViewMod('STOCK_TRANSFERS') },
        { label: 'Cashbook & Bank Recon', href: '/accounting/banking', icon: Landmark, hidden: !canViewMod('BANKING') },
        { label: 'Fixed Assets & Budgets', href: '/accounting/assets', icon: Building2, hidden: !canViewMod('GENERAL_LEDGER') },
      ],
    },
    {
      id: 'view',
      label: 'Query & Reports',
      items: [
        { label: 'Query Business Figures', href: '/', icon: Home },
        {
          label: 'Sales, Daily & Stock Reports',
          href: '/reports/sales',
          icon: BarChart3,
          hidden: !perms.canViewFinancialReports && !canViewMod('SALES_ANALYSIS', false),
        },
        {
          label: 'Financial Statements & VAT',
          href: '/reports/financials',
          icon: FileSpreadsheet,
          hidden: !perms.canViewFinancialReports && !canViewMod('FINANCIAL_REPORTS', false),
        },
      ],
    },
    {
      id: 'payroll',
      label: 'Payroll',
      items: [
        {
          label: 'Employees, PAYE, NSSA & Payslips',
          href: '/payroll',
          icon: UserCheck,
          hidden: !perms.canAccessPayroll && !canViewMod('PAYROLL', false),
        },
      ],
    },
    {
      id: 'setup',
      label: 'Setup',
      items: [
        { label: 'Shop Hub & Help', href: '/shop', icon: Store },
        { label: 'Plan & Subscription', href: '/plan', icon: Crown },
        { label: 'Currencies & Exchange Rates', href: '/currencies', icon: Coins, hidden: !canViewMod('TAX_MANAGEMENT') },
        { label: 'Users, Roles & Audit Log', href: '/users', icon: ShieldCheck, hidden: !canViewMod('USER_MANAGEMENT', perms.canManageUsers) },
        { label: 'Security, Approvals & Backups', href: '/security', icon: ShieldAlert, hidden: !canViewMod('USER_MANAGEMENT', perms.canManageUsers) && !perms.canApproveTransactions },
        { label: '263 POS ↔ Accounts Sync', href: '/integrations', icon: Link2, hidden: !canViewMod('GENERAL_LEDGER') && !canViewMod('POS', false) },
        { label: 'Sync, Years & Devices', href: '/sync', icon: RefreshCw },
        { label: 'Backup & Restore (USB)', href: '/backup-restore', icon: HardDriveDownload, hidden: !canViewMod('COMPANY_MANAGEMENT', perms.canManageSettings) },
        { label: 'Terms & Conditions', href: '/terms', icon: Scale },
        { label: 'Company & A4 Print Template', href: '/settings', icon: Settings, hidden: !canViewMod('SYSTEM_SETTINGS', perms.canManageSettings) },
      ],
    },
  ];

  const blueTone =
    'text-blue-700 bg-blue-50 border-blue-200 hover:bg-blue-100 dark:bg-blue-950/50 dark:border-blue-800 dark:text-blue-300';
  const blueActive = 'bg-blue-600 text-white border-blue-600';

  const toolbarIcons = [
    { label: 'Home', href: '/', icon: Home, show: true, primary: true, tone: blueTone, activeTone: blueActive },
    { label: '263 POS', href: '/pos', icon: ShoppingCart, show: perms.canAccessPos && canViewMod('POS', perms.canAccessPos), primary: true, tone: blueTone, activeTone: blueActive },
    { label: '263 Accounts', href: '/sales', icon: FilePlus2, show: canViewMod('TAX_INVOICES') || canViewMod('QUOTATIONS'), primary: true, tone: blueTone, activeTone: blueActive },
    { label: 'Inventory', href: '/inventory', icon: Package, show: canViewMod('INVENTORY'), primary: true, tone: blueTone, activeTone: blueActive },
    { label: 'Shop & Plans', href: '/shop', icon: Store, show: true, primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Plans & PINs', href: '/plan', icon: Crown, show: true, primary: false, tone: 'text-amber-700 bg-amber-50 border-amber-200 hover:bg-amber-100 dark:bg-amber-950/50 dark:border-amber-800 dark:text-amber-300', activeTone: 'bg-amber-500 text-slate-950 border-amber-500' },
    // Secondary modules placed cleanly inside "More Modules" dropdown
    { label: 'Receipts', href: '/sales/receipts', icon: Receipt, show: canViewMod('RECEIPTS'), primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Customers', href: '/customers', icon: Users, show: canViewMod('CUSTOMER_ACCOUNTS'), primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Stock Ops', href: '/inventory/operations', icon: ArrowLeftRight, show: canViewMod('STOCK_ADJUSTMENTS') || canViewMod('STOCK_TRANSFERS'), primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Purchasing', href: '/purchasing', icon: ClipboardList, show: canViewMod('PURCHASES'), primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Suppliers', href: '/suppliers', icon: Truck, show: canViewMod('SUPPLIER_ACCOUNTS'), primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Expenses', href: '/expenses', icon: Wallet, show: canViewMod('JOURNALS'), primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Journals', href: '/accounting', icon: BookOpen, show: canViewMod('JOURNALS') || canViewMod('GENERAL_LEDGER'), primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Banking', href: '/accounting/banking', icon: Landmark, show: canViewMod('BANKING'), primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Payroll', href: '/payroll', icon: UserCheck, show: perms.canAccessPayroll || canViewMod('PAYROLL', false), primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Sales Query', href: '/reports/sales', icon: BarChart3, show: perms.canViewFinancialReports || canViewMod('SALES_ANALYSIS', false), primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Financials', href: '/reports/financials', icon: FileSpreadsheet, show: perms.canViewFinancialReports || canViewMod('FINANCIAL_REPORTS', false), primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Security', href: '/security', icon: ShieldAlert, show: canViewMod('USER_MANAGEMENT', perms.canManageUsers) || perms.canApproveTransactions, primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Offline Sync & FY', href: '/sync', icon: RefreshCw, show: true, primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Backup & USB', href: '/backup-restore', icon: HardDriveDownload, show: canViewMod('COMPANY_MANAGEMENT', perms.canManageSettings), primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Settings', href: '/settings', icon: Settings, show: canViewMod('SYSTEM_SETTINGS', perms.canManageSettings), primary: false, tone: blueTone, activeTone: blueActive },
    { label: 'Terms & Conditions', href: '/terms', icon: Scale, show: true, primary: false, tone: blueTone, activeTone: blueActive },
  ].filter((t) => t.show);

  const primaryToolbarIcons = toolbarIcons.filter((t) => t.primary);
  const secondaryToolbarIcons = toolbarIcons.filter((t) => !t.primary);

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    await refreshSession();
    router.push('/login');
  };

  const handleSwitchCompany = async (companyId: string) => {
    const res = await fetch('/api/auth/me', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId }),
    });
    if (res.ok) {
      await refreshSession();
      notify('Switched company workspace.');
      router.refresh();
    }
  };

  return (
    <div
      className="min-h-screen w-full overflow-x-clip flex flex-col bg-[#e8ecf1] dark:bg-[#0b1120] text-slate-900 dark:text-slate-100"
      onClick={() => {
        if (openMenu) setOpenMenu(null);
        if (moreModulesOpen) setMoreModulesOpen(false);
        if (showAlerts) setShowAlerts(false);
      }}
    >
      {/* Top Application Menu Bar (263 Accounts & POS Suite) */}
      <header className="sticky top-0 z-40 no-print shadow-sm">
        <div className="bg-[#0f172a] text-slate-100 px-2.5 sm:px-3 lg:px-4 h-11 flex items-center justify-between gap-2 border-b border-slate-800">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink">
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="lg:hidden p-1.5 rounded text-slate-300 hover:bg-slate-800 shrink-0"
              aria-label="Toggle menu"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>

            <Link href="/" className="flex items-center gap-2 min-w-0 shrink">
              <BrandLogo className="max-h-6 sm:max-h-7 w-auto" />
            </Link>

            {/* Desktop Dropdown Menus: Process | Maintain | Query & Reports | Payroll | Setup */}
            <nav
              className="hidden lg:flex items-center gap-0.5 text-xs shrink-0 whitespace-nowrap"
              onClick={(e) => e.stopPropagation()}
            >
              {menuGroups.map((grp) => {
                const visible = grp.items.filter((i) => !i.hidden);
                if (visible.length === 0) return null;
                const isOpen = openMenu === grp.id;
                return (
                  <div key={grp.id} className="relative">
                    <button
                      type="button"
                      onClick={() => setOpenMenu(isOpen ? null : grp.id)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded transition-colors font-medium ${
                        isOpen ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                      }`}
                    >
                      {grp.label}
                      <ChevronDown className="h-3 w-3 opacity-70" />
                    </button>

                    {isOpen && (
                      <div className="absolute left-0 top-full mt-1 w-64 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border border-slate-200 dark:border-slate-700 shadow-xl py-1.5 z-50">
                        {visible.map((item) => {
                          const Icon = item.icon;
                          const active = pathname === item.href;
                          return (
                            <Link
                              key={item.href}
                              href={item.href}
                              onClick={() => setOpenMenu(null)}
                              className={`flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium transition-colors ${
                                active
                                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                                  : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                              <span>{item.label}</span>
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-1.5 text-xs shrink-0">
            {/* Live ONLINE / OFFLINE / SYNCING Status Indicator */}
            <Link
              href="/sync"
              title="Open Synchronisation, Financial Years & Device Control"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border transition-colors whitespace-nowrap shrink-0 ${
                networkStatus === 'OFFLINE'
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : networkStatus === 'SYNCING'
                    ? 'bg-blue-500/25 text-blue-200 border-blue-400/50'
                    : conflictCount > 0 || failedSyncCount > 0
                      ? 'bg-rose-500/20 text-rose-200 border-rose-500/40'
                      : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
              }`}
            >
              {networkStatus === 'OFFLINE' ? (
                <WifiOff className="h-3 w-3 text-amber-300 shrink-0" />
              ) : networkStatus === 'SYNCING' ? (
                <RefreshCw className="h-3 w-3 text-blue-300 animate-spin shrink-0" />
              ) : (
                <Wifi className="h-3 w-3 text-emerald-300 shrink-0" />
              )}
              <span>
                {networkStatus === 'OFFLINE'
                  ? 'OFFLINE'
                  : networkStatus === 'SYNCING'
                    ? 'SYNCING'
                    : 'ONLINE'}
              </span>
              {(pendingSyncCount > 0 || conflictCount > 0 || failedSyncCount > 0) && (
                <span className="px-1 py-0 rounded-full bg-slate-900/70 text-white font-mono-num">
                  {pendingSyncCount + conflictCount + failedSyncCount}
                </span>
              )}
            </Link>

            {pendingSyncCount > 0 && networkStatus === 'ONLINE' && (
              <button
                type="button"
                onClick={() => void triggerSync(false)}
                title="Sync pending offline transactions now"
                className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-bold whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-2.5 w-2.5" />
                Sync
              </button>
            )}

            {session.companies.length > 1 ? (
              <select
                value={session.company.id}
                onChange={(e) => void handleSwitchCompany(e.target.value)}
                title="Switch Active Workspace"
                className="hidden lg:block bg-slate-800 text-[11px] text-white rounded px-2 py-1 border border-slate-700 max-w-[155px] xl:max-w-[190px]"
              >
                {session.companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.isCurrentFiscalYear ? ' (Current)' : c.fiscalYear ? ` (${c.fiscalYear})` : ''}
                  </option>
                ))}
              </select>
            ) : (
              <Link
                href="/shop"
                className="hidden lg:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-[11px] text-slate-200 hover:border-blue-500 truncate max-w-[140px] xl:max-w-[180px]"
                title={session.company.tradingName || session.company.name}
              >
                <Store className="h-3 w-3 text-sky-400 shrink-0" />
                <span className="truncate font-semibold">
                  {session.company.tradingName || session.company.name}
                </span>
              </Link>
            )}

            <span className="hidden 2xl:inline text-[11px] text-slate-300 font-medium truncate max-w-[150px]">
              {session.user.name}
            </span>

            {/* Notification Centre Bell */}
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => {
                  const next = !showAlerts;
                  setShowAlerts(next);
                  if (next) void loadNotifications();
                }}
                title="Notification Centre"
                className="relative p-1.5 rounded hover:bg-slate-800 text-slate-300 hover:text-white"
              >
                <Bell className="h-3.5 w-3.5" />
                {unreadAlerts > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-red-600 text-[9px] font-bold text-white flex items-center justify-center">
                    {unreadAlerts > 9 ? '9+' : unreadAlerts}
                  </span>
                )}
              </button>

              {showAlerts && (
                <div className="absolute right-0 top-full mt-1.5 w-[calc(100vw-1rem)] max-w-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border border-slate-200 dark:border-slate-700 shadow-2xl z-50 overflow-hidden">
                  <div className="px-3 py-2 bg-[#0f172a] text-white flex items-center justify-between text-xs font-bold">
                    <span>Notifications ({unreadAlerts} unread)</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void sendDailySalesAlertNow()}
                        className="text-[10px] px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                      >
                        Send Daily Sales
                      </button>
                      <button
                        type="button"
                        onClick={() => void markAllAlertsRead()}
                        className="text-[11px] text-blue-300 hover:underline font-medium"
                      >
                        Mark all read
                      </button>
                      <button type="button" onClick={() => setShowAlerts(false)}>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-[10px] text-slate-500">
                    <span>Automatic Daily Sales updates enabled</span>
                    <button
                      type="button"
                      onClick={() => void enableBrowserNotifications()}
                      className="text-blue-600 dark:text-blue-400 font-semibold hover:underline"
                    >
                      Enable Push Alerts
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {alerts.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-500">
                        No system or inventory alerts right now.
                      </div>
                    ) : (
                      alerts.slice(0, 15).map((a) => (
                        <div
                          key={a.id}
                          className={`p-2.5 text-xs ${
                            a.isRead ? 'opacity-70' : 'bg-blue-50/40 dark:bg-blue-950/20'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`font-bold ${
                                a.severity === 'CRITICAL'
                                  ? 'text-red-600'
                                  : a.severity === 'WARN'
                                  ? 'text-amber-600'
                                  : 'text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {a.title}
                            </span>
                            <span className="text-[10px] text-slate-400 font-mono-num">
                              {new Date(a.createdAt).toLocaleDateString()}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                            {a.message}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowPwdModal(true)}
              title="Change Password"
              className="hidden sm:inline-flex p-1.5 rounded hover:bg-slate-800 text-slate-300"
            >
              <KeyRound className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={toggleDarkMode}
              title={darkMode ? 'Light Mode' : 'Dark Mode'}
              className="hidden sm:inline-flex p-1.5 rounded hover:bg-slate-800 text-slate-300"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            <div className="hidden sm:inline-flex">
              <PwaInstallControl variant="header" />
            </div>

            <button
              type="button"
              onClick={() => void handleUpdateAppNow()}
              disabled={updatingApp}
              title={hasAppUpdate ? 'New update ready — click to update app now' : 'Check & Update 263 Smart Books'}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 ${
                hasAppUpdate
                  ? 'bg-amber-400 text-slate-950 hover:bg-amber-300 animate-pulse'
                  : 'bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700'
              }`}
            >
              <RefreshCw className={`h-3 w-3 ${updatingApp ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{hasAppUpdate ? 'Update Ready' : 'Update'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Log Out"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-600/90 hover:bg-rose-600 text-white text-[11px] font-semibold transition-colors shadow-xs"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Log Out</span>
            </button>
          </div>
        </div>

        {/* Clean Uncrowded Blue Quick Bar + More Modules Dropdown (Desktop/Tablet) */}
        <div className="hidden md:flex bg-[#f7f9fc] dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 lg:px-5 py-1.5 items-center justify-between gap-2 overflow-visible">
          <div className="flex flex-wrap items-center gap-1.5 overflow-visible" onClick={(e) => e.stopPropagation()}>
            {primaryToolbarIcons.map((t) => {
              const Icon = t.icon;
              const active = pathname === t.href;
              return (
                <Link
                  key={t.href}
                  href={t.href}
                  aria-label={t.label}
                  className={`group relative inline-flex items-center gap-1.5 px-2.5 h-9 rounded-xl border text-xs font-bold transition-all duration-150 ${
                    active ? `${t.activeTone} shadow-xs` : t.tone
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" strokeWidth={2.1} />
                  <span>{t.label}</span>
                </Link>
              );
            })}

            {secondaryToolbarIcons.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMoreModulesOpen((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 h-9 rounded-xl border text-xs font-bold transition-colors ${
                    moreModulesOpen
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-blue-500'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>More ({secondaryToolbarIcons.length})</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${moreModulesOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                {moreModulesOpen && (
                  <div className="absolute left-0 top-full mt-1.5 w-72 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xl p-2 grid grid-cols-2 gap-1 z-50">
                    {secondaryToolbarIcons.map((item) => {
                      const Icon = item.icon;
                      const active = pathname === item.href;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setMoreModulesOpen(false)}
                          className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-[11px] font-semibold transition-colors ${
                            active
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {actions}
            <PwaInstallControl variant="toolbar" />
          </div>
        </div>
      </header>

      {/* Mobile Header Actions Bar (when page defines actions) */}
      {actions && (
        <div className="md:hidden px-3 pt-2 flex flex-wrap items-center justify-end gap-1.5 no-print">
          {actions}
        </div>
      )}

      {/* Swipe-Away Curtain Mobile/Drawer Menu */}
      {mobileOpen && (
        <div
          className="lg:hidden fixed inset-0 top-11 z-50 bg-slate-950/55 backdrop-blur-[1px] no-print transition-opacity"
          onClick={() => {
            setMobileOpen(false);
            setDrawerSwipeOffset(0);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            onTouchStart={(e) => {
              drawerTouchStartRef.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchMove={(e) => {
              if (drawerTouchStartRef.current === null) return;
              const delta = (e.touches[0]?.clientX ?? 0) - drawerTouchStartRef.current;
              if (delta < 0) {
                setDrawerSwipeOffset(Math.max(-280, delta));
              }
            }}
            onTouchEnd={() => {
              if (drawerSwipeOffset < -60) {
                setMobileOpen(false);
              }
              setDrawerSwipeOffset(0);
              drawerTouchStartRef.current = null;
            }}
            onPointerDown={(e) => {
              if (e.pointerType === 'touch') return;
              drawerTouchStartRef.current = e.clientX;
            }}
            onPointerMove={(e) => {
              if (e.pointerType === 'touch' || drawerTouchStartRef.current === null) return;
              const delta = e.clientX - drawerTouchStartRef.current;
              if (delta < 0) {
                setDrawerSwipeOffset(Math.max(-280, delta));
              }
            }}
            onPointerUp={() => {
              if (drawerSwipeOffset < -50) {
                setMobileOpen(false);
              }
              setDrawerSwipeOffset(0);
              drawerTouchStartRef.current = null;
            }}
            style={{
              transform: drawerSwipeOffset ? `translateX(${drawerSwipeOffset}px)` : undefined,
              transition: drawerSwipeOffset < 0 ? 'none' : 'transform 180ms ease-out',
            }}
            className="relative w-72 h-full bg-[#0f172a] text-slate-100 p-3 overflow-y-auto space-y-3 border-r border-slate-800 shadow-2xl"
          >
            <div className="flex items-center justify-between px-2 pb-2 border-b border-slate-800">
              <span className="text-xs font-bold text-sky-300 tracking-wide">
                Menu
              </span>
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  setDrawerSwipeOffset(0);
                }}
                className="p-1 rounded hover:bg-slate-800 text-slate-300"
                aria-label="Close menu curtain"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {menuGroups.map((grp) => {
              const visible = grp.items.filter((i) => !i.hidden);
              if (visible.length === 0) return null;
              return (
                <div key={grp.id}>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 mb-1">
                    {grp.label}
                  </div>
                  {visible.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileOpen(false)}
                        className="flex items-center gap-2.5 px-2.5 py-2 rounded text-xs font-medium text-slate-200 hover:bg-slate-800"
                      >
                        <Icon className="h-3.5 w-3.5 text-blue-400" />
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              );
            })}
            <div className="pt-3 border-t border-slate-800 space-y-2">
              {session.companies.length > 1 && (
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                    Active Workspace
                  </label>
                  <select
                    value={session.company.id}
                    onChange={(e) => void handleSwitchCompany(e.target.value)}
                    className="w-full bg-slate-800 text-xs text-white rounded px-2.5 py-2 border border-slate-700"
                  >
                    {session.companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.isCurrentFiscalYear ? ' (Current)' : c.fiscalYear ? ` (${c.fiscalYear})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  toggleDarkMode();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded text-xs font-medium text-slate-200 bg-slate-800/70 hover:bg-slate-800"
              >
                {darkMode ? <Sun className="h-3.5 w-3.5 text-amber-300" /> : <Moon className="h-3.5 w-3.5 text-sky-300" />}
                {darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              </button>
              <PwaInstallControl variant="mobile" />
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  void handleLogout();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2.5 rounded text-xs font-bold bg-rose-600/20 text-rose-300 hover:bg-rose-600 hover:text-white border border-rose-700/50"
              >
                <LogOut className="h-4 w-4" />
                Log Out / Exit System
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clean Window Subheader + Universal Back Arrow + Expiry Alert */}
      <main className="flex-1 p-2.5 sm:p-4 lg:p-6 pb-24 md:pb-6 max-w-[1440px] w-full mx-auto min-w-0">
        {(() => {
          const eff = resolveEffectivePlanState(session.company);
          if (!eff.expiringWithinFiveDays || dismissedExpiryPopup) return null;
          const daysLeft = eff.activatedByLicense ? eff.licenseDaysLeft : eff.trialDaysLeft;
          return (
            <div className="mb-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs no-print">
              <div className="font-semibold text-amber-950 dark:text-amber-100">
                Reminder: Your {eff.activatedByLicense ? `${eff.plan.name} licence` : '30-day free trial'} expires in{' '}
                <strong>{daysLeft} day(s)</strong>. Renew with an 18-digit PIN (0717761048).
              </div>
              <div className="flex items-center gap-2">
                <Link
                  href="/plan"
                  className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold"
                >
                  Renew Plan
                </Link>
                <button
                  type="button"
                  onClick={() => setDismissedExpiryPopup(true)}
                  className="p-1 text-amber-800 dark:text-amber-200 hover:bg-amber-200/50 rounded"
                  aria-label="Dismiss reminder"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })()}

        {todaySalesPopup && (
          <div className="mb-3 rounded-xl bg-gradient-to-r from-[#0f172a] via-[#1e3a8a] to-[#1d4ed8] text-white border border-blue-500/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs shadow-sm no-print">
            <div className="flex items-center gap-2 min-w-0">
              <span className="h-7 w-7 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
                <Bell className="h-4 w-4 text-sky-300" />
              </span>
              <div className="min-w-0">
                <div className="font-bold text-white truncate">
                  Sales Today ({todaySalesPopup.today}) — {session.company.tradingName || session.company.name}
                </div>
                <div className="text-[11px] text-blue-100 font-mono-num">
                  {todaySalesPopup.summaryText}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {pushPerm === 'default' && (
                <button
                  type="button"
                  onClick={() => void enableBrowserNotifications()}
                  className="px-2.5 py-1 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-[11px]"
                >
                  Enable Phone/PC Alert
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const compKey = `${session.company.id || 'shop'}:${todaySalesPopup.today}:${todaySalesPopup.dailyTotal.toFixed(2)}:${todaySalesPopup.txCount}`;
                  if (typeof window !== 'undefined') {
                    window.sessionStorage.setItem(`sb263_daily_sales_dismissed_${compKey}`, '1');
                  }
                  setTodaySalesPopup(null);
                }}
                className="p-1 text-blue-100 hover:bg-white/15 rounded"
                aria-label="Dismiss today sales notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 no-print">
          <div className="flex items-center gap-2.5">
            {pathname !== '/' && (
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== 'undefined' && window.history.length > 1) {
                    router.back();
                  } else {
                    router.push('/');
                  }
                }}
                aria-label="Go back"
                title="Go Back"
                className="inline-flex items-center justify-center h-8 w-8 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-blue-600 hover:text-white hover:border-blue-600 transition-colors shadow-xs shrink-0"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
                {title}
              </h1>
            </div>
          </div>
        </div>
        {children}
      </main>

      {/* Mobile Bottom Dock Navigation (Responsive on Phone) */}
      <nav
        aria-label="Mobile quick navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-950/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 h-15 no-print"
      >
        {[
          { label: 'POS', href: '/pos', icon: ShoppingCart },
          { label: 'Stock', href: '/inventory', icon: Package },
          { label: 'Home', href: '/', icon: Home },
          { label: 'Accounts', href: '/sales', icon: FilePlus2 },
          { label: 'Shop', href: '/shop', icon: Store },
        ].map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold ${
                active
                  ? 'text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400 hover:text-blue-600'
              }`}
            >
              <Icon className={`h-5 w-5 ${active ? 'scale-105' : ''}`} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {(showPwdModal || session.user.mustChangePassword) && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 no-print">
          <form
            onSubmit={handlePasswordChange}
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-300 dark:border-slate-700 shadow-xl overflow-hidden text-xs"
          >
            <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between font-bold">
              <span>
                {session.user.mustChangePassword ? 'Password Change Required' : 'Change Account Password'}
              </span>
              {!session.user.mustChangePassword && (
                <button type="button" onClick={() => setShowPwdModal(false)}>
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="block font-semibold mb-1">Current Password</label>
                <input
                  type="password"
                  required
                  value={pwdForm.currentPassword}
                  onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })}
                  className="w-full px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">
                  New Password (8+ chars, upper, lower, number &amp; special char)
                </label>
                <input
                  type="password"
                  required
                  value={pwdForm.newPassword}
                  onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })}
                  className="w-full px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                {!session.user.mustChangePassword && (
                  <button
                    type="button"
                    onClick={() => setShowPwdModal(false)}
                    className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 font-semibold"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded bg-blue-600 text-white font-bold"
                >
                  Update Password
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
