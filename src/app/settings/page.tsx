'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Save, Building, Warehouse as WarehouseIcon } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';

export default function SettingsPage() {
  const { notify, refreshSession } = useApp();
  const [company, setCompany] = useState({
    name: '',
    tradingName: '',
    address1: '',
    city: '',
    country: 'Zimbabwe',
    phone: '',
    email: '',
    taxNumber: '',
    vatNumber: '',
    defaultTaxRate: 15,
    vatEnabled: true,
    allowNegativeStock: false,
    fiscalYearStartMonth: 1,
    zimraIntegrationMode: 'ARCHITECTURAL_READY',
    bankDetailsText: '',
    footerNote: '',
  });
  const [branches, setBranches] = useState<{ id: string; code: string; name: string }[]>([]);
  const [warehouses, setWarehouses] = useState<{ id: string; code: string; name: string }[]>([]);
  const [newBranch, setNewBranch] = useState({ code: '', name: '' });
  const [newWh, setNewWh] = useState({ code: '', name: '' });

  const loadSettings = useCallback(async () => {
    const res = await fetch('/api/settings', { cache: 'no-store' });
    if (!res.ok) return;
    const d = await res.json();
    if (d.company) {
      const tpl = d.company.invoiceTemplateJson ?? {};
      setCompany({
        name: d.company.name ?? '',
        tradingName: d.company.tradingName ?? '',
        address1: d.company.address1 ?? '',
        city: d.company.city ?? '',
        country: d.company.country ?? 'Zimbabwe',
        phone: d.company.phone ?? '',
        email: d.company.email ?? '',
        taxNumber: d.company.taxNumber ?? '',
        vatNumber: d.company.vatNumber ?? '',
        defaultTaxRate: Number(d.company.defaultTaxRate ?? 15),
        vatEnabled: Boolean(d.company.vatEnabled),
        allowNegativeStock: Boolean(d.company.allowNegativeStock),
        fiscalYearStartMonth: Number(d.company.fiscalYearStartMonth ?? 1),
        zimraIntegrationMode: d.company.zimraIntegrationMode ?? 'ARCHITECTURAL_READY',
        bankDetailsText: tpl.bankDetailsText ?? '',
        footerNote: tpl.footerNote ?? '',
      });
    }
    setBranches(d.branches ?? []);
    setWarehouses(d.warehouses ?? []);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadSettings();
    });
    return () => {
      active = false;
    };
  }, [loadSettings]);

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'UPDATE_COMPANY',
        payload: {
          ...company,
          invoiceTemplateJson: {
            accentColor: '#0F172A',
            showBankDetails: true,
            bankDetailsText: company.bankDetailsText,
            footerNote: company.footerNote,
          },
        },
      }),
    });
    if (res.ok) {
      notify('Business settings & template saved.');
      await refreshSession();
    } else {
      const d = await res.json();
      notify(d.error ?? 'Failed to save settings', 'error');
    }
  };

  return (
    <AppShell
      title="Business Settings & Document Templates"
      subtitle="Company identity, tax/VAT parameters, negative-stock policy, branches, warehouses & ZIMRA readiness"
    >
      <form onSubmit={handleSaveCompany} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 mb-6 space-y-4 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block font-semibold mb-1">Registered Company Name</label>
            <input value={company.name} onChange={(e) => setCompany({ ...company, name: e.target.value })} className="w-full px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
          <div>
            <label className="block font-semibold mb-1">TIN / Tax Identification #</label>
            <input value={company.taxNumber} onChange={(e) => setCompany({ ...company, taxNumber: e.target.value })} className="w-full px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
          </div>
          <div>
            <label className="block font-semibold mb-1">VAT Registration #</label>
            <input value={company.vatNumber} onChange={(e) => setCompany({ ...company, vatNumber: e.target.value })} className="w-full px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Street Address</label>
            <input value={company.address1} onChange={(e) => setCompany({ ...company, address1: e.target.value })} className="w-full px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
          <div>
            <label className="block font-semibold mb-1">City / Country</label>
            <input value={company.city} onChange={(e) => setCompany({ ...company, city: e.target.value })} className="w-full px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Phone / Email</label>
            <input value={company.phone} onChange={(e) => setCompany({ ...company, phone: e.target.value })} className="w-full px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Default VAT Rate (%)</label>
            <input type="number" step="0.01" value={company.defaultTaxRate} onChange={(e) => setCompany({ ...company, defaultTaxRate: Number(e.target.value) })} className="w-full px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
          </div>
          <div>
            <label className="block font-semibold mb-1">ZIMRA Fiscalisation Architecture</label>
            <select value={company.zimraIntegrationMode} onChange={(e) => setCompany({ ...company, zimraIntegrationMode: e.target.value })} className="w-full px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
              <option value="ARCHITECTURAL_READY">Architectural Ready (Not Certified)</option>
              <option value="SANDBOX">FDMS Sandbox Mode (Test Only)</option>
              <option value="DISABLED">Disabled</option>
            </select>
          </div>
          <div className="flex flex-col justify-end gap-2 pb-1">
            <label className="flex items-center gap-2 font-semibold">
              <input type="checkbox" checked={company.vatEnabled} onChange={(e) => setCompany({ ...company, vatEnabled: e.target.checked })} />
              Enable VAT Calculation
            </label>
            <label className="flex items-center gap-2 font-semibold">
              <input type="checkbox" checked={company.allowNegativeStock} onChange={(e) => setCompany({ ...company, allowNegativeStock: e.target.checked })} />
              Allow Negative Inventory (Admin Override)
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div>
            <label className="block font-semibold mb-1">Invoice Template Banking Details</label>
            <input value={company.bankDetailsText} onChange={(e) => setCompany({ ...company, bankDetailsText: e.target.value })} className="w-full px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Document Footer Terms</label>
            <input value={company.footerNote} onChange={(e) => setCompany({ ...company, footerNote: e.target.value })} className="w-full px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
        </div>

        <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-blue-600 text-white font-semibold">
          <Save className="h-3.5 w-3.5" /> Save Company Settings
        </button>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
          <div className="font-bold text-sm flex items-center gap-2"><Building className="h-4 w-4" /> Branches</div>
          <div className="flex gap-2">
            <input placeholder="Code" value={newBranch.code} onChange={(e) => setNewBranch({ ...newBranch, code: e.target.value })} className="w-24 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input placeholder="Branch Name" value={newBranch.name} onChange={(e) => setNewBranch({ ...newBranch, name: e.target.value })} className="flex-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <button
              type="button"
              onClick={() =>
                fetch('/api/settings', {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action: 'ADD_BRANCH', payload: newBranch }),
                }).then(() => {
                  setNewBranch({ code: '', name: '' });
                  void loadSettings();
                  void refreshSession();
                })
              }
              className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold"
            >
              Add
            </button>
          </div>
          {branches.map((b) => (
            <div key={b.id} className="p-2 rounded bg-slate-50 dark:bg-slate-800/60 flex justify-between">
              <span className="font-semibold">{b.name}</span>
              <span className="font-mono-num text-slate-500">{b.code}</span>
            </div>
          ))}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
          <div className="font-bold text-sm flex items-center gap-2"><WarehouseIcon className="h-4 w-4" /> Warehouses</div>
          <div className="flex gap-2">
            <input placeholder="Code" value={newWh.code} onChange={(e) => setNewWh({ ...newWh, code: e.target.value })} className="w-24 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input placeholder="Warehouse Name" value={newWh.name} onChange={(e) => setNewWh({ ...newWh, name: e.target.value })} className="flex-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <button
              type="button"
              onClick={() =>
                fetch('/api/settings', {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action: 'ADD_WAREHOUSE', payload: newWh }),
                }).then(() => {
                  setNewWh({ code: '', name: '' });
                  void loadSettings();
                  void refreshSession();
                })
              }
              className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold"
            >
              Add
            </button>
          </div>
          {warehouses.map((w) => (
            <div key={w.id} className="p-2 rounded bg-slate-50 dark:bg-slate-800/60 flex justify-between">
              <span className="font-semibold">{w.name}</span>
              <span className="font-mono-num text-slate-500">{w.code}</span>
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
