'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  TrendingUp,
  TrendingDown,
  Wallet,
  Users,
  Truck,
  Package,
  AlertTriangle,
  Landmark,
  ArrowUpRight,
  Plus,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';

interface DashboardData {
  range: { start: string; end: string; period: string };
  kpis: {
    totalSales: number;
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
    revenue: number;
    expenses: number;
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

export default function DashboardPage() {
  const { session } = useApp();
  const [period, setPeriod] = useState<'today' | 'week' | 'month' | 'quarter' | 'year' | 'custom'>('month');
  const [fromDate, setFromDate] = useState('2026-12-01');
  const [toDate, setToDate] = useState('2026-12-31');
  const [data, setData] = useState<DashboardData | null>(null);
  const [fetching, setFetching] = useState(false);

  useEffect(() => {
    if (!session) return;
    let active = true;
    const qs = new URLSearchParams({ period });
    if (period === 'custom') {
      qs.set('from', fromDate);
      qs.set('to', toDate);
    }
    Promise.resolve().then(() => {
      if (active) setFetching(true);
    });
    fetch(`/api/dashboard?${qs.toString()}`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((d) => {
        if (active && d) setData(d);
      })
      .finally(() => {
        if (active) setFetching(false);
      });
    return () => {
      active = false;
    };
  }, [session, period, fromDate, toDate]);

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';
  const kpis = data?.kpis;
  const maxChartVal = Math.max(
    1,
    ...(data?.monthlySeries.map((m) => Math.max(m.revenue, m.expenses)) ?? [1])
  );

  return (
    <AppShell
      title="Executive Dashboard"
      subtitle={`Real-time financial position & operational metrics (${baseCurr})`}
      actions={
        <Link
          href="/sales"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 transition-colors"
        >
          <Plus className="h-3.5 w-3.5" />
          New Invoice
        </Link>
      }
    >
      {/* Period Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'today', label: 'Today' },
              { id: 'week', label: 'This Week' },
              { id: 'month', label: 'This Month' },
              { id: 'quarter', label: 'This Quarter' },
              { id: 'year', label: 'Full Year' },
              { id: 'custom', label: 'Custom Dates' },
            ] as const
          ).map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setPeriod(btn.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                period === btn.id
                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>

        {period === 'custom' && (
          <div className="flex items-center gap-2 text-xs">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
        )}

        <div className="text-xs text-slate-500 font-mono-num">
          {fetching ? 'Refreshing...' : `Period: ${data ? new Date(data.range.start).toLocaleDateString() : '...'} – ${data ? new Date(data.range.end).toLocaleDateString() : '...'}`}
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
        <KpiCard
          label="Total Sales (Excl. VAT)"
          value={formatMoney(kpis?.totalSales ?? 0, baseCurr)}
          icon={<TrendingUp className="h-4 w-4 text-emerald-600" />}
          accent="emerald"
        />
        <KpiCard
          label="Gross Profit"
          value={formatMoney(kpis?.grossProfit ?? 0, baseCurr)}
          sub={`Purchases: ${formatMoney(kpis?.totalPurchases ?? 0, baseCurr)}`}
          icon={<TrendingUp className="h-4 w-4 text-blue-600" />}
          accent="blue"
        />
        <KpiCard
          label="Total Expenses"
          value={formatMoney(kpis?.totalExpenses ?? 0, baseCurr)}
          icon={<TrendingDown className="h-4 w-4 text-amber-600" />}
          accent="amber"
        />
        <KpiCard
          label="Net Profit"
          value={formatMoney(kpis?.netProfit ?? 0, baseCurr)}
          icon={<Wallet className="h-4 w-4 text-slate-900 dark:text-white" />}
          accent={(kpis?.netProfit ?? 0) >= 0 ? 'emerald' : 'red'}
        />
      </div>

      {/* Balance Sheet & Operations Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
        <MiniMetric
          label="Cash & Bank"
          value={formatMoney(kpis?.cashAndBankBalance ?? 0, baseCurr)}
          icon={<Landmark className="h-3.5 w-3.5 text-emerald-600" />}
          href="/accounting/banking"
        />
        <MiniMetric
          label="Debtors (AR)"
          value={formatMoney(kpis?.outstandingReceivables ?? 0, baseCurr)}
          icon={<Users className="h-3.5 w-3.5 text-blue-600" />}
          href="/customers"
        />
        <MiniMetric
          label="Creditors (AP)"
          value={formatMoney(kpis?.outstandingPayables ?? 0, baseCurr)}
          icon={<Truck className="h-3.5 w-3.5 text-amber-600" />}
          href="/suppliers"
        />
        <MiniMetric
          label="Stock Valuation"
          value={formatMoney(kpis?.inventoryValuation ?? 0, baseCurr)}
          icon={<Package className="h-3.5 w-3.5 text-indigo-600" />}
          href="/inventory"
        />
        <MiniMetric
          label="Low-Stock Alerts"
          value={String(kpis?.lowStockCount ?? 0)}
          icon={<AlertTriangle className="h-3.5 w-3.5 text-red-600" />}
          href="/inventory"
          highlight={(kpis?.lowStockCount ?? 0) > 0}
        />
        <MiniMetric
          label="Customers / Suppliers"
          value={`${kpis?.customersCount ?? 0} / ${kpis?.suppliersCount ?? 0}`}
          icon={<Users className="h-3.5 w-3.5 text-slate-500" />}
          href="/customers"
        />
      </div>

      {/* Main Analytics Row: Revenue vs Expenses Chart + Bank Accounts & Top Items */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 mb-6">
        {/* Monthly Revenue Comparison Chart */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Monthly Revenue vs Operating Expenses (2026)
              </h2>
              <p className="text-xs text-slate-500">
                Posted invoices & POS revenue compared against GL expenses ({baseCurr})
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-slate-900 dark:bg-blue-500" />
                Revenue
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />
                Expenses
              </span>
            </div>
          </div>

          <div className="h-56 flex items-end gap-2 pt-4 border-b border-slate-200 dark:border-slate-800">
            {(data?.monthlySeries ?? []).map((m) => {
              const revH = Math.max(2, Math.round((m.revenue / maxChartVal) * 100));
              const expH = Math.max(2, Math.round((m.expenses / maxChartVal) * 100));
              return (
                <div key={m.month} className="flex-1 flex flex-col items-center h-full justify-end group">
                  <div className="w-full flex items-end justify-center gap-1 h-44">
                    <div
                      title={`${m.month} Revenue: ${formatMoney(m.revenue, baseCurr)}`}
                      style={{ height: `${m.revenue > 0 ? revH : 2}%` }}
                      className="w-3 sm:w-4 rounded-t bg-slate-900 dark:bg-blue-500 transition-all group-hover:opacity-80"
                    />
                    <div
                      title={`${m.month} Expenses: ${formatMoney(m.expenses, baseCurr)}`}
                      style={{ height: `${m.expenses > 0 ? expH : 2}%` }}
                      className="w-3 sm:w-4 rounded-t bg-amber-500 transition-all group-hover:opacity-80"
                    />
                  </div>
                  <div className="text-[11px] text-slate-500 mt-2 font-medium">{m.month}</div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Cash & Bank Balances + Top Items */}
        <div className="lg:col-span-4 space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-bold">Cash & Bank Accounts</h2>
              <Link
                href="/accounting/banking"
                className="text-xs text-blue-600 hover:underline inline-flex items-center gap-0.5"
              >
                Reconcile <ArrowUpRight className="h-3 w-3" />
              </Link>
            </div>
            <div className="space-y-2.5">
              {(data?.bankAccounts ?? []).map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between py-2 border-b last:border-b-0 border-slate-100 dark:border-slate-800"
                >
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {b.bankName}
                    </div>
                    <div className="text-[11px] text-slate-500">{b.accountName}</div>
                  </div>
                  <div className="text-xs font-bold font-mono-num text-emerald-700 dark:text-emerald-400">
                    {formatMoney(b.currentBalance, b.currencyCode)}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-bold">Top-Selling Inventory Items</h2>
              <Link
                href="/reports/sales"
                className="text-xs text-blue-600 hover:underline inline-flex items-center gap-0.5"
              >
                Reports <ArrowUpRight className="h-3 w-3" />
              </Link>
            </div>
            <div className="space-y-2">
              {(data?.topSellingItems ?? []).length === 0 ? (
                <p className="text-xs text-slate-500 py-2">No sales posted in this period.</p>
              ) : (
                data?.topSellingItems.map((item) => (
                  <div
                    key={item.code}
                    className="flex items-center justify-between py-1.5 border-b last:border-b-0 border-slate-100 dark:border-slate-800 text-xs"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="font-semibold truncate">{item.name}</div>
                      <div className="text-[11px] text-slate-500 font-mono-num">
                        {item.code} • {item.qty} sold
                      </div>
                    </div>
                    <div className="font-bold font-mono-num shrink-0">
                      {formatMoney(item.revenue, baseCurr)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Grid: Low Stock Alerts & Recent Ledger Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              Low-Stock Alerts & Reorder Suggestions
            </h2>
            <Link href="/purchasing" className="text-xs text-blue-600 hover:underline">
              Create PO
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                  <th className="py-2 font-semibold">Item</th>
                  <th className="py-2 font-semibold text-right">On Hand</th>
                  <th className="py-2 font-semibold text-right">Min</th>
                  <th className="py-2 font-semibold text-right">Suggest</th>
                </tr>
              </thead>
              <tbody>
                {(data?.lowStockAlerts ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-4 text-center text-slate-500">
                      All active stock items are above minimum thresholds.
                    </td>
                  </tr>
                ) : (
                  data?.lowStockAlerts.map((a) => (
                    <tr
                      key={a.productId}
                      className="border-b last:border-b-0 border-slate-100 dark:border-slate-800"
                    >
                      <td className="py-2">
                        <div className="font-semibold">{a.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono-num">{a.code}</div>
                      </td>
                      <td className="py-2 text-right font-mono-num font-bold text-red-600">
                        {a.onHand}
                      </td>
                      <td className="py-2 text-right font-mono-num text-slate-500">
                        {a.minStockLevel}
                      </td>
                      <td className="py-2 text-right font-mono-num font-semibold text-blue-600">
                        +{a.suggestedReorderQty}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold">Recent General Ledger Transactions</h2>
            <Link href="/accounting" className="text-xs text-blue-600 hover:underline">
              View All Journals
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                  <th className="py-2 font-semibold">Date</th>
                  <th className="py-2 font-semibold">Entry #</th>
                  <th className="py-2 font-semibold">Source</th>
                  <th className="py-2 font-semibold">Description</th>
                  <th className="py-2 font-semibold text-right">Amount ({baseCurr})</th>
                </tr>
              </thead>
              <tbody>
                {(data?.recentTransactions ?? []).map((tx) => (
                  <tr
                    key={tx.id}
                    className="border-b last:border-b-0 border-slate-100 dark:border-slate-800"
                  >
                    <td className="py-2 font-mono-num text-slate-500 whitespace-nowrap">
                      {new Date(tx.entryDate).toISOString().slice(0, 10)}
                    </td>
                    <td className="py-2 font-mono-num font-semibold">{tx.entryNumber}</td>
                    <td className="py-2">
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold">
                        {tx.sourceType}
                      </span>
                    </td>
                    <td className="py-2 truncate max-w-[240px]">{tx.description}</td>
                    <td className="py-2 text-right font-mono-num font-semibold">
                      {formatMoney(tx.totalDebitBase, baseCurr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AppShell>
  );
}

function KpiCard({
  label,
  value,
  sub,
  icon,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: React.ReactNode;
  accent: 'emerald' | 'blue' | 'amber' | 'red';
}) {
  const borderClass =
    accent === 'emerald'
      ? 'border-l-4 border-l-emerald-600'
      : accent === 'blue'
      ? 'border-l-4 border-l-blue-600'
      : accent === 'amber'
      ? 'border-l-4 border-l-amber-500'
      : 'border-l-4 border-l-red-600';

  return (
    <div
      className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 ${borderClass}`}
    >
      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-medium">
        <span>{label}</span>
        {icon}
      </div>
      <div className="text-xl lg:text-2xl font-bold font-mono-num mt-1.5 text-slate-900 dark:text-white">
        {value}
      </div>
      {sub && <div className="text-[11px] text-slate-500 mt-1 font-mono-num">{sub}</div>}
    </div>
  );
}

function MiniMetric({
  label,
  value,
  icon,
  href,
  highlight,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  href: string;
  highlight?: boolean;
}) {
  return (
    <Link
      href={href}
      className={`bg-white dark:bg-slate-900 border rounded-lg p-3 hover:border-blue-500 transition-colors ${
        highlight
          ? 'border-red-300 dark:border-red-900 bg-red-50/40 dark:bg-red-950/20'
          : 'border-slate-200 dark:border-slate-800'
      }`}
    >
      <div className="flex items-center justify-between text-[11px] text-slate-500 font-medium">
        <span className="truncate">{label}</span>
        {icon}
      </div>
      <div className="text-sm font-bold font-mono-num mt-1 text-slate-900 dark:text-white truncate">
        {value}
      </div>
    </Link>
  );
}
