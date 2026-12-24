'use client';

import React, { useCallback, useEffect, useState } from 'react';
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
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';

interface DashboardData {
  range: { start: string; end: string; period: string };
  canViewFinancials: boolean;
  salesSummary: {
    salesCount: number;
    posCount: number;
    invoiceCount: number;
    returnsCount: number;
    periodGrossSalesIncl: number;
    periodReturnsIncl: number;
    periodNetSalesIncl: number;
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
  const [fromDate, setFromDate] = useState('2026-12-01');
  const [toDate, setToDate] = useState('2026-12-31');

  // Privacy control: Sales & No. of Sales show cleanly on dashboard; detailed accounting stays query-on-demand
  const [maskAmounts, setMaskAmounts] = useState(false);
  const [showDetailedPanel, setShowDetailedPanel] = useState(false);
  const [showSalesProfit, setShowSalesProfit] = useState(true);
  const [showBalances, setShowBalances] = useState(true);
  const [showStockAlerts, setShowStockAlerts] = useState(true);
  const [showTransactions, setShowTransactions] = useState(false);

  const [data, setData] = useState<DashboardData | null>(null);
  const [querying, setQuerying] = useState(false);
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);

  const fetchDashboard = useCallback(
    async (
      targetPeriod: typeof period,
      customFrom?: string,
      customTo?: string,
      revealDetails = false
    ) => {
      setQuerying(true);
      try {
        const qs = new URLSearchParams({ period: targetPeriod });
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
    if (!session) return;
    let active = true;
    Promise.resolve().then(() => {
      if (active) void fetchDashboard('month');
    });
    return () => {
      active = false;
    };
  }, [session, fetchDashboard]);

  const handlePeriodSelect = (next: typeof period) => {
    setPeriod(next);
    if (next !== 'custom') {
      void fetchDashboard(next);
    }
  };

  const runDetailedQuery = (e: React.FormEvent) => {
    e.preventDefault();
    void fetchDashboard(period, fromDate, toDate, true);
  };

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';
  const perms = session?.permissions;
  const masked = (formatted: string) => (maskAmounts ? '••••••' : formatted);

  const quickActions = [
    { label: '263 POS', desc: 'Everyday Till — Quotes, Sales & Returns', href: '/pos', icon: ShoppingCart, color: 'text-emerald-600', show: Boolean(perms?.canAccessPos) },
    { label: '263 Accounts', desc: 'Quotes, Tax Invoices & Credit Notes', href: '/sales', icon: FileText, color: 'text-indigo-600', show: true },
    { label: 'Customer Receipts', desc: 'Record & allocate payments', href: '/sales/receipts', icon: Receipt, color: 'text-teal-600', show: true },
    { label: 'Inventory', desc: 'Stock levels, FIFO/WAC & transfers', href: '/inventory', icon: Package, color: 'text-amber-600', show: true },
    { label: 'Purchasing & Bills', desc: 'POs, GRNs & Suppliers', href: '/purchasing', icon: Truck, color: 'text-violet-600', show: true },
    { label: 'General Ledger', desc: 'Accounts, Journals & Banking', href: '/accounting', icon: BookOpen, color: 'text-blue-600', show: true },
    { label: 'Payroll & Payslips', desc: 'PAYE, NSSA & Monthly Runs', href: '/payroll', icon: UserCheck, color: 'text-fuchsia-600', show: Boolean(perms?.canAccessPayroll) },
    { label: 'Sales Reports', desc: 'Sales analysis & daily cash-up', href: '/reports/sales', icon: BarChart3, color: 'text-purple-600', show: Boolean(perms?.canViewFinancialReports) },
    { label: 'Financials', desc: 'Trial Balance, P&L & Balance Sheet', href: '/reports/financials', icon: FileSpreadsheet, color: 'text-blue-700', show: Boolean(perms?.canViewFinancialReports) },
  ].filter((a) => a.show);

  const summary = data?.salesSummary;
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
      : null;

  return (
    <AppShell
      title="Executive Business Dashboard"
      subtitle="Live sales performance, transaction counts, channel mix, and double-entry accounting workspace"
      actions={
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void fetchDashboard(period, fromDate, toDate, showDetailedPanel)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${querying ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setMaskAmounts((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
          >
            {maskAmounts ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            {maskAmounts ? 'Show Figures' : 'Mask Figures'}
          </button>
        </div>
      }
    >
      {/* Period Selector Bar */}
      <div className="mb-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 dark:text-slate-300 mr-1">
            <Calendar className="h-3.5 w-3.5 text-blue-600" /> Sales Period:
          </span>
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => handlePeriodSelect(opt.id)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                period === opt.id
                  ? 'bg-[#0f172a] text-white dark:bg-blue-600 shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {period === 'custom' ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
            />
            <button
              type="button"
              onClick={() => void fetchDashboard('custom', fromDate, toDate, showDetailedPanel)}
              className="px-3 py-1 rounded bg-blue-600 text-white font-semibold"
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

      {/* Top Executive Sales & No. of Sales Hero Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        {/* Card 1: Total Sales (Period) */}
        <div className="bg-gradient-to-br from-[#0f172a] via-[#172554] to-[#1e3a8a] text-white rounded-xl p-5 shadow-md border border-blue-900/40 relative overflow-hidden">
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
          <div className="mt-3 space-y-1.5">
            <div className="flex justify-between text-[11px] text-blue-200 font-mono-num">
              <span>263 POS: {summary ? masked(formatMoney(summary.posSalesBase, baseCurr)) : '—'}</span>
              <span>Accounts: {summary ? masked(formatMoney(summary.invoiceSalesBase, baseCurr)) : '—'}</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden flex">
              <div className="bg-emerald-400 h-full" style={{ width: `${posSharePct}%` }} />
              <div className="bg-sky-300 h-full" style={{ width: `${invSharePct}%` }} />
            </div>
          </div>
        </div>

        {/* Card 2: No. of Sales */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-xs flex flex-col justify-between">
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
          <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] font-mono-num">
            <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold">
              {summary?.posCount ?? 0} POS Till
            </span>
            <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-semibold">
              {summary?.invoiceCount ?? 0} Tax Invoices
            </span>
            {(summary?.returnsCount ?? 0) > 0 && (
              <span className="text-rose-600 font-semibold">{summary?.returnsCount} Ret</span>
            )}
          </div>
        </div>

        {/* Card 3: Today's Live Sales & Count */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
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
            <span className="text-slate-500">Live till &amp; invoice total</span>
            <Link
              href="/pos"
              className="inline-flex items-center gap-0.5 font-bold text-emerald-600 hover:underline"
            >
              Open 263 POS <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
        </div>

        {/* Card 4: Avg Sale Value & Open Quotes */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-xs flex flex-col justify-between">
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

      {/* Visual Charts Row: Monthly Revenue vs Expenses + Payment Channels & Top Products */}
      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 mb-6">
          {/* 12-Month Sales & Expenses Performance Chart */}
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Monthly Sales Revenue, Volume &amp; Expenses
                </h2>
                <p className="text-[11px] text-slate-500">
                  {activeMonthRow
                    ? `${activeMonthRow.month}: Sales ${masked(formatMoney(activeMonthRow.revenue, baseCurr))} (${activeMonthRow.salesCount} sales) • Expenses ${masked(formatMoney(activeMonthRow.expenses, baseCurr))}`
                    : 'Hover any month bar to inspect sales revenue, number of sales, and expenses'}
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm bg-blue-600" /> Sales
                </span>
                {data.canViewFinancials && (
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-sm bg-rose-400" /> Expenses
                  </span>
                )}
              </div>
            </div>

            <div className="h-52 flex items-end gap-2 pt-4 border-b border-slate-200 dark:border-slate-800 pb-2">
              {data.monthlySeries.map((m) => {
                const revH = Math.max(4, Math.round((Math.max(0, m.revenue) / maxMonthlyVal) * 100));
                const expH = Math.max(3, Math.round((Math.max(0, m.expenses) / maxMonthlyVal) * 100));
                const hasActivity = m.revenue > 0 || m.expenses > 0;
                return (
                  <div
                    key={m.month}
                    onMouseEnter={() => setHoveredMonth(m.monthIndex)}
                    onMouseLeave={() => setHoveredMonth(null)}
                    className="flex-1 flex flex-col items-center h-full justify-end group cursor-pointer"
                  >
                    <div className="text-[9px] font-mono-num text-slate-400 mb-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      {m.salesCount > 0 ? `${m.salesCount}#` : ''}
                    </div>
                    <div className="w-full flex items-end justify-center gap-1 h-[155px]">
                      <div
                        style={{ height: `${hasActivity ? revH : 4}%` }}
                        className={`w-3 sm:w-3.5 rounded-t transition-all ${
                          m.revenue > 0
                            ? 'bg-gradient-to-t from-blue-700 to-blue-500 group-hover:from-blue-600 group-hover:to-indigo-400'
                            : 'bg-slate-100 dark:bg-slate-800'
                        }`}
                      />
                      {data.canViewFinancials && (
                        <div
                          style={{ height: `${m.expenses > 0 ? expH : 3}%` }}
                          className={`w-2.5 sm:w-3 rounded-t transition-all ${
                            m.expenses > 0
                              ? 'bg-rose-400/90 group-hover:bg-rose-500'
                              : 'bg-slate-100 dark:bg-slate-800'
                          }`}
                        />
                      )}
                    </div>
                    <div className="text-[10px] font-semibold text-slate-500 mt-1.5">{m.month}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Payment Channel Breakdown + Top Selling Items */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-center justify-between mb-2.5">
                <h2 className="text-sm font-bold flex items-center gap-1.5">
                  <CreditCard className="h-4 w-4 text-blue-600" /> Sales by Payment Method
                </h2>
                <span className="text-[11px] text-slate-400">{data.paymentBreakdown.length} channel(s)</span>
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
                          <span className="font-medium truncate pr-2">{pb.label}</span>
                          <span className="font-mono-num font-bold shrink-0">
                            {masked(formatMoney(pb.amountBase, baseCurr))}{' '}
                            <span className="text-slate-400 font-normal">({pb.pct}%)</span>
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div className={`h-full ${barColor} rounded-full`} style={{ width: `${Math.min(100, pb.pct)}%` }} />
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
                {data.topSellingItems.slice(0, 4).map((t) => (
                  <div key={t.code} className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{t.name}</span>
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
          <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold">Recent Sales (263 POS &amp; 263 Accounts)</h2>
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
                  {data.recentSales.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-400">
                        No sales recorded for this period yet.
                      </td>
                    </tr>
                  ) : (
                    data.recentSales.map((s) => (
                      <tr key={s.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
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

          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden flex flex-col">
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
                    className="p-2.5 rounded-lg border border-amber-200/70 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono-num font-bold text-[11px]">{a.code}</div>
                      <div className="truncate text-slate-700 dark:text-slate-300">{a.name}</div>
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
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
          <div className="bg-[#0f172a] text-white px-4 py-2.5 text-xs font-bold tracking-wide">
            Quick Module Launcher
          </div>
          <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {quickActions.map((act) => {
              const Icon = act.icon;
              return (
                <Link
                  key={act.href}
                  href={act.href}
                  className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-600 hover:bg-blue-50/40 dark:hover:bg-slate-800/60 transition-colors flex flex-col gap-1.5"
                >
                  <Icon className={`h-4 w-4 ${act.color}`} />
                  <div className="text-xs font-bold text-slate-900 dark:text-white">{act.label}</div>
                  <div className="text-[11px] text-slate-500 leading-snug">{act.desc}</div>
                </Link>
              );
            })}
          </div>
        </div>

        {/* Query Detailed Accounting Figures (P&L, Bank, Debtors, Creditors, Valuation) */}
        <form
          onSubmit={runDetailedQuery}
          className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden text-xs"
        >
          <div className="bg-[#0f172a] text-white px-4 py-2.5 flex items-center justify-between">
            <span className="font-bold tracking-wide flex items-center gap-1.5">
              <SlidersHorizontal className="h-3.5 w-3.5 text-blue-400" />
              Query Financial &amp; Balance Sheet Figures
            </span>
            <span className="text-[10px] text-slate-300">{baseCurr}</span>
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
                  className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Hide Financials
                </button>
              )}
              <button
                type="submit"
                disabled={querying}
                className="inline-flex items-center gap-1.5 px-5 py-1.5 rounded bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold disabled:opacity-60"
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
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs">
              <h3 className="font-bold mb-2">Cash &amp; Bank Accounts</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {data.bankAccounts.map((b) => (
                  <div key={b.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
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
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs">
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
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-xs">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-xl font-bold font-mono-num mt-1">{value}</div>
      {sub && <div className="text-[11px] text-slate-400 mt-0.5 font-mono-num">{sub}</div>}
    </div>
  );
}
