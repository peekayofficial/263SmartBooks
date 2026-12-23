'use client';

import React, { useState } from 'react';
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
  EyeOff,
  SlidersHorizontal,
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

export default function WorkspacePage() {
  const { session, notify } = useApp();
  const [period, setPeriod] = useState<'today' | 'week' | 'month' | 'quarter' | 'year' | 'custom'>('month');
  const [fromDate, setFromDate] = useState('2026-12-01');
  const [toDate, setToDate] = useState('2026-12-31');

  // Query options (all figures hidden until user runs a query!)
  const [showSalesProfit, setShowSalesProfit] = useState(true);
  const [showBalances, setShowBalances] = useState(true);
  const [showStockAlerts, setShowStockAlerts] = useState(false);
  const [showTransactions, setShowTransactions] = useState(false);

  const [data, setData] = useState<DashboardData | null>(null);
  const [querying, setQuerying] = useState(false);

  const runQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuerying(true);
    try {
      const qs = new URLSearchParams({ period });
      if (period === 'custom') {
        qs.set('from', fromDate);
        qs.set('to', toDate);
      }
      const res = await fetch(`/api/dashboard?${qs.toString()}`, { cache: 'no-store' });
      if (!res.ok) {
        const err = await res.json();
        notify(err.error ?? 'Failed to query figures', 'error');
        return;
      }
      setData(await res.json());
    } finally {
      setQuerying(false);
    }
  };

  const hideAllFigures = () => {
    setData(null);
  };

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';
  const perms = session?.permissions;

  const quickActions = [
    { label: '263 POS', desc: 'Everyday Till — Quotes, Sales & Returns (F2–F9)', href: '/pos', icon: ShoppingCart, show: Boolean(perms?.canAccessPos) },
    { label: '263 Accounts', desc: 'Quotes, Tax Invoices & Credit Notes', href: '/sales', icon: FileText, show: true },
    { label: 'Customer Receipts', desc: 'Record & allocate payments', href: '/sales/receipts', icon: Receipt, show: true },
    { label: 'Inventory Query', desc: 'Stock levels & transfers', href: '/inventory', icon: Package, show: true },
    { label: 'Purchasing & Bills', desc: 'POs, GRNs & Suppliers', href: '/purchasing', icon: Truck, show: true },
    { label: 'General Ledger', desc: 'Accounts, Journals & Banking', href: '/accounting', icon: BookOpen, show: true },
    { label: 'Payroll & Payslips', desc: 'PAYE, NSSA & Monthly Runs', href: '/payroll', icon: UserCheck, show: Boolean(perms?.canAccessPayroll) },
    { label: 'Sales Reports', desc: '10 Pastel-grade sales queries', href: '/reports/sales', icon: BarChart3, show: Boolean(perms?.canViewFinancialReports) },
    { label: 'Financial Statements', desc: 'Trial Balance, P&L, Balance Sheet', href: '/reports/financials', icon: FileSpreadsheet, show: Boolean(perms?.canViewFinancialReports) },
  ].filter((a) => a.show);

  return (
    <AppShell
      title="Workspace"
      subtitle="Figures remain hidden until you query them — pick a task or run a query below"
      actions={
        data ? (
          <button
            type="button"
            onClick={hideAllFigures}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
          >
            <EyeOff className="h-3.5 w-3.5" />
            Hide Figures
          </button>
        ) : null
      }
    >
      {/* Calm Workspace Layout: Quick Tasks + Query Dialog Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Clean Task Launcher (No exposed numbers!) */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden">
          <div className="bg-[#1e293b] text-white px-4 py-2.5 text-xs font-bold tracking-wide">
            Quick Tasks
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
                  <Icon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  <div className="text-xs font-bold text-slate-900 dark:text-white">{act.label}</div>
                  <div className="text-[11px] text-slate-500 leading-snug">{act.desc}</div>
                </Link>
              );
            })}
          </div>
        </div>

        {/* Right: Pastel-Style Query Figures Dialog */}
        <form
          onSubmit={runQuery}
          className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden text-xs"
        >
          <div className="bg-[#1e293b] text-white px-4 py-2.5 flex items-center justify-between">
            <span className="font-bold tracking-wide flex items-center gap-1.5">
              <SlidersHorizontal className="h-3.5 w-3.5 text-blue-400" />
              Query Business Figures
            </span>
            <span className="text-[10px] text-slate-300">{baseCurr}</span>
          </div>

          <div className="p-4 space-y-3">
            <div className="grid grid-cols-3 items-center gap-2">
              <label className="font-semibold text-slate-600 dark:text-slate-300">Period</label>
              <select
                value={period}
                onChange={(e) => setPeriod(e.target.value as typeof period)}
                className="col-span-2 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium"
              >
                <option value="today">Today</option>
                <option value="week">This Week</option>
                <option value="month">This Month</option>
                <option value="quarter">This Quarter</option>
                <option value="year">Full Financial Year</option>
                <option value="custom">Custom Date Range</option>
              </select>
            </div>

            {period === 'custom' && (
              <>
                <div className="grid grid-cols-3 items-center gap-2">
                  <label className="font-semibold text-slate-600 dark:text-slate-300">Date Start</label>
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="col-span-2 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>
                <div className="grid grid-cols-3 items-center gap-2">
                  <label className="font-semibold text-slate-600 dark:text-slate-300">Date End</label>
                  <input
                    type="date"
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    className="col-span-2 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>
              </>
            )}

            <div className="pt-1 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">Include in Query Result:</div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showSalesProfit}
                  onChange={(e) => setShowSalesProfit(e.target.checked)}
                />
                <span>Sales, Purchases, Expenses &amp; Net Profit</span>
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
                  checked={showStockAlerts}
                  onChange={(e) => setShowStockAlerts(e.target.checked)}
                />
                <span>Low-Stock Alerts &amp; Top-Selling Items</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showTransactions}
                  onChange={(e) => setShowTransactions(e.target.checked)}
                />
                <span>Recent General Ledger Entries</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              {data && (
                <button
                  type="button"
                  onClick={hideAllFigures}
                  className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Clear / Hide
                </button>
              )}
              <button
                type="submit"
                disabled={querying}
                className="inline-flex items-center gap-1.5 px-5 py-1.5 rounded bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold disabled:opacity-60"
              >
                <Search className="h-3.5 w-3.5" />
                {querying ? 'Querying...' : 'OK — Run Query'}
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Queried Results Area (Only visible after user clicks OK — Run Query) */}
      {data && (
        <div className="mt-6 space-y-5">
          <div className="flex items-center justify-between bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg px-4 py-2 text-xs">
            <span className="font-semibold">
              Query Result: {new Date(data.range.start).toLocaleDateString()} –{' '}
              {new Date(data.range.end).toLocaleDateString()} ({baseCurr})
            </span>
            <button
              type="button"
              onClick={hideAllFigures}
              className="text-blue-600 hover:underline font-semibold"
            >
              Hide Results
            </button>
          </div>

          {showSalesProfit && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <StatBox label="Total Sales (Excl. VAT)" value={formatMoney(data.kpis.totalSales, baseCurr)} />
              <StatBox
                label="Gross Profit"
                value={formatMoney(data.kpis.grossProfit, baseCurr)}
                sub={`Purchases: ${formatMoney(data.kpis.totalPurchases, baseCurr)}`}
              />
              <StatBox label="Total Expenses" value={formatMoney(data.kpis.totalExpenses, baseCurr)} />
              <StatBox label="Net Profit" value={formatMoney(data.kpis.netProfit, baseCurr)} />
            </div>
          )}

          {showBalances && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              <StatBox label="Cash & Bank" value={formatMoney(data.kpis.cashAndBankBalance, baseCurr)} />
              <StatBox label="Customer Balances (AR)" value={formatMoney(data.kpis.outstandingReceivables, baseCurr)} />
              <StatBox label="Supplier Balances (AP)" value={formatMoney(data.kpis.outstandingPayables, baseCurr)} />
              <StatBox label="Inventory Valuation" value={formatMoney(data.kpis.inventoryValuation, baseCurr)} />
              <StatBox
                label="Active Partners"
                value={`${data.kpis.customersCount} / ${data.kpis.suppliersCount}`}
                sub="Customers / Suppliers"
              />
            </div>
          )}

          {showStockAlerts && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                <h3 className="font-bold mb-2">Low-Stock Alerts ({data.lowStockAlerts.length})</h3>
                <table className="w-full">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                    <tr><th className="py-1.5">Item</th><th className="py-1.5 text-right">On Hand</th><th className="py-1.5 text-right">Suggest</th></tr>
                  </thead>
                  <tbody>
                    {data.lowStockAlerts.map((a) => (
                      <tr key={a.productId} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                        <td className="py-1.5 font-medium">{a.code} — {a.name}</td>
                        <td className="py-1.5 text-right font-mono-num text-red-600 font-bold">{a.onHand}</td>
                        <td className="py-1.5 text-right font-mono-num text-blue-600">+{a.suggestedReorderQty}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                <h3 className="font-bold mb-2">Top-Selling Items</h3>
                <table className="w-full">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                    <tr><th className="py-1.5">Item</th><th className="py-1.5 text-right">Qty</th><th className="py-1.5 text-right">Revenue</th></tr>
                  </thead>
                  <tbody>
                    {data.topSellingItems.map((t) => (
                      <tr key={t.code} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                        <td className="py-1.5 font-medium">{t.name}</td>
                        <td className="py-1.5 text-right font-mono-num">{t.qty}</td>
                        <td className="py-1.5 text-right font-mono-num font-bold">{formatMoney(t.revenue, baseCurr)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {showTransactions && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs">
              <h3 className="font-bold mb-2">Recent General Ledger Transactions</h3>
              <table className="w-full">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <tr><th className="py-1.5">Date</th><th className="py-1.5">Entry #</th><th className="py-1.5">Description</th><th className="py-1.5 text-right">Amount</th></tr>
                </thead>
                <tbody>
                  {data.recentTransactions.map((tx) => (
                    <tr key={tx.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                      <td className="py-1.5 font-mono-num text-slate-500">{new Date(tx.entryDate).toISOString().slice(0, 10)}</td>
                      <td className="py-1.5 font-mono-num font-bold">{tx.entryNumber}</td>
                      <td className="py-1.5">{tx.description}</td>
                      <td className="py-1.5 text-right font-mono-num font-bold">{formatMoney(tx.totalDebitBase, baseCurr)}</td>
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
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-xl font-bold font-mono-num mt-1">{value}</div>
      {sub && <div className="text-[11px] text-slate-400 mt-0.5 font-mono-num">{sub}</div>}
    </div>
  );
}
