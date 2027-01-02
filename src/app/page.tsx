'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  FileText,
  Receipt,
  ShoppingCart,
  Package,
  Truck,
  BookOpen,
  UserCheck,
  BarChart3,
  FileSpreadsheet,
  Search,
  Eye,
  EyeOff,
  SlidersHorizontal,
  TrendingUp,
  TrendingDown,
  Hash,
  Calendar,
  ArrowUpRight,
  RefreshCw,
  Building2,
  ShieldCheck,
  Link2,
  Database,
  X,
  ChevronDown,
  Store,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';
import { FirstTimeGuidePointer, markGuideSeen } from '@/components/FirstTimeGuidePointer';
import type { ModuleKey } from '@/lib/permissions';

interface DashboardData {
  range: { start: string; end: string; period: string };
  selectedBranchId: string | null;
  branches: { id: string; code: string; name: string; isDefault: boolean }[];
  canViewFinancials: boolean;
  operationsPulse: {
    openShiftsCount: number;
    openShiftsSalesBase: number;
    pendingApprovalsCount: number;
    overdueInvoicesCount: number;
    overdueInvoicesBalanceBase: number;
    failedSyncCount: number;
    pendingSyncCount: number;
    unreadNotificationsCount: number;
    currentFiscalPeriod: { name: string; status: string } | null;
    latestBackupAt: string | null;
    latestBackupLabel: string | null;
  };
  salesSummary: {
    salesCount: number;
    posCount: number;
    invoiceCount: number;
    returnsCount: number;
    periodGrossSalesIncl: number;
    periodReturnsIncl: number;
    periodNetSalesIncl: number;
    periodNetSalesExcl: number;
    periodTaxTotal: number;
    posSalesBase: number;
    invoiceSalesBase: number;
    avgSaleBase: number;
    growthPct: number | null;
    todaySalesTotal: number;
    todaySalesCount: number;
    openQuotesCount: number;
  };
  paymentBreakdown: {
    key: string;
    label: string;
    amountBase: number;
    count: number;
    pct: number;
  }[];
  recentSales: {
    id: string;
    number: string;
    date: string;
    party: string;
    channel: '263 POS' | '263 Accounts';
    type: string;
    method: string;
    amountBase: number;
    status: string;
  }[];
  kpis: {
    totalSales: number;
    salesCount: number;
    posCount: number;
    invoiceCount: number;
    grossMarginPct: number;
    totalPurchases: number;
    grossProfit: number;
    netProfit: number;
    totalExpenses: number;
    outstandingReceivables: number;
    outstandingPayables: number;
    inventoryValuation: number;
    lowStockCount: number;
    customersCount: number;
    suppliersCount: number;
    cashAndBankBalance: number;
  };
  lowStockAlerts: {
    productId: string;
    code: string;
    name: string;
    onHand: number;
    minStockLevel: number;
    suggestedReorderQty: number;
  }[];
  topSellingItems: {
    code: string;
    name: string;
    qty: number;
    revenue: number;
  }[];
  monthlySeries: {
    month: string;
    monthIndex: number;
    revenue: number;
    expenses: number;
    salesCount: number;
  }[];
  bankAccounts: {
    id: string;
    bankName: string;
    accountName: string;
    currencyCode: string;
    currentBalance: number;
  }[];
  recentTransactions: {
    id: string;
    entryNumber: string;
    entryDate: string;
    reference: string | null;
    description: string;
    sourceType: string;
    totalDebitBase: number;
  }[];
}

interface SearchHit {
  id: string;
  kind: string;
  title: string;
  subtitle: string;
  badge: string;
  amountBase?: number;
  href: string;
}

const PERIOD_OPTIONS: { id: 'today' | 'week' | 'month' | 'quarter' | 'year' | 'custom'; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This Week' },
  { id: 'month', label: 'This Month' },
  { id: 'quarter', label: 'This Quarter' },
  { id: 'year', label: 'Year' },
  { id: 'custom', label: 'Custom' },
];

export default function WorkspacePage() {
  const { session, notify } = useApp();
  const [period, setPeriod] = useState<'today' | 'week' | 'month' | 'quarter' | 'year' | 'custom'>('month');
  const [branchId, setBranchId] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');

  // Query-only & decluttered dropdown UI controls
  const [maskAmounts, setMaskAmounts] = useState(false);
  const [showDetailedPanel, setShowDetailedPanel] = useState(false);
  const [showSystemStatus, setShowSystemStatus] = useState(false);
  const [showMoreModules, setShowMoreModules] = useState(false);
  const [showQueryCard, setShowQueryCard] = useState(false);
  const [showSalesProfit, setShowSalesProfit] = useState(true);
  const [showBalances, setShowBalances] = useState(true);
  const [showStockAlerts, setShowStockAlerts] = useState(true);
  const [showTransactions, setShowTransactions] = useState(false);

  const [data, setData] = useState<DashboardData | null>(null);
  const [querying, setQuerying] = useState(false);
  const [dbHealthy, setDbHealthy] = useState<{ ok: boolean; latencyMs?: number } | null>(null);

  // Global search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const fetchDashboard = useCallback(
    async (
      targetPeriod: typeof period,
      targetBranchId: string,
      customFrom?: string,
      customTo?: string,
      revealDetails = false
    ) => {
      setQuerying(true);
      try {
        const tzOffset = -new Date().getTimezoneOffset();
        const qs = new URLSearchParams({
          period: targetPeriod,
          tzOffset: String(tzOffset),
        });
        if (targetBranchId) qs.set('branchId', targetBranchId);
        if (targetPeriod === 'custom' && customFrom && customTo) {
          qs.set('from', customFrom);
          qs.set('to', customTo);
        }
        const res = await fetch(`/api/dashboard?${qs.toString()}`, { cache: 'no-store' });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          if (revealDetails) notify(err.error ?? 'Failed to load dashboard metrics', 'error');
          return;
        }
        setData(await res.json());
        if (revealDetails) setShowDetailedPanel(true);
      } finally {
        setQuerying(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    const d = new Date();
    Promise.resolve().then(() => {
      setFromDate((prev) => prev || new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10));
      setToDate((prev) => prev || new Date(d.getFullYear(), d.getMonth() + 1, 0).toISOString().slice(0, 10));
    });
  }, []);

  useEffect(() => {
    if (!session) return;
    let active = true;
    Promise.resolve().then(() => {
      if (active) {
        void fetchDashboard('month', '');
        fetch('/api/health', { cache: 'no-store' })
          .then((r) => r.json())
          .then((h) => {
            if (active) setDbHealthy({ ok: Boolean(h.ok), latencyMs: h.latencyMs });
          })
          .catch(() => {
            if (active) setDbHealthy({ ok: false });
          });
      }
    });
    return () => {
      active = false;
    };
  }, [session, fetchDashboard]);

  // '/' keyboard shortcut focuses Global Command Search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if (e.key === '/' && !inInput) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Debounced live search query
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      Promise.resolve().then(() => {
        setSearchResults([]);
        setSearching(false);
      });
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      setSearching(true);
      fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : { results: [] }))
        .then((payload) => {
          if (!active) return;
          setSearchResults(payload.results ?? []);
          setSearchOpen(true);
        })
        .catch(() => {
          if (active) setSearchResults([]);
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 220);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [searchQuery]);

  const handlePeriodSelect = (next: typeof period) => {
    setPeriod(next);
    if (next !== 'custom') {
      void fetchDashboard(next, branchId);
    }
  };

  const handleBranchChange = (nextBranch: string) => {
    setBranchId(nextBranch);
    void fetchDashboard(period, nextBranch, fromDate, toDate, showDetailedPanel);
  };

  const runDetailedQuery = (e: React.FormEvent) => {
    e.preventDefault();
    void fetchDashboard(period, branchId, fromDate, toDate, true);
  };

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';
  const perms = session?.permissions;
  const matrix = session?.moduleMatrix;
  const isAdminOwner = session?.role === 'SYSTEM_ADMIN' || session?.role === 'BUSINESS_OWNER';
  const canViewMod = (mod: ModuleKey, fallback = true) => {
    if (!session) return false;
    if (isAdminOwner) return true;
    return matrix ? Boolean(matrix[mod]?.VIEW) : fallback;
  };
  const canViewFin = Boolean(
    isAdminOwner || perms?.canViewFinancialReports || canViewMod('FINANCIAL_REPORTS', false)
  );
  const masked = (formatted: string) => (maskAmounts ? '••••••' : formatted);

  const blueTileCls = 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400';

  const quickActions = [
    {
      label: 'Sale',
      desc: 'Quick Sale, 263 POS & 263 Accounts',
      href: '/pos',
      icon: ShoppingCart,
      badgeCls: blueTileCls,
      primary: true,
      show:
        (Boolean(perms?.canAccessPos) && canViewMod('POS', Boolean(perms?.canAccessPos))) ||
        canViewMod('TAX_INVOICES') ||
        canViewMod('QUOTATIONS'),
    },
    {
      label: 'Stock',
      desc: 'Items, Prices & Transfers',
      href: '/inventory',
      icon: Package,
      badgeCls: blueTileCls,
      primary: true,
      show: canViewMod('INVENTORY'),
    },
    {
      label: 'Bookkeeping',
      desc: 'Invoices, Ledger, Banking & Reports',
      href: '/bookkeeping',
      icon: BookOpen,
      badgeCls: blueTileCls,
      primary: true,
      show:
        isAdminOwner ||
        Boolean(perms?.canViewFinancialReports) ||
        Boolean(perms?.canAccessPayroll) ||
        canViewMod('GENERAL_LEDGER', false) ||
        canViewMod('JOURNALS', false) ||
        canViewMod('CUSTOMER_ACCOUNTS', false) ||
        canViewMod('PURCHASES', false) ||
        canViewMod('BANKING', false),
    },
    {
      label: 'Shop',
      desc: 'Settings, Team, Printers & Plans',
      href: '/shop',
      icon: Store,
      badgeCls: blueTileCls,
      primary: true,
      show: true,
    },
    {
      label: '263 Accounts',
      desc: 'Color-coded Quotes, Invoices & Credit Notes',
      href: '/sales',
      icon: FileText,
      badgeCls: blueTileCls,
      primary: false,
      show: canViewMod('TAX_INVOICES') || canViewMod('QUOTATIONS'),
    },
    {
      label: 'Customer Receipts',
      desc: 'Record & allocate payments',
      href: '/sales/receipts',
      icon: Receipt,
      badgeCls: blueTileCls,
      primary: false,
      show: canViewMod('RECEIPTS'),
    },
    {
      label: 'Customers',
      desc: 'Debtors, statements & credit limits',
      href: '/customers',
      icon: Building2,
      badgeCls: blueTileCls,
      primary: false,
      show: canViewMod('CUSTOMER_ACCOUNTS'),
    },
    {
      label: 'Purchasing & Bills',
      desc: 'POs, GRNs & Suppliers',
      href: '/purchasing',
      icon: Truck,
      badgeCls: blueTileCls,
      primary: false,
      show: canViewMod('PURCHASES'),
    },
    {
      label: 'General Ledger',
      desc: 'Accounts, Journals & Banking',
      href: '/accounting',
      icon: BookOpen,
      badgeCls: blueTileCls,
      primary: false,
      show: canViewMod('GENERAL_LEDGER') || canViewMod('JOURNALS'),
    },
    {
      label: 'Payroll & Payslips',
      desc: 'PAYE, NSSA & Monthly Runs',
      href: '/payroll',
      icon: UserCheck,
      badgeCls: blueTileCls,
      primary: false,
      show: Boolean(perms?.canAccessPayroll) || canViewMod('PAYROLL', false),
    },
    {
      label: 'Sales Reports',
      desc: 'Sales analysis & daily cash-up',
      href: '/reports/sales',
      icon: BarChart3,
      badgeCls: blueTileCls,
      primary: false,
      show: Boolean(perms?.canViewFinancialReports) || canViewMod('SALES_ANALYSIS', false),
    },
    {
      label: 'Financials',
      desc: 'Trial Balance, P&L & Balance Sheet',
      href: '/reports/financials',
      icon: FileSpreadsheet,
      badgeCls: blueTileCls,
      primary: false,
      show: Boolean(perms?.canViewFinancialReports) || canViewMod('FINANCIAL_REPORTS', false),
    },
  ].filter((a) => a.show);

  const primaryActions = quickActions.filter((a) => a.primary);
  const secondaryActions = quickActions.filter((a) => !a.primary);

  const summary = data?.salesSummary;
  const pulse = data?.operationsPulse;
  const posSharePct =
    summary && summary.periodGrossSalesIncl > 0
      ? Math.round((summary.posSalesBase / summary.periodGrossSalesIncl) * 100)
      : 0;
  const invSharePct =
    summary && summary.periodGrossSalesIncl > 0 ? Math.max(0, 100 - posSharePct) : 0;

  const syncIssueCount = (pulse?.failedSyncCount ?? 0) + (pulse?.pendingSyncCount ?? 0);

  return (
    <AppShell
      title="Home"
      actions={
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void fetchDashboard(period, branchId, fromDate, toDate, showDetailedPanel)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${querying ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setMaskAmounts((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0f172a] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors shadow-xs"
          >
            {maskAmounts ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            {maskAmounts ? 'Show Figures' : 'Mask Figures'}
          </button>
        </div>
      }
    >
      {/* Unified Filter & Quick Search Bar (Decluttered single bar) */}
      <div className="mb-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 shadow-xs space-y-2.5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          {/* Quick Period Selector */}
          <div className="flex flex-wrap items-center gap-1">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handlePeriodSelect(opt.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                  period === opt.id
                    ? 'bg-[#0f172a] text-white dark:bg-blue-600 shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {opt.label}
              </button>
            ))}

            {(data?.branches?.length ?? 0) > 1 && (
              <select
                aria-label="Filter by Branch"
                value={branchId}
                onChange={(e) => handleBranchChange(e.target.value)}
                className="ml-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <option value="">All Branches</option>
                {data?.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} — {b.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Search + Compact System Status Toggle */}
          <div className="flex items-center gap-2 w-full md:w-auto">
            <div className="relative flex-1 md:w-72">
              <div className="flex items-center bg-slate-50 dark:bg-slate-800 focus-within:bg-white dark:focus-within:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-700 focus-within:border-blue-500 px-2.5 py-1.5 transition-colors">
                <Search className="h-3.5 w-3.5 shrink-0 text-slate-400 mr-2" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onFocus={() => {
                    if (searchResults.length > 0) setSearchOpen(true);
                  }}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search invoices, customers, items..."
                  className="w-full bg-transparent text-xs outline-none placeholder:text-slate-400"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSearchResults([]);
                      setSearchOpen(false);
                    }}
                    aria-label="Clear search"
                    className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
                  >
                    <X className="h-3 w-3" />
                  </button>
                ) : (
                  <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono-num rounded bg-slate-200/70 dark:bg-slate-700 text-slate-500 dark:text-slate-300">
                    /
                  </kbd>
                )}
              </div>

              {searchOpen && searchQuery.trim().length >= 2 && (
                <div className="absolute right-0 left-0 top-full mt-1.5 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xl z-40 overflow-hidden">
                  <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between text-[11px] font-semibold text-slate-500">
                    <span>{searching ? 'Searching records...' : `${searchResults.length} matching record(s)`}</span>
                    <button
                      type="button"
                      onClick={() => setSearchOpen(false)}
                      className="text-slate-400 hover:text-slate-700"
                    >
                      Close
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {searchResults.length === 0 && !searching ? (
                      <div className="p-4 text-center text-xs text-slate-400">
                        No matching customers, documents, POS sales, or items found.
                      </div>
                    ) : (
                      searchResults.map((hit) => (
                        <Link
                          key={`${hit.kind}-${hit.id}`}
                          href={hit.href}
                          onClick={() => setSearchOpen(false)}
                          className="flex items-center justify-between gap-3 px-3.5 py-2 hover:bg-blue-50/70 dark:hover:bg-slate-800/70 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-600 dark:text-slate-300">
                                {hit.badge}
                              </span>
                              <span className="text-xs font-bold truncate">{hit.title}</span>
                            </div>
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">{hit.subtitle}</div>
                          </div>
                          {hit.amountBase !== undefined && (
                            <span className="text-xs font-mono-num font-bold shrink-0 text-slate-700 dark:text-slate-200">
                              {masked(formatMoney(hit.amountBase, baseCurr))}
                            </span>
                          )}
                        </Link>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowSystemStatus((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 shrink-0"
              title="View System Health & Backup Status"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-blue-600" />
              <span className="hidden sm:inline">Status</span>
              <ChevronDown className={`h-3 w-3 transition-transform ${showSystemStatus ? 'rotate-180' : ''}`} />
            </button>
          </div>
        </div>

        {period === 'custom' && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
            />
            <button
              type="button"
              onClick={() => void fetchDashboard('custom', branchId, fromDate, toDate, showDetailedPanel)}
              className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
            >
              Apply Dates
            </button>
          </div>
        )}

        {showSystemStatus && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2 text-[11px]">
            {pulse?.currentFiscalPeriod && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                <Calendar className="h-3 w-3 text-blue-600" />
                {pulse.currentFiscalPeriod.name} ({pulse.currentFiscalPeriod.status})
              </span>
            )}
            {dbHealthy && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 font-mono-num text-slate-700 dark:text-slate-200">
                <Database className="h-3 w-3 text-blue-600" />
                {dbHealthy.ok ? `DB Online (${dbHealthy.latencyMs ?? 0}ms)` : 'Offline / Local DB'}
              </span>
            )}
            {pulse && (
              <Link
                href="/integrations"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 text-slate-700 dark:text-slate-200"
              >
                <Link2 className="h-3 w-3 text-blue-600" />
                {syncIssueCount === 0 ? 'POS Sync OK' : `POS Sync: ${pulse.failedSyncCount} Issue`}
              </Link>
            )}
            {pulse?.latestBackupAt && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                <ShieldCheck className="h-3 w-3 text-blue-600" />
                Backup {new Date(pulse.latestBackupAt).toLocaleDateString()}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Clean Blue 4-Column Sales Summary Cards */}
      <div className="max-w-[780px] grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
        <div className="bg-gradient-to-br from-[#0f172a] via-[#172554] to-[#1d4ed8] text-white rounded-xl px-3 py-2.5 shadow-sm border border-blue-900/40 flex flex-col justify-between">
          <div className="flex items-center justify-between text-[10px] text-blue-200 font-semibold gap-1">
            <span className="truncate">Total Sales</span>
            {summary?.growthPct !== null && summary?.growthPct !== undefined && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white/15 text-blue-100 text-[9px] font-bold shrink-0">
                {summary.growthPct >= 0 ? <TrendingUp className="h-2.5 w-2.5" /> : <TrendingDown className="h-2.5 w-2.5" />}
                {summary.growthPct >= 0 ? '+' : ''}
                {summary.growthPct}%
              </span>
            )}
          </div>
          <div className="text-base sm:text-lg font-bold font-mono-num mt-1 tracking-tight">
            {summary ? masked(formatMoney(summary.periodNetSalesIncl, baseCurr)) : '—'}
          </div>
          <div className="text-[10px] text-blue-200/80 mt-1 font-mono-num">
            POS {posSharePct}% · Acc {invSharePct}%
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2.5 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">
              No. of Sales
            </span>
            <Hash className="h-3 w-3 text-blue-600 shrink-0" />
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-base sm:text-lg font-bold font-mono-num text-slate-900 dark:text-white">
              {summary ? (maskAmounts ? '••' : summary.salesCount.toLocaleString()) : '—'}
            </span>
            <span className="text-[10px] text-slate-500">sales</span>
          </div>
          <div className="text-[10px] text-slate-500 mt-1 font-mono-num">
            {summary?.posCount ?? 0} POS · {summary?.invoiceCount ?? 0} Inv
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2.5 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">
              Today
            </span>
            <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-[9px] font-bold font-mono-num shrink-0">
              {summary ? `${summary.todaySalesCount}x` : '0x'}
            </span>
          </div>
          <div className="text-base sm:text-lg font-bold font-mono-num text-slate-900 dark:text-white mt-1">
            {summary ? masked(formatMoney(summary.todaySalesTotal, baseCurr)) : '—'}
          </div>
          <div className="mt-1 flex items-center justify-between text-[10px]">
            <span className="text-slate-500 truncate">{pulse ? `${pulse.openShiftsCount} shift` : 'Live'}</span>
            <Link href="/pos" className="inline-flex items-center gap-0.5 font-bold text-blue-600 hover:underline shrink-0">
              Sale <ArrowUpRight className="h-2.5 w-2.5" />
            </Link>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2.5 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">
              Avg Sale
            </span>
            {data?.canViewFinancials && (
              <span className="text-[9px] font-bold font-mono-num text-blue-600 shrink-0">
                GP {data.kpis.grossMarginPct}%
              </span>
            )}
          </div>
          <div className="text-base sm:text-lg font-bold font-mono-num text-slate-900 dark:text-white mt-1">
            {summary ? masked(formatMoney(summary.avgSaleBase, baseCurr)) : '—'}
          </div>
          <div className="mt-1 flex items-center justify-between text-[10px]">
            <span className="text-slate-500 font-mono-num truncate">
              {summary?.openQuotesCount ?? 0} quotes
            </span>
            <Link href="/reports/sales" className="inline-flex items-center gap-0.5 font-bold text-blue-600 hover:underline shrink-0">
              Reports <ArrowUpRight className="h-2.5 w-2.5" />
            </Link>
          </div>
        </div>
      </div>

      {/* Clean Workspace: 4 Core Blue Modules + More Modules Dropdown + Collapsible Query Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div
          className={`${
            canViewFin ? 'lg:col-span-7' : 'lg:col-span-12'
          } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs`}
        >
          <div className="bg-[#0f172a] text-white px-4 py-2.5 text-xs font-bold tracking-wide flex items-center justify-between rounded-t-xl">
            <span>Workspace</span>
            {secondaryActions.length > 0 && (
              <button
                type="button"
                onClick={() => setShowMoreModules((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-blue-600 hover:bg-blue-500 text-[11px] font-semibold"
              >
                <span>{showMoreModules ? 'Less' : `More (${secondaryActions.length})`}</span>
                <ChevronDown className={`h-3 w-3 transition-transform ${showMoreModules ? 'rotate-180' : ''}`} />
              </button>
            )}
          </div>
          <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {primaryActions.map((act) => {
              const Icon = act.icon;
              const isInventoryCard = act.href === '/inventory';
              return (
                <div key={act.href} className="relative">
                  <Link
                    href={act.href}
                    onClick={() => {
                      if (isInventoryCard) markGuideSeen('home-open-stock');
                    }}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-blue-600 hover:bg-blue-50/40 dark:hover:bg-slate-800/50 transition-colors flex items-start gap-2.5"
                  >
                    <div className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${act.badgeCls}`}>
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">{act.label}</div>
                      <div className="text-[11px] text-slate-500 leading-tight mt-0.5 truncate">{act.desc}</div>
                    </div>
                  </Link>
                  {isInventoryCard && (
                    <FirstTimeGuidePointer
                      guideId="home-open-stock"
                      label="Open Stock"
                      placement="bottom"
                      align="responsive-end"
                    />
                  )}
                </div>
              );
            })}
          </div>

          {showMoreModules && secondaryActions.length > 0 && (
            <div className="px-3 pb-3 pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-2">
              {secondaryActions.map((act) => {
                const Icon = act.icon;
                return (
                  <Link
                    key={act.href}
                    href={act.href}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-600 hover:bg-blue-50/40 dark:hover:bg-slate-800/50 transition-colors flex items-center gap-2"
                  >
                    <div className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 ${act.badgeCls}`}>
                      <Icon className="h-3.5 w-3.5" />
                    </div>
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {act.label}
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {/* Collapsible Query Financial & Balance Sheet Figures Dropdown */}
        {canViewFin && (
          <form
            onSubmit={runDetailedQuery}
            className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden text-xs"
          >
          <button
            type="button"
            onClick={() => setShowQueryCard((v) => !v)}
            className="w-full bg-[#0f172a] text-white px-4 py-2.5 flex items-center justify-between text-left"
          >
            <span className="font-bold tracking-wide flex items-center gap-1.5">
              <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
              Query Figures
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-blue-200 font-semibold">
              {showQueryCard ? 'Hide' : 'Open'}
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showQueryCard ? 'rotate-180' : ''}`} />
            </span>
          </button>

          {showQueryCard && (
          <div className="p-4 space-y-2.5">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showSalesProfit}
                onChange={(e) => setShowSalesProfit(e.target.checked)}
              />
              <span>Profit &amp; Expenses ({baseCurr})</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showBalances}
                onChange={(e) => setShowBalances(e.target.checked)}
              />
              <span>Balances &amp; Stock</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showTransactions}
                onChange={(e) => setShowTransactions(e.target.checked)}
              />
              <span>Ledger Journals</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showStockAlerts}
                onChange={(e) => setShowStockAlerts(e.target.checked)}
              />
              <span>Bank Accounts</span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              {showDetailedPanel && (
                <button
                  type="button"
                  onClick={() => setShowDetailedPanel(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Hide
                </button>
              )}
              <button
                type="submit"
                disabled={querying}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-60 shadow-xs"
              >
                <Search className="h-3.5 w-3.5" />
                {querying ? 'Loading...' : 'OK — Query'}
              </button>
            </div>
          </div>
          )}
          </form>
        )}
      </div>

      {/* Detailed Financial & Balance Query Results (On Demand) */}
      {data && showDetailedPanel && data.canViewFinancials && (
        <div className="mt-6 space-y-5">
          {showSalesProfit && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <StatBox label="Net Sales (Excl. VAT)" value={masked(formatMoney(data.kpis.totalSales, baseCurr))} />
              <StatBox
                label="Gross Profit"
                value={masked(formatMoney(data.kpis.grossProfit, baseCurr))}
                sub={`Margin: ${data.kpis.grossMarginPct}% • Purchases: ${masked(formatMoney(data.kpis.totalPurchases, baseCurr))}`}
              />
              <StatBox label="Total Expenses" value={masked(formatMoney(data.kpis.totalExpenses, baseCurr))} />
              <StatBox label="Net Profit" value={masked(formatMoney(data.kpis.netProfit, baseCurr))} />
            </div>
          )}

          {showBalances && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              <StatBox label="Cash, Bank & Mobile Money" value={masked(formatMoney(data.kpis.cashAndBankBalance, baseCurr))} />
              <StatBox label="Customer Balances (AR)" value={masked(formatMoney(data.kpis.outstandingReceivables, baseCurr))} />
              <StatBox label="Supplier Balances (AP)" value={masked(formatMoney(data.kpis.outstandingPayables, baseCurr))} />
              <StatBox label="Inventory Valuation" value={masked(formatMoney(data.kpis.inventoryValuation, baseCurr))} />
              <StatBox
                label="Trading Contacts"
                value={`${data.kpis.customersCount} / ${data.kpis.suppliersCount}`}
                sub="Customers / Suppliers"
              />
            </div>
          )}

          {showStockAlerts && data.bankAccounts.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 text-xs shadow-xs">
              <h3 className="font-bold mb-2">Cash &amp; Bank Accounts</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {data.bankAccounts.map((b) => (
                  <div key={b.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/30">
                    <div className="font-bold">{b.bankName}</div>
                    <div className="text-[11px] text-slate-500">{b.accountName}</div>
                    <div className="text-base font-bold font-mono-num mt-1">
                      {masked(formatMoney(b.currentBalance, b.currencyCode))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {showTransactions && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 text-xs shadow-xs">
              <h3 className="font-bold mb-2">Recent General Ledger Transactions</h3>
              <div className="overflow-x-auto">
              <table className="w-full min-w-[460px]">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <tr>
                    <th className="py-1.5">Date</th>
                    <th className="py-1.5">Entry #</th>
                    <th className="py-1.5">Description</th>
                    <th className="py-1.5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentTransactions.map((tx) => (
                    <tr key={tx.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                      <td className="py-1.5 font-mono-num text-slate-500">
                        {new Date(tx.entryDate).toISOString().slice(0, 10)}
                      </td>
                      <td className="py-1.5 font-mono-num font-bold">{tx.entryNumber}</td>
                      <td className="py-1.5">{tx.description}</td>
                      <td className="py-1.5 text-right font-mono-num font-bold">
                        {masked(formatMoney(tx.totalDebitBase, baseCurr))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}

function StatBox({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-xl font-bold font-mono-num mt-1">{value}</div>
      {sub && <div className="text-[11px] text-slate-400 mt-0.5 font-mono-num">{sub}</div>}
    </div>
  );
}
