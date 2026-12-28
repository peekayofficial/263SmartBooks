'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, ClipboardCheck } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { QueryPanel } from '@/components/QueryPanel';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';
import { getOfflineSnapshotData, offlineSubmit } from '@/lib/offline/sync-client';

interface MovementRow {
  id: string;
  movementType: string;
  qtyChange: number;
  unitCostBase: number;
  totalCostBase: number;
  balanceAfter: number;
  referenceNumber: string;
  notes: string | null;
  createdAt: string;
  product: { code: string; name: string };
  warehouse: { code: string; name: string };
  user: { name: string } | null;
}

export default function InventoryOperationsPage() {
  const { session, notify } = useApp();
  const [products, setProducts] = useState<{ id: string; code: string; name: string; isService: boolean }[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [hasQueried, setHasQueried] = useState(false);
  const [queryLoading, setQueryLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [opType, setOpType] = useState<'ADJUSTMENT' | 'TRANSFER' | 'STOCK_TAKE' | 'WRITE_OFF'>('TRANSFER');
  const [opDate, setOpDate] = useState('2026-12-16');
  const [fromWarehouseId, setFromWarehouseId] = useState('');
  const [toWarehouseId, setToWarehouseId] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('1');
  const [reason, setReason] = useState('');
  const [isDamaged, setIsDamaged] = useState(false);

  const loadProducts = useCallback(async () => {
    try {
      const pRes = await fetch('/api/inventory/products', { cache: 'no-store' });
      if (pRes.ok) {
        const p = await pRes.json();
        const nonServices = (p.products ?? []).filter((x: { isService: boolean }) => !x.isService);
        setProducts(nonServices);
        if (!productId && nonServices[0]) setProductId(nonServices[0].id);
        return;
      }
    } catch {
      // Offline snapshot fallback
    }
    if (session?.company.id) {
      const snap = await getOfflineSnapshotData(session.company.id).catch(() => null);
      if (snap && Array.isArray(snap.products)) {
        const nonServices = (snap.products as { id: string; code: string; name: string; isService: boolean }[]).filter(
          (x) => !x.isService
        );
        setProducts(nonServices);
        if (!productId && nonServices[0]) setProductId(nonServices[0].id);
      }
    }
  }, [productId, session]);

  const loadData = useCallback(async () => {
    setQueryLoading(true);
    try {
      const oRes = await fetch('/api/inventory/operations', { cache: 'no-store' });
      if (oRes.ok) {
        const o = await oRes.json();
        const all = (o.movements ?? []) as MovementRow[];
        const q = search.trim().toLowerCase();
        setMovements(
          q
            ? all.filter(
                (m) =>
                  m.referenceNumber.toLowerCase().includes(q) ||
                  m.product.code.toLowerCase().includes(q) ||
                  m.product.name.toLowerCase().includes(q)
              )
            : all
        );
        setHasQueried(true);
      }
    } finally {
      setQueryLoading(false);
    }
  }, [search]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      void loadProducts();
      if (session?.warehouses) {
        if (!fromWarehouseId && session.warehouses[0]) setFromWarehouseId(session.warehouses[0].id);
        if (!toWarehouseId && session.warehouses[1]) setToWarehouseId(session.warehouses[1].id);
      }
    });
    return () => {
      active = false;
    };
  }, [loadProducts, session, fromWarehouseId, toWarehouseId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const outcome = await offlineSubmit<{ operation?: { docNumber: string }; pendingApproval?: boolean }>({
        companyId: session?.company.id ?? '',
        entityType: 'INVENTORY_OP',
        summary: `Stock ${opType}: ${reason || 'Adjustment'}`,
        payload: {
          operationType: opType,
          opDate,
          fromWarehouseId,
          toWarehouseId: opType === 'TRANSFER' ? toWarehouseId : null,
          reason,
          lines: [
            {
              productId,
              qty: Number(qty),
              isDamaged,
            },
          ],
        },
        onlineEndpoint: '/api/inventory/operations',
      });
      if (outcome.mode === 'OFFLINE_QUEUED') {
        notify(`Offline: Stock ${opType} (${outcome.queueItem.provisionalNumber}) queued for sync.`, 'info');
        setReason('');
        return;
      }
      const data = outcome.data;
      if (data.pendingApproval) {
        notify('Stock adjustment exceeded approval limit and was queued in Security Center.', 'info');
        setReason('');
        return;
      }
      notify(`${data.operation?.docNumber ?? opType} posted & stock ledger updated.`);
      setReason('');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Operation failed', 'error');
    }
  };

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';

  return (
    <AppShell
      title="Stock Operations & Movement Audit Trail"
      subtitle="Warehouse transfers, stock adjustments, stock takes, write-offs & full movement history"
    >
      <form
        onSubmit={handleSubmit}
        className="mb-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4 text-xs"
      >
        <div className="flex items-center gap-2 font-bold text-sm">
          <ArrowLeftRight className="h-4 w-4 text-blue-600" />
          Execute Inventory Operation
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block font-semibold mb-1">Operation Type</label>
            <select
              value={opType}
              onChange={(e) => setOpType(e.target.value as typeof opType)}
              className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="TRANSFER">Inter-Warehouse Transfer</option>
              <option value="ADJUSTMENT">Stock Adjustment (+/- Qty)</option>
              <option value="STOCK_TAKE">Stock Take (Enter Counted Qty)</option>
              <option value="WRITE_OFF">Inventory Write-Off / Damaged</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Source Warehouse</label>
            <select
              value={fromWarehouseId}
              onChange={(e) => setFromWarehouseId(e.target.value)}
              className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {session?.warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} — {w.name}
                </option>
              ))}
            </select>
          </div>

          {opType === 'TRANSFER' && (
            <div>
              <label className="block font-semibold mb-1">Destination Warehouse</label>
              <select
                value={toWarehouseId}
                onChange={(e) => setToWarehouseId(e.target.value)}
                className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {session?.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block font-semibold mb-1">Stock Item</label>
            <select
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-semibold mb-1">
              {opType === 'STOCK_TAKE'
                ? 'Counted Physical Qty'
                : opType === 'ADJUSTMENT'
                ? 'Signed Qty Change (+/-)'
                : 'Quantity'}
            </label>
            <input
              type="number"
              step="0.01"
              required
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
            />
          </div>

          <div>
            <label className="block font-semibold mb-1">Date</label>
            <input
              type="date"
              value={opDate}
              onChange={(e) => setOpDate(e.target.value)}
              className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block font-semibold mb-1">Reason / Audit Reference</label>
            <input
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Branch stock replenishment / Monthly cycle count"
              className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
        </div>

        <div className="flex items-center justify-between">
          {opType === 'WRITE_OFF' ? (
            <label className="flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={isDamaged}
                onChange={(e) => setIsDamaged(e.target.checked)}
              />
              Record as Damaged Stock
            </label>
          ) : (
            <div />
          )}
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold"
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            Post Inventory Operation
          </button>
        </div>
      </form>

      <QueryPanel
        title="Query Stock Movement Audit Trail"
        hasQueried={hasQueried}
        loading={queryLoading}
        onQuery={() => void loadData()}
        onHide={() => {
          setHasQueried(false);
          setMovements([]);
        }}
        emptyMessage="Historical stock movements, unit costs, and quantities are hidden until queried."
      >
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by ref # or item..."
          className="flex-1 min-w-[200px] px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
        />
      </QueryPanel>

      {hasQueried && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
            Stock Movement Audit Trail
          </div>
          <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
              <tr>
                <th className="p-3">Date</th>
                <th className="p-3">Reference</th>
                <th className="p-3">Type</th>
                <th className="p-3">Item</th>
                <th className="p-3">Warehouse</th>
                <th className="p-3 text-right">Qty Change</th>
                <th className="p-3 text-right">Unit Cost</th>
                <th className="p-3 text-right">Total Cost</th>
                <th className="p-3 text-right">Balance</th>
              </tr>
            </thead>
            <tbody>
              {movements.map((m) => (
                <tr key={m.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                  <td className="p-3 font-mono-num text-slate-500">
                    {new Date(m.createdAt).toISOString().slice(0, 10)}
                  </td>
                  <td className="p-3 font-mono-num font-bold">{m.referenceNumber}</td>
                  <td className="p-3">
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold">
                      {m.movementType}
                    </span>
                  </td>
                  <td className="p-3 font-medium">
                    {m.product.code} — {m.product.name}
                  </td>
                  <td className="p-3 font-mono-num">{m.warehouse.code}</td>
                  <td
                    className={`p-3 text-right font-mono-num font-bold ${
                      m.qtyChange >= 0 ? 'text-emerald-600' : 'text-red-600'
                    }`}
                  >
                    {m.qtyChange > 0 ? `+${m.qtyChange}` : m.qtyChange}
                  </td>
                  <td className="p-3 text-right font-mono-num">{formatMoney(m.unitCostBase, baseCurr)}</td>
                  <td className="p-3 text-right font-mono-num">{formatMoney(m.totalCostBase, baseCurr)}</td>
                  <td className="p-3 text-right font-mono-num font-semibold">{m.balanceAfter}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      )}
    </AppShell>
  );
}
