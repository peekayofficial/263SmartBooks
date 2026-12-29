'use client';

import React, { useCallback, useState } from 'react';
import { Download, EyeOff, Printer, Search } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';
import { exportToCsv, exportToExcel, exportTableToPdf } from '@/lib/export-utils';
import { computeOfflineSalesReport } from '@/lib/offline/offline-reports';

const SALES_REPORTS = [
  { id: 'journal', label: '1. Sales Journal' },
  { id: 'by-item', label: '2. Sales by Item' },
  { id: 'by-customer', label: '3. Sales by Customer' },
  { id: 'by-salesperson', label: '4. Sales by Salesperson / Code' },
  { id: 'by-category', label: '5. Sales by Category' },
  { id: 'by-date', label: '6. Sales by Date' },
  { id: 'by-branch', label: '7. Sales by Branch' },
  { id: 'by-payment-method', label: '8. Sales by Payment Method' },
  { id: 'returns', label: '9. Sales Returns & Credit Notes' },
  { id: 'profitability', label: '10. Sales & Profitability Analysis' },
  { id: 'discounts', label: '11. Discounts Given Report', source: 'sales' as const },
  { id: 'daily-sales', label: 'Daily Sales & Profit', source: 'ops' as const },
  { id: 'daily-payments', label: 'Daily Payments & Cash-Up', source: 'ops' as const },
  { id: 'daily-cashup', label: 'Shift Cash-Up Reconciliation', source: 'ops' as const },
  { id: 'daily-cashiers', label: 'Cashier Performance', source: 'ops' as const },
  { id: 'stock-on-hand', label: 'Stock On Hand & Valuation', source: 'ops' as const },
  { id: 'low-stock', label: 'Low-Stock & Reorder Report', source: 'ops' as const },
  { id: 'out-of-stock', label: 'Out-of-Stock Report', source: 'ops' as const },
  { id: 'slow-moving', label: 'Slow-Moving Stock (30d)', source: 'ops' as const },
  { id: 'stock-movement', label: 'Stock Movement & Transfers', source: 'ops' as const },
  { id: 'debtor-ageing', label: 'Debtor Ageing (0-30/60/90+)', source: 'ops' as const },
  { id: 'creditor-ageing', label: 'Creditor Ageing (0-30/60/90+)', source: 'ops' as const },
  { id: 'purchase-journal', label: 'Purchase Journal', source: 'ops' as const },
  { id: 'purchases-by-supplier', label: 'Purchases by Supplier', source: 'ops' as const },
];

export default function SalesReportsPage() {
  const { session } = useApp();
  const [report, setReport] = useState('journal');
  const [from, setFrom] = useState('2026-12-01');
  const [to, setTo] = useState('2026-12-31');
  const [compareFrom, setCompareFrom] = useState('2026-11-01');
  const [compareTo, setCompareTo] = useState('2026-11-30');
  const [enableCompare, setEnableCompare] = useState(false);
  const [q, setQ] = useState('');
  const [branchId, setBranchId] = useState('');

  const [data, setData] = useState<{
    columns: { key: string; label: string; align?: 'left' | 'right' }[];
    rows: Record<string, string | number>[];
    summary?: { netSalesBase?: number; cogsBase?: number; grossProfitBase?: number; txCount?: number; [key: string]: string | number | undefined };
    comparison?: { netSalesBase: number; cogsBase: number; grossProfitBase: number; txCount: number } | null;
  } | null>(null);

  const [querying, setQuerying] = useState(false);

  const loadReport = useCallback(async () => {
    setQuerying(true);
    try {
      const selectedMeta = SALES_REPORTS.find((r) => r.id === report);
      const isOps = selectedMeta && 'source' in selectedMeta && selectedMeta.source === 'ops';
      const qs = new URLSearchParams({ report, from, to, q });
      if (branchId) qs.set('branchId', branchId);
      if (enableCompare && !isOps) {
        qs.set('compareFrom', compareFrom);
        qs.set('compareTo', compareTo);
      }
      const endpoint = isOps ? '/api/reports/operations' : '/api/reports/sales';
      try {
        const res = await fetch(`${endpoint}?${qs.toString()}`, { cache: 'no-store' });
        if (res.ok) {
          setData(await res.json());
          return;
        }
      } catch {
        // Offline snapshot report fallback below
      }
      if (session?.company.id) {
        const offlineData = await computeOfflineSalesReport(session.company.id, report, from, to, q);
        if (offlineData) setData(offlineData);
      }
    } finally {
      setQuerying(false);
    }
  }, [report, from, to, q, branchId, enableCompare, compareFrom, compareTo, session?.company.id]);

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';
  const activeLabel = SALES_REPORTS.find((r) => r.id === report)?.label ?? 'Sales Report';

  return (
    <AppShell
      title="Sales Analysis & Reporting Suite"
      subtitle="All 10 comprehensive sales reports with period comparison, filtering, Excel, CSV & PDF exports"
      actions={
        data && (
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => exportToCsv(`sales-${report}`, data.columns, data.rows)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </button>
            <button
              type="button"
              onClick={() => exportToExcel(`sales-${report}`, activeLabel, data.columns, data.rows)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" /> Excel
            </button>
            <button
              type="button"
              onClick={() =>
                exportTableToPdf(
                  activeLabel,
                  `Period: ${from} to ${to}`,
                  data.columns,
                  data.rows,
                  session?.company.name ?? '263smartbooks'
                )
              }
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
      {/* 263 Accounts & POS Sales Report Query Dialog */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void loadReport();
        }}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden mb-5 no-print"
      >
        <div className="px-4 py-2.5 bg-[#0f172a] text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5 text-blue-400" />
            <span className="text-xs font-bold uppercase tracking-wider">
              Query Sales Analysis Report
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

        <div className="p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
              <span>Report Type:</span>
              <select
                value={report}
                onChange={(e) => {
                  setReport(e.target.value as typeof report);
                  setData(null);
                }}
                aria-label="Sales Report Type"
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {SALES_REPORTS.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
            <span>to</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
              <option value="">All Branches</option>
              {session?.branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
            <input placeholder="Customer / Item / Code filter..." value={q} onChange={(e) => setQ(e.target.value)} className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <label className="flex items-center gap-1.5 font-semibold">
              <input type="checkbox" checked={enableCompare} onChange={(e) => setEnableCompare(e.target.checked)} />
              Compare Period
            </label>
            {enableCompare && (
              <div className="flex items-center gap-1.5">
                <input type="date" value={compareFrom} onChange={(e) => setCompareFrom(e.target.value)} className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                <input type="date" value={compareTo} onChange={(e) => setCompareTo(e.target.value)} className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
              </div>
            )}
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
          Sales figures are hidden until queried. Choose one of the 10 reports, set your date range above, and click{' '}
          <span className="font-semibold text-slate-700 dark:text-slate-200">OK — Run Query</span>.
        </div>
      )}

      {/* Summary & Comparison Strip */}
      {data && data.summary && (
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-5">
          {data.summary.netSalesBase !== undefined ? (
            <>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                <div className="text-[11px] text-slate-500">Net Sales (Excl)</div>
                <div className="text-base font-bold font-mono-num">{formatMoney(Number(data.summary.netSalesBase ?? 0), baseCurr)}</div>
                {data.comparison && (
                  <div className="text-[11px] text-slate-500 font-mono-num">
                    Prior: {formatMoney(data.comparison.netSalesBase, baseCurr)}
                  </div>
                )}
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                <div className="text-[11px] text-slate-500">Cost of Goods Sold</div>
                <div className="text-base font-bold font-mono-num">{formatMoney(Number(data.summary.cogsBase ?? 0), baseCurr)}</div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                <div className="text-[11px] text-slate-500">Gross Profit</div>
                <div className="text-base font-bold font-mono-num text-emerald-600">{formatMoney(Number(data.summary.grossProfitBase ?? 0), baseCurr)}</div>
                {data.comparison && (
                  <div className="text-[11px] text-slate-500 font-mono-num">
                    Prior: {formatMoney(data.comparison.grossProfitBase, baseCurr)}
                  </div>
                )}
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                <div className="text-[11px] text-slate-500">Transactions</div>
                <div className="text-base font-bold font-mono-num">{data.summary.txCount ?? data.rows.length}</div>
              </div>
            </>
          ) : (
            Object.entries(data.summary).map(([k, v]) => (
              <div key={k} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                <div className="text-[11px] text-slate-500 uppercase">{k.replace(/([A-Z])/g, ' $1')}</div>
                <div className="text-base font-bold font-mono-num">
                  {typeof v === 'number' && k.toLowerCase().includes('base') ? formatMoney(v, baseCurr) : String(v)}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Report Table */}
      {data && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  {data.columns.map((c) => (
                    <th key={c.key} className={`p-3 font-semibold ${c.align === 'right' ? 'text-right' : 'text-left'}`}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row, idx) => (
                  <tr key={idx} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    {data.columns.map((c) => (
                      <td
                        key={c.key}
                        className={`p-3 ${c.align === 'right' ? 'text-right font-mono-num font-semibold' : ''}`}
                      >
                        {typeof row[c.key] === 'number' && !['qty', 'docs', 'txCount', 'count', 'marginPct', 'discountPct', 'itemCount', 'totalUnits', 'movementCount', 'debtorsCount', 'salesCount', 'refundsCount', 'cashiersActive', 'totalShifts', 'onHand', 'minLevel', 'damaged', 'sold30d', 'qtyChange', 'balanceAfter'].includes(c.key)
                          ? formatMoney(row[c.key] as number, baseCurr)
                          : c.key === 'marginPct'
                          ? `${row[c.key]}%`
                          : String(row[c.key] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
                {data.rows.length === 0 && (
                  <tr>
                    <td colSpan={data.columns.length || 5} className="p-8 text-center text-slate-500">
                      No matching sales records for the selected period.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </AppShell>
  );
}
