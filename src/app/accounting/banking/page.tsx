'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Plus } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { QueryPanel } from '@/components/QueryPanel';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';

export default function BankingPage() {
  const { session, notify } = useApp();
  const [bankAccounts, setBankAccounts] = useState<{ id: string; bankName: string; accountName: string; accountNumber: string; currencyCode: string; currentBalance: number }[]>([]);
  const [statementLines, setStatementLines] = useState<{ id: string; txDate: string; description: string; reference: string | null; amount: number; isReconciled: boolean }[]>([]);
  const [cashbookLines, setCashbookLines] = useState<{ id: string; debitBase: number; creditBase: number; account: { code: string; name: string }; journalEntry: { id: string; entryNumber: string; entryDate: string; description: string } }[]>([]);
  const [hasQueried, setHasQueried] = useState(false);
  const [queryLoading, setQueryLoading] = useState(false);
  const [stmtForm, setStmtForm] = useState({ bankAccountId: '', txDate: '2026-12-16', description: '', reference: '', amount: '' });

  const loadData = useCallback(async () => {
    setQueryLoading(true);
    try {
      const res = await fetch('/api/accounting/banking', { cache: 'no-store' });
      if (res.ok) {
        const d = await res.json();
        setBankAccounts(d.bankAccounts ?? []);
        setStatementLines(d.statementLines ?? []);
        setCashbookLines(d.cashbookLines ?? []);
        setHasQueried(true);
      }
    } finally {
      setQueryLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      if (session?.bankAccounts[0] && !stmtForm.bankAccountId) {
        setStmtForm((f) => ({ ...f, bankAccountId: session.bankAccounts[0].id }));
      }
    });
    return () => {
      active = false;
    };
  }, [session, stmtForm.bankAccountId]);

  const handleAddStatement = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/accounting/banking', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ADD_STATEMENT_LINE',
        ...stmtForm,
        amount: Number(stmtForm.amount),
      }),
    });
    if (res.ok) {
      notify('Bank statement line recorded.');
      setStmtForm((f) => ({ ...f, description: '', reference: '', amount: '' }));
      await loadData();
    }
  };

  const handleReconcile = async (id: string) => {
    const res = await fetch('/api/accounting/banking', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'RECONCILE', statementLineId: id }),
    });
    if (res.ok) {
      notify('Statement line reconciled.');
      await loadData();
    }
  };

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';

  return (
    <AppShell
      title="Cashbook & Bank Reconciliation"
      subtitle="Multi-currency bank accounts, cashbook ledger & statement reconciliation"
    >
      <form onSubmit={handleAddStatement} className="mb-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
        <select value={stmtForm.bankAccountId} onChange={(e) => setStmtForm({ ...stmtForm, bankAccountId: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
          {(session?.bankAccounts ?? []).map((b) => (
            <option key={b.id} value={b.id}>{b.bankName} ({b.currencyCode})</option>
          ))}
        </select>
        <input type="date" value={stmtForm.txDate} onChange={(e) => setStmtForm({ ...stmtForm, txDate: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
        <input required placeholder="Bank Statement Description" value={stmtForm.description} onChange={(e) => setStmtForm({ ...stmtForm, description: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
        <input type="number" step="0.01" required placeholder="Amount (+/-)" value={stmtForm.amount} onChange={(e) => setStmtForm({ ...stmtForm, amount: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
        <button type="submit" className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded bg-blue-600 text-white font-semibold">
          <Plus className="h-3.5 w-3.5" /> Add Statement Line
        </button>
      </form>

      <QueryPanel
        title="Query Bank Balances, Statements & Cashbook"
        hasQueried={hasQueried}
        loading={queryLoading}
        onQuery={() => void loadData()}
        onHide={() => {
          setHasQueried(false);
          setBankAccounts([]);
          setStatementLines([]);
          setCashbookLines([]);
        }}
        emptyMessage="Bank balances, statement lines, and cashbook figures are hidden until queried."
      />

      {hasQueried && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
            {bankAccounts.map((b) => (
              <div key={b.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                <div className="text-xs text-slate-500">{b.bankName} • {b.accountNumber}</div>
                <div className="font-bold text-sm mt-0.5">{b.accountName}</div>
                <div className="text-lg font-bold font-mono-num text-emerald-600 mt-2">
                  {formatMoney(b.currentBalance, b.currencyCode)}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <h3 className="text-sm font-bold mb-3">Bank Statement Lines</h3>
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
              <tr><th className="py-2">Date</th><th className="py-2">Description</th><th className="py-2 text-right">Amount</th><th className="py-2 text-right">Status</th></tr>
            </thead>
            <tbody>
              {statementLines.map((s) => (
                <tr key={s.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                  <td className="py-2 font-mono-num">{new Date(s.txDate).toISOString().slice(0, 10)}</td>
                  <td className="py-2">{s.description}</td>
                  <td className="py-2 text-right font-mono-num font-semibold">{formatMoney(s.amount, baseCurr)}</td>
                  <td className="py-2 text-right">
                    {s.isReconciled ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600 font-semibold">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Matched
                      </span>
                    ) : (
                      <button type="button" onClick={() => void handleReconcile(s.id)} className="px-2 py-0.5 rounded bg-slate-900 text-white text-[11px]">
                        Reconcile
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {statementLines.length === 0 && (
                <tr><td colSpan={4} className="py-6 text-center text-slate-400">No bank statement lines entered yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <h3 className="text-sm font-bold mb-3">Cashbook Ledger (Posted Cash & Bank)</h3>
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
              <tr><th className="py-2">Date</th><th className="py-2">Account</th><th className="py-2">Narration</th><th className="py-2 text-right">In (DR)</th><th className="py-2 text-right">Out (CR)</th></tr>
            </thead>
            <tbody>
              {cashbookLines.map((c) => (
                <tr key={c.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                  <td className="py-2 font-mono-num">{new Date(c.journalEntry.entryDate).toISOString().slice(0, 10)}</td>
                  <td className="py-2 font-mono-num">{c.account.code}</td>
                  <td className="py-2 truncate max-w-[180px]">{c.journalEntry.description}</td>
                  <td className="py-2 text-right font-mono-num text-emerald-600">{c.debitBase > 0 ? formatMoney(c.debitBase, baseCurr) : ''}</td>
                  <td className="py-2 text-right font-mono-num text-red-600">{c.creditBase > 0 ? formatMoney(c.creditBase, baseCurr) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      </>
      )}
    </AppShell>
  );
}
