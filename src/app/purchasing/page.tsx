'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus, ArrowRightCircle, Trash2 } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { QueryPanel } from '@/components/QueryPanel';
import { useApp } from '@/components/AppContext';
import { calculateDocumentLine, formatMoney } from '@/lib/money';
import { getOfflineSnapshotData, offlineSubmit } from '@/lib/offline/sync-client';

interface PurchaseDoc {
  id: string;
  docNumber: string;
  docType: string;
  status: string;
  docDate: string;
  currencyCode: string;
  totalForeign: number;
  balanceForeign: number;
  supplier: { id: string; code: string; name: string };
  warehouse: { id: string; code: string; name: string };
}

export default function PurchasingPage() {
  const { session, notify } = useApp();
  const [docs, setDocs] = useState<PurchaseDoc[]>([]);
  const [hasQueried, setHasQueried] = useState(false);
  const [queryLoading, setQueryLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [suppliers, setSuppliers] = useState<{ id: string; code: string; name: string }[]>([]);
  const [products, setProducts] = useState<{ id: string; code: string; name: string; unit: string; buyingPrice: number }[]>([]);
  const [tab, setTab] = useState('ALL');
  const [showBuilder, setShowBuilder] = useState(false);

  const [docType, setDocType] = useState('PURCHASE_ORDER');
  const [supplierId, setSupplierId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [docDate, setDocDate] = useState('2026-12-16');
  const [currencyCode, setCurrencyCode] = useState('USD');
  const [reference] = useState('');
  const [lines, setLines] = useState<
    { productId: string; itemCode: string; description: string; unit: string; qtyOrdered: number; unitCostForeign: number; taxRate: number }[]
  >([]);

  const loadLookups = useCallback(async () => {
    try {
      const [sRes, pRes] = await Promise.all([
        fetch('/api/purchasing/suppliers', { cache: 'no-store' }),
        fetch('/api/inventory/products', { cache: 'no-store' }),
      ]);
      if (sRes.ok) setSuppliers((await sRes.json()).suppliers ?? []);
      if (pRes.ok) setProducts((await pRes.json()).products ?? []);
      if (sRes.ok || pRes.ok) return;
    } catch {
      // Offline snapshot fallback
    }
    if (session?.company.id) {
      const snap = await getOfflineSnapshotData(session.company.id).catch(() => null);
      if (snap) {
        if (Array.isArray(snap.suppliers)) setSuppliers(snap.suppliers as typeof suppliers);
        if (Array.isArray(snap.products)) setProducts(snap.products as typeof products);
      }
    }
  }, [session]);

  const loadData = useCallback(async () => {
    setQueryLoading(true);
    try {
      let all: PurchaseDoc[] = [];
      let ok = false;
      try {
        const dRes = await fetch(
          `/api/purchasing/documents${tab !== 'ALL' ? `?docType=${tab}` : ''}`,
          { cache: 'no-store' }
        );
        if (dRes.ok) {
          all = ((await dRes.json()).documents ?? []) as PurchaseDoc[];
          ok = true;
        }
      } catch {
        // Offline snapshot fallback
      }
      if (!ok && session?.company.id) {
        const snap = await getOfflineSnapshotData(session.company.id).catch(() => null);
        all = ((snap?.purchaseDocuments ?? []) as PurchaseDoc[]).filter(
          (d) => tab === 'ALL' || d.docType === tab
        );
      }
      const q = search.trim().toLowerCase();
      setDocs(
        q
          ? all.filter(
              (d) =>
                d.docNumber.toLowerCase().includes(q) ||
                d.supplier.name.toLowerCase().includes(q)
            )
          : all
      );
      setHasQueried(true);
    } finally {
      setQueryLoading(false);
    }
  }, [tab, search, session?.company.id]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      void loadLookups();
      if (session) {
        if (!branchId && session.branches[0]) setBranchId(session.branches[0].id);
        if (!warehouseId && session.warehouses[0]) setWarehouseId(session.warehouses[0].id);
      }
    });
    return () => {
      active = false;
    };
  }, [loadLookups, session, branchId, warehouseId]);

  const openNew = () => {
    setSupplierId(suppliers[0]?.id ?? '');
    if (products[0]) {
      setLines([
        {
          productId: products[0].id,
          itemCode: products[0].code,
          description: products[0].name,
          unit: products[0].unit,
          qtyOrdered: 5,
          unitCostForeign: products[0].buyingPrice,
          taxRate: 15,
        },
      ]);
    }
    setShowBuilder(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const outcome = await offlineSubmit<{
        document?: PurchaseDoc;
        pendingApproval?: boolean;
      }>({
        companyId: session?.company.id ?? '',
        entityType: 'PURCHASE_DOC',
        summary: `${docType} (${currencyCode})`,
        payload: {
          docType,
          docDate,
          branchId,
          warehouseId,
          supplierId,
          reference: reference || null,
          currencyCode,
          pricingMode: 'EXCLUSIVE',
          postImmediately:
            docType === 'GOODS_RECEIVED_NOTE' ||
            docType === 'SUPPLIER_INVOICE' ||
            docType === 'SUPPLIER_CREDIT_NOTE',
          lines,
        },
        onlineEndpoint: '/api/purchasing/documents',
      });
      if (outcome.mode === 'OFFLINE_QUEUED') {
        notify(`Offline: ${docType} (${outcome.queueItem.provisionalNumber}) queued for central sync.`, 'info');
        setShowBuilder(false);
        await loadData();
        return;
      }
      const data = outcome.data;
      if (data.pendingApproval) {
        notify('Purchase Order submitted to Manager Approval queue.', 'info');
        setShowBuilder(false);
        return;
      }
      notify(`${data.document?.docNumber ?? docType} saved.`);
      setShowBuilder(false);
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save purchase document', 'error');
    }
  };

  const handleConvert = async (sourceId: string, targetDocType: string) => {
    const res = await fetch('/api/purchasing/documents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CONVERT', sourceDocumentId: sourceId, targetDocType }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error ?? 'Conversion failed', 'error');
      return;
    }
    notify(`Generated ${data.document.docNumber} & updated stock/ledger.`);
    await loadData();
  };

  return (
    <AppShell
      title="Purchasing & Stock Receiving"
      subtitle="Purchase Quotations, Purchase Orders, Goods Received Notes (GRN), Supplier Bills & Returns"
      actions={
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700"
        >
          <Plus className="h-3.5 w-3.5" />
          New Purchase Document
        </button>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 shadow-sm">
        <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
          <span>Document Filter:</span>
          <select
            value={tab}
            onChange={(e) => setTab(e.target.value)}
            aria-label="Purchasing Document Type"
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="ALL">All</option>
            <option value="PURCHASE_QUOTATION">Purchase Quotes</option>
            <option value="PURCHASE_ORDER">Purchase Orders</option>
            <option value="GOODS_RECEIVED_NOTE">GRNs</option>
            <option value="SUPPLIER_INVOICE">Supplier Invoices</option>
            <option value="SUPPLIER_CREDIT_NOTE">Supplier Credit Notes</option>
          </select>
        </label>
      </div>

      {showBuilder && (
        <form
          onSubmit={handleSubmit}
          className="mb-6 bg-white dark:bg-slate-900 border-2 border-blue-600/30 rounded-lg p-5 space-y-4 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <select
              value={docType}
              onChange={(e) => setDocType(e.target.value)}
              className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="PURCHASE_QUOTATION">Purchase Quotation</option>
              <option value="PURCHASE_ORDER">Purchase Order</option>
              <option value="GOODS_RECEIVED_NOTE">Goods Received Note (GRN)</option>
              <option value="SUPPLIER_INVOICE">Supplier Invoice</option>
              <option value="SUPPLIER_CREDIT_NOTE">Supplier Credit Note</option>
            </select>
            <select
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
            <select
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
              className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {session?.warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} — {w.name}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={docDate}
              onChange={(e) => setDocDate(e.target.value)}
              className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <select
              value={currencyCode}
              onChange={(e) => setCurrencyCode(e.target.value)}
              className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {session?.currencies.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code}
                </option>
              ))}
            </select>
          </div>

          <table className="w-full border border-slate-200 dark:border-slate-800">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className="p-2 text-left">Item</th>
                <th className="p-2 text-right w-24">Qty</th>
                <th className="p-2 text-right w-28">Unit Cost</th>
                <th className="p-2 text-right w-20">VAT %</th>
                <th className="p-2 text-right w-28">Total</th>
                <th className="p-2 w-10"></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, idx) => {
                const c = calculateDocumentLine({
                  qty: l.qtyOrdered,
                  unitPrice: l.unitCostForeign,
                  discountPct: 0,
                  taxRate: l.taxRate,
                  pricingMode: 'EXCLUSIVE',
                });
                return (
                  <tr key={idx} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="p-2">
                      <select
                        value={l.productId}
                        onChange={(e) => {
                          const p = products.find((x) => x.id === e.target.value);
                          if (!p) return;
                          setLines((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? {
                                    ...row,
                                    productId: p.id,
                                    itemCode: p.code,
                                    description: p.name,
                                    unit: p.unit,
                                    unitCostForeign: p.buyingPrice,
                                  }
                                : row
                            )
                          );
                        }}
                        className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                      >
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.code} — {p.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        step="0.01"
                        value={l.qtyOrdered}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, qtyOrdered: Number(e.target.value) } : row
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
                        value={l.unitCostForeign}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, unitCostForeign: Number(e.target.value) } : row
                            )
                          )
                        }
                        className="w-full text-right px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                      />
                    </td>
                    <td className="p-2">
                      <select
                        value={l.taxRate}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, taxRate: Number(e.target.value) } : row
                            )
                          )
                        }
                        className="w-full px-1.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                      >
                        <option value={15}>15%</option>
                        <option value={0}>0%</option>
                      </select>
                    </td>
                    <td className="p-2 text-right font-mono-num font-bold">
                      {formatMoney(c.lineTotalIncl, currencyCode)}
                    </td>
                    <td className="p-2 text-center">
                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-red-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="flex justify-between">
            <button
              type="button"
              onClick={() =>
                products[0] &&
                setLines((prev) => [
                  ...prev,
                  {
                    productId: products[0].id,
                    itemCode: products[0].code,
                    description: products[0].name,
                    unit: products[0].unit,
                    qtyOrdered: 1,
                    unitCostForeign: products[0].buyingPrice,
                    taxRate: 15,
                  },
                ])
              }
              className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700"
            >
              + Add Line
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowBuilder(false)}
                className="px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold"
              >
                Save / Post Document
              </button>
            </div>
          </div>
        </form>
      )}

      <QueryPanel
        title="Query Purchase Orders, GRNs & Supplier Invoices"
        hasQueried={hasQueried}
        loading={queryLoading}
        onQuery={() => void loadData()}
        onHide={() => {
          setHasQueried(false);
          setDocs([]);
        }}
        emptyMessage="Purchasing documents and balances owed are hidden until queried."
      >
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by Doc # or supplier..."
          className="flex-1 min-w-[200px] px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
        />
      </QueryPanel>

      {hasQueried && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <table className="w-full text-xs">
          <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
            <tr>
              <th className="p-3">Doc #</th>
              <th className="p-3">Type</th>
              <th className="p-3">Date</th>
              <th className="p-3">Supplier</th>
              <th className="p-3">Warehouse</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Total</th>
              <th className="p-3 text-right">Balance</th>
              <th className="p-3 text-right">Workflow</th>
            </tr>
          </thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                <td className="p-3 font-mono-num font-bold">{d.docNumber}</td>
                <td className="p-3">{d.docType.replace(/_/g, ' ')}</td>
                <td className="p-3 font-mono-num text-slate-500">
                  {new Date(d.docDate).toISOString().slice(0, 10)}
                </td>
                <td className="p-3 font-medium">{d.supplier.name}</td>
                <td className="p-3 font-mono-num">{d.warehouse.code}</td>
                <td className="p-3">
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold">
                    {d.status}
                  </span>
                </td>
                <td className="p-3 text-right font-mono-num font-semibold">
                  {formatMoney(d.totalForeign, d.currencyCode)}
                </td>
                <td className="p-3 text-right font-mono-num">
                  {d.docType === 'SUPPLIER_INVOICE' ? formatMoney(d.balanceForeign, d.currencyCode) : '—'}
                </td>
                <td className="p-3 text-right">
                  {d.docType === 'PURCHASE_ORDER' && d.status === 'DRAFT' && (
                    <button
                      type="button"
                      onClick={() => void handleConvert(d.id, 'GOODS_RECEIVED_NOTE')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold"
                    >
                      <ArrowRightCircle className="h-3 w-3" /> Receive GRN
                    </button>
                  )}
                  {d.docType === 'GOODS_RECEIVED_NOTE' && d.status === 'RECEIVED' && (
                    <button
                      type="button"
                      onClick={() => void handleConvert(d.id, 'SUPPLIER_INVOICE')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-600 text-white text-[11px] font-semibold"
                    >
                      <ArrowRightCircle className="h-3 w-3" /> Post Bill
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
    </AppShell>
  );
}
