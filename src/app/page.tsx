'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  TrendingUp,
  Wallet,
  Users,
  Truck,
  Package,
  AlertTriangle,
  Landmark,
  Plus,
  ArrowUpRight,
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
  const accentColor = session?.company.invoiceTemplateJson?.accentColor || '#EC008C';
  const kpis = data?.kpis;
  const maxChartVal = Math.max(
    1,
    ...(data?.monthlySeries.map((m) => Math.max(m.revenue, m.expenses)) ?? [1])
  );

  return (
    <AppShell
      title="Dashboard"
      subtitle="Business overview & financial pulse"
      actions={
        <Link
          href="/sales"
          style={{ backgroundColor: accentColor }}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white hover:opacity-90 transition-opacity"
        >
          <Plus className="h-3.5 w-3.5" />
          New Quote / Invoice
        </Link>
      }
    >
      {/* Clean Period Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex flex-wrap items-center gap-1 bg-white dark:bg-slate-900 p-1 rounded-lg border border-slate-200 dark:border-slate-800">
          {(
            [
              { id: 'today', label: 'Today' },
              { id: 'week', label: 'Week' },
              { id: 'month', label: 'Month' },
              { id: 'quarter', label: 'Quarter' },
              { id: 'year', label: 'Year' },
              { id: 'custom', label: 'Custom' },
            ] as const
          ).map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setPeriod(btn.id)}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                period === btn.id
                  ? 'bg-[#0f172a] text-white dark:bg-[#EC008C]'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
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
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
        )}

        <div className="text-xs text-slate-400 font-mono-num">
          {fetching ? 'Updating...' : `${baseCurr} Summary`}
        </div>
      </div>

      {/* 4 Primary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Sales</span>
            <TrendingUp className="h-4 w-4 text-[#EC008C]" />
          </div>
          <div className="text-2xl font-bold font-mono-num mt-2">
            {formatMoney(kpis?.totalSales ?? 0, baseCurr)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Gross Profit: {formatMoney(kpis?.grossProfit ?? 0, baseCurr)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Net Profit</span>
            <Wallet className="h-4 w-4 text-[#00AEEF]" />
          </div>
          <div className="text-2xl font-bold font-mono-num mt-2">
            {formatMoney(kpis?.netProfit ?? 0, baseCurr)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Expenses: {formatMoney(kpis?.totalExpenses ?? 0, baseCurr)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Cash &amp; Bank</span>
            <Landmark className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold font-mono-num mt-2">
            {formatMoney(kpis?.cashAndBankBalance ?? 0, baseCurr)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Purchases: {formatMoney(kpis?.totalPurchases ?? 0, baseCurr)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Inventory Valuation</span>
            <Package className="h-4 w-4 text-slate-600 dark:text-slate-300" />
          </div>
          <div className="text-2xl font-bold font-mono-num mt-2">
            {formatMoney(kpis?.inventoryValuation ?? 0, baseCurr)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {kpis?.lowStockCount ?? 0} low-stock alert(s)
          </div>
        </div>
      </div>

      {/* Compact Receivables / Payables / Partners Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        <Link
          href="/customers"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 hover:border-[#00AEEF] transition-colors flex items-center justify-between"
        >
          <div>
            <div className="text-[11px] text-slate-500">Customer Balances</div>
            <div className="text-sm font-bold font-mono-num mt-0.5">
              {formatMoney(kpis?.outstandingReceivables ?? 0, baseCurr)}
            </div>
          </div>
          <Users className="h-4 w-4 text-[#00AEEF]" />
        </Link>

        <Link
          href="/suppliers"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 hover:border-[#EC008C] transition-colors flex items-center justify-between"
        >
          <div>
            <div className="text-[11px] text-slate-500">Supplier Balances</div>
            <div className="text-sm font-bold font-mono-num mt-0.5">
              {formatMoney(kpis?.outstandingPayables ?? 0, baseCurr)}
            </div>
          </div>
          <Truck className="h-4 w-4 text-[#EC008C]" />
        </Link>

        <Link
          href="/customers"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex items-center justify-between"
        >
          <div>
            <div className="text-[11px] text-slate-500">Active Partners</div>
            <div className="text-sm font-bold font-mono-num mt-0.5">
              {kpis?.customersCount ?? 0} Customers • {kpis?.suppliersCount ?? 0} Suppliers
            </div>
          </div>
        </Link>

        <Link
          href="/inventory"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex items-center justify-between"
        >
          <div>
            <div className="text-[11px] text-slate-500">Low-Stock Items</div>
            <div className="text-sm font-bold font-mono-num mt-0.5 text-amber-600">
              {kpis?.lowStockCount ?? 0} Require Reorder
            </div>
          </div>
          <AlertTriangle className="h-4 w-4 text-amber-500" />
        </Link>
      </div>

      {/* Main Chart + Balances */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 mb-6">
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-bold">Monthly Revenue vs Expenses (2026)</h2>
            <div className="flex items-center gap-4 text-xs">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#00AEEF]" />
                Revenue
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#EC008C]" />
                Expenses
              </span>
            </div>
          </div>

          <div className="h-52 flex items-end gap-2 pt-4 border-b border-slate-200 dark:border-slate-800">
            {(data?.monthlySeries ?? []).map((m) => {
              const revH = Math.max(3, Math.round((m.revenue / maxChartVal) * 100));
              const expH = Math.max(3, Math.round((m.expenses / maxChartVal) * 100));
              return (
                <div key={m.month} className="flex-1 flex flex-col items-center h-full justify-end">
                  <div className="w-full flex items-end justify-center gap-1 h-40">
                    <div
                      title={`${m.month} Revenue: ${formatMoney(m.revenue, baseCurr)}`}
                      style={{ height: `${m.revenue > 0 ? revH : 3}%` }}
                      className="w-3 sm:w-3.5 rounded-t bg-[#00AEEF]"
                    />
                    <div
                      title={`${m.month} Expenses: ${formatMoney(m.expenses, baseCurr)}`}
                      style={{ height: `${m.expenses > 0 ? expH : 3}%` }}
                      className="w-3 sm:w-3.5 rounded-t bg-[#EC008C]"
                    />
                  </div>
                  <div className="text-[11px] text-slate-500 mt-2">{m.month}</div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-bold">Bank Accounts</h2>
              <Link href="/accounting/banking" className="text-xs text-[#EC008C] hover:underline inline-flex items-center gap-0.5">
                View <ArrowUpRight className="h-3 w-3" />
              </Link>
            </div>
            <div className="space-y-2.5">
              {(data?.bankAccounts ?? []).map((b) => (
                <div key={b.id} className="flex items-center justify-between py-2 border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                  <div>
                    <div className="text-xs font-semibold">{b.bankName}</div>
                    <div className="text-[11px] text-slate-400">{b.accountName}</div>
                  </div>
                  <div className="text-xs font-bold font-mono-num">
                    {formatMoney(b.currentBalance, b.currencyCode)}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-4 mt-4 border-t border-slate-100 dark:border-slate-800">
            <div className="text-xs font-bold mb-2">Top Items</div>
            {(data?.topSellingItems ?? []).slice(0, 3).map((item) => (
              <div key={item.code} className="flex justify-between text-xs py-1">
                <span className="truncate pr-2 text-slate-600 dark:text-slate-300">{item.name}</span>
                <span className="font-mono-num font-semibold shrink-0">{formatMoney(item.revenue, baseCurr)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Concise Recent Activity */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-bold">Recent Transactions</h2>
          <Link href="/accounting" className="text-xs text-[#00AEEF] hover:underline">
            General Ledger
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                <th className="py-2 font-semibold">Date</th>
                <th className="py-2 font-semibold">Reference</th>
                <th className="py-2 font-semibold">Description</th>
                <th className="py-2 font-semibold text-right">Amount ({baseCurr})</th>
              </tr>
            </thead>
            <tbody>
              {(data?.recentTransactions ?? []).slice(0, 6).map((tx) => (
                <tr key={tx.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                  <td className="py-2.5 font-mono-num text-slate-500">
                    {new Date(tx.entryDate).toISOString().slice(0, 10)}
                  </td>
                  <td className="py-2.5 font-mono-num font-semibold">{tx.reference || tx.entryNumber}</td>
                  <td className="py-2.5">{tx.description}</td>
                  <td className="py-2.5 text-right font-mono-num font-semibold">
                    {formatMoney(tx.totalDebitBase, baseCurr)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
