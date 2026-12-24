'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Wrench,
  Eye,
  X,
  ArrowLeftRight,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';

interface IntegrationSummary {
  syncedCount: number;
  pendingCount: number;
  failedCount: number;
  resolvedCount: number;
  totalPosNetBase: number;
  totalGlPostedBase: number;
  reconciliationVarianceBase: number;
  cashTotalBase: number;
  bankTotalBase: number;
  mobileMoneyTotalBase: number;
  creditTotalBase: number;
  vatOutputBase: number;
  unlinkedPosCount: number;
  unbalancedJournalCount: number;
}

interface DailyReconRow {
  key: string;
  date: string;
  branchId: string;
  branchName: string;
  posCount: number;
  posVoidedCount: number;
  posGrossSalesBase: number;
  posRefundsBase: number;
  posNetBase: number;
  posVatBase: number;
  glPostedBase: number;
  cashBase: number;
  bankBase: number;
  mobileMoneyBase: number;
  creditBase: number;
  varianceBase: number;
  status: 'MATCHED' | 'VARIANCE';
}

interface IntegrationEventRow {
  id: string;
  posSaleId: string | null;
  receiptNumber: string | null;
  clientTxId: string | null;
  branchName: string;
  eventType: string;
  status: 'SYNCED' | 'PENDING' | 'FAILED' | 'RESOLVED';
  journalEntryId: string | null;
  journalEntryNumber: string | null;
  totalBase: number;
  taxBase: number;
  cashBase: number;
  bankBase: number;
  mobileMoneyBase: number;
  creditBase: number;
  attempts: number;
  lastError: string | null;
  payloadJson: unknown;
  resolutionNotes: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  syncedAt: string | null;
  createdAt: string;
}

export default function PosAccountsIntegrationPage() {
  const { session, notify } = useApp();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [branchId, setBranchId] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(false);

  React.useEffect(() => {
    const d = new Date();
    const start = new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10);
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0).toISOString().slice(0, 10);
    Promise.resolve().then(() => {
      setFrom((p) => p || start);
      setTo((p) => p || end);
    });
  }, []);

  const [summary, setSummary] = useState<IntegrationSummary | null>(null);
  const [dailyRows, setDailyRows] = useState<DailyReconRow[]>([]);
  const [events, setEvents] = useState<IntegrationEventRow[]>([]);
  const [inspectEvent, setInspectEvent] = useState<IntegrationEventRow | null>(null);
  const [resolveNotes, setResolveNotes] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadIntegration = useCallback(async () => {
    if (!from || !to) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ from, to });
      if (branchId) qs.set('branchId', branchId);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (q.trim()) qs.set('q', q.trim());
      const res = await fetch(`/api/integrations/pos?${qs.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const d = await res.json();
        setSummary(d.summary);
        setDailyRows(d.dailyReconciliation ?? []);
        setEvents(d.events ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [from, to, branchId, statusFilter, q]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadIntegration();
    });
    return () => {
      active = false;
    };
  }, [loadIntegration]);

  const handleBackfillReconcile = async () => {
    setBusyId('reconcile');
    try {
      const res = await fetch('/api/integrations/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'RECONCILE_BACKFILL' }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Reconciliation failed', 'error');
        return;
      }
      notify(
        `Scanned ${d.scannedSales} POS transaction(s). Recorded ${d.createdEvents} missing sync log(s); ${d.unmatchedSales} unmatched.`
      );
      await loadIntegration();
    } finally {
      setBusyId(null);
    }
  };

  const handleRetry = async (ev: IntegrationEventRow) => {
    setBusyId(ev.id);
    try {
      const res = await fetch('/api/integrations/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'RETRY_EVENT', eventId: ev.id }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Retry failed', 'error');
        await loadIntegration();
        return;
      }
      notify(
        d.deduplicated
          ? 'Duplicate prevented: Transaction was already synced to 263 Accounts.'
          : `Retried safely & posted to 263 Accounts (${d.sale?.receiptNumber ?? 'Synced'}).`
      );
      await loadIntegration();
    } finally {
      setBusyId(null);
    }
  };

  const handleResolve = async (ev: IntegrationEventRow) => {
    if (resolveNotes.trim().length < 4) {
      notify('Enter investigation/resolution notes (at least 4 characters).', 'error');
      return;
    }
    setBusyId(ev.id);
    try {
      const res = await fetch('/api/integrations/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'RESOLVE_EVENT',
          eventId: ev.id,
          resolutionNotes: resolveNotes.trim(),
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Failed to resolve event', 'error');
        return;
      }
      notify(`Integration event marked RESOLVED.`);
      setInspectEvent(null);
      setResolveNotes('');
      await loadIntegration();
    } finally {
      setBusyId(null);
    }
  };

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';

  return (
    <AppShell
      title="263 POS ↔ 263 Accounts Integration & Reconciliation"
      subtitle="Atomic POS-to-GL bridge, duplicate prevention, channel clearing (Cash / Bank / Mobile Money), and error resolution"
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busyId === 'reconcile'}
            onClick={() => void handleBackfillReconcile()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-[#0f172a] text-white dark:bg-blue-600 disabled:opacity-50"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            {busyId === 'reconcile' ? 'Reconciling...' : 'Run POS ↔ GL Reconciliation'}
          </button>
        </div>
      }
    >
      {/* Inspect & Resolve Modal */}
      {inspectEvent && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-xl border border-slate-300 dark:border-slate-700 shadow-2xl overflow-hidden text-xs">
            <div className="bg-[#0f172a] text-white px-4 py-3 flex items-center justify-between">
              <span className="font-bold">
                Integration Event Investigation — {inspectEvent.receiptNumber ?? inspectEvent.clientTxId ?? inspectEvent.id}
              </span>
              <button type="button" onClick={() => setInspectEvent(null)} className="p-1 hover:bg-white/10 rounded">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50 dark:bg-slate-800/60 p-3 rounded border border-slate-200 dark:border-slate-700">
                <div>
                  <span className="text-slate-500 block">Status</span>
                  <strong>{inspectEvent.status}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Event Type</span>
                  <strong>{inspectEvent.eventType}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">GL Journal #</span>
                  <strong className="font-mono-num">{inspectEvent.journalEntryNumber ?? 'Not Posted'}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Attempts</span>
                  <strong className="font-mono-num">{inspectEvent.attempts}</strong>
                </div>
              </div>

              {inspectEvent.lastError && (
                <div className="p-3 rounded bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300">
                  <strong>Last Sync Error:</strong> {inspectEvent.lastError}
                </div>
              )}

              <div>
                <div className="font-semibold mb-1">Stored POS Payload (Safe Retry Snapshot)</div>
                <pre className="p-3 rounded bg-slate-950 text-emerald-300 text-[11px] overflow-x-auto max-h-52">
                  {JSON.stringify(inspectEvent.payloadJson ?? {}, null, 2)}
                </pre>
              </div>

              {inspectEvent.status === 'FAILED' || inspectEvent.status === 'PENDING' ? (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <label className="block font-semibold">Resolution / Investigation Notes</label>
                  <textarea
                    rows={2}
                    placeholder="Document root cause & corrective action before marking resolved..."
                    value={resolveNotes}
                    onChange={(e) => setResolveNotes(e.target.value)}
                    className="w-full px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <div className="flex justify-end gap-2">
                    {inspectEvent.payloadJson != null && (
                      <button
                        type="button"
                        disabled={busyId === inspectEvent.id}
                        onClick={() => void handleRetry(inspectEvent)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-blue-600 text-white font-semibold"
                      >
                        <RefreshCw className="h-3.5 w-3.5" /> Retry Safe Post to 263 Accounts
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === inspectEvent.id}
                      onClick={() => void handleResolve(inspectEvent)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-emerald-600 text-white font-semibold"
                    >
                      <Wrench className="h-3.5 w-3.5" /> Mark Resolved
                    </button>
                  </div>
                </div>
              ) : (
                inspectEvent.resolutionNotes && (
                  <div className="p-3 rounded bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs">
                    <strong>Resolved by {inspectEvent.resolvedByName}:</strong> {inspectEvent.resolutionNotes}
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="mb-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-wrap items-end gap-3 text-xs">
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">From</label>
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">To</label>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Branch</label>
          <select
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="">All Branches</option>
            {session?.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} — {b.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Status</label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="ALL">All Statuses</option>
            <option value="SYNCED">Synced</option>
            <option value="PENDING">Pending</option>
            <option value="FAILED">Failed</option>
            <option value="RESOLVED">Resolved</option>
          </select>
        </div>
        <div className="flex-1 min-w-[180px]">
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Search Reference</label>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Receipt #, Journal #, Client Tx ID..."
            className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
        </div>
        <button
          type="button"
          onClick={() => void loadIntegration()}
          disabled={loading}
          className="px-4 py-1.5 rounded bg-blue-600 text-white font-semibold"
        >
          {loading ? 'Loading...' : 'Refresh'}
        </button>
      </div>

      {/* KPI Summary Cards */}
      {summary && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-slate-500 font-semibold mb-1">Integration Queue Status</div>
            <div className="flex items-center gap-3 font-mono-num text-sm font-bold">
              <span className="text-emerald-600">{summary.syncedCount} Synced</span>
              <span className="text-amber-600">{summary.pendingCount} Pending</span>
              <span className={summary.failedCount > 0 ? 'text-red-600' : 'text-slate-400'}>
                {summary.failedCount} Failed
              </span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              {summary.resolvedCount} manually resolved • {summary.unlinkedPosCount} unlinked POS rows
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-slate-500 font-semibold mb-1">POS vs 263 Accounts Reconciliation</div>
            <div className="font-mono-num text-sm font-bold">
              POS {formatMoney(summary.totalPosNetBase, baseCurr)} / GL {formatMoney(summary.totalGlPostedBase, baseCurr)}
            </div>
            <div className="mt-1 flex items-center gap-1.5">
              {Math.abs(summary.reconciliationVarianceBase) < 0.02 && summary.unbalancedJournalCount === 0 ? (
                <span className="inline-flex items-center gap-1 text-emerald-600 font-semibold">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Reconciled (Variance {formatMoney(0, baseCurr)})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-red-600 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" /> Variance {formatMoney(summary.reconciliationVarianceBase, baseCurr)}
                </span>
              )}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-slate-500 font-semibold mb-1">Payment Channel GL Split</div>
            <div className="space-y-0.5 font-mono-num">
              <div className="flex justify-between">
                <span>1000 Cash on Hand:</span>
                <strong>{formatMoney(summary.cashTotalBase, baseCurr)}</strong>
              </div>
              <div className="flex justify-between">
                <span>1010 Bank / Card / ZIPIT:</span>
                <strong>{formatMoney(summary.bankTotalBase, baseCurr)}</strong>
              </div>
              <div className="flex justify-between">
                <span>1030 Mobile Money Clearing:</span>
                <strong>{formatMoney(summary.mobileMoneyTotalBase, baseCurr)}</strong>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-slate-500 font-semibold mb-1">AR Credit &amp; VAT Output</div>
            <div className="space-y-0.5 font-mono-num">
              <div className="flex justify-between">
                <span>1100 On-Account AR:</span>
                <strong>{formatMoney(summary.creditTotalBase, baseCurr)}</strong>
              </div>
              <div className="flex justify-between">
                <span>2100 POS Output VAT:</span>
                <strong>{formatMoney(summary.vatOutputBase, baseCurr)}</strong>
              </div>
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>Unbalanced GL Journals:</span>
                <strong>{summary.unbalancedJournalCount}</strong>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Daily POS vs GL Reconciliation Table */}
      <div className="mb-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold">Daily 263 POS vs 263 Accounts Reconciliation</h2>
          <span className="text-[11px] text-slate-500">Comparing active POS sales/returns vs posted GL journals by branch &amp; channel</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="p-2.5 text-left">Date</th>
                <th className="p-2.5 text-left">Branch</th>
                <th className="p-2.5 text-right">POS Tx</th>
                <th className="p-2.5 text-right">Cash (1000)</th>
                <th className="p-2.5 text-right">Bank/Card (1010)</th>
                <th className="p-2.5 text-right">Mobile Money (1030)</th>
                <th className="p-2.5 text-right">On Account (1100)</th>
                <th className="p-2.5 text-right">POS Net</th>
                <th className="p-2.5 text-right">GL Posted</th>
                <th className="p-2.5 text-right">Variance</th>
                <th className="p-2.5 text-center">Recon</th>
              </tr>
            </thead>
            <tbody>
              {dailyRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="p-6 text-center text-slate-400">
                    No POS transactions recorded in this date range.
                  </td>
                </tr>
              ) : (
                dailyRows.map((r) => (
                  <tr key={r.key} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-2.5 font-mono-num">{r.date}</td>
                    <td className="p-2.5 font-semibold">{r.branchName}</td>
                    <td className="p-2.5 text-right font-mono-num">
                      {r.posCount} {r.posVoidedCount > 0 ? `(${r.posVoidedCount} void)` : ''}
                    </td>
                    <td className="p-2.5 text-right font-mono-num">{formatMoney(r.cashBase, baseCurr)}</td>
                    <td className="p-2.5 text-right font-mono-num">{formatMoney(r.bankBase, baseCurr)}</td>
                    <td className="p-2.5 text-right font-mono-num">{formatMoney(r.mobileMoneyBase, baseCurr)}</td>
                    <td className="p-2.5 text-right font-mono-num">{formatMoney(r.creditBase, baseCurr)}</td>
                    <td className="p-2.5 text-right font-mono-num font-bold">{formatMoney(r.posNetBase, baseCurr)}</td>
                    <td className="p-2.5 text-right font-mono-num font-bold">{formatMoney(r.glPostedBase, baseCurr)}</td>
                    <td className="p-2.5 text-right font-mono-num">{formatMoney(r.varianceBase, baseCurr)}</td>
                    <td className="p-2.5 text-center">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          r.status === 'MATCHED'
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                            : 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Integration Event Log */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold">POS ↔ Accounts Integration Event Log</h2>
          <span className="text-[11px] text-slate-500">{events.length} event(s) displayed</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="p-2.5 text-left">Timestamp</th>
                <th className="p-2.5 text-left">Event</th>
                <th className="p-2.5 text-left">POS Receipt #</th>
                <th className="p-2.5 text-left">GL Journal #</th>
                <th className="p-2.5 text-left">Idempotency Ref</th>
                <th className="p-2.5 text-right">Amount</th>
                <th className="p-2.5 text-center">Status</th>
                <th className="p-2.5 text-left">Error / Notes</th>
                <th className="p-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {events.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-6 text-center text-slate-400">
                    No integration events found. Process a POS sale or click &ldquo;Run POS ↔ GL Reconciliation&rdquo; above.
                  </td>
                </tr>
              ) : (
                events.map((ev) => (
                  <tr key={ev.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-2.5 font-mono-num text-[11px]">
                      {ev.createdAt.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="p-2.5 font-semibold">{ev.eventType}</td>
                    <td className="p-2.5 font-mono-num font-bold">{ev.receiptNumber ?? '—'}</td>
                    <td className="p-2.5 font-mono-num">{ev.journalEntryNumber ?? '—'}</td>
                    <td className="p-2.5 font-mono-num text-[11px] text-slate-500 max-w-[140px] truncate">
                      {ev.clientTxId ?? '—'}
                    </td>
                    <td className="p-2.5 text-right font-mono-num font-semibold">
                      {formatMoney(ev.totalBase, baseCurr)}
                    </td>
                    <td className="p-2.5 text-center">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          ev.status === 'SYNCED'
                            ? 'bg-emerald-100 text-emerald-700'
                            : ev.status === 'FAILED'
                              ? 'bg-red-100 text-red-700'
                              : ev.status === 'RESOLVED'
                                ? 'bg-blue-100 text-blue-700'
                                : 'bg-amber-100 text-amber-700'
                        }`}
                      >
                        {ev.status}
                      </span>
                    </td>
                    <td className="p-2.5 max-w-[220px] truncate text-slate-500">
                      {ev.lastError ?? ev.resolutionNotes ?? 'Synced atomically'}
                    </td>
                    <td className="p-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setInspectEvent(ev);
                            setResolveNotes('');
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Eye className="h-3 w-3" /> Inspect
                        </button>
                        {(ev.status === 'FAILED' || ev.status === 'PENDING') && ev.payloadJson != null && (
                          <button
                            type="button"
                            disabled={busyId === ev.id}
                            onClick={() => void handleRetry(ev)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-600 text-white font-semibold"
                          >
                            <RefreshCw className="h-3 w-3" /> Retry
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
