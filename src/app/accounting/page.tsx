'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RotateCcw, Lock, Unlock, Pencil, Trash2, ListFilter, Search } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { QueryPanel } from '@/components/QueryPanel';
import { SystematicSearchModal } from '@/components/SystematicSearchModal';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';

interface AccountRow {
  id: string;
  code: string;
  name: string;
  type: string;
  subType: string | null;
  systemRole: string;
  isControlAccount?: boolean;
  isActive?: boolean;
  totalDebit: number;
  totalCredit: number;
  netBalance: number;
}

interface JournalRow {
  id: string;
  entryNumber: string;
  entryDate: string;
  reference: string | null;
  description: string;
  sourceType: string;
  status: string;
  totalDebitBase: number;
  totalCreditBase: number;
  lines: {
    id: string;
    debitBase: number;
    creditBase: number;
    description: string | null;
    account: { code: string; name: string };
  }[];
}

interface PeriodRow {
  id: string;
  name: string;
  fiscalYear: number;
  periodNumber: number;
  startDate: string;
  endDate: string;
  status: 'OPEN' | 'CLOSED';
}

export default function AccountingPage() {
  const { session, notify } = useApp();
  const [tab, setTab] = useState<'coa' | 'journals' | 'periods'>('coa');
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [journals, setJournals] = useState<JournalRow[]>([]);
  const [periods, setPeriods] = useState<PeriodRow[]>([]);
  const [hasQueried, setHasQueried] = useState(false);
  const [queryLoading, setQueryLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [showCoaSearchModal, setShowCoaSearchModal] = useState(false);
  const [showAccForm, setShowAccForm] = useState(false);
  const [editingAccId, setEditingAccId] = useState<string | null>(null);
  const [showJnlForm, setShowJnlForm] = useState(false);

  const [accForm, setAccForm] = useState({ code: '', name: '', type: 'EXPENSE', subType: 'Operating Expense' });
  const [jnlDate, setJnlDate] = useState('2026-12-16');
  const [jnlDesc, setJnlDesc] = useState('');
  const [jnlRef, setJnlRef] = useState('');
  const [jnlLines, setJnlLines] = useState([
    { accountId: '', description: '', debitForeign: 0, creditForeign: 0 },
    { accountId: '', description: '', debitForeign: 0, creditForeign: 0 },
  ]);

  const loadAccountOptions = useCallback(async () => {
    const aRes = await fetch('/api/accounting/accounts', { cache: 'no-store' });
    if (aRes.ok) {
      const a = await aRes.json();
      setAccounts(a.accounts ?? []);
      if (a.accounts?.length >= 2) {
        setJnlLines((prev) =>
          prev.map((l, idx) => (l.accountId ? l : { ...l, accountId: a.accounts[idx]?.id ?? a.accounts[0].id }))
        );
      }
    }
  }, []);

  const loadData = useCallback(async () => {
    setQueryLoading(true);
    try {
      const [aRes, jRes, pRes] = await Promise.all([
        fetch('/api/accounting/accounts', { cache: 'no-store' }),
        fetch('/api/accounting/journals', { cache: 'no-store' }),
        fetch('/api/accounting/periods', { cache: 'no-store' }),
      ]);
      if (aRes.ok) {
        const a = await aRes.json();
        setAccounts(a.accounts ?? []);
        if (a.accounts?.length >= 2) {
          setJnlLines((prev) =>
            prev.map((l, idx) => (l.accountId ? l : { ...l, accountId: a.accounts[idx]?.id ?? a.accounts[0].id }))
          );
        }
      }
      if (jRes.ok) setJournals((await jRes.json()).entries ?? []);
      if (pRes.ok) setPeriods((await pRes.json()).periods ?? []);
      setHasQueried(true);
    } finally {
      setQueryLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      if (typeof window !== 'undefined') {
        const t = new URLSearchParams(window.location.search).get('tab');
        if (t === 'journals' || t === 'periods' || t === 'coa') {
          setTab(t);
        }
      }
      void loadAccountOptions();
    });
    return () => {
      active = false;
    };
  }, [loadAccountOptions]);

  const totalDr = jnlLines.reduce((s, l) => s + (l.debitForeign || 0), 0);
  const totalCr = jnlLines.reduce((s, l) => s + (l.creditForeign || 0), 0);
  const isBalanced = Math.abs(totalDr - totalCr) < 0.01 && totalDr > 0;

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const isEdit = Boolean(editingAccId);
    const res = await fetch('/api/accounting/accounts', {
      method: isEdit ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        isEdit ? { id: editingAccId, name: accForm.name, subType: accForm.subType } : accForm
      ),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? `Failed to ${isEdit ? 'update' : 'add'} GL account`, 'error');
      return;
    }
    notify(`GL Account ${d.account.code} ${isEdit ? 'updated' : 'created'}.`);
    setShowAccForm(false);
    setEditingAccId(null);
    setAccForm({ code: '', name: '', type: 'EXPENSE', subType: 'Operating Expense' });
    await loadData();
  };

  const handleDeleteAccount = async (a: AccountRow) => {
    const res = await fetch(`/api/accounting/accounts?id=${encodeURIComponent(a.id)}`, {
      method: 'DELETE',
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Cannot delete account', 'error');
      return;
    }
    notify(`Deleted GL account ${a.code}.`);
    await loadData();
  };

  const startEditAccount = (a: AccountRow) => {
    setEditingAccId(a.id);
    setAccForm({ code: a.code, name: a.name, type: a.type, subType: a.subType ?? '' });
    setTab('coa');
    setShowAccForm(true);
  };

  const handlePostJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isBalanced) {
      notify('Journal entry must balance (Debits must equal Credits).', 'error');
      return;
    }
    const res = await fetch('/api/accounting/journals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'POST',
        entryDate: jnlDate,
        reference: jnlRef || undefined,
        description: jnlDesc,
        currencyCode: session?.company.baseCurrencyCode ?? 'USD',
        lines: jnlLines,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to post journal', 'error');
      return;
    }
    if (d.pendingApproval) {
      notify('Journal exceeded approval threshold and was sent to the Security Approvals queue.', 'info');
      setShowJnlForm(false);
      return;
    }
    notify(`Journal ${d.entry.entryNumber} posted.`);
    setShowJnlForm(false);
    setJnlDesc('');
    setJnlRef('');
    await loadData();
  };

  const handleReverseJournal = async (id: string) => {
    const res = await fetch('/api/accounting/journals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'REVERSE', journalEntryId: id, reason: 'Authorised accounting reversal' }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Reversal failed', 'error');
      return;
    }
    notify(`Posted reversal entry ${d.entry.entryNumber}.`);
    await loadData();
  };

  const togglePeriod = async (p: PeriodRow) => {
    const nextStatus = p.status === 'OPEN' ? 'CLOSED' : 'OPEN';
    const res = await fetch('/api/accounting/periods', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ periodId: p.id, status: nextStatus }),
    });
    if (res.ok) {
      notify(`${p.name} marked ${nextStatus}.`);
      await loadData();
    }
  };

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';

  return (
    <AppShell
      title="Accounting & General Ledger"
      subtitle="Double-entry Chart of Accounts, Balanced Journals, Reversals & Fiscal Periods"
      actions={
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              void loadAccountOptions();
              setShowCoaSearchModal(true);
            }}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300"
          >
            <Search className="h-3.5 w-3.5" /> Search GL Accounts (A–Z)
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingAccId(null);
              setAccForm({ code: '', name: '', type: 'EXPENSE', subType: 'Operating Expense' });
              setTab('coa');
              setShowAccForm((v) => !v);
            }}
            className="px-3 py-1.5 rounded-md text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            + GL Account
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('journals');
              setJnlDesc('Opening Balances');
              setJnlRef('OB-START');
              setShowJnlForm(true);
            }}
            className="px-3 py-1.5 rounded-md text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            Opening Balances
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('journals');
              setShowJnlForm((v) => !v);
            }}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold bg-blue-600 text-white"
          >
            <Plus className="h-3.5 w-3.5" /> Post Journal Entry
          </button>
        </div>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 shadow-sm">
        <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
          <span>Accounting View:</span>
          <select
            value={tab}
            onChange={(e) => setTab(e.target.value as 'coa' | 'journals' | 'periods')}
            aria-label="Accounting Section"
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="coa">Chart of Accounts</option>
            <option value="journals">General Ledger &amp; Journals</option>
            <option value="periods">Fiscal Periods</option>
          </select>
        </label>
      </div>

      {showAccForm && (
        <form onSubmit={handleAddAccount} className="mb-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
          <input required disabled={Boolean(editingAccId)} placeholder="Code (e.g. 6600)" value={accForm.code} onChange={(e) => setAccForm({ ...accForm, code: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60" />
          <input required placeholder="Account Name" value={accForm.name} onChange={(e) => setAccForm({ ...accForm, name: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          <select disabled={Boolean(editingAccId)} value={accForm.type} onChange={(e) => setAccForm({ ...accForm, type: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60">
            <option value="ASSET">Asset</option>
            <option value="LIABILITY">Liability</option>
            <option value="EQUITY">Equity</option>
            <option value="INCOME">Income</option>
            <option value="COGS">COGS</option>
            <option value="EXPENSE">Expense</option>
          </select>
          <input placeholder="Sub-Type" value={accForm.subType} onChange={(e) => setAccForm({ ...accForm, subType: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          <button type="submit" className="px-4 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold">
            {editingAccId ? 'Update Account' : 'Add Account'}
          </button>
        </form>
      )}

      {showJnlForm && (
        <form onSubmit={handlePostJournal} className="mb-6 bg-white dark:bg-slate-900 border-2 border-blue-600/30 rounded-lg p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input type="date" value={jnlDate} onChange={(e) => setJnlDate(e.target.value)} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input required placeholder="Journal Narration / Description" value={jnlDesc} onChange={(e) => setJnlDesc(e.target.value)} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input placeholder="Reference" value={jnlRef} onChange={(e) => setJnlRef(e.target.value)} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>

          <table className="w-full border border-slate-200 dark:border-slate-800">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className="p-2 text-left">GL Account</th>
                <th className="p-2 text-left">Line Note</th>
                <th className="p-2 text-right w-32">Debit</th>
                <th className="p-2 text-right w-32">Credit</th>
              </tr>
            </thead>
            <tbody>
              {jnlLines.map((l, idx) => (
                <tr key={idx} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="p-2">
                    <select
                      value={l.accountId}
                      onChange={(e) =>
                        setJnlLines((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, accountId: e.target.value } : r))
                        )
                      }
                      className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      {accounts
                .filter((a) => {
                  const q = search.trim().toLowerCase();
                  return !q || a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q);
                })
                .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="p-2">
                    <input
                      value={l.description}
                      onChange={(e) =>
                        setJnlLines((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, description: e.target.value } : r))
                        )
                      }
                      className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </td>
                  <td className="p-2">
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={l.debitForeign}
                      onChange={(e) =>
                        setJnlLines((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, debitForeign: Number(e.target.value), creditForeign: 0 } : r
                          )
                        )
                      }
                      className="w-full text-right px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </td>
                  <td className="p-2">
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={l.creditForeign}
                      onChange={(e) =>
                        setJnlLines((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, creditForeign: Number(e.target.value), debitForeign: 0 } : r
                          )
                        )
                      }
                      className="w-full text-right px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() =>
                setJnlLines((prev) => [
                  ...prev,
                  { accountId: accounts[0]?.id ?? '', description: '', debitForeign: 0, creditForeign: 0 },
                ])
              }
              className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700"
            >
              + Add Row
            </button>
            <div className="flex items-center gap-4">
              <span className={`font-mono-num font-bold ${isBalanced ? 'text-emerald-600' : 'text-red-600'}`}>
                DR: {formatMoney(totalDr, baseCurr)} | CR: {formatMoney(totalCr, baseCurr)}{' '}
                {isBalanced ? '(Balanced)' : '(Unbalanced)'}
              </span>
              <button
                type="submit"
                disabled={!isBalanced}
                className="px-4 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold disabled:opacity-40"
              >
                Post Balanced Journal
              </button>
            </div>
          </div>
        </form>
      )}

      <QueryPanel
        title="Query General Ledger, Chart of Accounts & Fiscal Periods"
        hasQueried={hasQueried}
        loading={queryLoading}
        onQuery={() => void loadData()}
        onHide={() => {
          setHasQueried(false);
          setJournals([]);
          setPeriods([]);
        }}
        emptyMessage="Account balances and General Ledger journal entries are hidden until queried."
      >
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by account code, name, or journal description..."
          className="w-full sm:w-auto sm:flex-1 min-w-0 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
        />
        <button
          type="button"
          onClick={() => {
            void loadAccountOptions();
            setShowCoaSearchModal(true);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-bold"
        >
          <Search className="h-3.5 w-3.5" /> Search A–Z
        </button>
      </QueryPanel>

      {hasQueried && tab === 'coa' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
              <tr>
                <th className="p-3">Code</th>
                <th className="p-3">Account Name</th>
                <th className="p-3">Type</th>
                <th className="p-3">Sub-Type</th>
                <th className="p-3 text-right">Total Debit</th>
                <th className="p-3 text-right">Total Credit</th>
                <th className="p-3 text-right">Net Balance</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {accounts
                .filter((a) => {
                  const q = search.trim().toLowerCase();
                  return !q || a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q);
                })
                .map((a) => (
                <tr key={a.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                  <td className="p-3 font-mono-num font-bold">{a.code}</td>
                  <td className="p-3 font-semibold">{a.name}</td>
                  <td className="p-3">
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold">
                      {a.type}
                    </span>
                  </td>
                  <td className="p-3 text-slate-500">{a.subType ?? '-'}</td>
                  <td className="p-3 text-right font-mono-num">{formatMoney(a.totalDebit, baseCurr)}</td>
                  <td className="p-3 text-right font-mono-num">{formatMoney(a.totalCredit, baseCurr)}</td>
                  <td className="p-3 text-right font-mono-num font-bold">{formatMoney(a.netBalance, baseCurr)}</td>
                  <td className="p-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        title="View GL Activity"
                        onClick={() => {
                          setSearch(a.code);
                          setTab('journals');
                        }}
                        className="p-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <ListFilter className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title="Edit Account"
                        onClick={() => startEditAccount(a)}
                        className="p-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      {!a.isControlAccount && a.systemRole === 'NONE' && (
                        <button
                          type="button"
                          title="Delete Account"
                          onClick={() => void handleDeleteAccount(a)}
                          className="p-1 rounded border border-red-200 text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {hasQueried && tab === 'journals' && (
        <div className="space-y-3">
          {journals
            .filter((j) => {
              const q = search.trim().toLowerCase();
              return (
                !q ||
                j.entryNumber.toLowerCase().includes(q) ||
                j.description.toLowerCase().includes(q) ||
                j.lines.some((l) => l.account.code.toLowerCase().includes(q) || l.account.name.toLowerCase().includes(q))
              );
            })
            .map((j) => (
            <div key={j.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <span className="font-mono-num font-bold text-sm">{j.entryNumber}</span>
                  <span className="font-mono-num text-slate-500">{new Date(j.entryDate).toISOString().slice(0, 10)}</span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">{j.sourceType}</span>
                  <span className={`px-2 py-0.5 rounded font-semibold ${j.status === 'REVERSED' ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'}`}>
                    {j.status}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-semibold">{j.description}</span>
                  {j.status === 'POSTED' && (
                    <button
                      type="button"
                      onClick={() => void handleReverseJournal(j.id)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-300 text-amber-700 dark:text-amber-300 text-[11px]"
                    >
                      <RotateCcw className="h-3 w-3" /> Reverse
                    </button>
                  )}
                </div>
              </div>
              <table className="w-full">
                <tbody>
                  {j.lines.map((l) => (
                    <tr key={l.id} className="border-b last:border-b-0 border-slate-50 dark:border-slate-800/60">
                      <td className="py-1 font-mono-num w-24 text-slate-500">{l.account.code}</td>
                      <td className="py-1 font-medium w-60">{l.account.name}</td>
                      <td className="py-1 text-slate-500">{l.description}</td>
                      <td className="py-1 text-right font-mono-num w-28">
                        {l.debitBase > 0 ? formatMoney(l.debitBase, baseCurr) : ''}
                      </td>
                      <td className="py-1 text-right font-mono-num w-28">
                        {l.creditBase > 0 ? formatMoney(l.creditBase, baseCurr) : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      {hasQueried && tab === 'periods' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
              <tr>
                <th className="p-3">Period</th>
                <th className="p-3">Start Date</th>
                <th className="p-3">End Date</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => (
                <tr key={p.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                  <td className="p-3 font-semibold">{p.name}</td>
                  <td className="p-3 font-mono-num">{new Date(p.startDate).toISOString().slice(0, 10)}</td>
                  <td className="p-3 font-mono-num">{new Date(p.endDate).toISOString().slice(0, 10)}</td>
                  <td className="p-3">
                    <span className={`px-2 py-0.5 rounded font-semibold ${p.status === 'OPEN' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-700'}`}>
                      {p.status}
                    </span>
                  </td>
                  <td className="p-3 text-right">
                    <button
                      type="button"
                      onClick={() => void togglePeriod(p)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700"
                    >
                      {p.status === 'OPEN' ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                      {p.status === 'OPEN' ? 'Close Period' : 'Reopen'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Systematic GL Account Search Modal (A–Z) */}
      <SystematicSearchModal
        open={showCoaSearchModal}
        title="General Ledger Account Search"
        items={accounts}
        getKey={(a) => a.id}
        modes={[
          { id: 'code', label: 'GL Code', getSortValue: (a) => a.code },
          { id: 'name', label: 'Description', getSortValue: (a) => a.name },
          { id: 'type', label: 'Category / Type', getSortValue: (a) => `${a.type} ${a.subType || ''}` },
        ]}
        getSearchableText={(a) => `${a.code} ${a.name} ${a.type} ${a.subType || ''}`}
        columns={[
          { id: 'code', label: 'GL Code', render: (a) => <span className="font-mono-num font-bold">{a.code}</span> },
          { id: 'name', label: 'Account Name', render: (a) => a.name },
          { id: 'type', label: 'Type', render: (a) => a.type },
          { id: 'bal', label: 'Net Balance', align: 'right', render: (a) => formatMoney(a.netBalance, baseCurr) },
        ]}
        createLabel="Create a new GL Account"
        onCreateNew={() => {
          setShowCoaSearchModal(false);
          setEditingAccId(null);
          setAccForm({ code: '', name: '', type: 'EXPENSE', subType: 'Operating Expense' });
          setTab('coa');
          setShowAccForm(true);
        }}
        onSelect={(a) => {
          setShowCoaSearchModal(false);
          setSearch(a.code);
          setHasQueried(true);
          setTab('coa');
        }}
        onClose={() => setShowCoaSearchModal(false)}
      />
    </AppShell>
  );
}
