'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus, CreditCard, FileText, Search } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { QueryPanel } from '@/components/QueryPanel';
import { SystematicSearchModal } from '@/components/SystematicSearchModal';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';
import { getOfflineSnapshotData, offlineSubmit } from '@/lib/offline/sync-client';

interface Supplier {
  id: string;
  code: string;
  name: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  taxNumber: string | null;
  currencyCode: string;
  currentBalanceBase: number;
}

export default function SuppliersPage() {
  const { session, notify } = useApp();
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierOptions, setSupplierOptions] = useState<{ id: string; code: string; name: string }[]>([]);
  const [payments, setPayments] = useState<{ id: string; paymentNumber: string; paymentDate: string; paymentMethod: string; amountForeign: number; currencyCode: string; supplier: { name: string } }[]>([]);
  const [hasQueried, setHasQueried] = useState(false);
  const [queryLoading, setQueryLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [showSupSearchModal, setShowSupSearchModal] = useState(false);
  const [searchSupList, setSearchSupList] = useState<Supplier[]>([]);
  const [loadingSupSearch, setLoadingSupSearch] = useState(false);
  const [showSupplierForm, setShowSupplierForm] = useState(false);
  const [showPayForm, setShowPayForm] = useState(false);
  const [statement, setStatement] = useState<{ supplier: Supplier; documents: { id: string; docNumber: string; docType: string; docDate: string; totalForeign: number; balanceForeign: number; currencyCode: string }[] } | null>(null);

  const [supForm, setSupForm] = useState({ code: '', name: '', email: '', phone: '', taxNumber: '', currencyCode: 'USD' });
  const [payForm, setPayForm] = useState({ supplierId: '', paymentDate: '2026-12-16', paymentMethod: 'BANK_TRANSFER', bankAccountId: '', currencyCode: 'USD', amountForeign: '' });

  const loadData = useCallback(async () => {
    setQueryLoading(true);
    try {
      let allSups: Supplier[] = [];
      let allPays: typeof payments = [];
      let fetched = false;
      try {
        const [sRes, pRes] = await Promise.all([
          fetch('/api/purchasing/suppliers', { cache: 'no-store' }),
          fetch('/api/purchasing/payments', { cache: 'no-store' }),
        ]);
        if (sRes.ok) {
          allSups = ((await sRes.json()).suppliers ?? []) as Supplier[];
          fetched = true;
        }
        if (pRes.ok) allPays = (await pRes.json()).payments ?? [];
      } catch {
        // Offline snapshot fallback below
      }
      if (!fetched && session?.company.id) {
        const snap = await getOfflineSnapshotData(session.company.id).catch(() => null);
        allSups = (snap?.suppliers ?? []) as Supplier[];
      }
      setSupplierOptions(allSups.map((s) => ({ id: s.id, code: s.code, name: s.name })));
      const q = search.trim().toLowerCase();
      setSuppliers(
        q ? allSups.filter((s) => s.code.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)) : allSups
      );
      setPayments(allPays);
      setHasQueried(true);
    } finally {
      setQueryLoading(false);
    }
  }, [search, session?.company.id]);

  const loadSupplierDropdown = useCallback(async () => {
    if (supplierOptions.length > 0) return;
    const sRes = await fetch('/api/purchasing/suppliers', { cache: 'no-store' });
    if (sRes.ok) {
      const all = ((await sRes.json()).suppliers ?? []) as Supplier[];
      setSupplierOptions(all.map((s) => ({ id: s.id, code: s.code, name: s.name })));
      if (all[0]) setPayForm((p) => ({ ...p, supplierId: p.supplierId || all[0].id }));
    }
  }, [supplierOptions.length]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      if (session?.bankAccounts[0] && !payForm.bankAccountId) {
        setPayForm((p) => ({ ...p, bankAccountId: session.bankAccounts[0].id }));
      }
    });
    return () => {
      active = false;
    };
  }, [session, payForm.bankAccountId]);

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const outcome = await offlineSubmit({
        companyId: session?.company.id ?? '',
        entityType: 'SUPPLIER',
        summary: `Supplier ${supForm.code.toUpperCase()} (${supForm.name})`,
        provisionalNumber: supForm.code.toUpperCase(),
        payload: supForm as unknown as Record<string, unknown>,
        onlineEndpoint: '/api/purchasing/suppliers',
      });
      if (outcome.mode === 'OFFLINE_QUEUED') {
        notify(`Offline: Supplier ${supForm.code.toUpperCase()} saved locally & queued for sync.`, 'info');
        setShowSupplierForm(false);
        await loadData();
        return;
      }
      notify('Supplier saved.');
      setShowSupplierForm(false);
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save supplier', 'error');
    }
  };

  const handlePaySupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/purchasing/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payForm,
        amountForeign: Number(payForm.amountForeign),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error ?? 'Payment failed', 'error');
      return;
    }
    if (data.pendingApproval) {
      notify('Supplier payment exceeded limit and was queued for Approval.', 'info');
      setShowPayForm(false);
      return;
    }
    notify(`Supplier payment ${data.payment.paymentNumber} posted.`);
    setShowPayForm(false);
    await loadData();
  };

  const openSupSearch = useCallback(async () => {
    setShowSupSearchModal(true);
    if (suppliers.length > 0 && !search.trim()) {
      setSearchSupList(suppliers);
      return;
    }
    setLoadingSupSearch(true);
    try {
      const sRes = await fetch('/api/purchasing/suppliers', { cache: 'no-store' });
      if (sRes.ok) {
        setSearchSupList((await sRes.json()).suppliers ?? []);
      }
    } finally {
      setLoadingSupSearch(false);
    }
  }, [suppliers, search]);

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';

  return (
    <AppShell
      title="Suppliers & Payments"
      subtitle="Creditors ledger, supplier statements & supplier payment tracking"
      actions={
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void openSupSearch()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300"
          >
            <Search className="h-3.5 w-3.5" /> Search Suppliers (A–Z)
          </button>
          <button
            type="button"
            onClick={() => {
              void loadSupplierDropdown();
              setPayForm((p) => ({ ...p, supplierId: p.supplierId || supplierOptions[0]?.id || '' }));
              setShowPayForm((v) => !v);
            }}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <CreditCard className="h-3.5 w-3.5" /> Pay Supplier
          </button>
          <button
            type="button"
            onClick={() => setShowSupplierForm((v) => !v)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold bg-blue-600 text-white"
          >
            <Plus className="h-3.5 w-3.5" /> New Supplier
          </button>
        </div>
      }
    >
      {showSupplierForm && (
        <form onSubmit={handleAddSupplier} className="mb-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <input required placeholder="Code (SUP-003)" value={supForm.code} onChange={(e) => setSupForm({ ...supForm, code: e.target.value })} className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          <input required placeholder="Supplier Name" value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          <input placeholder="Email" value={supForm.email} onChange={(e) => setSupForm({ ...supForm, email: e.target.value })} className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          <input placeholder="Phone" value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          <input placeholder="TIN / VAT" value={supForm.taxNumber} onChange={(e) => setSupForm({ ...supForm, taxNumber: e.target.value })} className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          <button type="submit" className="px-4 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold">Save Supplier</button>
        </form>
      )}

      {showPayForm && (
        <form onSubmit={handlePaySupplier} className="mb-5 bg-white dark:bg-slate-900 border-2 border-blue-600/30 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
          <select value={payForm.supplierId} onChange={(e) => setPayForm({ ...payForm, supplierId: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
            {supplierOptions.map((s) => (
              <option key={s.id} value={s.id}>{s.name} ({s.code})</option>
            ))}
          </select>
          <input type="date" value={payForm.paymentDate} onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          <select value={payForm.bankAccountId} onChange={(e) => setPayForm({ ...payForm, bankAccountId: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
            {session?.bankAccounts.map((b) => (
              <option key={b.id} value={b.id}>{b.bankName}</option>
            ))}
          </select>
          <input type="number" step="0.01" required placeholder="Amount" value={payForm.amountForeign} onChange={(e) => setPayForm({ ...payForm, amountForeign: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
          <button type="submit" className="px-4 py-2 rounded bg-emerald-600 text-white font-semibold">Post Payment</button>
        </form>
      )}

      {statement && (
        <div className="mb-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 text-xs">
          <div className="flex justify-between mb-3">
            <div className="font-bold text-sm">Supplier Statement: {statement.supplier.name}</div>
            <button type="button" onClick={() => setStatement(null)} className="text-slate-500">Close</button>
          </div>
          <table className="w-full">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
              <tr><th className="py-1.5">Doc #</th><th className="py-1.5">Type</th><th className="py-1.5">Date</th><th className="py-1.5 text-right">Total</th><th className="py-1.5 text-right">Balance</th></tr>
            </thead>
            <tbody>
              {statement.documents.map((d) => (
                <tr key={d.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                  <td className="py-1.5 font-mono-num font-bold">{d.docNumber}</td>
                  <td className="py-1.5">{d.docType}</td>
                  <td className="py-1.5 font-mono-num">{new Date(d.docDate).toISOString().slice(0, 10)}</td>
                  <td className="py-1.5 text-right font-mono-num">{formatMoney(d.totalForeign, d.currencyCode)}</td>
                  <td className="py-1.5 text-right font-mono-num">{formatMoney(d.balanceForeign, d.currencyCode)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <QueryPanel
        title="Query Supplier Balances & Payment History"
        hasQueried={hasQueried}
        loading={queryLoading}
        onQuery={() => void loadData()}
        onHide={() => {
          setHasQueried(false);
          setSuppliers([]);
          setPayments([]);
          setStatement(null);
        }}
        emptyMessage="Supplier balances, statements, and recent payments are hidden until queried."
      >
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter supplier by code or name..."
          className="w-full sm:w-auto sm:flex-1 min-w-0 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
        />
        <button
          type="button"
          onClick={() => void openSupSearch()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-bold"
        >
          <Search className="h-3.5 w-3.5" /> Search A–Z
        </button>
      </QueryPanel>

      {hasQueried && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr>
                  <th className="p-3">Code</th>
                  <th className="p-3">Supplier</th>
                  <th className="p-3">Contact</th>
                  <th className="p-3 text-right">Balance Owed</th>
                  <th className="p-3 text-right">Statement</th>
                </tr>
              </thead>
              <tbody>
                {suppliers.map((s) => (
                  <tr key={s.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3 font-mono-num font-bold">{s.code}</td>
                    <td className="p-3 font-semibold">{s.name}</td>
                    <td className="p-3 text-slate-500">{s.phone ?? s.email ?? '-'}</td>
                    <td className="p-3 text-right font-mono-num font-bold">{formatMoney(s.currentBalanceBase, baseCurr)}</td>
                    <td className="p-3 text-right">
                      <button
                        type="button"
                        onClick={() => fetch(`/api/purchasing/suppliers?id=${s.id}`).then((r) => r.json()).then(setStatement)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700"
                      >
                        <FileText className="h-3 w-3" /> View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <h3 className="text-sm font-bold mb-3">Recent Supplier Payments</h3>
            <table className="w-full text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr><th className="py-2">Pay #</th><th className="py-2">Supplier</th><th className="py-2 text-right">Amount</th></tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="py-2 font-mono-num font-bold">{p.paymentNumber}</td>
                    <td className="py-2">{p.supplier.name}</td>
                    <td className="py-2 text-right font-mono-num font-semibold">{formatMoney(p.amountForeign, p.currencyCode)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Systematic Supplier Search Modal (A–Z) */}
      <SystematicSearchModal
        open={showSupSearchModal}
        title="Supplier Account Search"
        items={searchSupList}
        loading={loadingSupSearch}
        getKey={(s) => s.id}
        modes={[
          { id: 'code', label: 'Code', getSortValue: (s) => s.code },
          { id: 'name', label: 'Supplier Name', getSortValue: (s) => s.name },
          { id: 'phone', label: 'Phone', getSortValue: (s) => s.phone || s.name },
        ]}
        getSearchableText={(s) => `${s.code} ${s.name} ${s.phone || ''} ${s.email || ''}`}
        columns={[
          { id: 'code', label: 'Code', render: (s) => <span className="font-mono-num font-bold">{s.code}</span> },
          { id: 'name', label: 'Supplier Name', render: (s) => s.name },
          { id: 'contact', label: 'Contact', render: (s) => s.phone ?? s.email ?? '-' },
          { id: 'bal', label: 'Balance Owed', align: 'right', render: (s) => formatMoney(s.currentBalanceBase, baseCurr) },
        ]}
        createLabel="Create a new Supplier"
        onCreateNew={() => {
          setShowSupSearchModal(false);
          setShowSupplierForm(true);
        }}
        onSelect={(s) => {
          setShowSupSearchModal(false);
          setSuppliers([s]);
          setHasQueried(true);
          void fetch(`/api/purchasing/suppliers?id=${s.id}`).then((r) => r.json()).then(setStatement);
        }}
        onClose={() => setShowSupSearchModal(false)}
      />
    </AppShell>
  );
}
