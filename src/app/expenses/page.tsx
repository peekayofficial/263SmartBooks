'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';

export default function ExpensesPage() {
  const { session, notify } = useApp();
  const [expenses, setExpenses] = useState<{ id: string; expenseNumber: string; expenseDate: string; payee: string; description: string; currencyCode: string; totalAmount: number; baseTotal: number; glAccount: { code: string; name: string } }[]>([]);
  const [expenseAccounts, setExpenseAccounts] = useState<{ id: string; code: string; name: string }[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    expenseDate: '2026-12-16',
    accountId: '',
    bankAccountId: '',
    payee: '',
    description: '',
    currencyCode: 'USD',
    subtotal: '',
    taxRate: 15,
    paymentMethod: 'BANK_TRANSFER',
  });

  const loadData = useCallback(async () => {
    const [eRes, aRes] = await Promise.all([
      fetch('/api/expenses', { cache: 'no-store' }),
      fetch('/api/accounting/accounts', { cache: 'no-store' }),
    ]);
    if (eRes.ok) setExpenses((await eRes.json()).expenses ?? []);
    if (aRes.ok) {
      const accs = (await aRes.json()).accounts ?? [];
      const exp = accs.filter((a: { type: string }) => a.type === 'EXPENSE');
      setExpenseAccounts(exp);
      if (exp[0] && !form.accountId) setForm((f) => ({ ...f, accountId: exp[0].id }));
    }
  }, [form.accountId]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      void loadData();
      if (session?.bankAccounts[0] && !form.bankAccountId) {
        setForm((f) => ({ ...f, bankAccountId: session.bankAccounts[0].id }));
      }
    });
    return () => {
      active = false;
    };
  }, [loadData, session, form.bankAccountId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/expenses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...form,
        branchId: session?.branches[0]?.id ?? null,
        subtotal: Number(form.subtotal),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error ?? 'Failed to record expense', 'error');
      return;
    }
    notify(`Expense ${data.expense.expenseNumber} posted to General Ledger.`);
    setShowForm(false);
    setForm((f) => ({ ...f, payee: '', description: '', subtotal: '' }));
    await loadData();
  };

  return (
    <AppShell
      title="Operating Expenses"
      subtitle="Direct expense capture with automatic VAT Input and General Ledger posting"
      actions={
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-blue-600 text-white"
        >
          <Plus className="h-3.5 w-3.5" /> Record Expense
        </button>
      }
    >
      {showForm && (
        <form onSubmit={handleSubmit} className="mb-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <input type="date" value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          <select value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })} className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
            {expenseAccounts.map((a) => (
              <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
            ))}
          </select>
          <input required placeholder="Payee (e.g. ZESA / Econet)" value={form.payee} onChange={(e) => setForm({ ...form, payee: e.target.value })} className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          <input required placeholder="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          <select value={form.bankAccountId} onChange={(e) => setForm({ ...form, bankAccountId: e.target.value })} className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
            {session?.bankAccounts.map((b) => (
              <option key={b.id} value={b.id}>{b.bankName}</option>
            ))}
          </select>
          <input type="number" step="0.01" required placeholder="Amount (Excl VAT)" value={form.subtotal} onChange={(e) => setForm({ ...form, subtotal: e.target.value })} className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
          <select value={form.taxRate} onChange={(e) => setForm({ ...form, taxRate: Number(e.target.value) })} className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
            <option value={15}>15% VAT</option>
            <option value={0}>0% No VAT</option>
          </select>
          <button type="submit" className="px-4 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold">Post Expense</button>
        </form>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
            <tr>
              <th className="p-3">Exp #</th>
              <th className="p-3">Date</th>
              <th className="p-3">GL Account</th>
              <th className="p-3">Payee</th>
              <th className="p-3">Description</th>
              <th className="p-3 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {expenses.map((e) => (
              <tr key={e.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                <td className="p-3 font-mono-num font-bold">{e.expenseNumber}</td>
                <td className="p-3 font-mono-num text-slate-500">{new Date(e.expenseDate).toISOString().slice(0, 10)}</td>
                <td className="p-3 font-mono-num">{e.glAccount.code} — {e.glAccount.name}</td>
                <td className="p-3 font-semibold">{e.payee}</td>
                <td className="p-3">{e.description}</td>
                <td className="p-3 text-right font-mono-num font-bold">{formatMoney(e.totalAmount, e.currencyCode)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
