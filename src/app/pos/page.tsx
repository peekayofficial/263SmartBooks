'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Plus,
  Minus,
  Trash2,
  Printer,
  RotateCcw,
  Lock,
  Unlock,
  Banknote,
  Smartphone,
  CreditCard,
  Landmark,
  UserCheck,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { calculateDocumentLine, formatMoney } from '@/lib/money';

interface PosProduct {
  id: string;
  code: string;
  barcode: string | null;
  name: string;
  sellingPrice: number;
  taxCode: { rate: number } | null;
  totalOnHand: number;
  isService: boolean;
}

interface PosShift {
  id: string;
  shiftNumber: string;
  openedAt: string;
  closedAt: string | null;
  openingFloatBase: number;
  expectedCashBase: number;
  countedCashBase: number | null;
  cashVarianceBase: number | null;
  totalSalesBase: number;
  totalRefundsBase: number;
  status: 'OPEN' | 'CLOSED';
  branch: { id: string; name: string };
  warehouse: { id: string; name: string };
  cashier: { id: string; name: string };
}

interface PosSaleRow {
  id: string;
  receiptNumber: string;
  saleDate: string;
  saleType: 'SALE' | 'REFUND';
  currencyCode: string;
  totalForeign: number;
  totalBase: number;
  tenderedForeign: number;
  changeForeign: number;
  status: string;
  customer: { name: string } | null;
  payments: { paymentMethod: string; amountForeign: number }[];
  lines: { itemCode: string; description: string; qty: number; lineTotalForeign: number }[];
}

export default function PosPage() {
  const { session, notify } = useApp();
  const [mode, setMode] = useState<'SALES' | 'RETURNS' | 'SHIFTS'>('SALES');
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [customers, setCustomers] = useState<{ id: string; code: string; name: string }[]>([]);
  const [shifts, setShifts] = useState<PosShift[]>([]);
  const [sales, setSales] = useState<PosSaleRow[]>([]);
  const [query, setQuery] = useState('');
  const [cart, setCart] = useState<
    { productId: string; code: string; name: string; qty: number; price: number; discountPct: number; taxRate: number }[]
  >([]);
  const [customerId, setCustomerId] = useState('');
  const [tendered, setTendered] = useState('');
  const [openingFloat, setOpeningFloat] = useState('250');
  const [countedCash, setCountedCash] = useState('');
  const [showCloseShift, setShowCloseShift] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<PosSaleRow | null>(null);

  const loadPos = useCallback(async () => {
    const [posRes, prodRes, custRes] = await Promise.all([
      fetch('/api/pos', { cache: 'no-store' }),
      fetch('/api/inventory/products', { cache: 'no-store' }),
      fetch('/api/sales/customers', { cache: 'no-store' }),
    ]);
    if (posRes.ok) {
      const d = await posRes.json();
      setShifts(d.shifts ?? []);
      setSales(d.sales ?? []);
    }
    if (prodRes.ok) {
      const p = await prodRes.json();
      setProducts((p.products ?? []).filter((x: { isActive: boolean }) => x.isActive));
    }
    if (custRes.ok) {
      const c = await custRes.json();
      setCustomers(c.customers ?? []);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadPos();
    });
    return () => {
      active = false;
    };
  }, [loadPos]);

  const openShift = shifts.find((s) => s.status === 'OPEN') ?? null;

  const addToCart = (prod: PosProduct) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === prod.id);
      if (existing) {
        return prev.map((i) => (i.productId === prod.id ? { ...i, qty: i.qty + 1 } : i));
      }
      return [
        ...prev,
        {
          productId: prod.id,
          code: prod.code,
          name: prod.name,
          qty: 1,
          price: prod.sellingPrice,
          discountPct: 0,
          taxRate: prod.taxCode?.rate ?? 15,
        },
      ];
    });
  };

  const handleBarcodeEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = query.trim().toLowerCase();
    if (!q) return;
    const match = products.find(
      (p) => p.barcode?.toLowerCase() === q || p.code.toLowerCase() === q
    );
    if (match) {
      addToCart(match);
      setQuery('');
    }
  };

  const filteredProducts = products.filter((p) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      p.code.toLowerCase().includes(q) ||
      p.name.toLowerCase().includes(q) ||
      (p.barcode ?? '').toLowerCase().includes(q)
    );
  });

  const cartTotals = cart.reduce(
    (acc, item) => {
      const c = calculateDocumentLine({
        qty: item.qty,
        unitPrice: item.price,
        discountPct: item.discountPct,
        taxRate: session?.company.vatEnabled ? item.taxRate : 0,
        pricingMode: 'INCLUSIVE',
      });
      return {
        excl: acc.excl + c.lineSubtotalExcl,
        tax: acc.tax + c.lineTax,
        total: acc.total + c.lineTotalIncl,
      };
    },
    { excl: 0, tax: 0, total: 0 }
  );

  const tenderedNum = tendered ? Number(tendered) : cartTotals.total;
  const changeDue = Math.max(0, tenderedNum - cartTotals.total);

  const processTender = useCallback(
    async (method: 'CASH' | 'MOBILE_MONEY' | 'CARD' | 'BANK_TRANSFER' | 'CREDIT_ACCOUNT') => {
      if (!openShift) {
        notify('Open a cashier shift first.', 'error');
        return;
      }
      if (cart.length === 0) {
        notify('Add at least one item to complete sale.', 'error');
        return;
      }
      if (method === 'CREDIT_ACCOUNT' && !customerId) {
        notify('Select a customer account for On-Account credit sales.', 'error');
        return;
      }

      const total = Number(cartTotals.total.toFixed(2));
      const tend = method === 'CASH' ? Number((tendered ? Number(tendered) : total).toFixed(2)) : total;
      if (method === 'CASH' && tend + 0.01 < total) {
        notify('Tendered cash is less than Total Due.', 'error');
        return;
      }

      const res = await fetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SALE',
          shiftId: openShift.id,
          customerId: customerId || null,
          currencyCode: session?.company.baseCurrencyCode ?? 'USD',
          pricingMode: 'INCLUSIVE',
          tenderedForeign: tend,
          lines: cart.map((c) => ({
            productId: c.productId,
            qty: c.qty,
            unitPriceForeign: c.price,
            discountPct: c.discountPct,
            taxRate: c.taxRate,
          })),
          payments: [{ paymentMethod: method, amountForeign: total }],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error ?? 'Checkout failed', 'error');
        return;
      }
      notify(`Receipt ${data.sale.receiptNumber} completed (${method}).`);
      setLastReceipt(data.sale);
      setCart([]);
      setTendered('');
      await loadPos();
    },
    [openShift, cart, customerId, cartTotals.total, tendered, session, notify, loadPos]
  );

  // Pastel POS Function-Key Shortcuts (F2 Cash, F3 Mobile Money, F4 Card, F7 EFT, F9 On Account)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (mode !== 'SALES' || cart.length === 0) return;
      if (e.key === 'F2') {
        e.preventDefault();
        void processTender('CASH');
      } else if (e.key === 'F3') {
        e.preventDefault();
        void processTender('MOBILE_MONEY');
      } else if (e.key === 'F4') {
        e.preventDefault();
        void processTender('CARD');
      } else if (e.key === 'F7') {
        e.preventDefault();
        void processTender('BANK_TRANSFER');
      } else if (e.key === 'F9') {
        e.preventDefault();
        void processTender('CREDIT_ACCOUNT');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, cart.length, processTender]);

  const handleOpenShift = async () => {
    const branchId = session?.branches[0]?.id;
    const warehouseId = session?.warehouses[0]?.id;
    if (!branchId || !warehouseId) return;
    const res = await fetch('/api/pos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'OPEN_SHIFT',
        branchId,
        warehouseId,
        openingFloatBase: Number(openingFloat || 0),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error ?? 'Failed to open shift', 'error');
      return;
    }
    notify(`Shift ${data.shift.shiftNumber} opened.`);
    await loadPos();
  };

  const handleCloseShift = async () => {
    if (!openShift) return;
    const res = await fetch('/api/pos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'CLOSE_SHIFT',
        shiftId: openShift.id,
        countedCashBase: Number(countedCash || 0),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error ?? 'Failed to close shift', 'error');
      return;
    }
    notify(`Shift ${data.shift.shiftNumber} closed.`);
    setShowCloseShift(false);
    await loadPos();
  };

  const handleRefund = async (saleId: string) => {
    if (!openShift) {
      notify('An open POS shift is required to process refunds.', 'error');
      return;
    }
    const res = await fetch('/api/pos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'REFUND',
        shiftId: openShift.id,
        originalSaleId: saleId,
        reason: 'POS Customer Return',
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error ?? 'Refund failed', 'error');
      return;
    }
    notify(`Refund ${data.sale.receiptNumber} processed & stock restored.`);
    await loadPos();
  };

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';

  return (
    <AppShell
      title="263smartbooks Point of Sale"
      subtitle="Keyboard-first till with F2–F9 fast tenders, barcode scanning & real-time GL synchronization"
      actions={
        openShift ? (
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-xs font-semibold font-mono-num">
              {openShift.shiftNumber} • {formatMoney(openShift.totalSalesBase, baseCurr)}
            </span>
            <button
              type="button"
              onClick={() => {
                setCountedCash(String(openShift.expectedCashBase));
                setShowCloseShift((v) => !v);
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700"
            >
              <Lock className="h-3.5 w-3.5" /> Close Shift
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <input
              type="number"
              value={openingFloat}
              onChange={(e) => setOpeningFloat(e.target.value)}
              className="w-20 px-2 py-1.5 rounded border border-slate-300 text-xs font-mono-num"
            />
            <button
              type="button"
              onClick={() => void handleOpenShift()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold bg-emerald-600 text-white"
            >
              <Unlock className="h-3.5 w-3.5" /> Open Shift
            </button>
          </div>
        )
      }
    >
      {/* Top POS Mode Bar */}
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="flex gap-1.5">
          {(
            [
              { id: 'SALES', label: 'Till Sales' },
              { id: 'RETURNS', label: 'Returns & Receipts' },
              { id: 'SHIFTS', label: 'Cashier Shift Reports' },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={`px-4 py-1.5 rounded-md text-xs font-bold transition-colors ${
                mode === m.id
                  ? 'bg-[#0f172a] text-white dark:bg-blue-600'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <select
          value={customerId}
          onChange={(e) => setCustomerId(e.target.value)}
          className="text-xs px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
        >
          <option value="">Account: CASH (Walk-In Retail)</option>
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code} — {c.name}
            </option>
          ))}
        </select>
      </div>

      {showCloseShift && openShift && (
        <div className="mb-4 p-4 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div>
            <div className="font-bold text-sm">Close Shift {openShift.shiftNumber}</div>
            <div>
              Opening Float: {formatMoney(openShift.openingFloatBase, baseCurr)} • Expected Drawer Cash:{' '}
              <strong className="font-mono-num">{formatMoney(openShift.expectedCashBase, baseCurr)}</strong>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              step="0.01"
              value={countedCash}
              onChange={(e) => setCountedCash(e.target.value)}
              className="w-28 px-2.5 py-1.5 rounded border border-amber-400 bg-white dark:bg-slate-900 font-mono-num"
            />
            <button
              type="button"
              onClick={() => void handleCloseShift()}
              className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold"
            >
              Confirm Close
            </button>
          </div>
        </div>
      )}

      {mode === 'SALES' && (
        <div className="space-y-4">
          {/* Pastel POS Inspired High-Contrast Digital Readout Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-[#1e293b] text-white rounded-xl p-4 shadow-sm border border-slate-700">
            <div className="bg-slate-900/70 rounded-lg p-3 border border-slate-700/80">
              <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Total Due
              </div>
              <div className="text-2xl lg:text-3xl font-bold font-mono-num text-white mt-0.5">
                {formatMoney(cartTotals.total, baseCurr)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 font-mono-num">
                Excl: {formatMoney(cartTotals.excl, baseCurr)} • VAT: {formatMoney(cartTotals.tax, baseCurr)}
              </div>
            </div>

            <div className="bg-slate-900/70 rounded-lg p-3 border border-slate-700/80">
              <label className="block text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Tendered ({baseCurr})
              </label>
              <input
                type="number"
                step="0.01"
                value={tendered}
                onChange={(e) => setTendered(e.target.value)}
                placeholder={cartTotals.total.toFixed(2)}
                className="w-full mt-0.5 bg-transparent text-2xl lg:text-3xl font-bold font-mono-num text-emerald-400 focus:outline-none"
              />
              <div className="text-[11px] text-slate-400">Type cash received or press F2–F9 below</div>
            </div>

            <div className="bg-slate-900/70 rounded-lg p-3 border border-slate-700/80">
              <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Change Due
              </div>
              <div className="text-2xl lg:text-3xl font-bold font-mono-num text-amber-400 mt-0.5">
                {formatMoney(changeDue, baseCurr)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                {cart.length} line(s) in basket
              </div>
            </div>
          </div>

          {/* Fast Entry Grid + Quick-Pick Product Shelf */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
                <Search className="h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={handleBarcodeEnter}
                  placeholder="Scan barcode or type item code + press Enter..."
                  className="flex-1 bg-transparent text-sm focus:outline-none"
                />
              </div>

              <div className="flex-1 overflow-x-auto min-h-[260px]">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="p-2.5 text-left">Code</th>
                      <th className="p-2.5 text-center">Qty</th>
                      <th className="p-2.5 text-left">Description</th>
                      <th className="p-2.5 text-right">Inc. Price</th>
                      <th className="p-2.5 text-right">Disc %</th>
                      <th className="p-2.5 text-right">Nett</th>
                      <th className="p-2.5 w-8"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {cart.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-16 text-center text-slate-400">
                          Ready for next customer. Scan a barcode or click an item on the right.
                        </td>
                      </tr>
                    ) : (
                      cart.map((item) => {
                        const lineTotal = item.qty * item.price * (1 - item.discountPct / 100);
                        return (
                          <tr key={item.productId} className="border-b border-slate-100 dark:border-slate-800">
                            <td className="p-2.5 font-mono-num font-bold">{item.code}</td>
                            <td className="p-2.5">
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCart((prev) =>
                                      prev
                                        .map((x) => (x.productId === item.productId ? { ...x, qty: x.qty - 1 } : x))
                                        .filter((x) => x.qty > 0)
                                    )
                                  }
                                  className="p-1 rounded bg-slate-100 dark:bg-slate-800"
                                >
                                  <Minus className="h-3 w-3" />
                                </button>
                                <span className="w-8 text-center font-mono-num font-bold">{item.qty}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCart((prev) =>
                                      prev.map((x) => (x.productId === item.productId ? { ...x, qty: x.qty + 1 } : x))
                                    )
                                  }
                                  className="p-1 rounded bg-slate-100 dark:bg-slate-800"
                                >
                                  <Plus className="h-3 w-3" />
                                </button>
                              </div>
                            </td>
                            <td className="p-2.5 font-medium">{item.name}</td>
                            <td className="p-2.5 text-right font-mono-num">{formatMoney(item.price, baseCurr)}</td>
                            <td className="p-2.5 text-right font-mono-num">{item.discountPct}%</td>
                            <td className="p-2.5 text-right font-mono-num font-bold">
                              {formatMoney(lineTotal, baseCurr)}
                            </td>
                            <td className="p-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => setCart((prev) => prev.filter((x) => x.productId !== item.productId))}
                                className="text-red-500"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pastel-Inspired Bottom Function-Key Tender Bar */}
              <div className="p-3 bg-[#1e293b] border-t border-slate-700 grid grid-cols-2 sm:grid-cols-5 gap-2">
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => void processTender('CASH')}
                  className="flex flex-col items-center justify-center py-2.5 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-40 transition-colors"
                >
                  <Banknote className="h-4 w-4 mb-0.5" />
                  <span>&lt;F2&gt; Cash</span>
                </button>
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => void processTender('MOBILE_MONEY')}
                  className="flex flex-col items-center justify-center py-2.5 px-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold disabled:opacity-40 transition-colors"
                >
                  <Smartphone className="h-4 w-4 mb-0.5" />
                  <span>&lt;F3&gt; EcoCash</span>
                </button>
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => void processTender('CARD')}
                  className="flex flex-col items-center justify-center py-2.5 px-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold disabled:opacity-40 transition-colors"
                >
                  <CreditCard className="h-4 w-4 mb-0.5" />
                  <span>&lt;F4&gt; Card</span>
                </button>
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => void processTender('BANK_TRANSFER')}
                  className="flex flex-col items-center justify-center py-2.5 px-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold disabled:opacity-40 transition-colors"
                >
                  <Landmark className="h-4 w-4 mb-0.5" />
                  <span>&lt;F7&gt; EFT</span>
                </button>
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => void processTender('CREDIT_ACCOUNT')}
                  className="flex flex-col items-center justify-center py-2.5 px-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold disabled:opacity-40 transition-colors"
                >
                  <UserCheck className="h-4 w-4 mb-0.5" />
                  <span>&lt;F9&gt; On Account</span>
                </button>
              </div>
            </div>

            {/* Right: Quick-Pick Item Shelf & Last Receipt */}
            <div className="lg:col-span-4 space-y-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                <div className="text-xs font-bold text-slate-600 dark:text-slate-300 mb-2">
                  Quick-Pick Catalogue ({filteredProducts.length})
                </div>
                <div className="grid grid-cols-2 gap-2 max-h-72 overflow-y-auto">
                  {filteredProducts.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => addToCart(p)}
                      className="text-left p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-600 transition-colors"
                    >
                      <div className="text-[10px] font-mono-num text-slate-400 flex justify-between">
                        <span>{p.code}</span>
                        <span>{p.isService ? 'Svc' : p.totalOnHand}</span>
                      </div>
                      <div className="text-xs font-semibold truncate mt-0.5">{p.name}</div>
                      <div className="text-xs font-bold font-mono-num text-blue-600 mt-1">
                        {formatMoney(p.sellingPrice, baseCurr)}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {lastReceipt && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 text-xs">
                  <div className="flex justify-between items-center mb-2">
                    <span className="font-bold">Last Receipt: {lastReceipt.receiptNumber}</span>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700"
                    >
                      <Printer className="h-3 w-3" /> Print
                    </button>
                  </div>
                  <div className="font-mono-num text-[11px] space-y-1 text-slate-500">
                    {lastReceipt.lines.map((l, idx) => (
                      <div key={idx} className="flex justify-between">
                        <span>{l.qty}x {l.description}</span>
                        <span>{formatMoney(l.lineTotalForeign, lastReceipt.currencyCode)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {mode === 'RETURNS' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <h3 className="text-sm font-bold mb-3">POS Receipts & Instant Refunds</h3>
          <table className="w-full text-xs">
            <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800 text-left">
              <tr>
                <th className="py-2">Receipt #</th>
                <th className="py-2">Date</th>
                <th className="py-2">Type</th>
                <th className="py-2">Payment</th>
                <th className="py-2 text-right">Total</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {sales.map((s) => (
                <tr key={s.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                  <td className="py-2 font-mono-num font-bold">{s.receiptNumber}</td>
                  <td className="py-2 font-mono-num text-slate-500">{new Date(s.saleDate).toLocaleString()}</td>
                  <td className="py-2">{s.saleType}</td>
                  <td className="py-2">{s.payments.map((p) => p.paymentMethod).join(' + ')}</td>
                  <td className="py-2 text-right font-mono-num font-semibold">{formatMoney(s.totalForeign, s.currencyCode)}</td>
                  <td className="py-2 text-right">
                    {s.saleType === 'SALE' && s.status !== 'REFUNDED' && (
                      <button
                        type="button"
                        onClick={() => void handleRefund(s.id)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-red-300 text-red-600 text-[11px]"
                      >
                        <RotateCcw className="h-3 w-3" /> Refund
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {mode === 'SHIFTS' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <h3 className="text-sm font-bold mb-3">Cashier Daily Shift Reports</h3>
          <table className="w-full text-xs">
            <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800 text-left">
              <tr>
                <th className="py-2">Shift #</th>
                <th className="py-2">Cashier</th>
                <th className="py-2">Status</th>
                <th className="py-2 text-right">Sales</th>
                <th className="py-2 text-right">Expected Cash</th>
                <th className="py-2 text-right">Variance</th>
              </tr>
            </thead>
            <tbody>
              {shifts.map((sh) => (
                <tr key={sh.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                  <td className="py-2 font-mono-num font-bold">{sh.shiftNumber}</td>
                  <td className="py-2">{sh.cashier.name}</td>
                  <td className="py-2">{sh.status}</td>
                  <td className="py-2 text-right font-mono-num">{formatMoney(sh.totalSalesBase, baseCurr)}</td>
                  <td className="py-2 text-right font-mono-num">{formatMoney(sh.expectedCashBase, baseCurr)}</td>
                  <td className="py-2 text-right font-mono-num">
                    {sh.cashVarianceBase !== null ? formatMoney(sh.cashVarianceBase, baseCurr) : '—'}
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
