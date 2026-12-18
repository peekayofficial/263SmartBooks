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
  FileText,
  Download,
  X,
  ChevronDown,
  UserPlus,
  Receipt,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { A4DocumentPrintout } from '@/components/A4DocumentPrintout';
import { useApp } from '@/components/AppContext';
import { calculateDocumentLine, formatMoney } from '@/lib/money';
import { generateSalesDocumentPdf } from '@/lib/export-utils';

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

interface PosCustomer {
  id: string;
  code: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  billingAddress?: string | null;
  physicalAddress?: string | null;
  taxNumber?: string | null;
  vatNumber?: string | null;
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
  const [mode, setMode] = useState<'QUOTATION' | 'SALES' | 'RETURNS' | 'SHIFTS'>('SALES');
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [customers, setCustomers] = useState<PosCustomer[]>([]);
  const [shifts, setShifts] = useState<PosShift[]>([]);
  const [sales, setSales] = useState<PosSaleRow[]>([]);
  const [query, setQuery] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [overallDiscountPct, setOverallDiscountPct] = useState(0);
  const [revealHistory, setRevealHistory] = useState(false);
  const [showRecallReceipts, setShowRecallReceipts] = useState(false);
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [quotePreview, setQuotePreview] = useState<Parameters<typeof A4DocumentPrintout>[0]['doc'] | null>(null);

  const [cart, setCart] = useState<
    { productId: string; code: string; name: string; qty: number; price: number; discountPct: number; taxRate: number }[]
  >([]);
  const [customerId, setCustomerId] = useState('');
  const [custDetails, setCustDetails] = useState({
    accountCode: '',
    name: '',
    address: '',
    phone: '',
    vatNumber: '',
    taxNumber: '',
    validThrough: '2027-01-17',
    reason: '',
  });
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
  const selectedCustomer = customers.find((c) => c.id === customerId) ?? null;

  const selectCustomer = (nextId: string) => {
    setCustomerId(nextId);
    const c = customers.find((x) => x.id === nextId);
    if (c) {
      setCustDetails((prev) => ({
        ...prev,
        accountCode: c.code,
        name: c.name,
        address: c.physicalAddress || c.billingAddress || '',
        phone: c.phone || '',
        vatNumber: c.vatNumber || '',
        taxNumber: c.taxNumber || '',
      }));
    } else {
      setCustDetails((prev) => ({
        ...prev,
        accountCode: '',
        name: '',
        address: '',
        phone: '',
        vatNumber: '',
        taxNumber: '',
      }));
    }
  };

  const handleSaveNewCustomer = async () => {
    if (!custDetails.name.trim()) {
      notify('Enter a customer name first.', 'error');
      return;
    }
    setSavingCustomer(true);
    try {
      const code =
        custDetails.accountCode.trim().toUpperCase() ||
        `CUST-${Math.floor(100 + Math.random() * 900)}`;
      const res = await fetch('/api/sales/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          name: custDetails.name.trim(),
          phone: custDetails.phone || null,
          billingAddress: custDetails.address || null,
          physicalAddress: custDetails.address || null,
          vatNumber: custDetails.vatNumber || null,
          taxNumber: custDetails.taxNumber || null,
          currencyCode: session?.company.baseCurrencyCode ?? 'USD',
          creditLimit: 2000,
          paymentTermsDays: 30,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error ?? 'Failed to save customer', 'error');
        return;
      }
      notify(`Customer ${data.customer.code} added and selected.`);
      await loadPos();
      setCustomerId(data.customer.id);
      setCustDetails((p) => ({ ...p, accountCode: data.customer.code }));
      setShowCustomerDropdown(false);
    } finally {
      setSavingCustomer(false);
    }
  };

  const addToCart = useCallback((prod: PosProduct) => {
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
  }, []);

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
        overallDiscountPct,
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

  const savePosQuotation = useCallback(async () => {
    if (cart.length === 0) {
      notify('Add at least one item to create a POS quotation.', 'error');
      return;
    }
    const targetCustomerId = customerId || customers[0]?.id;
    const branchId = session?.branches[0]?.id;
    const warehouseId = session?.warehouses[0]?.id;
    if (!targetCustomerId || !branchId || !warehouseId) {
      notify('Select or create a customer account first.', 'error');
      return;
    }
    const res = await fetch('/api/sales/documents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docType: 'QUOTATION',
        docDate: new Date().toISOString().slice(0, 10),
        dueDate: custDetails.validThrough || null,
        expiryDate: custDetails.validThrough || null,
        branchId,
        warehouseId,
        customerId: targetCustomerId,
        salesCode: session?.user.salesCode || session?.user.username || 'POS',
        reference: orderNumber || 'POS Quotation',
        reason: custDetails.reason || null,
        currencyCode: session?.company.baseCurrencyCode ?? 'USD',
        pricingMode: 'INCLUSIVE',
        overallDiscountPct,
        postImmediately: false,
        customerSnapshotJson: {
          accountCode: custDetails.accountCode || selectedCustomer?.code || 'CASH',
          name: custDetails.name || selectedCustomer?.name || 'Walk-In Customer',
          address: custDetails.address || null,
          phone: custDetails.phone || null,
          vatNumber: custDetails.vatNumber || null,
          taxNumber: custDetails.taxNumber || null,
          salesRep: session?.user.salesCode || session?.user.username || 'POS',
          validThrough: custDetails.validThrough || null,
          reason: custDetails.reason || null,
        },
        lines: cart.map((c) => ({
          productId: c.productId,
          itemCode: c.code,
          description: c.name,
          unit: 'Each',
          qty: c.qty,
          unitPriceForeign: c.price,
          discountPct: c.discountPct,
          taxRate: c.taxRate,
        })),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error ?? 'Failed to save POS quotation', 'error');
      return;
    }
    notify(`Quotation ${data.document.docNumber} saved.`);
    setQuotePreview(data.document);
    setCart([]);
    setOrderNumber('');
  }, [cart, customerId, customers, session, orderNumber, overallDiscountPct, custDetails, selectedCustomer, notify]);

  const processTender = useCallback(
    async (method: 'CASH' | 'CHEQUE' | 'MOBILE_MONEY' | 'CARD' | 'BANK_TRANSFER' | 'CREDIT_ACCOUNT') => {
      if (!openShift) {
        notify('Open a cashier shift first.', 'error');
        return;
      }
      if (cart.length === 0) {
        notify(
          mode === 'RETURNS'
            ? 'Add returned items to process a refund or credit note.'
            : 'Add at least one item to complete sale.',
          'error'
        );
        return;
      }
      if (method === 'CREDIT_ACCOUNT' && !customerId) {
        notify('Select a customer account (or add via Customer Details) for On-Account transactions.', 'error');
        setShowCustomerDropdown(true);
        return;
      }

      const total = Number(cartTotals.total.toFixed(2));

      if (mode === 'RETURNS') {
        const res = await fetch('/api/pos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'DIRECT_RETURN',
            shiftId: openShift.id,
            customerId: customerId || null,
            currencyCode: session?.company.baseCurrencyCode ?? 'USD',
            pricingMode: 'INCLUSIVE',
            overallDiscountPct,
            refundMethod: method,
            reason: custDetails.reason || orderNumber || 'POS Customer Return / Credit Note',
            lines: cart.map((c) => ({
              productId: c.productId,
              qty: c.qty,
              unitPriceForeign: c.price,
              discountPct: c.discountPct,
              taxRate: c.taxRate,
            })),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          notify(data.error ?? 'Return / Credit Note failed', 'error');
          return;
        }
        notify(`Return / Credit Note ${data.sale.receiptNumber} posted (${method}).`);
        setLastReceipt(data.sale);
        setCart([]);
        setTendered('');
        await loadPos();
        return;
      }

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
          overallDiscountPct,
          tenderedForeign: tend,
          notes: custDetails.name ? `${custDetails.name}${orderNumber ? ` • Ref: ${orderNumber}` : ''}` : orderNumber || null,
          lines: cart.map((c) => ({
            productId: c.productId,
            qty: c.qty,
            unitPriceForeign: c.price,
            discountPct: c.discountPct,
            taxRate: c.taxRate,
          })),
          payments: [{ paymentMethod: method, amountForeign: total, reference: orderNumber || undefined }],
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
    [openShift, cart, mode, customerId, cartTotals.total, tendered, session, overallDiscountPct, custDetails, orderNumber, notify, loadPos]
  );

  // Pastel POS Function-Key Shortcuts (F2 Cash, F3 Cheque, F4 Card, F5 Save Quote, F7 EFT, F8 EcoCash, F9 On Account)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (mode === 'SHIFTS') return;
      if (e.ctrlKey && (e.key === 'd' || e.key === 'D')) {
        e.preventDefault();
        setCart((prev) => prev.slice(0, -1));
        return;
      }
      if (e.ctrlKey && (e.key === 'i' || e.key === 'I')) {
        e.preventDefault();
        if (products[0]) addToCart(products[0]);
        return;
      }
      if (cart.length === 0) return;
      if (mode === 'QUOTATION' && (e.key === 'F5' || e.key === 'F9')) {
        e.preventDefault();
        void savePosQuotation();
        return;
      }
      if (e.key === 'F2') {
        e.preventDefault();
        void processTender('CASH');
      } else if (e.key === 'F3') {
        e.preventDefault();
        void processTender('CHEQUE');
      } else if (e.key === 'F4') {
        e.preventDefault();
        void processTender('CARD');
      } else if (e.key === 'F7') {
        e.preventDefault();
        void processTender('BANK_TRANSFER');
      } else if (e.key === 'F8') {
        e.preventDefault();
        void processTender('MOBILE_MONEY');
      } else if (e.key === 'F9') {
        e.preventDefault();
        void processTender('CREDIT_ACCOUNT');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, cart.length, products, addToCart, processTender, savePosQuotation]);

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
        reason: custDetails.reason || 'POS Customer Return',
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error ?? 'Refund failed', 'error');
      return;
    }
    notify(`Refund ${data.sale.receiptNumber} processed & stock restored.`);
    setLastReceipt(data.sale);
    await loadPos();
  };

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';

  // Exact 3 Pastel Point of Sale color schemes (Grey = Quotation, Blue-Indigo = Sales, Coral-Red = Returns/Credit Note)
  const tillTheme =
    mode === 'QUOTATION'
      ? {
          shellBorder: 'border-[#8e949e] dark:border-slate-700',
          chromeBand: 'bg-gradient-to-b from-[#d1d5db] to-[#b5bac2] dark:from-slate-800 dark:to-slate-900 text-slate-900 dark:text-slate-100',
          tabActive: 'bg-white text-slate-900 shadow-xs border-slate-400',
          tabIdle: 'bg-black/10 hover:bg-black/15 text-slate-800 dark:text-slate-200 border-transparent',
          bannerBar: 'bg-[#d8dce2] dark:bg-slate-800 border-[#a5aab3] text-slate-900 dark:text-slate-100',
          btnTile: 'bg-gradient-to-b from-[#e5e7eb] to-[#cbd0d8] hover:from-white hover:to-[#d7dce3] text-slate-900 border-[#8f959f]',
          labelTag: 'QUOTATION',
        }
      : mode === 'RETURNS'
      ? {
          shellBorder: 'border-[#a44949] dark:border-rose-900',
          chromeBand: 'bg-gradient-to-b from-[#d97d7d] to-[#be5c5c] dark:from-rose-900 dark:to-rose-950 text-white',
          tabActive: 'bg-white text-[#9f3333] shadow-xs border-white',
          tabIdle: 'bg-black/15 hover:bg-black/25 text-white border-transparent',
          bannerBar: 'bg-[#e7b2b2] dark:bg-rose-950/60 border-[#b96666] text-[#450a0a] dark:text-rose-100',
          btnTile: 'bg-gradient-to-b from-[#f3c6c6] to-[#df9999] hover:from-[#fae0e0] hover:to-[#e7acac] text-[#450a0a] border-[#9f4545]',
          labelTag: 'CREDIT NOTE / RETURN',
        }
      : {
          shellBorder: 'border-[#4d56a8] dark:border-indigo-900',
          chromeBand: 'bg-gradient-to-b from-[#747ed6] to-[#5660bd] dark:from-indigo-800 dark:to-indigo-950 text-white',
          tabActive: 'bg-white text-[#343d8f] shadow-xs border-white',
          tabIdle: 'bg-black/15 hover:bg-black/25 text-white border-transparent',
          bannerBar: 'bg-[#c5cbf2] dark:bg-indigo-950/60 border-[#6a74c9] text-[#1e1b4b] dark:text-indigo-100',
          btnTile: 'bg-gradient-to-b from-[#d5daf7] to-[#b2b9eb] hover:from-[#eceefe] hover:to-[#c6ccf4] text-[#171b4a] border-[#4e57a5]',
          labelTag: 'CASH / TAX INVOICE',
        };

  return (
    <AppShell
      title="263smartbooks Point of Sale"
      subtitle="Color-coded Pastel POS Till: Quotation (Grey) • Sales (Blue) • Returns & Credit Note (Coral Red)"
      actions={
        openShift ? (
          <div className="flex items-center gap-2 no-print">
            <span className="px-2.5 py-1 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-xs font-semibold font-mono-num">
              {openShift.shiftNumber} • Open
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
          <div className="flex items-center gap-2 no-print">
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
      {/* Quotation A4 Print Preview Modal */}
      {quotePreview && session && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-[820px] mx-auto mb-3 flex items-center justify-between bg-white dark:bg-slate-900 rounded-xl px-4 py-2.5 border border-slate-200 dark:border-slate-800 no-print">
            <span className="text-xs font-bold">
              POS Quotation A4 Preview — {quotePreview.docNumber}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void generateSalesDocumentPdf(quotePreview, session.company)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#EC008C] text-white"
              >
                <Download className="h-3.5 w-3.5" /> Download PDF
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white"
              >
                <Printer className="h-3.5 w-3.5" /> Print A4
              </button>
              <button
                type="button"
                onClick={() => setQuotePreview(null)}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <A4DocumentPrintout
            doc={quotePreview}
            company={session.company}
            preparedBy={session.company.tradingName || session.user.name}
          />
        </div>
      )}

      {showCloseShift && openShift && (
        <div className="mb-4 p-4 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-4 text-xs no-print">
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

      {/* Main Color-Coded Pastel POS Till Frame */}
      {mode !== 'SHIFTS' ? (
        <div className={`border-2 rounded-xl shadow-md overflow-hidden no-print ${tillTheme.shellBorder}`}>
          {/* Top Chrome Band: Mode Tabs + Digital Readouts */}
          <div className={`p-3 space-y-2.5 relative ${tillTheme.chromeBand}`}>
            {/* Tab Row matching Pastel POS Quotation | Sales | Returns */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    { id: 'QUOTATION', label: 'Quotation' },
                    { id: 'SALES', label: 'Sales' },
                    { id: 'RETURNS', label: 'Returns / Credit Note' },
                    { id: 'SHIFTS', label: 'Shift Reports' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setMode(m.id);
                      setShowRecallReceipts(false);
                    }}
                    className={`px-4 py-1.5 rounded border text-xs font-bold transition-colors ${
                      mode === m.id ? tillTheme.tabActive : tillTheme.tabIdle
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {mode === 'RETURNS' && (
                  <button
                    type="button"
                    onClick={() => setShowRecallReceipts((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-white/60 bg-white/90 text-[#7f1d1d] text-xs font-bold shadow-xs hover:bg-white"
                  >
                    <Receipt className="h-3.5 w-3.5" />
                    <span>Recall Receipt</span>
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showRecallReceipts ? 'rotate-180' : ''}`} />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowCustomerDropdown((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-400 bg-white text-black text-xs font-bold shadow-xs hover:bg-slate-50"
                >
                  <UserPlus className="h-3.5 w-3.5 text-blue-600" />
                  <span>{custDetails.name ? `Customer: ${custDetails.name}` : 'Customer Details'}</span>
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showCustomerDropdown ? 'rotate-180' : ''}`} />
                </button>
              </div>
            </div>

            {/* Pop-Down Customer Details Card (Appears ONLY when clicked) */}
            {showCustomerDropdown && (
              <div className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border-2 border-slate-400 shadow-xl p-3 space-y-2.5 z-30">
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-1.5">
                  <span className="text-xs font-bold text-black dark:text-white">
                    Customer Details (Bill To &amp; New Customer Quick-Add)
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCustomerDropdown(false)}
                    className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-3 gap-y-1.5 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <label className="w-16 shrink-0 font-bold text-black dark:text-slate-200">Account</label>
                    <select
                      value={customerId}
                      onChange={(e) => selectCustomer(e.target.value)}
                      className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold text-blue-700 dark:text-blue-300"
                    >
                      <option value="">CASH / Walk-In</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.code} — {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label className="w-14 shrink-0 font-bold text-black dark:text-slate-200">Name</label>
                    <input
                      value={custDetails.name}
                      onChange={(e) => setCustDetails({ ...custDetails, name: e.target.value })}
                      placeholder="Customer / Company"
                      className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label className="w-14 shrink-0 font-bold text-black dark:text-slate-200">Phone</label>
                    <input
                      value={custDetails.phone}
                      onChange={(e) => setCustDetails({ ...custDetails, phone: e.target.value })}
                      placeholder="+263 ..."
                      className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num text-blue-700 dark:text-blue-300"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label className="w-16 shrink-0 font-bold text-black dark:text-slate-200">Address</label>
                    <input
                      value={custDetails.address}
                      onChange={(e) => setCustDetails({ ...custDetails, address: e.target.value })}
                      placeholder="Street / City"
                      className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label className="w-16 shrink-0 font-bold text-black dark:text-slate-200">VAT No.</label>
                    <input
                      value={custDetails.vatNumber}
                      onChange={(e) => setCustDetails({ ...custDetails, vatNumber: e.target.value })}
                      placeholder="VAT #"
                      className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num text-blue-700 dark:text-blue-300"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label className="w-14 shrink-0 font-bold text-black dark:text-slate-200">TIN No.</label>
                    <input
                      value={custDetails.taxNumber}
                      onChange={(e) => setCustDetails({ ...custDetails, taxNumber: e.target.value })}
                      placeholder="TIN #"
                      className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num text-blue-700 dark:text-blue-300"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label className="w-14 shrink-0 font-bold text-black dark:text-slate-200">Valid To</label>
                    <input
                      type="date"
                      value={custDetails.validThrough}
                      onChange={(e) => setCustDetails({ ...custDetails, validThrough: e.target.value })}
                      className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num text-blue-700 dark:text-blue-300"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label className="w-16 shrink-0 font-bold text-black dark:text-slate-200">Reason</label>
                    <input
                      value={custDetails.reason}
                      onChange={(e) => setCustDetails({ ...custDetails, reason: e.target.value })}
                      placeholder="Return / Quote note"
                      className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                  {!customerId && (
                    <button
                      type="button"
                      disabled={savingCustomer}
                      onClick={() => void handleSaveNewCustomer()}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold disabled:opacity-50"
                    >
                      <UserPlus className="h-3 w-3" />
                      {savingCustomer ? 'Saving...' : '+ Save to Customer Master'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowCustomerDropdown(false)}
                    className="px-4 py-1 rounded bg-[#0f172a] text-white text-[11px] font-bold"
                  >
                    OK — Apply to Till
                  </button>
                </div>
              </div>
            )}

            {/* Recall Receipt Pop-Down (Returns Mode Only, Hidden until clicked) */}
            {mode === 'RETURNS' && showRecallReceipts && (
              <div className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border-2 border-rose-300 shadow-lg p-3 text-xs">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-bold text-black dark:text-white">
                    Recall Original POS Receipt for Full Refund
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowRecallReceipts(false)}
                    className="text-slate-500 font-semibold"
                  >
                    Close
                  </button>
                </div>
                <div className="max-h-44 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 text-left">
                      <tr>
                        <th className="p-2">Receipt #</th>
                        <th className="p-2">Date</th>
                        <th className="p-2">Customer / Method</th>
                        <th className="p-2 text-right">Total</th>
                        <th className="p-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sales
                        .filter((s) => s.saleType === 'SALE' && s.status !== 'REFUNDED')
                        .slice(0, 15)
                        .map((s) => (
                          <tr key={s.id} className="border-t border-slate-100 dark:border-slate-800">
                            <td className="p-2 font-mono-num font-bold">{s.receiptNumber}</td>
                            <td className="p-2 font-mono-num text-slate-500">
                              {new Date(s.saleDate).toLocaleString()}
                            </td>
                            <td className="p-2">
                              {s.customer?.name ?? 'CASH'} ({s.payments.map((p) => p.paymentMethod).join('+')})
                            </td>
                            <td className="p-2 text-right font-mono-num font-semibold">
                              {formatMoney(s.totalForeign, s.currencyCode)}
                            </td>
                            <td className="p-2 text-right">
                              <button
                                type="button"
                                onClick={() => void handleRefund(s.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold"
                              >
                                <RotateCcw className="h-3 w-3" /> Refund Receipt
                              </button>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Pastel POS Document Info (Left) + Total Due / Tendered / Change Readout Boxes (Right) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-stretch">
              <div className="lg:col-span-4 bg-white/85 dark:bg-slate-900/90 text-slate-900 dark:text-slate-100 rounded border border-black/25 p-2 space-y-1 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-black dark:text-slate-300">Document Number</span>
                  <span className="font-mono-num font-bold px-2 py-0.5 bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded min-w-[115px] text-center">
                    {mode === 'QUOTATION'
                      ? 'QTN-*Auto*'
                      : mode === 'RETURNS'
                      ? 'CRN-*Auto*'
                      : openShift?.shiftNumber ?? 'POS-*Auto*'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-black dark:text-slate-300">Account Number</span>
                  <select
                    value={customerId}
                    onChange={(e) => selectCustomer(e.target.value)}
                    className="max-w-[165px] px-1.5 py-0.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded font-semibold text-[11px] text-black dark:text-white"
                  >
                    <option value="">CASHUS (Walk-In)</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="text-center font-bold tracking-wide text-[10px] py-0.5 bg-slate-200/80 dark:bg-slate-800 rounded text-black dark:text-slate-200">
                  {custDetails.name || selectedCustomer?.name || tillTheme.labelTag}
                </div>
              </div>

              <div className="lg:col-span-8 grid grid-cols-3 gap-2">
                <div className="bg-white/95 dark:bg-slate-900 text-black dark:text-white rounded border border-black/30 p-2 flex flex-col justify-between text-right">
                  <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">Total Due</div>
                  <div className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono-num">
                    {formatMoney(cartTotals.total, baseCurr)}
                  </div>
                </div>

                <div className="bg-white/95 dark:bg-slate-900 text-black dark:text-white rounded border border-black/30 p-2 flex flex-col justify-between text-right">
                  <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300">Tendered</label>
                  <input
                    type="number"
                    step="0.01"
                    disabled={mode === 'QUOTATION'}
                    value={mode === 'QUOTATION' ? '0.00' : tendered}
                    onChange={(e) => setTendered(e.target.value)}
                    placeholder={cartTotals.total.toFixed(2)}
                    className="w-full text-right bg-transparent text-xl sm:text-2xl lg:text-3xl font-bold font-mono-num text-blue-700 dark:text-emerald-400 focus:outline-none disabled:opacity-50"
                  />
                </div>

                <div className="bg-white/95 dark:bg-slate-900 text-black dark:text-white rounded border border-black/30 p-2 flex flex-col justify-between text-right">
                  <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">Change</div>
                  <div className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono-num text-amber-700 dark:text-amber-400">
                    {formatMoney(mode === 'QUOTATION' ? 0 : changeDue, baseCurr)}
                  </div>
                </div>
              </div>
            </div>

            {/* Thin Secondary Row: Salesman | Order Number | Overall Discount % */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
              <div className="flex items-center gap-2 bg-white/85 dark:bg-slate-900 text-black dark:text-white px-2.5 py-1 rounded border border-black/25">
                <span className="font-bold">Salesman</span>
                <span className="font-mono-num font-semibold">
                  {session?.user.salesCode || session?.user.username || session?.user.name || 'POS'}
                </span>
              </div>
              <div className="flex items-center gap-2 bg-white/85 dark:bg-slate-900 text-black dark:text-white px-2.5 py-1 rounded border border-black/25">
                <span className="font-bold shrink-0">Order Number</span>
                <input
                  value={orderNumber}
                  onChange={(e) => setOrderNumber(e.target.value)}
                  placeholder="Optional ref..."
                  className="flex-1 bg-transparent font-mono-num focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-between gap-2 bg-white/85 dark:bg-slate-900 text-black dark:text-white px-2.5 py-1 rounded border border-black/25">
                <span className="font-bold">Overall Discount %</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={overallDiscountPct}
                  onChange={(e) => setOverallDiscountPct(Number(e.target.value))}
                  className="w-16 text-right bg-transparent font-mono-num font-bold focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Customer / CASH Banner Strip matching Screenshots */}
          <div className={`px-4 py-1 border-y flex items-center justify-between text-xs font-bold ${tillTheme.bannerBar}`}>
            <span>{custDetails.name || selectedCustomer?.name || 'CASH'}</span>
            <span className="font-mono-num">
              Inclusive Net: {formatMoney(cartTotals.total, baseCurr)}
            </span>
          </div>

          {/* Center White Entry Grid + Collapsible / Side Quick-Pick Shelf */}
          <div className="bg-white dark:bg-slate-900 grid grid-cols-1 lg:grid-cols-12">
            <div className="lg:col-span-8 flex flex-col border-b lg:border-b-0 lg:border-r border-slate-300 dark:border-slate-700">
              <div className="px-3 py-2 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 flex items-center gap-2">
                <Search className="h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={handleBarcodeEnter}
                  placeholder="Scan barcode or type item code + press Enter..."
                  className="flex-1 bg-transparent text-xs focus:outline-none"
                />
              </div>

              <div className="flex-1 overflow-x-auto min-h-[220px]">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 dark:bg-slate-800 border-b border-slate-300 dark:border-slate-700 text-black dark:text-slate-200">
                    <tr>
                      <th className="p-2 text-left">Code</th>
                      <th className="p-2 text-center">Quantity</th>
                      <th className="p-2 text-left">Description</th>
                      <th className="p-2 text-right">Inclusive Price</th>
                      <th className="p-2 text-right">Discount %</th>
                      <th className="p-2 text-right">Inclusive Net</th>
                      <th className="p-2 w-8"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {cart.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-14 text-center text-slate-400">
                          {mode === 'RETURNS'
                            ? 'Scan or click returned items on the right, or click Recall Receipt above.'
                            : mode === 'QUOTATION'
                            ? 'Scan or click items to build a POS Quotation.'
                            : 'Ready for next customer. Scan a barcode or click an item on the right.'}
                        </td>
                      </tr>
                    ) : (
                      cart.map((item) => {
                        const lineTotal = item.qty * item.price * (1 - item.discountPct / 100);
                        return (
                          <tr key={item.productId} className="border-b border-slate-100 dark:border-slate-800">
                            <td className="p-2 font-mono-num font-bold">{item.code}</td>
                            <td className="p-2">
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
                                <input
                                  type="number"
                                  min={0.01}
                                  step="0.01"
                                  value={item.qty}
                                  onChange={(e) =>
                                    setCart((prev) =>
                                      prev.map((x) =>
                                        x.productId === item.productId
                                          ? { ...x, qty: Math.max(0.01, Number(e.target.value) || 1) }
                                          : x
                                      )
                                    )
                                  }
                                  className="w-12 text-center font-mono-num font-bold bg-transparent"
                                />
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
                            <td className="p-2 font-medium">{item.name}</td>
                            <td className="p-2 text-right font-mono-num">{formatMoney(item.price, baseCurr)}</td>
                            <td className="p-2 text-right">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.5"
                                value={item.discountPct}
                                onChange={(e) =>
                                  setCart((prev) =>
                                    prev.map((x) =>
                                      x.productId === item.productId
                                        ? { ...x, discountPct: Number(e.target.value) || 0 }
                                        : x
                                    )
                                  )
                                }
                                className="w-12 text-right font-mono-num bg-slate-50 dark:bg-slate-800 px-1 rounded"
                              />
                            </td>
                            <td className="p-2 text-right font-mono-num font-bold">
                              {formatMoney(lineTotal, baseCurr)}
                            </td>
                            <td className="p-2 text-center">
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

              {/* Line Shortcuts + Total Tax Strip */}
              <div className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 border-t border-slate-300 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-3 text-slate-600 dark:text-slate-300">
                  <button
                    type="button"
                    disabled={cart.length === 0}
                    onClick={() => setCart((prev) => prev.slice(0, -1))}
                    className="hover:underline font-semibold disabled:opacity-40"
                  >
                    Delete Line &lt;Ctrl D&gt;
                  </button>
                  <button
                    type="button"
                    onClick={() => products[0] && addToCart(products[0])}
                    className="hover:underline font-semibold"
                  >
                    Insert Line &lt;Ctrl I&gt;
                  </button>
                </div>
                <div className="font-mono-num">
                  <span className="text-slate-600 dark:text-slate-300 mr-2">Total Tax:</span>
                  <strong className="text-black dark:text-white">{formatMoney(cartTotals.tax, baseCurr)}</strong>
                </div>
              </div>
            </div>

            {/* Right: Quick-Pick Item Shelf & Last Transaction */}
            <div className="lg:col-span-4 p-3 space-y-3 bg-slate-50/60 dark:bg-slate-900">
              <div className="text-xs font-bold text-black dark:text-slate-200 flex items-center justify-between">
                <span>Quick-Pick Items ({filteredProducts.length})</span>
                <span className="text-[10px] font-normal text-slate-500">Click to add</span>
              </div>
              <div className="grid grid-cols-2 gap-2 max-h-60 overflow-y-auto">
                {filteredProducts.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => addToCart(p)}
                    className="text-left p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/70 hover:border-blue-600 transition-colors"
                  >
                    <div className="text-[10px] font-mono-num text-slate-400 flex justify-between">
                      <span>{p.code}</span>
                      <span>{p.isService ? 'Svc' : p.totalOnHand}</span>
                    </div>
                    <div className="text-xs font-semibold truncate mt-0.5">{p.name}</div>
                    <div className="text-xs font-bold font-mono-num text-blue-600 dark:text-blue-400 mt-0.5">
                      {formatMoney(p.sellingPrice, baseCurr)}
                    </div>
                  </button>
                ))}
              </div>

              {lastReceipt && (
                <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-2.5 text-xs">
                  <div className="flex justify-between items-center mb-1.5">
                    <span className="font-bold">
                      Last {lastReceipt.saleType === 'REFUND' ? 'Return' : 'Receipt'}: {lastReceipt.receiptNumber}
                    </span>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[11px]"
                    >
                      <Printer className="h-3 w-3" /> Print
                    </button>
                  </div>
                  <div className="font-mono-num text-[11px] space-y-0.5 text-slate-500">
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

          {/* Bottom Pastel POS Chrome Function-Key Bar */}
          <div className={`p-2.5 border-t border-black/25 ${tillTheme.chromeBand}`}>
            {mode === 'QUOTATION' ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold">
                  Quotation Mode — generates Customer Quotation &amp; A4 printout without deducting stock.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={cart.length === 0}
                    onClick={() => void savePosQuotation()}
                    className={`inline-flex items-center gap-2 py-2 px-5 rounded border font-bold text-xs shadow-xs disabled:opacity-45 ${tillTheme.btnTile}`}
                  >
                    <FileText className="h-4 w-4" />
                    <span>&lt;F5 / F9&gt; Save &amp; Print A4 Quotation</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => void processTender('CASH')}
                  className={`flex flex-col items-center justify-center py-2 px-2 rounded border text-xs font-bold shadow-xs disabled:opacity-45 transition-colors ${tillTheme.btnTile}`}
                >
                  <Banknote className="h-4 w-4 mb-0.5" />
                  <span>&lt;F2&gt; {mode === 'RETURNS' ? 'Cash Refund' : 'Cash'}</span>
                </button>
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => void processTender('CHEQUE')}
                  className={`flex flex-col items-center justify-center py-2 px-2 rounded border text-xs font-bold shadow-xs disabled:opacity-45 transition-colors ${tillTheme.btnTile}`}
                >
                  <FileText className="h-4 w-4 mb-0.5" />
                  <span>&lt;F3&gt; Cheque</span>
                </button>
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => void processTender('CARD')}
                  className={`flex flex-col items-center justify-center py-2 px-2 rounded border text-xs font-bold shadow-xs disabled:opacity-45 transition-colors ${tillTheme.btnTile}`}
                >
                  <CreditCard className="h-4 w-4 mb-0.5" />
                  <span>&lt;F4&gt; Card</span>
                </button>
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => void processTender('BANK_TRANSFER')}
                  className={`flex flex-col items-center justify-center py-2 px-2 rounded border text-xs font-bold shadow-xs disabled:opacity-45 transition-colors ${tillTheme.btnTile}`}
                >
                  <Landmark className="h-4 w-4 mb-0.5" />
                  <span>&lt;F7&gt; EFT</span>
                </button>
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => void processTender('MOBILE_MONEY')}
                  className={`flex flex-col items-center justify-center py-2 px-2 rounded border text-xs font-bold shadow-xs disabled:opacity-45 transition-colors ${tillTheme.btnTile}`}
                >
                  <Smartphone className="h-4 w-4 mb-0.5" />
                  <span>&lt;F8&gt; {mode === 'RETURNS' ? 'Voucher / EcoCash' : 'EcoCash'}</span>
                </button>
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => void processTender('CREDIT_ACCOUNT')}
                  className={`flex flex-col items-center justify-center py-2 px-2 rounded border text-xs font-bold shadow-xs disabled:opacity-45 transition-colors ${tillTheme.btnTile}`}
                >
                  <UserCheck className="h-4 w-4 mb-0.5" />
                  <span>&lt;F9&gt; {mode === 'RETURNS' ? 'On Account (Credit)' : 'On Account'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Shift Reports View (Query-First Privacy) */
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'QUOTATION', label: 'Quotation' },
                { id: 'SALES', label: 'Sales' },
                { id: 'RETURNS', label: 'Returns / Credit Note' },
                { id: 'SHIFTS', label: 'Shift Reports' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                className={`px-4 py-1.5 rounded-md text-xs font-bold ${
                  mode === m.id
                    ? 'bg-[#0f172a] text-white dark:bg-blue-600'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold">Cashier Daily Shift Reports</h3>
              <button
                type="button"
                onClick={() => setRevealHistory((v) => !v)}
                className="px-3 py-1 rounded bg-[#0f172a] text-white text-xs font-semibold"
              >
                {revealHistory ? 'Hide Shift Figures' : 'OK — Query Shift Reports'}
              </button>
            </div>
            {!revealHistory ? (
              <div className="py-8 text-center text-xs text-slate-500">
                Cashier shift sales and drawer cash balances are hidden until queried. Click{' '}
                <span className="font-semibold text-slate-700 dark:text-slate-200">OK — Query Shift Reports</span>.
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800 text-left">
                  <tr>
                    <th className="py-2">Shift #</th>
                    <th className="py-2">Cashier</th>
                    <th className="py-2">Status</th>
                    <th className="py-2 text-right">Sales</th>
                    <th className="py-2 text-right">Refunds</th>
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
                      <td className="py-2 text-right font-mono-num text-rose-600">{formatMoney(sh.totalRefundsBase, baseCurr)}</td>
                      <td className="py-2 text-right font-mono-num">{formatMoney(sh.expectedCashBase, baseCurr)}</td>
                      <td className="py-2 text-right font-mono-num">
                        {sh.cashVarianceBase !== null ? formatMoney(sh.cashVarianceBase, baseCurr) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </AppShell>
  );
}
