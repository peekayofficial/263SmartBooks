'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';

export default function CurrenciesPage() {
  const { notify, refreshSession } = useApp();
  const [baseCode, setBaseCode] = useState('USD');
  const [currencies, setCurrencies] = useState<{ id: string; code: string; name: string; symbol: string; isBase: boolean }[]>([]);
  const [rates, setRates] = useState<{ id: string; currencyCode: string; unitsPerBase: number; rateToBase: number; effectiveDate: string; source: string; notes: string | null }[]>([]);

  const [rateForm, setRateForm] = useState({ currencyCode: 'ZIG', unitsPerBase: '', effectiveDate: '2026-12-16', notes: '' });
  const [currForm, setCurrForm] = useState({ code: '', name: '', symbol: '', unitsPerBase: '' });

  const loadData = useCallback(async () => {
    const res = await fetch('/api/currencies', { cache: 'no-store' });
    if (res.ok) {
      const d = await res.json();
      setBaseCode(d.baseCurrencyCode ?? 'USD');
      setCurrencies(d.currencies ?? []);
      setRates(d.rates ?? []);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const handleUpdateRate = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/currencies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'RATE',
        currencyCode: rateForm.currencyCode,
        unitsPerBase: Number(rateForm.unitsPerBase),
        effectiveDate: rateForm.effectiveDate,
        notes: rateForm.notes || 'Rate update',
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to update rate', 'error');
      return;
    }
    notify(`Exchange rate updated for ${rateForm.currencyCode}. Historical transactions remain unchanged.`);
    setRateForm((f) => ({ ...f, unitsPerBase: '', notes: '' }));
    await Promise.all([loadData(), refreshSession()]);
  };

  const handleAddCurrency = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/currencies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'CURRENCY',
        code: currForm.code,
        name: currForm.name,
        symbol: currForm.symbol,
        unitsPerBase: Number(currForm.unitsPerBase),
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to add currency', 'error');
      return;
    }
    notify(`Currency ${d.currency.code} added.`);
    setCurrForm({ code: '', name: '', symbol: '', unitsPerBase: '' });
    await Promise.all([loadData(), refreshSession()]);
  };

  return (
    <AppShell
      title="Multi-Currency & Exchange Rates"
      subtitle={`Base Currency: ${baseCode} • Historical transaction rates are locked permanently at posting`}
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        <form onSubmit={handleUpdateRate} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3 text-xs">
          <div className="font-bold text-sm flex items-center gap-2">
            <RefreshCw className="h-4 w-4 text-blue-600" /> Update Exchange Rate
          </div>
          <div className="grid grid-cols-2 gap-3">
            <select value={rateForm.currencyCode} onChange={(e) => setRateForm({ ...rateForm, currencyCode: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
              {currencies.filter((c) => !c.isBase).map((c) => (
                <option key={c.code} value={c.code}>{c.code} — {c.name}</option>
              ))}
            </select>
            <input type="date" value={rateForm.effectiveDate} onChange={(e) => setRateForm({ ...rateForm, effectiveDate: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input type="number" step="0.0001" required placeholder={`Units per 1 ${baseCode} (e.g. 28.5)`} value={rateForm.unitsPerBase} onChange={(e) => setRateForm({ ...rateForm, unitsPerBase: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
            <input placeholder="Source / Notes" value={rateForm.notes} onChange={(e) => setRateForm({ ...rateForm, notes: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
          <button type="submit" className="px-4 py-2 rounded bg-blue-600 text-white font-semibold">Publish Effective Rate</button>
        </form>

        <form onSubmit={handleAddCurrency} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3 text-xs">
          <div className="font-bold text-sm flex items-center gap-2">
            <Plus className="h-4 w-4 text-emerald-600" /> Add Configurable Currency
          </div>
          <div className="grid grid-cols-2 gap-3">
            <input required placeholder="Code (e.g. BWP)" value={currForm.code} onChange={(e) => setCurrForm({ ...currForm, code: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input required placeholder="Name (e.g. Botswana Pula)" value={currForm.name} onChange={(e) => setCurrForm({ ...currForm, name: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input required placeholder="Symbol (e.g. P)" value={currForm.symbol} onChange={(e) => setCurrForm({ ...currForm, symbol: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input type="number" step="0.0001" required placeholder={`Units per 1 ${baseCode}`} value={currForm.unitsPerBase} onChange={(e) => setCurrForm({ ...currForm, unitsPerBase: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
          </div>
          <button type="submit" className="px-4 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold">Add Currency</button>
        </form>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">Active Currencies</div>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-left text-slate-500">
              <tr><th className="p-3">Code</th><th className="p-3">Currency</th><th className="p-3">Symbol</th><th className="p-3">Role</th></tr>
            </thead>
            <tbody>
              {currencies.map((c) => (
                <tr key={c.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                  <td className="p-3 font-mono-num font-bold">{c.code}</td>
                  <td className="p-3 font-medium">{c.name}</td>
                  <td className="p-3 font-mono-num">{c.symbol}</td>
                  <td className="p-3">{c.isBase ? <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">BASE</span> : 'Foreign'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">Historical Exchange Rate Log</div>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-left text-slate-500">
              <tr><th className="p-3">Effective Date</th><th className="p-3">Currency</th><th className="p-3 text-right">1 {baseCode} =</th><th className="p-3 text-right">1 Unit = {baseCode}</th><th className="p-3">Source</th></tr>
            </thead>
            <tbody>
              {rates.map((r) => (
                <tr key={r.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                  <td className="p-3 font-mono-num">{new Date(r.effectiveDate).toISOString().slice(0, 10)}</td>
                  <td className="p-3 font-mono-num font-bold">{r.currencyCode}</td>
                  <td className="p-3 text-right font-mono-num">{r.unitsPerBase.toFixed(4)}</td>
                  <td className="p-3 text-right font-mono-num">{r.rateToBase.toFixed(6)}</td>
                  <td className="p-3 text-slate-500">{r.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
