'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, EyeOff, Printer, Search, ShieldAlert } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';
import { exportTableToPdf, exportToExcel } from '@/lib/export-utils';
import { computeOfflineFinancials } from '@/lib/offline/offline-reports';

interface FinData {
  trialBalance: {
    rows: { code: string; name: string; type: string; debit: number; credit: number }[];
    totals: { debit: number; credit: number };
  };
  incomeStatement: {
    incomeAccounts: { code: string; name: string; netBalance: number }[];
    cogsAccounts: { code: string; name: string; netBalance: number }[];
    expenseAccounts: { code: string; name: string; netBalance: number }[];
    totalRevenue: number;
    totalCogs: number;
    grossProfit: number;
    totalExpenses: number;
    netProfit: number;
  };
  balanceSheet: {
    assetAccounts: { code: string; name: string; netBalance: number }[];
    liabilityAccounts: { code: string; name: string; netBalance: number }[];
    equityAccounts: { code: string; name: string; netBalance: number }[];
    currentYearEarnings: number;
    totalAssets: number;
    totalLiabilities: number;
    totalEquity: number;
    totalLiabilitiesAndEquity: number;
  };
  cashFlow: {
    operatingProfit: number;
    receivablesChange: number;
    inventoryChange: number;
    payablesChange: number;
    netCashChange: number;
    cashAccounts: { code: string; name: string; netBalance: number }[];
  };
  vatReport: {
    vatOutputTotal: number;
    vatInputTotal: number;
    netVatPayable: number;
    zimraNotice: string;
    salesVatLines: { docNumber: string; docType: string; docDate: string; party: string; vatNumber: string; exclBase: number; vatBase: number; totalBase: number }[];
    purchaseVatLines: { docNumber: string; docType: string; docDate: string; party: string; vatNumber: string; exclBase: number; vatBase: number; totalBase: number }[];
  };
}

export default function FinancialStatementsPage() {
  const { session } = useApp();
  const [tab, setTab] = useState<'tb' | 'pnl' | 'bs' | 'cf' | 'vat'>('tb');
  const [from, setFrom] = useState('2026-01-01');
  const [to, setTo] = useState('2026-12-31');
  const [data, setData] = useState<FinData | null>(null);
  const [querying, setQuerying] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'tb' || t === 'pnl' || t === 'bs' || t === 'cf' || t === 'vat') {
      Promise.resolve().then(() => setTab(t));
    }
  }, []);

  const loadReports = useCallback(async () => {
    setQuerying(true);
    try {
      try {
        const res = await fetch(`/api/reports/financials?from=${from}&to=${to}`, { cache: 'no-store' });
        if (res.ok) {
          setData(await res.json());
          return;
        }
      } catch {
        // Offline snapshot financials fallback below
      }
      if (session?.company.id) {
        const offlineFin = await computeOfflineFinancials(session.company.id);
        if (offlineFin) setData(offlineFin);
      }
    } finally {
      setQuerying(false);
    }
  }, [from, to, session?.company.id]);

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';

  return (
    <AppShell
      title="Financial Statements & VAT Return"
      subtitle="Trial Balance, Income Statement, Balance Sheet, Cash Flow & ZIMRA-ready VAT Summary"
      actions={
        data && (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                if (tab === 'tb') {
                  exportToExcel(
                    'trial-balance',
                    'Trial Balance',
                    [
                      { key: 'code', label: 'Code' },
                      { key: 'name', label: 'Account' },
                      { key: 'type', label: 'Type' },
                      { key: 'debit', label: 'Debit', align: 'right' },
                      { key: 'credit', label: 'Credit', align: 'right' },
                    ],
                    data.trialBalance.rows as unknown as Record<string, string | number>[]
                  );
                }
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" /> Excel
            </button>
            <button
              type="button"
              onClick={() => {
                exportTableToPdf(
                  `Financial Statement (${tab.toUpperCase()})`,
                  `Period: ${from} to ${to}`,
                  [
                    { key: 'code', label: 'Code' },
                    { key: 'name', label: 'Account' },
                    { key: 'debit', label: 'Debit', align: 'right' },
                    { key: 'credit', label: 'Credit', align: 'right' },
                  ],
                  data.trialBalance.rows as unknown as Record<string, string | number>[],
                  session?.company.name ?? '263smartbooks'
                );
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-slate-900 text-white dark:bg-blue-600 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" /> PDF
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
            >
              <Printer className="h-3.5 w-3.5" /> Print
            </button>
          </div>
        )
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void loadReports();
        }}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden mb-5 no-print"
      >
        <div className="px-4 py-2.5 bg-[#0f172a] text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5 text-blue-400" />
            <span className="text-xs font-bold uppercase tracking-wider">
              Query Financial Statements &amp; VAT Return
            </span>
          </div>
          {data && (
            <button
              type="button"
              onClick={() => setData(null)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-[11px] font-semibold"
            >
              <EyeOff className="h-3 w-3" /> Clear / Hide Figures
            </button>
          )}
        </div>

        <div className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
              <span>Statement:</span>
              <select
                value={tab}
                onChange={(e) =>
                  setTab(e.target.value as 'tb' | 'pnl' | 'bs' | 'cf' | 'vat')
                }
                aria-label="Financial Report Type"
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="tb">Trial Balance</option>
                <option value="pnl">Income Statement (P&amp;L)</option>
                <option value="bs">Balance Sheet</option>
                <option value="cf">Cash Flow Statement</option>
                <option value="vat">VAT Report &amp; Tax Summary</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num" />
            <span>to</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num" />
            <button
              type="submit"
              disabled={querying}
              className="px-4 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-semibold hover:from-blue-700 hover:to-indigo-700 disabled:opacity-60"
            >
              {querying ? 'Running...' : 'OK — Run Query'}
            </button>
          </div>
        </div>
      </form>

      {!data && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
          Trial Balance, P&amp;L, Balance Sheet, Cash Flow, and VAT figures are hidden until queried. Select a statement &amp; date range above and click{' '}
          <span className="font-semibold text-slate-700 dark:text-slate-200">OK — Run Query</span>.
        </div>
      )}

      {data && tab === 'tb' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
              <tr><th className="p-3">Code</th><th className="p-3">Account</th><th className="p-3">Type</th><th className="p-3 text-right">Debit ({baseCurr})</th><th className="p-3 text-right">Credit ({baseCurr})</th></tr>
            </thead>
            <tbody>
              {data.trialBalance.rows.map((r) => (
                <tr key={r.code} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                  <td className="p-3 font-mono-num font-bold">{r.code}</td>
                  <td className="p-3 font-medium">{r.name}</td>
                  <td className="p-3 text-slate-500">{r.type}</td>
                  <td className="p-3 text-right font-mono-num">{r.debit > 0 ? formatMoney(r.debit, baseCurr) : ''}</td>
                  <td className="p-3 text-right font-mono-num">{r.credit > 0 ? formatMoney(r.credit, baseCurr) : ''}</td>
                </tr>
              ))}
              <tr className="bg-slate-50 dark:bg-slate-800/60 font-bold border-t-2 border-slate-300 dark:border-slate-700">
                <td colSpan={3} className="p-3">TOTALS (DOUBLE-ENTRY CHECK)</td>
                <td className="p-3 text-right font-mono-num">{formatMoney(data.trialBalance.totals.debit, baseCurr)}</td>
                <td className="p-3 text-right font-mono-num">{formatMoney(data.trialBalance.totals.credit, baseCurr)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {data && tab === 'pnl' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 text-xs space-y-5 max-w-3xl">
          <h2 className="text-base font-bold">Income Statement ({from} to {to})</h2>
          <div>
            <div className="font-bold text-slate-500 uppercase mb-2">Revenue</div>
            {data.incomeStatement.incomeAccounts.map((a) => (
              <div key={a.code} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                <span>{a.code} — {a.name}</span>
                <span className="font-mono-num">{formatMoney(a.netBalance, baseCurr)}</span>
              </div>
            ))}
            <div className="flex justify-between py-2 font-bold">
              <span>Total Revenue</span>
              <span className="font-mono-num">{formatMoney(data.incomeStatement.totalRevenue, baseCurr)}</span>
            </div>
          </div>

          <div>
            <div className="font-bold text-slate-500 uppercase mb-2">Less: Cost of Goods Sold</div>
            {data.incomeStatement.cogsAccounts.map((a) => (
              <div key={a.code} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                <span>{a.code} — {a.name}</span>
                <span className="font-mono-num">{formatMoney(a.netBalance, baseCurr)}</span>
              </div>
            ))}
            <div className="flex justify-between py-2 font-bold text-blue-600">
              <span>Gross Profit</span>
              <span className="font-mono-num">{formatMoney(data.incomeStatement.grossProfit, baseCurr)}</span>
            </div>
          </div>

          <div>
            <div className="font-bold text-slate-500 uppercase mb-2">Less: Operating Expenses</div>
            {data.incomeStatement.expenseAccounts.map((a) => (
              <div key={a.code} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                <span>{a.code} — {a.name}</span>
                <span className="font-mono-num">{formatMoney(a.netBalance, baseCurr)}</span>
              </div>
            ))}
            <div className="flex justify-between py-3 mt-2 border-t-2 border-slate-300 dark:border-slate-700 text-sm font-bold text-emerald-600">
              <span>Net Profit / (Loss)</span>
              <span className="font-mono-num">{formatMoney(data.incomeStatement.netProfit, baseCurr)}</span>
            </div>
          </div>
        </div>
      )}

      {data && tab === 'bs' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
            <h3 className="text-sm font-bold mb-3">Assets</h3>
            {data.balanceSheet.assetAccounts.map((a) => (
              <div key={a.code} className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                <span>{a.code} — {a.name}</span>
                <span className="font-mono-num font-semibold">{formatMoney(a.netBalance, baseCurr)}</span>
              </div>
            ))}
            <div className="flex justify-between py-3 font-bold text-sm border-t-2 border-slate-300 dark:border-slate-700 mt-2">
              <span>Total Assets</span>
              <span className="font-mono-num">{formatMoney(data.balanceSheet.totalAssets, baseCurr)}</span>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold mb-3">Liabilities</h3>
              {data.balanceSheet.liabilityAccounts.map((a) => (
                <div key={a.code} className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                  <span>{a.code} — {a.name}</span>
                  <span className="font-mono-num font-semibold">{formatMoney(a.netBalance, baseCurr)}</span>
                </div>
              ))}
            </div>
            <div>
              <h3 className="text-sm font-bold mb-3">Equity</h3>
              {data.balanceSheet.equityAccounts.map((a) => (
                <div key={a.code} className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                  <span>{a.code} — {a.name}</span>
                  <span className="font-mono-num font-semibold">{formatMoney(a.netBalance, baseCurr)}</span>
                </div>
              ))}
              <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                <span>Current Year Earnings</span>
                <span className="font-mono-num font-semibold">{formatMoney(data.balanceSheet.currentYearEarnings, baseCurr)}</span>
              </div>
            </div>
            <div className="flex justify-between py-3 font-bold text-sm border-t-2 border-slate-300 dark:border-slate-700">
              <span>Total Liabilities & Equity</span>
              <span className="font-mono-num">{formatMoney(data.balanceSheet.totalLiabilitiesAndEquity, baseCurr)}</span>
            </div>
          </div>
        </div>
      )}

      {data && tab === 'cf' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 max-w-2xl text-xs space-y-3">
          <h2 className="text-base font-bold mb-2">Cash Flow Statement ({from} to {to})</h2>
          <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
            <span>Net Operating Profit</span>
            <span className="font-mono-num font-semibold">{formatMoney(data.cashFlow.operatingProfit, baseCurr)}</span>
          </div>
          <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
            <span>Working Capital: Change in Receivables</span>
            <span className="font-mono-num">{formatMoney(data.cashFlow.receivablesChange, baseCurr)}</span>
          </div>
          <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
            <span>Working Capital: Change in Inventory</span>
            <span className="font-mono-num">{formatMoney(data.cashFlow.inventoryChange, baseCurr)}</span>
          </div>
          <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
            <span>Working Capital: Change in Payables</span>
            <span className="font-mono-num">{formatMoney(data.cashFlow.payablesChange, baseCurr)}</span>
          </div>
          <div className="flex justify-between py-3 font-bold text-sm border-t-2 border-slate-300 dark:border-slate-700">
            <span>Net Change in Cash & Bank Balances</span>
            <span className="font-mono-num text-emerald-600">{formatMoney(data.cashFlow.netCashChange, baseCurr)}</span>
          </div>
        </div>
      )}

      {data && tab === 'vat' && (
        <div className="space-y-5">
          <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{data.vatReport.zimraNotice}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
              <div className="text-slate-500">Output VAT (Sales & POS)</div>
              <div className="text-lg font-bold font-mono-num mt-1">{formatMoney(data.vatReport.vatOutputTotal, baseCurr)}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
              <div className="text-slate-500">Input VAT (Purchases & Expenses)</div>
              <div className="text-lg font-bold font-mono-num mt-1">{formatMoney(data.vatReport.vatInputTotal, baseCurr)}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
              <div className="text-slate-500">Net VAT Payable / (Refundable)</div>
              <div className="text-lg font-bold font-mono-num mt-1 text-blue-600">{formatMoney(data.vatReport.netVatPayable, baseCurr)}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
              <h3 className="font-bold mb-2">Output Tax Schedule (Tax Invoices & Credit Notes)</h3>
              <table className="w-full">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <tr><th className="py-1.5">Doc #</th><th className="py-1.5">Customer</th><th className="py-1.5 text-right">Excl</th><th className="py-1.5 text-right">VAT</th></tr>
                </thead>
                <tbody>
                  {data.vatReport.salesVatLines.map((l) => (
                    <tr key={l.docNumber} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                      <td className="py-1.5 font-mono-num font-bold">{l.docNumber}</td>
                      <td className="py-1.5">{l.party}</td>
                      <td className="py-1.5 text-right font-mono-num">{formatMoney(l.exclBase, baseCurr)}</td>
                      <td className="py-1.5 text-right font-mono-num">{formatMoney(l.vatBase, baseCurr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
              <h3 className="font-bold mb-2">Input Tax Schedule (Supplier Bills)</h3>
              <table className="w-full">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <tr><th className="py-1.5">Doc #</th><th className="py-1.5">Supplier</th><th className="py-1.5 text-right">Excl</th><th className="py-1.5 text-right">VAT</th></tr>
                </thead>
                <tbody>
                  {data.vatReport.purchaseVatLines.map((l) => (
                    <tr key={l.docNumber} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                      <td className="py-1.5 font-mono-num font-bold">{l.docNumber}</td>
                      <td className="py-1.5">{l.party}</td>
                      <td className="py-1.5 text-right font-mono-num">{formatMoney(l.exclBase, baseCurr)}</td>
                      <td className="py-1.5 text-right font-mono-num">{formatMoney(l.vatBase, baseCurr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
