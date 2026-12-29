'use client';

import React, { useCallback, useState } from 'react';
import { Plus, FileText, Upload, Download, Pencil, Trash2, Search } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { QueryPanel } from '@/components/QueryPanel';
import { SystematicSearchModal } from '@/components/SystematicSearchModal';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';
import { exportTableToPdf } from '@/lib/export-utils';
import { getOfflineSnapshotData, offlineSubmit } from '@/lib/offline/sync-client';

interface Customer {
  id: string;
  code: string;
  name: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  billingAddress: string | null;
  taxNumber: string | null;
  vatNumber: string | null;
  currencyCode: string;
  creditLimit: number;
  paymentTermsDays: number;
  currentBalanceBase: number;
  isActive: boolean;
}

interface StatementData {
  customer: Customer;
  documents: {
    id: string;
    docNumber: string;
    docType: string;
    docDate: string;
    totalForeign: number;
    balanceForeign: number;
    currencyCode: string;
    status: string;
  }[];
  payments: {
    id: string;
    receiptNumber: string;
    paymentDate: string;
    paymentMethod: string;
    amountForeign: number;
    currencyCode: string;
  }[];
}

export default function CustomersPage() {
  const { session, notify } = useApp();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [hasQueried, setHasQueried] = useState(false);
  const [queryLoading, setQueryLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [showCustSearchModal, setShowCustSearchModal] = useState(false);
  const [searchCustList, setSearchCustList] = useState<Customer[]>([]);
  const [loadingCustSearch, setLoadingCustSearch] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingCustomerId, setEditingCustomerId] = useState<string | null>(null);
  const [statement, setStatement] = useState<StatementData | null>(null);
  const [form, setForm] = useState({
    code: '',
    name: '',
    contactName: '',
    email: '',
    phone: '',
    billingAddress: '',
    taxNumber: '',
    vatNumber: '',
    currencyCode: 'USD',
    creditLimit: 5000,
    paymentTermsDays: 30,
    priceLevel: 'RETAIL' as 'RETAIL' | 'WHOLESALE',
  });

  const loadCustomers = useCallback(async () => {
    setQueryLoading(true);
    try {
      let all: Customer[] = [];
      let loaded = false;
      try {
        const res = await fetch('/api/sales/customers', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          all = (data.customers ?? []) as Customer[];
          loaded = true;
        }
      } catch {
        // Offline snapshot fallback
      }
      if (!loaded && session?.company.id) {
        const snap = await getOfflineSnapshotData(session.company.id).catch(() => null);
        all = (snap?.customers ?? []) as Customer[];
      }
      const q = search.trim().toLowerCase();
      setCustomers(
        q
          ? all.filter(
              (c) =>
                c.code.toLowerCase().includes(q) ||
                c.name.toLowerCase().includes(q) ||
                (c.email ?? '').toLowerCase().includes(q) ||
                (c.phone ?? '').toLowerCase().includes(q)
            )
          : all
      );
      setHasQueried(true);
    } finally {
      setQueryLoading(false);
    }
  }, [search, session?.company.id]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingCustomerId) {
        const res = await fetch('/api/sales/customers', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: editingCustomerId, ...form }),
        });
        const data = await res.json();
        if (!res.ok) {
          notify(data.error ?? 'Failed to update customer', 'error');
          return;
        }
        notify(`Customer ${data.customer.code} updated.`);
        setShowForm(false);
        setEditingCustomerId(null);
        setForm({ ...form, code: '', name: '', email: '', phone: '', taxNumber: '', vatNumber: '', contactName: '', billingAddress: '' });
        await loadCustomers();
        return;
      }
      const outcome = await offlineSubmit<{ customer: Customer }>({
        companyId: session?.company.id ?? '',
        entityType: 'CUSTOMER',
        summary: `Customer ${form.code.toUpperCase()} (${form.name})`,
        provisionalNumber: form.code.toUpperCase(),
        payload: form as unknown as Record<string, unknown>,
        onlineEndpoint: '/api/sales/customers',
      });
      if (outcome.mode === 'OFFLINE_QUEUED') {
        notify(`Offline: Customer ${form.code.toUpperCase()} saved locally & queued for sync.`, 'info');
        setShowForm(false);
        setForm({ ...form, code: '', name: '', email: '', phone: '' });
        await loadCustomers();
        return;
      }
      notify(`Customer ${outcome.data.customer.code} created.`);
      setShowForm(false);
      setForm({ ...form, code: '', name: '', email: '', phone: '' });
      await loadCustomers();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save customer', 'error');
    }
  };

  const handleEditCustomer = (c: Customer) => {
    setEditingCustomerId(c.id);
    setForm({
      code: c.code,
      name: c.name,
      contactName: c.contactName ?? '',
      email: c.email ?? '',
      phone: c.phone ?? '',
      billingAddress: c.billingAddress ?? '',
      taxNumber: c.taxNumber ?? '',
      vatNumber: c.vatNumber ?? '',
      currencyCode: c.currencyCode || 'USD',
      creditLimit: Number(c.creditLimit || 0),
      paymentTermsDays: Number(c.paymentTermsDays || 30),
      priceLevel: 'RETAIL',
    });
    setShowForm(true);
  };

  const handleDeleteCustomer = async (c: Customer) => {
    if (!window.confirm(`Delete or deactivate customer ${c.code} (${c.name})?`)) return;
    const res = await fetch(`/api/sales/customers?id=${encodeURIComponent(c.id)}`, {
      method: 'DELETE',
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to remove customer', 'error');
      return;
    }
    notify(
      d.deactivated
        ? `Customer ${c.code} has transaction history and was deactivated.`
        : `Customer ${c.code} deleted cleanly.`
    );
    await loadCustomers();
  };

  const viewStatement = async (id: string) => {
    const res = await fetch(`/api/sales/customers?id=${id}`, { cache: 'no-store' });
    if (res.ok) {
      setStatement(await res.json());
    }
  };

  const handleCsvImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const [headerLine, ...lines] = text.split(/\r?\n/).filter(Boolean);
    const headers = headerLine.split(',').map((h) => h.trim());
    const rows = lines.map((line) => {
      const cols = line.split(',');
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => {
        obj[h] = (cols[i] ?? '').trim();
      });
      return obj;
    });
    const res = await fetch('/api/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entity: 'CUSTOMERS', rows }),
    });
    const data = await res.json();
    if (res.ok) {
      notify(`Imported ${data.imported} customers.`);
      await loadCustomers();
    } else {
      notify(data.error ?? 'Import failed', 'error');
    }
  };

  const openCustSearch = useCallback(async () => {
    setShowCustSearchModal(true);
    if (customers.length > 0 && !search.trim()) {
      setSearchCustList(customers);
      return;
    }
    setLoadingCustSearch(true);
    try {
      const res = await fetch('/api/sales/customers', { cache: 'no-store' });
      if (res.ok) {
        const d = await res.json();
        setSearchCustList(d.customers ?? []);
      }
    } finally {
      setLoadingCustSearch(false);
    }
  }, [customers, search]);

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';

  return (
    <AppShell
      title="Customers & Statements"
      subtitle="Debtors master file, credit limits, TIN/VAT details, and customer statements"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void openCustSearch()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100"
          >
            <Search className="h-3.5 w-3.5" /> Search Customers (A–Z)
          </button>
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 cursor-pointer">
            <Upload className="h-3.5 w-3.5" />
            Import CSV
            <input type="file" accept=".csv" onChange={handleCsvImport} className="hidden" />
          </label>
          <button
            type="button"
            onClick={() => {
              setEditingCustomerId(null);
              setForm({
                code: '',
                name: '',
                contactName: '',
                email: '',
                phone: '',
                billingAddress: '',
                taxNumber: '',
                vatNumber: '',
                currencyCode: session?.company.baseCurrencyCode || 'USD',
                creditLimit: 5000,
                paymentTermsDays: 30,
                priceLevel: 'RETAIL',
              });
              setShowForm((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" />
            New Customer
          </button>
        </div>
      }
    >
      {showForm && (
        <form
          onSubmit={handleCreate}
          className="mb-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
        >
          <input
            required
            placeholder="Code (e.g. CUST-004)"
            value={form.code}
            onChange={(e) => setForm({ ...form, code: e.target.value })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <input
            required
            placeholder="Customer Name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <input
            placeholder="Contact Person"
            value={form.contactName}
            onChange={(e) => setForm({ ...form, contactName: e.target.value })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <input
            placeholder="Email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <input
            placeholder="Phone"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <input
            placeholder="TIN / Tax Number"
            value={form.taxNumber}
            onChange={(e) => setForm({ ...form, taxNumber: e.target.value })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <input
            type="number"
            placeholder="Credit Limit"
            value={form.creditLimit}
            onChange={(e) => setForm({ ...form, creditLimit: Number(e.target.value) })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <select
            value={form.priceLevel}
            onChange={(e) => setForm({ ...form, priceLevel: e.target.value as 'RETAIL' | 'WHOLESALE' })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="RETAIL">Retail Pricing</option>
            <option value="WHOLESALE">Wholesale Pricing</option>
          </select>
          <button
            type="submit"
            className="px-4 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold"
          >
            {editingCustomerId ? 'Update Customer' : 'Save Customer'}
          </button>
        </form>
      )}

      {statement && (
        <div className="mb-6 bg-white dark:bg-slate-900 border-2 border-blue-600/30 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-bold">
                Customer Statement: {statement.customer.name} ({statement.customer.code})
              </h2>
              <p className="text-xs text-slate-500">
                Outstanding Balance: {formatMoney(statement.customer.currentBalanceBase, baseCurr)} • Credit Limit:{' '}
                {formatMoney(statement.customer.creditLimit, baseCurr)}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const rows = [
                    ...statement.documents.map((d) => ({
                      date: new Date(d.docDate).toISOString().slice(0, 10),
                      ref: d.docNumber,
                      type: d.docType,
                      amount: d.totalForeign,
                      balance: d.balanceForeign,
                    })),
                    ...statement.payments.map((p) => ({
                      date: new Date(p.paymentDate).toISOString().slice(0, 10),
                      ref: p.receiptNumber,
                      type: `RECEIPT (${p.paymentMethod})`,
                      amount: -p.amountForeign,
                      balance: 0,
                    })),
                  ];
                  exportTableToPdf(
                    `Statement - ${statement.customer.name}`,
                    `Outstanding: ${formatMoney(statement.customer.currentBalanceBase, baseCurr)}`,
                    [
                      { key: 'date', label: 'Date' },
                      { key: 'ref', label: 'Reference' },
                      { key: 'type', label: 'Type' },
                      { key: 'amount', label: 'Amount', align: 'right' },
                      { key: 'balance', label: 'Doc Balance', align: 'right' },
                    ],
                    rows,
                    session?.company.name ?? '263smartbooks'
                  );
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                <Download className="h-3.5 w-3.5" />
                PDF Statement
              </button>
              <button
                type="button"
                onClick={() => setStatement(null)}
                className="text-xs text-slate-500 px-2"
              >
                Close
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div>
              <h3 className="font-bold mb-2">Invoices, Quotes & Credit Notes</h3>
              <table className="w-full border border-slate-200 dark:border-slate-800">
                <thead className="bg-slate-50 dark:bg-slate-800/60">
                  <tr>
                    <th className="p-2 text-left">Doc #</th>
                    <th className="p-2 text-left">Date</th>
                    <th className="p-2 text-right">Total</th>
                    <th className="p-2 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {statement.documents.map((d) => (
                    <tr key={d.id} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="p-2 font-mono-num font-semibold">{d.docNumber}</td>
                      <td className="p-2 font-mono-num">{new Date(d.docDate).toISOString().slice(0, 10)}</td>
                      <td className="p-2 text-right font-mono-num">{formatMoney(d.totalForeign, d.currencyCode)}</td>
                      <td className="p-2 text-right font-mono-num">{formatMoney(d.balanceForeign, d.currencyCode)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h3 className="font-bold mb-2">Receipts & Payments</h3>
              <table className="w-full border border-slate-200 dark:border-slate-800">
                <thead className="bg-slate-50 dark:bg-slate-800/60">
                  <tr>
                    <th className="p-2 text-left">Receipt #</th>
                    <th className="p-2 text-left">Date</th>
                    <th className="p-2 text-left">Method</th>
                    <th className="p-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {statement.payments.map((p) => (
                    <tr key={p.id} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="p-2 font-mono-num font-semibold">{p.receiptNumber}</td>
                      <td className="p-2 font-mono-num">{new Date(p.paymentDate).toISOString().slice(0, 10)}</td>
                      <td className="p-2">{p.paymentMethod}</td>
                      <td className="p-2 text-right font-mono-num text-emerald-600">
                        {formatMoney(p.amountForeign, p.currencyCode)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <QueryPanel
        title="Query Customer Accounts & Balances"
        hasQueried={hasQueried}
        loading={queryLoading}
        onQuery={() => void loadCustomers()}
        onHide={() => {
          setHasQueried(false);
          setCustomers([]);
          setStatement(null);
        }}
        emptyMessage="Customer balances, credit limits, and statements are hidden until queried. Search or click OK — Run Query above."
      >
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by code, customer name, phone or email..."
          className="w-full sm:w-auto sm:flex-1 min-w-0 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
        />
        <button
          type="button"
          onClick={() => void openCustSearch()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-bold"
        >
          <Search className="h-3.5 w-3.5" /> Search A–Z
        </button>
      </QueryPanel>

      {hasQueried && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                <tr>
                  <th className="p-3 font-semibold">Code</th>
                  <th className="p-3 font-semibold">Customer Name</th>
                  <th className="p-3 font-semibold">Contact</th>
                  <th className="p-3 font-semibold">TIN / VAT</th>
                  <th className="p-3 font-semibold text-right">Credit Limit</th>
                  <th className="p-3 font-semibold text-right">Balance ({baseCurr})</th>
                  <th className="p-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3 font-mono-num font-bold">{c.code}</td>
                    <td className="p-3 font-semibold">{c.name}</td>
                    <td className="p-3 text-slate-500">{c.phone ?? c.email ?? '-'}</td>
                    <td className="p-3 font-mono-num text-slate-500">{c.taxNumber ?? '-'}</td>
                    <td className="p-3 text-right font-mono-num">{formatMoney(c.creditLimit, baseCurr)}</td>
                    <td className="p-3 text-right font-mono-num font-bold">
                      {formatMoney(c.currentBalanceBase, baseCurr)}
                    </td>
                    <td className="p-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleEditCustomer(c)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                        >
                          <Pencil className="h-3 w-3 text-blue-600" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void viewStatement(c.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                        >
                          <FileText className="h-3 w-3" />
                          Statement
                        </button>
                        {c.code !== 'CASHUS' && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteCustomer(c)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-semibold"
                            title="Delete or deactivate customer"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {customers.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-6 text-center text-slate-500">
                      No matching customers found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Systematic Customer Search Modal (A–Z) */}
      <SystematicSearchModal
        open={showCustSearchModal}
        title="Customer Account Search"
        items={searchCustList}
        loading={loadingCustSearch}
        getKey={(c) => c.id}
        modes={[
          { id: 'code', label: 'Code', getSortValue: (c) => c.code },
          { id: 'name', label: 'Customer Name', getSortValue: (c) => c.name },
          { id: 'phone', label: 'Phone', getSortValue: (c) => c.phone || c.name },
        ]}
        getSearchableText={(c) => `${c.code} ${c.name} ${c.phone || ''} ${c.email || ''}`}
        columns={[
          { id: 'code', label: 'Code', render: (c) => <span className="font-mono-num font-bold">{c.code}</span> },
          { id: 'name', label: 'Customer Name', render: (c) => c.name },
          { id: 'contact', label: 'Phone / Email', render: (c) => c.phone ?? c.email ?? '-' },
          { id: 'bal', label: 'Balance', align: 'right', render: (c) => formatMoney(c.currentBalanceBase, baseCurr) },
        ]}
        createLabel="Create a new Customer"
        onCreateNew={() => {
          setShowCustSearchModal(false);
          setEditingCustomerId(null);
          setShowForm(true);
        }}
        onSelect={(c) => {
          setShowCustSearchModal(false);
          setCustomers([c]);
          setHasQueried(true);
          void viewStatement(c.id);
        }}
        onClose={() => setShowCustSearchModal(false)}
      />
    </AppShell>
  );
}
