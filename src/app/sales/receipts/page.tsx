'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Receipt } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';
import { getOfflineSnapshotData, offlineSubmit } from '@/lib/offline/sync-client';

interface PaymentRow {
  id: string;
  receiptNumber: string;
  paymentDate: string;
  paymentMethod: string;
  reference: string | null;
  currencyCode: string;
  amountForeign: number;
  amountBase: number;
  customer: { code: string; name: string };
  allocations: {
    id: string;
    amountForeign: number;
    fxGainLossBase: number;
    salesDocument: { docNumber: string };
  }[];
}

interface OpenInvoice {
  id: string;
  docNumber: string;
  docDate: string;
  currencyCode: string;
  totalForeign: number;
  balanceForeign: number;
}

export default function CustomerReceiptsPage() {
  const { session, notify } = useApp();
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [customers, setCustomers] = useState<{ id: string; code: string; name: string; currentBalanceBase: number }[]>([]);
  const [openInvoices, setOpenInvoices] = useState<OpenInvoice[]>([]);
  const [showForm, setShowForm] = useState(false);

  const [customerId, setCustomerId] = useState('');
  const [paymentDate, setPaymentDate] = useState('2026-12-16');
  const [paymentMethod, setPaymentMethod] = useState('BANK_TRANSFER');
  const [bankAccountId, setBankAccountId] = useState('');
  const [currencyCode, setCurrencyCode] = useState('USD');
  const [amountForeign, setAmountForeign] = useState('');
  const [reference, setReference] = useState('');
  const [allocations, setAllocations] = useState<Record<string, number>>({});

  const loadData = useCallback(async () => {
    try {
      const [pRes, cRes] = await Promise.all([
        fetch('/api/sales/receipts', { cache: 'no-store' }),
        fetch('/api/sales/customers', { cache: 'no-store' }),
      ]);
      if (pRes.ok && cRes.ok) {
        setPayments((await pRes.json()).payments ?? []);
        const cData = await cRes.json();
        setCustomers(cData.customers ?? []);
        return;
      }
    } catch {
      // fallback to IndexedDB snapshot
    }
    if (session?.company.id) {
      const snap = await getOfflineSnapshotData(session.company.id).catch(() => null);
      if (snap) {
        if (Array.isArray(snap.customerPayments)) setPayments(snap.customerPayments as PaymentRow[]);
        if (Array.isArray(snap.customers)) {
          setCustomers(
            snap.customers as { id: string; code: string; name: string; currentBalanceBase: number }[]
          );
        }
      }
    }
  }, [session]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      void loadData();
      if (session?.bankAccounts[0] && !bankAccountId) {
        setBankAccountId(session.bankAccounts[0].id);
      }
    });
    return () => {
      active = false;
    };
  }, [loadData, session, bankAccountId]);

  useEffect(() => {
    let active = true;
    if (!customerId) {
      Promise.resolve().then(() => {
        if (active) setOpenInvoices([]);
      });
      return () => {
        active = false;
      };
    }
    fetch(`/api/sales/documents?docType=TAX_INVOICE&customerId=${customerId}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        const open = (d.documents ?? []).filter((inv: OpenInvoice) => inv.balanceForeign > 0.01);
        setOpenInvoices(open);
        setAllocations({});
      });
  }, [customerId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const allocList = Object.entries(allocations)
      .filter(([, amt]) => amt > 0)
      .map(([salesDocumentId, amt]) => ({ salesDocumentId, amountForeign: amt }));

    try {
      const outcome = await offlineSubmit<{ payment: PaymentRow }>({
        companyId: session?.company.id ?? '',
        entityType: 'RECEIPT',
        summary: `Customer Receipt ${currencyCode} ${Number(amountForeign).toFixed(2)}`,
        payload: {
          customerId,
          paymentDate,
          paymentMethod,
          bankAccountId: bankAccountId || null,
          currencyCode,
          amountForeign: Number(amountForeign),
          reference: reference || null,
          allocations: allocList,
        },
        onlineEndpoint: '/api/sales/receipts',
      });
      if (outcome.mode === 'OFFLINE_QUEUED') {
        notify(
          `Offline Mode: Receipt ${outcome.queueItem.provisionalNumber} saved locally & queued for sync.`,
          'info'
        );
        setShowForm(false);
        setAmountForeign('');
        setReference('');
        await loadData();
        return;
      }
      notify(`Receipt ${outcome.data.payment.receiptNumber} posted to ledger.`);
      setShowForm(false);
      setAmountForeign('');
      setReference('');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to post receipt', 'error');
    }
  };

  return (
    <AppShell
      title="Customer Receipts & Allocations"
      subtitle="Record partial or full customer payments across invoices with automatic FX gain/loss"
      actions={
        <button
          type="button"
          onClick={() => {
            setCustomerId(customers[0]?.id ?? '');
            setShowForm((v) => !v);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700"
        >
          <Plus className="h-3.5 w-3.5" />
          Record Receipt
        </button>
      }
    >
      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="mb-6 bg-white dark:bg-slate-900 border-2 border-blue-600/30 rounded-lg p-5 space-y-4 text-xs"
        >
          <div className="flex items-center gap-2 font-bold text-sm">
            <Receipt className="h-4 w-4 text-blue-600" />
            Post Customer Receipt
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold mb-1">Customer</label>
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name} (Bal: {formatMoney(c.currentBalanceBase)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Payment Date</label>
              <input
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Payment Method & Bank</label>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="px-2 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="CASH">Cash</option>
                  <option value="ECOCASH">EcoCash</option>
                  <option value="ZIPIT">ZIPIT</option>
                  <option value="INNBUCKS">InnBucks</option>
                  <option value="ONEMONEY">OneMoney</option>
                  <option value="CARD">Card</option>
                  <option value="MOBILE_MONEY">Mobile Money</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
                <select
                  value={bankAccountId}
                  onChange={(e) => setBankAccountId(e.target.value)}
                  className="px-2 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {session?.bankAccounts.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bankName}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Currency & Amount</label>
              <div className="flex gap-1.5">
                <select
                  value={currencyCode}
                  onChange={(e) => setCurrencyCode(e.target.value)}
                  className="w-24 px-2 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {session?.currencies.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.01"
                  required
                  placeholder="0.00"
                  value={amountForeign}
                  onChange={(e) => setAmountForeign(e.target.value)}
                  className="flex-1 px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Reference</label>
              <input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="EFT / EcoCash / Receipt Ref"
                className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          </div>

          {openInvoices.length > 0 && (
            <div>
              <div className="font-semibold mb-2">Allocate to Outstanding Invoices</div>
              <table className="w-full border border-slate-200 dark:border-slate-800">
                <thead className="bg-slate-50 dark:bg-slate-800/60">
                  <tr>
                    <th className="p-2 text-left">Invoice #</th>
                    <th className="p-2 text-left">Date</th>
                    <th className="p-2 text-right">Balance Due</th>
                    <th className="p-2 text-right w-36">Allocate Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {openInvoices.map((inv) => (
                    <tr key={inv.id} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="p-2 font-mono-num font-semibold">{inv.docNumber}</td>
                      <td className="p-2 font-mono-num">{new Date(inv.docDate).toISOString().slice(0, 10)}</td>
                      <td className="p-2 text-right font-mono-num">
                        {formatMoney(inv.balanceForeign, inv.currencyCode)}
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          max={inv.balanceForeign}
                          value={allocations[inv.id] ?? ''}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setAllocations((prev) => ({ ...prev, [inv.id]: val }));
                            if (!amountForeign) setAmountForeign(String(val));
                          }}
                          className="w-full text-right px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700"
            >
              Cancel
            </button>
            <button type="submit" className="px-4 py-1.5 rounded bg-blue-600 text-white font-semibold">
              Post Customer Receipt
            </button>
          </div>
        </form>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
            <tr>
              <th className="p-3 font-semibold">Receipt #</th>
              <th className="p-3 font-semibold">Date</th>
              <th className="p-3 font-semibold">Customer</th>
              <th className="p-3 font-semibold">Method</th>
              <th className="p-3 font-semibold">Allocated Invoices</th>
              <th className="p-3 font-semibold text-right">Amount</th>
              <th className="p-3 font-semibold text-right">Base Amount</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                <td className="p-3 font-mono-num font-bold">{p.receiptNumber}</td>
                <td className="p-3 font-mono-num text-slate-500">
                  {new Date(p.paymentDate).toISOString().slice(0, 10)}
                </td>
                <td className="p-3 font-semibold">{p.customer.name}</td>
                <td className="p-3">{p.paymentMethod}</td>
                <td className="p-3 font-mono-num text-slate-500">
                  {p.allocations.map((a) => a.salesDocument.docNumber).join(', ') || 'On Account'}
                </td>
                <td className="p-3 text-right font-mono-num font-semibold text-emerald-600">
                  {formatMoney(p.amountForeign, p.currencyCode)}
                </td>
                <td className="p-3 text-right font-mono-num font-semibold">
                  {formatMoney(p.amountBase, session?.company.baseCurrencyCode ?? 'USD')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
