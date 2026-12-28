'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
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
  EyeOff,
  Bell,
  KeyRound,
  Link2,
  RefreshCw,
  HardDriveDownload,
  Wifi,
  WifiOff,
  CalendarDays,
} from 'lucide-react';
import { useApp } from './AppContext';
import { PwaInstallControl } from './PwaInstallControl';
import { ROLE_LABELS, type ModuleKey } from '@/lib/permissions';
import type { UserRole } from '@prisma/client';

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
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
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
  const [showAlerts, setShowAlerts] = useState(false);
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const [alerts, setAlerts] = useState<
    { id: string; category: string; severity: string; title: string; message: string; isRead: boolean; createdAt: string }[]
  >([]);
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [pwdForm, setPwdForm] = useState({ currentPassword: '', newPassword: '' });

  const lastAlertIdRef = React.useRef<string | null>(null);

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

        const latestDaily = list.find((a) => !a.isRead && a.category === 'DAILY_SUMMARY');
        if (
          latestDaily &&
          lastAlertIdRef.current !== `${latestDaily.id}:${latestDaily.title}`
        ) {
          lastAlertIdRef.current = `${latestDaily.id}:${latestDaily.title}`;
          if (
            typeof window !== 'undefined' &&
            'Notification' in window &&
            window.Notification.permission === 'granted'
          ) {
            try {
              new window.Notification(latestDaily.title, {
                body: latestDaily.message,
                icon: '/icons/icon-192.png',
              });
            } catch {}
          }
        }
      } catch {}
    },
    []
  );

  React.useEffect(() => {
    if (!session) return;
    let active = true;
    Promise.resolve().then(() => {
      if (active) void syncNotifications(true);
    });
    const timer = setInterval(() => {
      if (active) void syncNotifications(true);
    }, 60_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [session, syncNotifications]);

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
            icon: '/icons/icon-192.png',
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
    if (perm === 'granted') {
      notify('Desktop/mobile push alerts enabled for Daily Sales & stock notifications.');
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
      <div className="min-h-screen flex items-center justify-center bg-[#e9edf2] dark:bg-slate-950">
        <div className="flex flex-col items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white font-bold text-xs shadow-lg animate-pulse">
            263
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400 font-medium">
            {loading ? 'Loading 263smartbooks...' : 'Redirecting to secure login...'}
          </p>
        </div>
      </div>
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
        { label: 'Currencies & Exchange Rates', href: '/currencies', icon: Coins, hidden: !canViewMod('TAX_MANAGEMENT') },
        { label: 'Users, Roles & Audit Log', href: '/users', icon: ShieldCheck, hidden: !canViewMod('USER_MANAGEMENT', perms.canManageUsers) },
        { label: 'Security, Approvals & Backups', href: '/security', icon: ShieldAlert, hidden: !canViewMod('USER_MANAGEMENT', perms.canManageUsers) && !perms.canApproveTransactions },
        { label: '263 POS ↔ Accounts Sync', href: '/integrations', icon: Link2, hidden: !canViewMod('GENERAL_LEDGER') && !canViewMod('POS', false) },
        { label: 'Sync, Years & Devices', href: '/sync', icon: RefreshCw },
        { label: 'Backup & Restore (USB)', href: '/backup-restore', icon: HardDriveDownload, hidden: !canViewMod('COMPANY_MANAGEMENT', perms.canManageSettings) },
        { label: 'Company & A4 Print Template', href: '/settings', icon: Settings, hidden: !canViewMod('SYSTEM_SETTINGS', perms.canManageSettings) },
      ],
    },
  ];

  const toolbarIcons = [
    { label: 'Home', href: '/', icon: Home, show: true, tone: 'text-blue-600 bg-blue-50 border-blue-200 hover:bg-blue-100 dark:bg-blue-950/50 dark:border-blue-800 dark:text-blue-400', activeTone: 'bg-blue-600 text-white border-blue-600' },
    { label: '263 POS', href: '/pos', icon: ShoppingCart, show: perms.canAccessPos && canViewMod('POS', perms.canAccessPos), tone: 'text-emerald-600 bg-emerald-50 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-400', activeTone: 'bg-emerald-600 text-white border-emerald-600' },
    { label: '263 Accounts', href: '/sales', icon: FilePlus2, show: canViewMod('TAX_INVOICES') || canViewMod('QUOTATIONS'), tone: 'text-indigo-600 bg-indigo-50 border-indigo-200 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:border-indigo-800 dark:text-indigo-400', activeTone: 'bg-indigo-600 text-white border-indigo-600' },
    { label: 'Receipts', href: '/sales/receipts', icon: Receipt, show: canViewMod('RECEIPTS'), tone: 'text-teal-600 bg-teal-50 border-teal-200 hover:bg-teal-100 dark:bg-teal-950/50 dark:border-teal-800 dark:text-teal-400', activeTone: 'bg-teal-600 text-white border-teal-600' },
    { label: 'Customers', href: '/customers', icon: Users, show: canViewMod('CUSTOMER_ACCOUNTS'), tone: 'text-sky-600 bg-sky-50 border-sky-200 hover:bg-sky-100 dark:bg-sky-950/50 dark:border-sky-800 dark:text-sky-400', activeTone: 'bg-sky-600 text-white border-sky-600' },
    { label: 'Inventory', href: '/inventory', icon: Package, show: canViewMod('INVENTORY'), tone: 'text-amber-600 bg-amber-50 border-amber-200 hover:bg-amber-100 dark:bg-amber-950/50 dark:border-amber-800 dark:text-amber-400', activeTone: 'bg-amber-600 text-white border-amber-600' },
    { label: 'Stock Ops', href: '/inventory/operations', icon: ArrowLeftRight, show: canViewMod('STOCK_ADJUSTMENTS') || canViewMod('STOCK_TRANSFERS'), tone: 'text-orange-600 bg-orange-50 border-orange-200 hover:bg-orange-100 dark:bg-orange-950/50 dark:border-orange-800 dark:text-orange-400', activeTone: 'bg-orange-600 text-white border-orange-600' },
    { label: 'Purchasing', href: '/purchasing', icon: ClipboardList, show: canViewMod('PURCHASES'), tone: 'text-violet-600 bg-violet-50 border-violet-200 hover:bg-violet-100 dark:bg-violet-950/50 dark:border-violet-800 dark:text-violet-400', activeTone: 'bg-violet-600 text-white border-violet-600' },
    { label: 'Suppliers', href: '/suppliers', icon: Truck, show: canViewMod('SUPPLIER_ACCOUNTS'), tone: 'text-cyan-600 bg-cyan-50 border-cyan-200 hover:bg-cyan-100 dark:bg-cyan-950/50 dark:border-cyan-800 dark:text-cyan-400', activeTone: 'bg-cyan-600 text-white border-cyan-600' },
    { label: 'Expenses', href: '/expenses', icon: Wallet, show: canViewMod('JOURNALS'), tone: 'text-rose-600 bg-rose-50 border-rose-200 hover:bg-rose-100 dark:bg-rose-950/50 dark:border-rose-800 dark:text-rose-400', activeTone: 'bg-rose-600 text-white border-rose-600' },
    { label: 'Journals', href: '/accounting', icon: BookOpen, show: canViewMod('JOURNALS') || canViewMod('GENERAL_LEDGER'), tone: 'text-blue-700 bg-blue-50 border-blue-200 hover:bg-blue-100 dark:bg-blue-950/50 dark:border-blue-800 dark:text-blue-400', activeTone: 'bg-blue-700 text-white border-blue-700' },
    { label: 'Banking', href: '/accounting/banking', icon: Landmark, show: canViewMod('BANKING'), tone: 'text-emerald-700 bg-emerald-50 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-400', activeTone: 'bg-emerald-700 text-white border-emerald-700' },
    { label: 'Payroll', href: '/payroll', icon: UserCheck, show: perms.canAccessPayroll || canViewMod('PAYROLL', false), tone: 'text-fuchsia-600 bg-fuchsia-50 border-fuchsia-200 hover:bg-fuchsia-100 dark:bg-fuchsia-950/50 dark:border-fuchsia-800 dark:text-fuchsia-400', activeTone: 'bg-fuchsia-600 text-white border-fuchsia-600' },
    { label: 'Sales Query', href: '/reports/sales', icon: BarChart3, show: perms.canViewFinancialReports || canViewMod('SALES_ANALYSIS', false), tone: 'text-purple-600 bg-purple-50 border-purple-200 hover:bg-purple-100 dark:bg-purple-950/50 dark:border-purple-800 dark:text-purple-400', activeTone: 'bg-purple-600 text-white border-purple-600' },
    { label: 'Financials', href: '/reports/financials', icon: FileSpreadsheet, show: perms.canViewFinancialReports || canViewMod('FINANCIAL_REPORTS', false), tone: 'text-indigo-700 bg-indigo-50 border-indigo-200 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:border-indigo-800 dark:text-indigo-400', activeTone: 'bg-indigo-700 text-white border-indigo-700' },
    { label: 'Security', href: '/security', icon: ShieldAlert, show: canViewMod('USER_MANAGEMENT', perms.canManageUsers) || perms.canApproveTransactions, tone: 'text-red-600 bg-red-50 border-red-200 hover:bg-red-100 dark:bg-red-950/50 dark:border-red-800 dark:text-red-400', activeTone: 'bg-red-600 text-white border-red-600' },
    { label: 'Offline Sync & FY', href: '/sync', icon: RefreshCw, show: true, tone: 'text-sky-700 bg-sky-50 border-sky-200 hover:bg-sky-100 dark:bg-sky-950/50 dark:border-sky-800 dark:text-sky-300', activeTone: 'bg-sky-600 text-white border-sky-600' },
    { label: 'Backup & USB', href: '/backup-restore', icon: HardDriveDownload, show: canViewMod('COMPANY_MANAGEMENT', perms.canManageSettings), tone: 'text-amber-700 bg-amber-50 border-amber-200 hover:bg-amber-100 dark:bg-amber-950/50 dark:border-amber-800 dark:text-amber-300', activeTone: 'bg-amber-600 text-white border-amber-600' },
    { label: 'Settings', href: '/settings', icon: Settings, show: canViewMod('SYSTEM_SETTINGS', perms.canManageSettings), tone: 'text-slate-700 bg-slate-100 border-slate-300 hover:bg-slate-200 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300', activeTone: 'bg-slate-800 text-white border-slate-800' },
  ].filter((t) => t.show);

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
      className="min-h-screen flex flex-col bg-[#e8ecf1] dark:bg-[#0b1120] text-slate-900 dark:text-slate-100"
      onClick={() => {
        if (openMenu) setOpenMenu(null);
        if (showAlerts) setShowAlerts(false);
      }}
    >
      {/* Top Application Menu Bar (Pastel-inspired clean menu + modern 263 badge) */}
      <header className="sticky top-0 z-40 no-print shadow-sm">
        <div className="bg-[#0f172a] text-slate-100 px-3 lg:px-4 h-11 flex items-center justify-between gap-2 border-b border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="lg:hidden p-1.5 rounded text-slate-300 hover:bg-slate-800 shrink-0"
              aria-label="Toggle menu"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>

            <Link href="/" className="flex items-center gap-2 shrink-0">
              <div className="h-7 w-7 rounded-md bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center font-bold text-white text-[11px]">
                263
              </div>
              <span className="font-bold text-xs sm:text-sm tracking-tight text-white">
                263smartbooks
              </span>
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
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded transition-colors font-medium ${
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

            <span className="hidden 2xl:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[11px] whitespace-nowrap">
              <EyeOff className="h-3 w-3 text-blue-400" />
              Query-Only Privacy
            </span>

            {session.companies.length > 1 ? (
              <select
                value={session.company.id}
                onChange={(e) => void handleSwitchCompany(e.target.value)}
                title="Switch Company / Financial Year Database"
                className="bg-slate-800 text-[11px] text-white rounded px-2 py-1 border border-slate-700 max-w-[140px] xl:max-w-[180px]"
              >
                {session.companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.databaseName || c.name}
                    {c.isCurrentFiscalYear ? ' (CURRENT FY)' : c.fiscalYear ? ` (${c.fiscalYear})` : ''}
                  </option>
                ))}
              </select>
            ) : (
              <Link
                href="/sync"
                className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-[11px] text-slate-200 hover:border-blue-500 truncate max-w-[135px] xl:max-w-[175px]"
                title={session.company.databaseName || session.company.tradingName || session.company.name}
              >
                <CalendarDays className="h-3 w-3 text-sky-400 shrink-0" />
                <span className="truncate font-semibold">
                  {session.company.databaseName || session.company.tradingName || session.company.name}
                </span>
              </Link>
            )}

            <span className="hidden xl:inline text-[11px] text-slate-300 font-medium truncate max-w-[150px]">
              {session.user.name}
              <span className="hidden 2xl:inline"> ({ROLE_LABELS[session.role as UserRole] ?? session.role})</span>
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
                <div className="absolute right-0 top-full mt-1.5 w-80 sm:w-96 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border border-slate-200 dark:border-slate-700 shadow-2xl z-50 overflow-hidden">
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
              className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
            >
              <KeyRound className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={toggleDarkMode}
              title={darkMode ? 'Light Mode' : 'Dark Mode'}
              className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            <PwaInstallControl variant="header" />

            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Log Out / Exit System"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-600/90 hover:bg-rose-600 text-white text-[11px] font-semibold transition-colors shadow-xs"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Log Out / Exit</span>
            </button>
          </div>
        </div>

        {/* Clean Colorful Icon Toolbar Strip with Hover-Above Tooltips */}
        <div className="bg-[#f7f9fc] dark:bg-slate-900 border-b border-slate-300 dark:border-slate-800 px-3 lg:px-5 py-2 flex flex-wrap items-center justify-between gap-2 overflow-visible">
          <div className="flex flex-wrap items-center gap-1.5 overflow-visible">
            {toolbarIcons.map((t) => {
              const Icon = t.icon;
              const active = pathname === t.href;
              return (
                <Link
                  key={t.href}
                  href={t.href}
                  aria-label={t.label}
                  className={`group relative inline-flex items-center justify-center h-10 w-10 rounded-xl border transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                    active ? `${t.activeTone} shadow-md` : t.tone
                  }`}
                >
                  <Icon className="h-5 w-5 shrink-0" strokeWidth={2.1} />
                  <span
                    role="tooltip"
                    className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-all duration-150 translate-y-1 group-hover:translate-y-0 absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2.5 py-1 rounded-md bg-white text-slate-900 border border-slate-300 dark:bg-slate-800 dark:text-white dark:border-slate-600 text-[11px] font-bold whitespace-nowrap shadow-xl z-50"
                  >
                    {t.label}
                    <span className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-white dark:border-t-slate-800" />
                  </span>
                </Link>
              );
            })}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {actions}
            <PwaInstallControl variant="toolbar" />
            <button
              type="button"
              aria-label="Log Out / Exit System"
              onClick={() => void handleLogout()}
              className="group relative inline-flex items-center justify-center h-10 w-10 rounded-xl border text-rose-600 bg-rose-50 border-rose-200 hover:bg-rose-600 hover:text-white hover:border-rose-600 dark:bg-rose-950/50 dark:border-rose-800 dark:text-rose-400 transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md"
            >
              <LogOut className="h-5 w-5 shrink-0" strokeWidth={2.1} />
              <span
                role="tooltip"
                className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-all duration-150 translate-y-1 group-hover:translate-y-0 absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2.5 py-1 rounded-md bg-white text-slate-900 border border-slate-300 dark:bg-slate-800 dark:text-white dark:border-slate-600 text-[11px] font-bold whitespace-nowrap shadow-xl z-50"
              >
                Log Out / Exit
                <span className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-white dark:border-t-slate-800" />
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Menu Drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 top-11 z-50 bg-slate-950/50 no-print">
          <div className="w-72 h-full bg-[#0f172a] text-slate-100 p-3 overflow-y-auto space-y-3 border-r border-slate-800">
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

      {/* Clean Window Subheader + Centered Workspace Canvas */}
      <main className="flex-1 p-4 lg:p-6 max-w-[1380px] w-full mx-auto">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 no-print">
          <div>
            <h1 className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
              {title}
            </h1>
            {subtitle && (
              <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
            )}
          </div>
        </div>
        {children}
      </main>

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
