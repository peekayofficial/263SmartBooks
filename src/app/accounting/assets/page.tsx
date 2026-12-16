'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';

export default function AssetsAndBudgetsPage() {
  const { session, notify } = useApp();
  const [assets, setAssets] = useState<{ id: string; assetCode: string; name: string; category: string; costBase: number; accumulatedDepreciationBase: number; netBookValueBase: number; usefulLifeMonths: number }[]>([]);
  const [budgets, setBudgets] = useState<{ id: string; fiscalYear: number; month: number; budgetAmountBase: number; account: { code: string; name: string } }[]>([]);
  const [accounts, setAccounts] = useState<{ id: string; code: string; name: string }[]>([]);
  const [assetForm, setAssetForm] = useState({ assetCode: '', name: '', category: 'Equipment', acquisitionDate: '2026-12-01', costBase: '', salvageValueBase: '0', usefulLifeMonths: '36' });
  const [budgetForm, setBudgetForm] = useState({ fiscalYear: 2026, month: 12, accountId: '', budgetAmountBase: '' });

  const loadData = useCallback(async () => {
    const res = await fetch('/api/accounting/assets-budgets', { cache: 'no-store' });
    if (res.ok) {
      const d = await res.json();
      setAssets(d.assets ?? []);
      setBudgets(d.budgets ?? []);
      setAccounts(d.accounts ?? []);
      if (d.accounts?.[0] && !budgetForm.accountId) {
        setBudgetForm((b) => ({ ...b, accountId: d.accounts[0].id }));
      }
    }
  }, [budgetForm.accountId]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const handleAddAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/accounting/assets-budgets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ADD_ASSET',
        ...assetForm,
        costBase: Number(assetForm.costBase),
        salvageValueBase: Number(assetForm.salvageValueBase),
        usefulLifeMonths: Number(assetForm.usefulLifeMonths),
      }),
    });
    if (res.ok) {
      notify('Fixed asset registered.');
      setAssetForm({ ...assetForm, assetCode: '', name: '', costBase: '' });
      await loadData();
    }
  };

  const handleDepreciate = async (assetId: string) => {
    const res = await fetch('/api/accounting/assets-budgets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'DEPRECIATE_MONTH',
        assetId,
        depreciationDate: '2026-12-16',
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Depreciation failed', 'error');
      return;
    }
    notify('Monthly depreciation posted to General Ledger.');
    await loadData();
  };

  const handleUpsertBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/accounting/assets-budgets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'UPSERT_BUDGET',
        ...budgetForm,
        budgetAmountBase: Number(budgetForm.budgetAmountBase),
      }),
    });
    if (res.ok) {
      notify('Budget updated.');
      await loadData();
    }
  };

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';

  return (
    <AppShell
      title="Fixed Asset Register & Budgets"
      subtitle="Asset lifecycle, straight-line depreciation GL postings & annual operating budgets"
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-4">
          <form onSubmit={handleAddAsset} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 grid grid-cols-2 gap-2.5 text-xs">
            <div className="col-span-2 font-bold text-sm">Register Fixed Asset</div>
            <input required placeholder="Asset Code (FA-002)" value={assetForm.assetCode} onChange={(e) => setAssetForm({ ...assetForm, assetCode: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input required placeholder="Asset Name" value={assetForm.name} onChange={(e) => setAssetForm({ ...assetForm, name: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input type="number" step="0.01" required placeholder="Cost" value={assetForm.costBase} onChange={(e) => setAssetForm({ ...assetForm, costBase: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
            <input type="number" required placeholder="Life (Months)" value={assetForm.usefulLifeMonths} onChange={(e) => setAssetForm({ ...assetForm, usefulLifeMonths: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
            <button type="submit" className="col-span-2 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold">Add Fixed Asset</button>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr><th className="p-3">Asset</th><th className="p-3 text-right">Cost</th><th className="p-3 text-right">Accum Dep</th><th className="p-3 text-right">NBV</th><th className="p-3 text-right">Action</th></tr>
              </thead>
              <tbody>
                {assets.map((a) => (
                  <tr key={a.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3"><div className="font-bold">{a.name}</div><div className="text-[10px] font-mono-num text-slate-500">{a.assetCode}</div></td>
                    <td className="p-3 text-right font-mono-num">{formatMoney(a.costBase, baseCurr)}</td>
                    <td className="p-3 text-right font-mono-num text-amber-600">{formatMoney(a.accumulatedDepreciationBase, baseCurr)}</td>
                    <td className="p-3 text-right font-mono-num font-bold">{formatMoney(a.netBookValueBase, baseCurr)}</td>
                    <td className="p-3 text-right">
                      <button type="button" onClick={() => void handleDepreciate(a.id)} className="px-2 py-1 rounded bg-blue-600 text-white text-[11px]">Run 1M Dep</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="space-y-4">
          <form onSubmit={handleUpsertBudget} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 grid grid-cols-2 gap-2.5 text-xs">
            <div className="col-span-2 font-bold text-sm">Set Monthly Account Budget</div>
            <select value={budgetForm.accountId} onChange={(e) => setBudgetForm({ ...budgetForm, accountId: e.target.value })} className="col-span-2 px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
              ))}
            </select>
            <input type="number" min={1} max={12} value={budgetForm.month} onChange={(e) => setBudgetForm({ ...budgetForm, month: Number(e.target.value) })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
            <input type="number" step="0.01" required placeholder="Budget Amount" value={budgetForm.budgetAmountBase} onChange={(e) => setBudgetForm({ ...budgetForm, budgetAmountBase: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
            <button type="submit" className="col-span-2 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold">Save Budget Line</button>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden max-h-96 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr><th className="p-3">Account</th><th className="p-3">Year / Month</th><th className="p-3 text-right">Budget ({baseCurr})</th></tr>
              </thead>
              <tbody>
                {budgets.map((b) => (
                  <tr key={b.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3 font-medium">{b.account.code} — {b.account.name}</td>
                    <td className="p-3 font-mono-num">{b.fiscalYear} / M{String(b.month).padStart(2, '0')}</td>
                    <td className="p-3 text-right font-mono-num font-bold">{formatMoney(b.budgetAmountBase, baseCurr)}</td>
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
