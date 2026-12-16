'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';
import { exportToCsv, exportToExcel, exportTableToPdf } from '@/lib/export-utils';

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
    summary: { netSalesBase: number; cogsBase: number; grossProfitBase: number; txCount: number };
    comparison: { netSalesBase: number; cogsBase: number; grossProfitBase: number; txCount: number } | null;
  } | null>(null);

  const loadReport = useCallback(async () => {
    const qs = new URLSearchParams({ report, from, to, q });
    if (branchId) qs.set('branchId', branchId);
    if (enableCompare) {
      qs.set('compareFrom', compareFrom);
      qs.set('compareTo', compareTo);
    }
    const res = await fetch(`/api/reports/sales?${qs.toString()}`, { cache: 'no-store' });
    if (res.ok) setData(await res.json());
  }, [report, from, to, q, branchId, enableCompare, compareFrom, compareTo]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadReport();
    });
    return () => {
      active = false;
    };
  }, [loadReport]);

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';
  const activeLabel = SALES_REPORTS.find((r) => r.id === report)?.label ?? 'Sales Report';

  return (
    <AppShell
      title="Sales Analysis & Reporting Suite"
      subtitle="All 10 Pastel-grade sales reports with period comparison, filtering, Excel, CSV & PDF exports"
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
      {/* 10 Report Selector Pills */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-4">
        {SALES_REPORTS.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => setReport(r.id)}
            className={`text-left px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
              report === r.id
                ? 'bg-slate-900 text-white dark:bg-blue-600'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      {/* Filters & Period Comparison */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 mb-5 flex flex-wrap items-center gap-3 text-xs">
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
        <span>to</span>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
        <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
          <option value="">All Branches</option>
          {session?.branches.map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </select>
        <input placeholder="Search report rows..." value={q} onChange={(e) => setQ(e.target.value)} className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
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
      </div>

      {/* Summary & Comparison Strip */}
      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
            <div className="text-[11px] text-slate-500">Net Sales (Excl)</div>
            <div className="text-base font-bold font-mono-num">{formatMoney(data.summary.netSalesBase, baseCurr)}</div>
            {data.comparison && (
              <div className="text-[11px] text-slate-500 font-mono-num">
                Prior: {formatMoney(data.comparison.netSalesBase, baseCurr)}
              </div>
            )}
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
            <div className="text-[11px] text-slate-500">Cost of Goods Sold</div>
            <div className="text-base font-bold font-mono-num">{formatMoney(data.summary.cogsBase, baseCurr)}</div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
            <div className="text-[11px] text-slate-500">Gross Profit</div>
            <div className="text-base font-bold font-mono-num text-emerald-600">{formatMoney(data.summary.grossProfitBase, baseCurr)}</div>
            {data.comparison && (
              <div className="text-[11px] text-slate-500 font-mono-num">
                Prior: {formatMoney(data.comparison.grossProfitBase, baseCurr)}
              </div>
            )}
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
            <div className="text-[11px] text-slate-500">Transactions</div>
            <div className="text-base font-bold font-mono-num">{data.summary.txCount}</div>
          </div>
        </div>
      )}

      {/* Report Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                {(data?.columns ?? []).map((c) => (
                  <th key={c.key} className={`p-3 font-semibold ${c.align === 'right' ? 'text-right' : 'text-left'}`}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(data?.rows ?? []).map((row, idx) => (
                <tr key={idx} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                  {data!.columns.map((c) => (
                    <td
                      key={c.key}
                      className={`p-3 ${c.align === 'right' ? 'text-right font-mono-num font-semibold' : ''}`}
                    >
                      {typeof row[c.key] === 'number' && !['qty', 'docs', 'txCount', 'count', 'marginPct'].includes(c.key)
                        ? formatMoney(row[c.key] as number, baseCurr)
                        : c.key === 'marginPct'
                        ? `${row[c.key]}%`
                        : String(row[c.key] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
              {(data?.rows ?? []).length === 0 && (
                <tr>
                  <td colSpan={data?.columns.length || 5} className="p-8 text-center text-slate-500">
                    No matching sales records for the selected period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
