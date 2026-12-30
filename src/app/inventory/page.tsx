'use client';

import React, { useCallback, useState } from 'react';
import Link from 'next/link';
import { Plus, Upload, Download, AlertTriangle, ArrowLeftRight, Pencil, Search, Trash2, X } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { QueryPanel } from '@/components/QueryPanel';
import { SystematicSearchModal } from '@/components/SystematicSearchModal';
import { FirstTimeGuidePointer, markGuideSeen } from '@/components/FirstTimeGuidePointer';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';
import { exportToExcel, exportTableToPdf } from '@/lib/export-utils';
import { getOfflineSnapshotData, offlineSubmit } from '@/lib/offline/sync-client';

interface ProductRow {
  id: string;
  code: string;
  barcode: string | null;
  name: string;
  unit: string;
  buyingPrice: number;
  sellingPrice: number;
  wholesalePrice: number;
  retailPrice: number;
  minStockLevel: number;
  maxStockLevel: number;
  costingMethod: 'FIFO' | 'WEIGHTED_AVERAGE';
  isService: boolean;
  isActive: boolean;
  subcategory?: string | null;
  category: { id: string; name: string } | null;
  stockLevels: {
    warehouse: { id: string; code: string; name: string };
    onHand: number;
    reserved: number;
    damaged: number;
    weightedAvgCost: number;
  }[];
  totalOnHand: number;
  totalReserved: number;
  totalAvailable: number;
  totalDamaged: number;
  totalValuation: number;
  isLowStock: boolean;
  suggestedReorderQty: number;
}

export default function InventoryPage() {
  const { session, notify } = useApp();
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [hasQueried, setHasQueried] = useState(false);
  const [queryLoading, setQueryLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [showQuickModal, setShowQuickModal] = useState(false);
  const [showItemSearchModal, setShowItemSearchModal] = useState(false);
  const [searchModalItems, setSearchModalItems] = useState<ProductRow[]>([]);
  const [loadingSearchItems, setLoadingSearchItems] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [quickRow, setQuickRow] = useState({
    code: '',
    barcode: '',
    name: '',
    buyingPrice: '',
    sellingPrice: '',
    openingQty: '',
  });
  const [savingQuickRow, setSavingQuickRow] = useState(false);
  const quickCodeInputRef = React.useRef<HTMLInputElement | null>(null);
  const [form, setForm] = useState({
    code: '',
    barcode: '',
    name: '',
    categoryId: '',
    subcategory: '',
    newCategoryName: '',
    unit: 'Each',
    buyingPrice: 0,
    sellingPrice: 0,
    wholesalePrice: 0,
    retailPrice: 0,
    minStockLevel: 5,
    maxStockLevel: 100,
    costingMethod: 'WEIGHTED_AVERAGE' as 'FIFO' | 'WEIGHTED_AVERAGE',
    isService: false,
    imageUrl: '',
  });

  const loadProducts = useCallback(async () => {
    setQueryLoading(true);
    try {
      let ok = false;
      try {
        const res = await fetch(`/api/inventory/products?q=${encodeURIComponent(query)}`, {
          cache: 'no-store',
        });
        if (res.ok) {
          const d = await res.json();
          setProducts(d.products ?? []);
          setCategories(d.categories ?? []);
          setHasQueried(true);
          ok = true;
        }
      } catch {
        // Offline snapshot fallback
      }
      if (!ok && session?.company.id) {
        const snap = await getOfflineSnapshotData(session.company.id).catch(() => null);
        if (snap) {
          const qLower = query.trim().toLowerCase();
          const prods = ((snap.products ?? []) as ProductRow[]).filter((p) =>
            qLower
              ? p.code.toLowerCase().includes(qLower) || p.name.toLowerCase().includes(qLower)
              : true
          );
          setProducts(prods);
          setCategories((snap.categories ?? []) as { id: string; name: string }[]);
          setHasQueried(true);
        }
      }
    } finally {
      setQueryLoading(false);
    }
  }, [query, session?.company.id]);

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => ({ ...prev, imageUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const isEdit = Boolean(editingId);
    const payload = {
      ...(isEdit ? { id: editingId } : {}),
      ...form,
      categoryId: form.categoryId || null,
      subcategory: form.subcategory || null,
      wholesalePrice: form.wholesalePrice || form.sellingPrice,
      retailPrice: form.retailPrice || form.sellingPrice,
      imageUrl: form.imageUrl || null,
      warehouseId: session?.warehouses[0]?.id ?? null,
    };

    try {
      if (!isEdit) {
        const outcome = await offlineSubmit<{ product?: ProductRow; pendingApproval?: boolean }>({
          companyId: session?.company.id ?? '',
          entityType: 'PRODUCT',
          summary: `Stock Item ${form.code.toUpperCase()} (${form.name})`,
          provisionalNumber: form.code.toUpperCase(),
          payload: payload as Record<string, unknown>,
          onlineEndpoint: '/api/inventory/products',
        });
        if (outcome.mode === 'OFFLINE_QUEUED') {
          notify(`Offline: Stock item ${form.code.toUpperCase()} saved locally & queued for sync.`, 'info');
          setShowForm(false);
          setEditingId(null);
          setForm({ ...form, code: '', barcode: '', name: '', subcategory: '', imageUrl: '' });
          await loadProducts();
          return;
        }
        const data = outcome.data;
        if (data.pendingApproval) {
          notify('Price change exceeded approval limit and was queued in Security Approvals.', 'info');
          setShowForm(false);
          setEditingId(null);
          return;
        }
        notify(`Stock item ${data.product?.code ?? form.code.toUpperCase()} created.`);
      } else {
        const res = await fetch('/api/inventory/products', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          notify(data.error ?? 'Failed to update stock item', 'error');
          return;
        }
        notify(`Stock item ${data.product.code} updated.`);
      }
      setShowForm(false);
      setEditingId(null);
      setForm({ ...form, code: '', barcode: '', name: '', subcategory: '', imageUrl: '' });
      await loadProducts();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Stock operation failed', 'error');
    }
  };

  const handleQuickAddRow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickRow.code.trim() || !quickRow.name.trim()) {
      notify('Enter an Item Code and Description first.', 'error');
      return;
    }
    setSavingQuickRow(true);
    try {
      const buy = Number(quickRow.buyingPrice || 0);
      const sell = Number(quickRow.sellingPrice || 0);
      const qty = Number(quickRow.openingQty || 0);
      const payload = {
        code: quickRow.code.trim().toUpperCase(),
        barcode: quickRow.barcode.trim() || null,
        name: quickRow.name.trim(),
        buyingPrice: buy,
        sellingPrice: sell,
        wholesalePrice: sell,
        retailPrice: sell,
        openingQty: qty,
        warehouseId: session?.warehouses[0]?.id ?? null,
      };
      const outcome = await offlineSubmit<{ product?: ProductRow }>({
        companyId: session?.company.id ?? '',
        entityType: 'PRODUCT',
        summary: `Quick Stock ${payload.code} (${payload.name})`,
        provisionalNumber: payload.code,
        payload: payload as Record<string, unknown>,
        onlineEndpoint: '/api/inventory/products',
      });
      if (outcome.mode === 'OFFLINE_QUEUED') {
        notify(`Offline: Added ${payload.code} — ready for next item.`, 'info');
      } else {
        notify(`Added ${payload.code} (${payload.name}) — ready for next stock item.`);
      }
      setQuickRow({
        code: '',
        barcode: '',
        name: '',
        buyingPrice: '',
        sellingPrice: '',
        openingQty: '',
      });
      if (hasQueried) await loadProducts();
      setTimeout(() => quickCodeInputRef.current?.focus(), 40);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not add stock item', 'error');
    } finally {
      setSavingQuickRow(false);
    }
  };

  const openAlphabeticalSearch = useCallback(async () => {
    setShowItemSearchModal(true);
    if (products.length > 0 && !query.trim()) {
      setSearchModalItems(products);
      return;
    }
    setLoadingSearchItems(true);
    try {
      const res = await fetch('/api/inventory/products', { cache: 'no-store' });
      if (res.ok) {
        const d = await res.json();
        setSearchModalItems(d.products ?? []);
        if (d.categories) setCategories(d.categories);
      } else if (session?.company.id) {
        const snap = await getOfflineSnapshotData(session.company.id).catch(() => null);
        if (snap?.products) setSearchModalItems(snap.products as ProductRow[]);
      }
    } catch {
      if (session?.company.id) {
        const snap = await getOfflineSnapshotData(session.company.id).catch(() => null);
        if (snap?.products) setSearchModalItems(snap.products as ProductRow[]);
      }
    } finally {
      setLoadingSearchItems(false);
    }
  }, [products, query, session]);

  const startEdit = (p: ProductRow) => {
    setEditingId(p.id);
    setForm({
      code: p.code,
      barcode: p.barcode ?? '',
      name: p.name,
      categoryId: p.category?.id ?? '',
      subcategory: p.subcategory ?? '',
      newCategoryName: '',
      unit: p.unit,
      buyingPrice: p.buyingPrice,
      sellingPrice: p.sellingPrice,
      wholesalePrice: p.wholesalePrice,
      retailPrice: p.retailPrice,
      minStockLevel: p.minStockLevel,
      maxStockLevel: p.maxStockLevel,
      costingMethod: p.costingMethod,
      isService: p.isService,
      imageUrl: '',
    });
    setShowForm(true);
  };

  const handleDeleteProduct = async (p: ProductRow) => {
    if (!window.confirm(`Delete "${p.name}" (${p.code})?`)) return;
    const res = await fetch(`/api/inventory/products?id=${encodeURIComponent(p.id)}`, {
      method: 'DELETE',
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Could not delete item', 'error');
      return;
    }
    notify(d.archived ? `${p.code} archived (has transaction history).` : `Deleted ${p.name}.`);
    await loadProducts();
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
      headers.forEach((h, i) => (obj[h] = (cols[i] ?? '').trim()));
      return obj;
    });
    const res = await fetch('/api/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entity: 'PRODUCTS', rows }),
    });
    const data = await res.json();
    if (res.ok) {
      notify(`Imported ${data.imported} products.`);
      await loadProducts();
    } else {
      notify(data.error ?? 'Import failed', 'error');
    }
  };

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';
  const totalValuation = products.reduce((s, p) => s + p.totalValuation, 0);

  return (
    <AppShell
      title="Inventory"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void openAlphabeticalSearch()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100"
          >
            <Search className="h-3.5 w-3.5" />
            Search A–Z
          </button>
          <Link
            href="/inventory/operations"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            Transfers
          </Link>
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 cursor-pointer">
            <Upload className="h-3.5 w-3.5" />
            Import CSV
            <input type="file" accept=".csv" onChange={handleCsvImport} className="hidden" />
          </label>
          <div className="relative inline-flex">
            <button
              type="button"
              onClick={() => {
                markGuideSeen('inventory-add-product');
                setEditingId(null);
                setShowQuickModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 shadow-xs"
              title="Add Product"
            >
              <Plus className="h-4 w-4" />
              <span>Add</span>
            </button>
            <FirstTimeGuidePointer
              guideId="inventory-add-product"
              label="Add product"
              active={!showQuickModal && !showForm}
              placement="bottom"
              align="responsive-end"
            />
          </div>
        </div>
      }
    >
      {/* Popup Modal: Quick + Full Stock Entry (Hidden until pressing + button) */}
      {showQuickModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-3 sm:p-5 no-print"
          onClick={() => setShowQuickModal(false)}
        >
          <div
            className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-300 dark:border-slate-700 shadow-2xl overflow-hidden text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-gradient-to-r from-[#0f172a] via-[#1e3a8a] to-[#2563eb] text-white flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm">
                <Plus className="h-4 w-4 text-sky-300" />
                <span>Add Stock Item ({baseCurr})</span>
              </div>
              <button
                type="button"
                onClick={() => setShowQuickModal(false)}
                className="p-1 rounded hover:bg-white/15"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleQuickAddRow} className="p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Item Code *
                  </label>
                  <input
                    ref={quickCodeInputRef}
                    required
                    autoFocus
                    placeholder="e.g. PC-01"
                    value={quickRow.code}
                    onChange={(e) => setQuickRow((r) => ({ ...r, code: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-800 font-mono-num uppercase font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-blue-700 dark:text-blue-400 mb-1">
                    Barcode / Scan
                  </label>
                  <input
                    placeholder="Scan barcode..."
                    value={quickRow.barcode}
                    onChange={(e) => setQuickRow((r) => ({ ...r, barcode: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-blue-400 dark:border-blue-600 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Product Description *
                </label>
                <input
                  required
                  placeholder="Item name or description"
                  value={quickRow.name}
                  onChange={(e) => setQuickRow((r) => ({ ...r, name: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Buying / Cost Price
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    placeholder="0.00"
                    value={quickRow.buyingPrice}
                    onChange={(e) => setQuickRow((r) => ({ ...r, buyingPrice: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-emerald-700 dark:text-emerald-400 mb-1">
                    Selling Price *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    required
                    placeholder="0.00"
                    value={quickRow.sellingPrice}
                    onChange={(e) => setQuickRow((r) => ({ ...r, sellingPrice: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-emerald-400 dark:border-emerald-700 bg-white dark:bg-slate-800 font-mono-num font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Opening Qty
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    placeholder="0"
                    value={quickRow.openingQty}
                    onChange={(e) => setQuickRow((r) => ({ ...r, openingQty: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setShowQuickModal(false);
                    setEditingId(null);
                    setShowForm(true);
                  }}
                  className="text-blue-600 hover:underline font-semibold text-[11px]"
                >
                  Open Full Options (Category / FIFO / Min-Max / Photo)
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowQuickModal(false)}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={savingQuickRow}
                    className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{savingQuickRow ? 'Saving...' : 'Save & Next (+)'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Alphabetical Systematic Item Search Modal */}
      <SystematicSearchModal
        open={showItemSearchModal}
        title="Inventory Item Search"
        items={searchModalItems}
        loading={loadingSearchItems}
        getKey={(p) => p.id}
        modes={[
          { id: 'code', label: 'Code', getSortValue: (p) => p.code },
          { id: 'description', label: 'Description', getSortValue: (p) => p.name },
          { id: 'barcode', label: 'Barcode', getSortValue: (p) => p.barcode || p.code },
          { id: 'category', label: 'Category', getSortValue: (p) => p.category?.name || 'General' },
        ]}
        getSearchableText={(p) => `${p.code} ${p.name} ${p.barcode || ''} ${p.category?.name || ''}`}
        columns={[
          { id: 'code', label: 'Code', render: (p) => <span className="font-mono-num font-bold">{p.code}</span> },
          { id: 'desc', label: 'Description', render: (p) => p.name },
          { id: 'buy', label: 'Buy Price', align: 'right', render: (p) => formatMoney(p.buyingPrice, baseCurr) },
          { id: 'sell', label: 'Sell Price', align: 'right', render: (p) => formatMoney(p.sellingPrice, baseCurr) },
          {
            id: 'store',
            label: 'Qty In Store',
            align: 'right',
            render: (p) => (p.isService ? 'Svc' : String(p.totalAvailable ?? p.totalOnHand)),
          },
          {
            id: 'hand',
            label: 'Qty On Hand',
            align: 'right',
            render: (p) => (p.isService ? 'Svc' : String(p.totalOnHand)),
          },
        ]}
        createLabel="Create a new Inventory Item"
        onCreateNew={() => {
          setShowItemSearchModal(false);
          setEditingId(null);
          setShowQuickModal(true);
        }}
        onSelect={(item) => {
          setShowItemSearchModal(false);
          setProducts([item]);
          setHasQueried(true);
          startEdit(item);
        }}
        onClose={() => setShowItemSearchModal(false)}
      />

      {showForm && (
        <form
          onSubmit={handleCreate}
          className="mb-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
        >
          <input
            required
            disabled={Boolean(editingId)}
            placeholder="Item Code (e.g. SOL-10KW)"
            value={form.code}
            onChange={(e) => setForm({ ...form, code: e.target.value })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
          />
          <input
            placeholder="Barcode"
            value={form.barcode}
            onChange={(e) => setForm({ ...form, barcode: e.target.value })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <input
            required
            placeholder="Item Description"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <select
            value={form.categoryId}
            onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="">Select Category</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            placeholder="Subcategory (Optional)"
            value={form.subcategory}
            onChange={(e) => setForm({ ...form, subcategory: e.target.value })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-1">Buying / Cost Price</label>
            <input
              type="number"
              step="0.01"
              placeholder="Buying Price"
              value={form.buyingPrice}
              onChange={(e) => setForm({ ...form, buyingPrice: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-emerald-700 dark:text-emerald-400 mb-1">Retail / Selling Price</label>
            <input
              type="number"
              step="0.01"
              placeholder="Retail / Selling Price"
              value={form.sellingPrice}
              onChange={(e) => setForm({ ...form, sellingPrice: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-800 font-mono-num font-bold"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-1">Wholesale Price</label>
            <input
              type="number"
              step="0.01"
              placeholder="Wholesale Price"
              value={form.wholesalePrice}
              onChange={(e) => setForm({ ...form, wholesalePrice: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
            />
          </div>
          <select
            value={form.costingMethod}
            onChange={(e) => setForm({ ...form, costingMethod: e.target.value as 'FIFO' | 'WEIGHTED_AVERAGE' })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="WEIGHTED_AVERAGE">Weighted Average Costing</option>
            <option value="FIFO">FIFO Costing</option>
          </select>
          <input
            type="number"
            placeholder="Min Stock Level"
            value={form.minStockLevel}
            onChange={(e) => setForm({ ...form, minStockLevel: Number(e.target.value) })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <input
            type="number"
            placeholder="Max Stock Level"
            value={form.maxStockLevel}
            onChange={(e) => setForm({ ...form, maxStockLevel: Number(e.target.value) })}
            className="px-3 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <label className="flex items-center gap-2 px-3 py-2 rounded border border-slate-200 dark:border-slate-700 cursor-pointer">
            <span>Product Image</span>
            <input type="file" accept="image/*" onChange={handleImagePick} className="text-[10px]" />
          </label>
          <button
            type="submit"
            className="px-4 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold"
          >
            {editingId ? 'Update Stock Item' : 'Save Stock Item'}
          </button>
        </form>
      )}

      <QueryPanel
        title="Query Inventory"
        hasQueried={hasQueried}
        loading={queryLoading}
        onQuery={() => void loadProducts()}
        onHide={() => {
          setHasQueried(false);
          setProducts([]);
        }}
        emptyMessage="Stock and prices are hidden until queried."
      >
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search code, barcode or name..."
          className="w-full sm:w-auto sm:flex-1 min-w-0 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
        />
        <button
          type="button"
          onClick={() => void openAlphabeticalSearch()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-bold"
        >
          <Search className="h-3.5 w-3.5" /> Search A–Z
        </button>
        <button
          type="button"
          onClick={() => {
            setEditingId(null);
            setShowQuickModal(true);
          }}
          title="Add New Product / Stock Item"
          aria-label="Add New Product"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs"
        >
          <Plus className="h-4 w-4" />
          <span>Add Product</span>
        </button>
      </QueryPanel>

      {hasQueried && (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() =>
                exportToExcel(
                  'inventory-valuation',
                  'Valuation',
                  [
                    { key: 'code', label: 'Code' },
                    { key: 'name', label: 'Item' },
                    { key: 'costingMethod', label: 'Costing' },
                    { key: 'totalOnHand', label: 'On Hand', align: 'right' },
                    { key: 'buyingPrice', label: 'Buy Price', align: 'right' },
                    { key: 'sellingPrice', label: 'Sell Price', align: 'right' },
                    { key: 'totalValuation', label: 'Valuation', align: 'right' },
                  ],
                  products as unknown as Record<string, string | number>[]
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" /> Excel Valuation
            </button>
            <button
              type="button"
              onClick={() =>
                exportTableToPdf(
                  'Inventory Valuation Report',
                  `Total Valuation: ${formatMoney(totalValuation, baseCurr)}`,
                  [
                    { key: 'code', label: 'Code' },
                    { key: 'name', label: 'Description' },
                    { key: 'costingMethod', label: 'Costing' },
                    { key: 'totalOnHand', label: 'On Hand', align: 'right' },
                    { key: 'totalValuation', label: 'Valuation', align: 'right' },
                  ],
                  products as unknown as Record<string, string | number>[],
                  session?.company.name ?? '263smartbooks'
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" /> PDF
            </button>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                  <tr>
                    <th className="p-3 font-semibold">Code / Barcode</th>
                    <th className="p-3 font-semibold">Description</th>
                    <th className="p-3 font-semibold">Category</th>
                    <th className="p-3 font-semibold">Costing</th>
                    <th className="p-3 font-semibold text-right">Buy</th>
                    <th className="p-3 font-semibold text-right">Retail / Wholesale</th>
                    <th className="p-3 font-semibold text-right">On Hand (By WH)</th>
                    <th className="p-3 font-semibold text-right">Valuation</th>
                    <th className="p-3 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                      <td className="p-3">
                        <div className="font-mono-num font-bold">{p.code}</div>
                        <div className="text-[10px] font-mono-num text-slate-400">{p.barcode ?? '—'}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold flex items-center gap-1.5">
                          {p.name}
                          {p.isLowStock && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300 text-[10px]">
                              <AlertTriangle className="h-2.5 w-2.5" /> Low
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-3 text-slate-500">
                        <div>{p.category?.name ?? 'General'}</div>
                        {p.subcategory && <div className="text-[10px] text-slate-400">{p.subcategory}</div>}
                      </td>
                      <td className="p-3">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold">
                          {p.costingMethod === 'FIFO' ? 'FIFO' : 'WAC'}
                        </span>
                      </td>
                      <td className="p-3 text-right font-mono-num">{formatMoney(p.buyingPrice, baseCurr)}</td>
                      <td className="p-3 text-right font-mono-num">
                        <div>{formatMoney(p.sellingPrice, baseCurr)}</div>
                        <div className="text-[10px] text-slate-400">W: {formatMoney(p.wholesalePrice, baseCurr)}</div>
                      </td>
                      <td className="p-3 text-right">
                        {p.isService ? (
                          <span className="text-slate-400">Service</span>
                        ) : (
                          <div>
                            <span className="font-mono-num font-bold">{p.totalOnHand} {p.unit}</span>
                            <div className="text-[10px] text-slate-400 font-mono-num">
                              {p.stockLevels.map((l) => `${l.warehouse.code}:${l.onHand}`).join(' | ')}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="p-3 text-right font-mono-num font-bold">
                        {formatMoney(p.totalValuation, baseCurr)}
                      </td>
                      <td className="p-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => startEdit(p)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px]"
                          >
                            <Pencil className="h-3 w-3" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteProduct(p)}
                            title={`Delete ${p.name}`}
                            aria-label={`Delete ${p.name}`}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 dark:border-rose-900/60 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px]"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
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
