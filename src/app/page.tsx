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
  CreditCard,
  AlertTriangle,
  ArrowUpRight,
  RefreshCw,
  Building2,
  Activity,
  CheckCircle2,
  Clock,
  ShieldCheck,
  Link2,
  Database,
  X,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';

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
  const [currentMonthIdx, setCurrentMonthIdx] = useState<number>(12);

  // Query-only privacy controls
  const [maskAmounts, setMaskAmounts] = useState(false);
  const [showDetailedPanel, setShowDetailedPanel] = useState(false);
  const [showSalesProfit, setShowSalesProfit] = useState(true);
  const [showBalances, setShowBalances] = useState(true);
  const [showStockAlerts, setShowStockAlerts] = useState(true);
  const [showTransactions, setShowTransactions] = useState(false);

  const [data, setData] = useState<DashboardData | null>(null);
  const [querying, setQuerying] = useState(false);
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);
  const [channelFilter, setChannelFilter] = useState<'ALL' | '263 POS' | '263 Accounts'>('ALL');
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
      setCurrentMonthIdx(d.getMonth() + 1);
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
  const masked = (formatted: string) => (maskAmounts ? '••••••' : formatted);

  const quickActions = [
    {
      label: '263 POS',
      desc: 'Everyday Till — Quotes, Sales & Returns',
      href: '/pos',
      icon: ShoppingCart,
      badgeCls: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400',
      show: Boolean(perms?.canAccessPos),
    },
    {
      label: '263 Accounts',
      desc: 'Quotes, Tax Invoices & Credit Notes',
      href: '/sales',
      icon: FileText,
      badgeCls: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400',
      show: true,
    },
    {
      label: 'Customer Receipts',
      desc: 'Record & allocate payments',
      href: '/sales/receipts',
      icon: Receipt,
      badgeCls: 'bg-teal-50 text-teal-600 dark:bg-teal-950/60 dark:text-teal-400',
      show: true,
    },
    {
      label: 'Inventory',
      desc: 'Stock levels, FIFO/WAC & transfers',
      href: '/inventory',
      icon: Package,
      badgeCls: 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400',
      show: true,
    },
    {
      label: 'Purchasing & Bills',
      desc: 'POs, GRNs & Suppliers',
      href: '/purchasing',
      icon: Truck,
      badgeCls: 'bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400',
      show: true,
    },
    {
      label: 'General Ledger',
      desc: 'Accounts, Journals & Banking',
      href: '/accounting',
      icon: BookOpen,
      badgeCls: 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400',
      show: true,
    },
    {
      label: 'Payroll & Payslips',
      desc: 'PAYE, NSSA & Monthly Runs',
      href: '/payroll',
      icon: UserCheck,
      badgeCls: 'bg-fuchsia-50 text-fuchsia-600 dark:bg-fuchsia-950/60 dark:text-fuchsia-400',
      show: Boolean(perms?.canAccessPayroll),
    },
    {
      label: 'Sales Reports',
      desc: 'Sales analysis & daily cash-up',
      href: '/reports/sales',
      icon: BarChart3,
      badgeCls: 'bg-purple-50 text-purple-600 dark:bg-purple-950/60 dark:text-purple-400',
      show: Boolean(perms?.canViewFinancialReports),
    },
    {
      label: 'Financials',
      desc: 'Trial Balance, P&L & Balance Sheet',
      href: '/reports/financials',
      icon: FileSpreadsheet,
      badgeCls: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
      show: Boolean(perms?.canViewFinancialReports),
    },
  ].filter((a) => a.show);

  const summary = data?.salesSummary;
  const pulse = data?.operationsPulse;
  const posSharePct =
    summary && summary.periodGrossSalesIncl > 0
      ? Math.round((summary.posSalesBase / summary.periodGrossSalesIncl) * 100)
      : 0;
  const invSharePct =
    summary && summary.periodGrossSalesIncl > 0 ? Math.max(0, 100 - posSharePct) : 0;

  const maxMonthlyVal = Math.max(
    1,
    ...(data?.monthlySeries ?? []).map((m) => Math.max(Math.abs(m.revenue), Math.abs(m.expenses)))
  );
  const activeMonthRow =
    hoveredMonth !== null
      ? data?.monthlySeries.find((m) => m.monthIndex === hoveredMonth) ?? null
      : data?.monthlySeries.find((m) => m.monthIndex === currentMonthIdx) ?? null;

  const filteredRecentSales = (data?.recentSales ?? []).filter((s) =>
    channelFilter === 'ALL' ? true : s.channel === channelFilter
  );

  const syncIssueCount = (pulse?.failedSyncCount ?? 0) + (pulse?.pendingSyncCount ?? 0);

  return (
    <AppShell
      title="Executive Business Dashboard"
      subtitle="Live sales performance, transaction counts, channel mix, and double-entry accounting command center"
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
      {/* Executive Command Header Strip + Global Quick Search */}
      <div className="mb-4 rounded-2xl bg-gradient-to-r from-[#0f172a] via-[#13203d] to-[#172554] text-white p-4 sm:p-5 shadow-md border border-slate-800/80">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-[11px] font-semibold text-blue-100">
                <Building2 className="h-3 w-3 text-sky-300" />
                {session?.company.tradingName || session?.company.name}
              </span>
              {pulse?.currentFiscalPeriod && (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                    pulse.currentFiscalPeriod.status === 'OPEN'
                      ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-200'
                      : 'bg-amber-500/15 border-amber-400/30 text-amber-200'
                  }`}
                >
                  <Calendar className="h-3 w-3" />
                  {pulse.currentFiscalPeriod.name} • {pulse.currentFiscalPeriod.status}
                </span>
              )}
              {dbHealthy && (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono-num border ${
                    dbHealthy.ok
                      ? 'bg-sky-500/15 border-sky-400/30 text-sky-200'
                      : 'bg-rose-500/20 border-rose-400/40 text-rose-200'
                  }`}
                >
                  <Database className="h-3 w-3" />
                  {dbHealthy.ok ? `DB Online (${dbHealthy.latencyMs ?? 0}ms)` : 'DB Degraded'}
                </span>
              )}
              {pulse?.latestBackupAt && (
                <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/10 border border-white/10 text-[11px] text-slate-300">
                  <ShieldCheck className="h-3 w-3 text-emerald-300" />
                  Backup {new Date(pulse.latestBackupAt).toLocaleDateString()}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-300">
              Welcome back, <span className="font-semibold text-white">{session?.user.name}</span>.
              Monitor real-time till sales, accounts invoicing, stock alerts, and cash position from one command deck.
            </p>
          </div>

          {/* Global Command Search */}
          <div className="relative w-full lg:w-[390px] shrink-0">
            <div className="flex items-center bg-white/10 hover:bg-white/15 focus-within:bg-white focus-within:text-slate-900 rounded-xl border border-white/20 px-3 py-2 transition-colors">
              <Search className="h-4 w-4 shrink-0 opacity-70 mr-2" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onFocus={() => {
                  if (searchResults.length > 0) setSearchOpen(true);
                }}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search invoices, receipts, customers, items..."
                className="w-full bg-transparent text-xs outline-none placeholder:text-slate-300 focus:placeholder:text-slate-400"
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
                  className="p-0.5 rounded hover:bg-slate-200/30"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono-num rounded bg-white/15 border border-white/20 text-slate-200">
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
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-blue-50/70 dark:hover:bg-slate-800/70 transition-colors"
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
        </div>
      </div>

      {/* Period & Branch Filter Bar */}
      <div className="mb-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 dark:text-slate-300 mr-1">
            <Calendar className="h-3.5 w-3.5 text-blue-600" /> Period:
          </span>
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => handlePeriodSelect(opt.id)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                period === opt.id
                  ? 'bg-[#0f172a] text-white dark:bg-blue-600 shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {(data?.branches?.length ?? 0) > 0 && (
            <select
              aria-label="Filter by Branch"
              value={branchId}
              onChange={(e) => handleBranchChange(e.target.value)}
              className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              <option value="">All Branches (Consolidated)</option>
              {data?.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} — {b.name}
                </option>
              ))}
            </select>
          )}

          {period === 'custom' ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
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
                Apply
              </button>
            </div>
          ) : (
            <div className="text-[11px] text-slate-500 font-mono-num">
              {data
                ? `${new Date(data.range.start).toLocaleDateString()} – ${new Date(data.range.end).toLocaleDateString()} • ${baseCurr}`
                : `Loading ${baseCurr} figures...`}
            </div>
          )}
        </div>
      </div>

      {/* Top Executive Sales & No. of Sales Hero Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        {/* Card 1: Total Sales (Period) */}
        <div className="bg-gradient-to-br from-[#0f172a] via-[#172554] to-[#1e3a8a] text-white rounded-2xl p-5 shadow-md border border-blue-900/40 relative overflow-hidden">
          <div className="absolute -right-6 -top-6 h-24 w-24 rounded-full bg-sky-400/10 blur-xl pointer-events-none" />
          <div className="flex items-center justify-between text-xs text-blue-200 font-medium">
            <span>Total Sales ({PERIOD_OPTIONS.find((p) => p.id === period)?.label})</span>
            {summary?.growthPct !== null && summary?.growthPct !== undefined && (
              <span
                className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  summary.growthPct >= 0
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                    : 'bg-rose-500/20 text-rose-300 border border-rose-400/30'
                }`}
              >
                {summary.growthPct >= 0 ? (
                  <TrendingUp className="h-3 w-3" />
                ) : (
                  <TrendingDown className="h-3 w-3" />
                )}
                {summary.growthPct >= 0 ? '+' : ''}
                {summary.growthPct}%
              </span>
            )}
          </div>
          <div className="text-2xl sm:text-3xl font-bold font-mono-num mt-2 tracking-tight">
            {summary ? masked(formatMoney(summary.periodNetSalesIncl, baseCurr)) : '—'}
          </div>
          <div className="text-[11px] text-blue-200/80 font-mono-num mt-0.5">
            Excl. VAT {summary ? masked(formatMoney(summary.periodNetSalesExcl, baseCurr)) : '—'} • VAT{' '}
            {summary ? masked(formatMoney(summary.periodTaxTotal, baseCurr)) : '—'}
          </div>
          <div className="mt-3 space-y-1.5">
            <div className="flex justify-between text-[11px] text-blue-200 font-mono-num">
              <span>263 POS ({posSharePct}%): {summary ? masked(formatMoney(summary.posSalesBase, baseCurr)) : '—'}</span>
              <span>Accounts: {summary ? masked(formatMoney(summary.invoiceSalesBase, baseCurr)) : '—'}</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden flex">
              <div className="bg-emerald-400 h-full transition-all duration-300" style={{ width: `${posSharePct}%` }} />
              <div className="bg-sky-300 h-full transition-all duration-300" style={{ width: `${invSharePct}%` }} />
            </div>
          </div>
        </div>

        {/* Card 2: No. of Sales */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs flex flex-col justify-between relative overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-emerald-500 to-teal-400" />
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              No. of Sales ({PERIOD_OPTIONS.find((p) => p.id === period)?.label})
            </span>
            <div className="h-8 w-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <Hash className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2.5">
            <span className="text-3xl font-bold font-mono-num text-slate-900 dark:text-white">
              {summary ? (maskAmounts ? '••' : summary.salesCount.toLocaleString()) : '—'}
            </span>
            <span className="text-xs text-slate-500 font-medium">completed sales</span>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-1 text-[11px] font-mono-num">
            <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold">
              {summary?.posCount ?? 0} POS Till
            </span>
            <span className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-semibold">
              {summary?.invoiceCount ?? 0} Tax Invoices
            </span>
            {(summary?.returnsCount ?? 0) > 0 && (
              <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/40 text-rose-600 font-semibold">
                {summary?.returnsCount} Ret
              </span>
            )}
          </div>
        </div>

        {/* Card 3: Today's Live Sales & Count */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs flex flex-col justify-between relative overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-blue-600 to-sky-400" />
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              Today&apos;s Live Sales
            </span>
            <span className="px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-[10px] font-bold font-mono-num">
              {summary ? `${summary.todaySalesCount} sale${summary.todaySalesCount === 1 ? '' : 's'} today` : 'Today'}
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-bold font-mono-num text-slate-900 dark:text-white mt-2">
            {summary ? masked(formatMoney(summary.todaySalesTotal, baseCurr)) : '—'}
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px]">
            <span className="text-slate-500">
              {pulse ? `${pulse.openShiftsCount} open till shift(s)` : 'Live till & invoice total'}
            </span>
            <Link
              href="/pos"
              className="inline-flex items-center gap-0.5 font-bold text-emerald-600 hover:underline"
            >
              Open 263 POS <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
        </div>

        {/* Card 4: Avg Sale Value & Open Quotes */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs flex flex-col justify-between relative overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-indigo-600 to-violet-500" />
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Average Sale Value
            </span>
            {data?.canViewFinancials && (
              <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] font-bold font-mono-num">
                GP {data.kpis.grossMarginPct}%
              </span>
            )}
          </div>
          <div className="text-2xl sm:text-3xl font-bold font-mono-num text-slate-900 dark:text-white mt-2">
            {summary ? masked(formatMoney(summary.avgSaleBase, baseCurr)) : '—'}
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px]">
            <span className="text-slate-500 font-mono-num">
              {summary?.openQuotesCount ?? 0} open quotation(s)
            </span>
            <Link
              href="/reports/sales"
              className="inline-flex items-center gap-0.5 font-bold text-blue-600 hover:underline"
            >
              Sales Reports <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
        </div>
      </div>

      {/* Live Operational Pulse Strip */}
      {pulse && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
          <Link
            href="/pos"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500/60 rounded-xl px-4 py-3 flex items-center justify-between gap-2 shadow-xs transition-colors"
          >
            <div>
              <div className="text-[11px] font-semibold text-slate-500">Active POS Shifts</div>
              <div className="text-sm font-bold font-mono-num mt-0.5 text-slate-900 dark:text-white">
                {pulse.openShiftsCount} Open{' '}
                {pulse.openShiftsCount > 0 && (
                  <span className="text-xs font-normal text-slate-500">
                    • {masked(formatMoney(pulse.openShiftsSalesBase, baseCurr))}
                  </span>
                )}
              </div>
            </div>
            <Activity className={`h-4 w-4 ${pulse.openShiftsCount > 0 ? 'text-emerald-600' : 'text-slate-400'}`} />
          </Link>

          <Link
            href="/sales"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-amber-500/60 rounded-xl px-4 py-3 flex items-center justify-between gap-2 shadow-xs transition-colors"
          >
            <div>
              <div className="text-[11px] font-semibold text-slate-500">Overdue Customer Invoices</div>
              <div className="text-sm font-bold font-mono-num mt-0.5 text-slate-900 dark:text-white">
                {pulse.overdueInvoicesCount} Invoice(s){' '}
                {pulse.overdueInvoicesBalanceBase > 0 && (
                  <span className="text-xs font-semibold text-amber-600">
                    • {masked(formatMoney(pulse.overdueInvoicesBalanceBase, baseCurr))}
                  </span>
                )}
              </div>
            </div>
            <Clock className={`h-4 w-4 ${pulse.overdueInvoicesCount > 0 ? 'text-amber-500' : 'text-slate-400'}`} />
          </Link>

          <Link
            href="/security"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-500/60 rounded-xl px-4 py-3 flex items-center justify-between gap-2 shadow-xs transition-colors"
          >
            <div>
              <div className="text-[11px] font-semibold text-slate-500">Pending Approvals</div>
              <div className="text-sm font-bold font-mono-num mt-0.5 text-slate-900 dark:text-white">
                {pulse.pendingApprovalsCount} Awaiting Review
              </div>
            </div>
            <ShieldCheck
              className={`h-4 w-4 ${pulse.pendingApprovalsCount > 0 ? 'text-blue-600' : 'text-emerald-600'}`}
            />
          </Link>

          <Link
            href="/integrations"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/60 rounded-xl px-4 py-3 flex items-center justify-between gap-2 shadow-xs transition-colors"
          >
            <div>
              <div className="text-[11px] font-semibold text-slate-500">POS ↔ Accounts Bridge</div>
              <div className="text-sm font-bold font-mono-num mt-0.5 flex items-center gap-1.5">
                {syncIssueCount === 0 ? (
                  <span className="text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Fully Synced
                  </span>
                ) : (
                  <span className="text-rose-600">
                    {pulse.failedSyncCount} Failed • {pulse.pendingSyncCount} Pending
                  </span>
                )}
              </div>
            </div>
            <Link2 className={`h-4 w-4 ${syncIssueCount === 0 ? 'text-emerald-600' : 'text-rose-500'}`} />
          </Link>
        </div>
      )}

      {/* Visual Charts Row: Monthly Revenue vs Expenses + Payment Channels & Top Products */}
      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 mb-6">
          {/* 12-Month Sales & Expenses Performance Chart */}
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Monthly Sales Revenue, Volume &amp; Expenses
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {activeMonthRow
                    ? `${activeMonthRow.month}: Sales ${masked(formatMoney(activeMonthRow.revenue, baseCurr))} (${activeMonthRow.salesCount} sales) • Expenses ${masked(formatMoney(activeMonthRow.expenses, baseCurr))}`
                    : 'Hover any month bar to inspect sales revenue, number of sales, and expenses'}
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-blue-600" /> Sales
                </span>
                {data.canViewFinancials && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-rose-400" /> Expenses
                  </span>
                )}
              </div>
            </div>

            <div className="relative h-56 flex items-end gap-1.5 sm:gap-2 pt-5 border-b border-slate-200 dark:border-slate-800 pb-2">
              {/* Subtle horizontal reference gridlines */}
              <div className="pointer-events-none absolute inset-x-0 top-6 bottom-8 flex flex-col justify-between">
                <div className="border-t border-dashed border-slate-200/80 dark:border-slate-800/80" />
                <div className="border-t border-dashed border-slate-200/80 dark:border-slate-800/80" />
                <div className="border-t border-dashed border-slate-200/80 dark:border-slate-800/80" />
              </div>

              {data.monthlySeries.map((m) => {
                const revH = Math.max(4, Math.round((Math.max(0, m.revenue) / maxMonthlyVal) * 100));
                const expH = Math.max(3, Math.round((Math.max(0, m.expenses) / maxMonthlyVal) * 100));
                const hasActivity = m.revenue > 0 || m.expenses > 0;
                const isSelected = activeMonthRow?.monthIndex === m.monthIndex;
                return (
                  <div
                    key={m.month}
                    onMouseEnter={() => setHoveredMonth(m.monthIndex)}
                    onMouseLeave={() => setHoveredMonth(null)}
                    className={`relative z-10 flex-1 flex flex-col items-center h-full justify-end group cursor-pointer rounded-lg px-0.5 transition-colors ${
                      isSelected ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''
                    }`}
                  >
                    <div
                      className={`text-[9px] font-mono-num font-bold mb-1 transition-opacity ${
                        m.salesCount > 0 && isSelected
                          ? 'opacity-100 text-blue-600 dark:text-blue-400'
                          : 'opacity-0 group-hover:opacity-100 text-slate-500'
                      }`}
                    >
                      {m.salesCount > 0 ? `${m.salesCount}#` : ''}
                    </div>
                    <div className="w-full flex items-end justify-center gap-1 h-[155px]">
                      <div
                        style={{ height: `${hasActivity ? revH : 4}%` }}
                        className={`w-3 sm:w-3.5 rounded-t-md transition-all ${
                          m.revenue > 0
                            ? 'bg-gradient-to-t from-blue-700 to-sky-400 group-hover:from-blue-600 group-hover:to-indigo-400 shadow-xs'
                            : 'bg-slate-100 dark:bg-slate-800'
                        }`}
                      />
                      {data.canViewFinancials && (
                        <div
                          style={{ height: `${m.expenses > 0 ? expH : 3}%` }}
                          className={`w-2.5 sm:w-3 rounded-t-md transition-all ${
                            m.expenses > 0
                              ? 'bg-rose-400/90 group-hover:bg-rose-500'
                              : 'bg-slate-100 dark:bg-slate-800'
                          }`}
                        />
                      )}
                    </div>
                    <div
                      className={`text-[10px] font-semibold mt-1.5 ${
                        isSelected ? 'text-blue-700 dark:text-blue-300 font-bold' : 'text-slate-500'
                      }`}
                    >
                      {m.month}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Payment Channel Breakdown + Top Selling Items */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-center justify-between mb-2.5">
                <h2 className="text-sm font-bold flex items-center gap-1.5">
                  <CreditCard className="h-4 w-4 text-blue-600" /> Sales by Payment Method
                </h2>
                <span className="text-[11px] text-slate-400 font-mono-num">
                  {data.paymentBreakdown.length} channel(s)
                </span>
              </div>
              {data.paymentBreakdown.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">No receipts recorded in this period.</p>
              ) : (
                <div className="space-y-2.5 text-xs">
                  {data.paymentBreakdown.map((pb) => {
                    const barColor =
                      pb.key === 'CASH'
                        ? 'bg-emerald-500'
                        : pb.key === 'MOBILE_MONEY'
                          ? 'bg-amber-500'
                          : pb.key === 'CREDIT'
                            ? 'bg-indigo-500'
                            : 'bg-blue-600';
                    return (
                      <div key={pb.key}>
                        <div className="flex justify-between mb-1">
                          <span className="font-medium truncate pr-2">
                            {pb.label}{' '}
                            <span className="text-[10px] text-slate-400 font-mono-num">({pb.count})</span>
                          </span>
                          <span className="font-mono-num font-bold shrink-0">
                            {masked(formatMoney(pb.amountBase, baseCurr))}{' '}
                            <span className="text-slate-400 font-normal">({pb.pct}%)</span>
                          </span>
                        </div>
                        <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full ${barColor} rounded-full transition-all duration-300`}
                            style={{ width: `${Math.min(100, pb.pct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Top-Selling Items
                </h3>
                <Link href="/inventory" className="text-[11px] font-semibold text-blue-600 hover:underline">
                  View Stock →
                </Link>
              </div>
              <div className="space-y-1.5 text-xs">
                {data.topSellingItems.slice(0, 4).map((t, idx) => (
                  <div key={t.code} className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">
                      <span className="inline-block w-4 text-[10px] font-mono-num font-bold text-slate-400">
                        #{idx + 1}
                      </span>
                      {t.name}
                    </span>
                    <span className="font-mono-num shrink-0 text-slate-600 dark:text-slate-300">
                      <strong className="text-slate-900 dark:text-white">{t.qty}</strong> •{' '}
                      {masked(formatMoney(t.revenue, baseCurr))}
                    </span>
                  </div>
                ))}
                {data.topSellingItems.length === 0 && (
                  <p className="text-xs text-slate-400">No item sales yet in this period.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Middle Row: Recent Sales Activity + Low-Stock Quick Alerts */}
      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 mb-6">
          <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <h2 className="text-sm font-bold">Recent Sales (263 POS &amp; 263 Accounts)</h2>
                <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-[11px] font-semibold">
                  {(['ALL', '263 POS', '263 Accounts'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setChannelFilter(tab)}
                      className={`px-2 py-0.5 rounded-md transition-colors ${
                        channelFilter === tab
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {tab === 'ALL' ? 'All' : tab}
                    </button>
                  ))}
                </div>
              </div>
              <Link href="/sales" className="text-xs font-semibold text-blue-600 hover:underline">
                All Documents →
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                  <tr>
                    <th className="p-2.5">Doc / Receipt #</th>
                    <th className="p-2.5">Channel</th>
                    <th className="p-2.5">Customer</th>
                    <th className="p-2.5">Method</th>
                    <th className="p-2.5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRecentSales.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-400">
                        No sales recorded matching this filter yet.
                      </td>
                    </tr>
                  ) : (
                    filteredRecentSales.map((s) => (
                      <tr
                        key={s.id}
                        className="border-b last:border-b-0 border-slate-100 dark:border-slate-800 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="p-2.5 font-mono-num font-bold">
                          {s.number}
                          <div className="text-[10px] font-normal text-slate-400">
                            {new Date(s.date).toLocaleDateString()}
                          </div>
                        </td>
                        <td className="p-2.5">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              s.channel === '263 POS'
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                : 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                            }`}
                          >
                            {s.channel}
                          </span>
                        </td>
                        <td className="p-2.5 font-medium truncate max-w-[180px]">{s.party}</td>
                        <td className="p-2.5 text-slate-500">{s.method}</td>
                        <td
                          className={`p-2.5 text-right font-mono-num font-bold ${
                            s.amountBase < 0 ? 'text-rose-600' : ''
                          }`}
                        >
                          {masked(formatMoney(s.amountBase, baseCurr))}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 text-amber-500" />
                Low-Stock Alerts ({data.lowStockAlerts.length})
              </h2>
              <Link href="/purchasing" className="text-xs font-semibold text-blue-600 hover:underline">
                Reorder PO →
              </Link>
            </div>
            <div className="p-3 space-y-2 flex-1 overflow-y-auto max-h-72 text-xs">
              {data.lowStockAlerts.length === 0 ? (
                <div className="py-8 text-center text-emerald-600 font-semibold">
                  All tracked inventory items are above minimum reorder levels.
                </div>
              ) : (
                data.lowStockAlerts.map((a) => (
                  <div
                    key={a.productId}
                    className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                      a.onHand <= 0
                        ? 'border-rose-200/80 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20'
                        : 'border-amber-200/70 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono-num font-bold text-[11px]">{a.code}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                            a.onHand <= 0
                              ? 'bg-rose-600 text-white'
                              : 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          {a.onHand <= 0 ? 'Out' : 'Low'}
                        </span>
                      </div>
                      <div className="truncate text-slate-700 dark:text-slate-300 mt-0.5">{a.name}</div>
                    </div>
                    <div className="text-right font-mono-num shrink-0">
                      <div className="text-rose-600 font-bold">{a.onHand} left</div>
                      <div className="text-[10px] text-blue-600">Suggest +{a.suggestedReorderQty}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bottom Row: Quick Tasks + Detailed Financial Accounting Query */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
          <div className="bg-[#0f172a] text-white px-4 py-2.5 text-xs font-bold tracking-wide">
            Quick Module Launcher
          </div>
          <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
            {quickActions.map((act) => {
              const Icon = act.icon;
              return (
                <Link
                  key={act.href}
                  href={act.href}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-blue-600 hover:shadow-sm hover:-translate-y-0.5 bg-slate-50/40 dark:bg-slate-800/20 transition-all flex flex-col gap-2"
                >
                  <div className={`h-8 w-8 rounded-lg flex items-center justify-center ${act.badgeCls}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">{act.label}</div>
                    <div className="text-[11px] text-slate-500 leading-snug mt-0.5">{act.desc}</div>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>

        {/* Query Detailed Accounting Figures (P&L, Bank, Debtors, Creditors, Valuation) */}
        <form
          onSubmit={runDetailedQuery}
          className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden text-xs"
        >
          <div className="bg-[#0f172a] text-white px-4 py-2.5 flex items-center justify-between">
            <span className="font-bold tracking-wide flex items-center gap-1.5">
              <SlidersHorizontal className="h-3.5 w-3.5 text-blue-400" />
              Query Financial &amp; Balance Sheet Figures
            </span>
            <span className="text-[10px] text-slate-300 font-mono-num">{baseCurr}</span>
          </div>

          <div className="p-4 space-y-2.5">
            <div className="text-[11px] font-semibold text-slate-500">
              Detailed profit, bank balances &amp; control accounts remain hidden until queried:
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showSalesProfit}
                onChange={(e) => setShowSalesProfit(e.target.checked)}
              />
              <span>Gross Profit, Purchases, Expenses &amp; Net Profit</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showBalances}
                onChange={(e) => setShowBalances(e.target.checked)}
              />
              <span>Cash, Bank, Debtors, Creditors &amp; Stock Valuation</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showTransactions}
                onChange={(e) => setShowTransactions(e.target.checked)}
              />
              <span>Recent General Ledger Journals</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showStockAlerts}
                onChange={(e) => setShowStockAlerts(e.target.checked)}
              />
              <span>Bank Account Breakdown</span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              {showDetailedPanel && (
                <button
                  type="button"
                  onClick={() => setShowDetailedPanel(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Hide Financials
                </button>
              )}
              <button
                type="submit"
                disabled={querying}
                className="inline-flex items-center gap-1.5 px-5 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold disabled:opacity-60 shadow-xs"
              >
                <Search className="h-3.5 w-3.5" />
                {querying ? 'Querying...' : 'OK — Query Detailed Financials'}
              </button>
            </div>
          </div>
        </form>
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
                label="Active Partners"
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
              <table className="w-full">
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
