'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Plus,
  FileText,
  Printer,
  Download,
  ArrowRightCircle,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { calculateDocumentLine, formatMoney } from '@/lib/money';
import { generateSalesDocumentPdf } from '@/lib/export-utils';

interface SalesDoc {
  id: string;
  docNumber: string;
  docType: string;
  status: string;
  docDate: string;
  dueDate: string | null;
  currencyCode: string;
  exchangeRate: number;
  pricingMode: 'EXCLUSIVE' | 'INCLUSIVE';
  overallDiscountPct: number;
  subtotalForeign: number;
  taxForeign: number;
  totalForeign: number;
  amountPaidForeign: number;
  balanceForeign: number;
  totalBase: number;
  cogsBase: number;
  notes: string | null;
  terms: string | null;
  reference: string | null;
  customer: {
    id: string;
    code: string;
    name: string;
    billingAddress?: string | null;
    taxNumber?: string | null;
    vatNumber?: string | null;
    phone?: string | null;
    email?: string | null;
  };
  branch: { id: string; code: string; name: string };
  warehouse: { id: string; code: string; name: string };
  lines: {
    id: string;
    productId: string | null;
    itemCode: string;
    description: string;
    unit: string;
    qty: number;
    unitPriceForeign: number;
    discountPct: number;
    taxRate: number;
    lineSubtotalForeign: number;
    lineTaxForeign: number;
    lineTotalForeign: number;
  }[];
}

interface ProductOption {
  id: string;
  code: string;
  name: string;
  unit: string;
  sellingPrice: number;
  wholesalePrice: number;
  taxCode: { id: string; rate: number } | null;
  totalOnHand: number;
  isService: boolean;
}

interface CustomerOption {
  id: string;
  code: string;
  name: string;
  currencyCode: string;
  paymentTermsDays: number;
  creditLimit: number;
  currentBalanceBase: number;
  billingAddress: string | null;
  physicalAddress: string | null;
}

const DOC_TABS = [
  { id: 'ALL', label: 'All Documents' },
  { id: 'TAX_INVOICE', label: 'Tax Invoices' },
  { id: 'QUOTATION', label: 'Quotations' },
  { id: 'PROFORMA', label: 'Proforma' },
  { id: 'SALES_ORDER', label: 'Sales Orders' },
  { id: 'CREDIT_NOTE', label: 'Credit Notes' },
  { id: 'DELIVERY_NOTE', label: 'Delivery Notes' },
];

const DOC_THEME: Record<string, { header: string; surface: string; badge: string }> = {
  TAX_INVOICE: {
    header: 'bg-[#0f4c6c] text-white',
    surface: 'bg-sky-50/70 dark:bg-sky-950/20 border-sky-300 dark:border-sky-800',
    badge: 'bg-sky-100 text-sky-900 dark:bg-sky-900 dark:text-sky-100',
  },
  CREDIT_NOTE: {
    header: 'bg-[#854d0e] text-white',
    surface: 'bg-amber-50/75 dark:bg-amber-950/20 border-amber-300 dark:border-amber-800',
    badge: 'bg-amber-100 text-amber-900 dark:bg-amber-900 dark:text-amber-100',
  },
  PROFORMA: {
    header: 'bg-slate-700 text-white',
    surface: 'bg-slate-100/80 dark:bg-slate-900 border-slate-300 dark:border-slate-700',
    badge: 'bg-slate-200 text-slate-900 dark:bg-slate-800 dark:text-slate-100',
  },
  QUOTATION: {
    header: 'bg-slate-800 text-white',
    surface: 'bg-slate-50 dark:bg-slate-900 border-slate-300 dark:border-slate-700',
    badge: 'bg-slate-200 text-slate-900 dark:bg-slate-800 dark:text-slate-100',
  },
  SALES_ORDER: {
    header: 'bg-indigo-900 text-white',
    surface: 'bg-indigo-50/60 dark:bg-indigo-950/20 border-indigo-300 dark:border-indigo-800',
    badge: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-900 dark:text-indigo-100',
  },
  DELIVERY_NOTE: {
    header: 'bg-emerald-900 text-white',
    surface: 'bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-300 dark:border-emerald-800',
    badge: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900 dark:text-emerald-100',
  },
};

export default function SalesPage() {
  const { session, notify } = useApp();
  const [tab, setTab] = useState('ALL');
  const [docs, setDocs] = useState<SalesDoc[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [showBuilder, setShowBuilder] = useState(true);

  const [docType, setDocType] = useState('TAX_INVOICE');
  const [customerId, setCustomerId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [docDate, setDocDate] = useState('2026-12-16');
  const [dueDate, setDueDate] = useState('2027-01-15');
  const [salesCode, setSalesCode] = useState('');
  const [currencyCode, setCurrencyCode] = useState('USD');
  const [overrideFx, setOverrideFx] = useState('');
  const [pricingMode, setPricingMode] = useState<'EXCLUSIVE' | 'INCLUSIVE'>('INCLUSIVE');
  const [overallDiscountPct, setOverallDiscountPct] = useState(0);
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [sourceDocumentId, setSourceDocumentId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [restockItems, setRestockItems] = useState(true);
  const [payImmediately, setPayImmediately] = useState(false);
  const [payMethod, setPayMethod] = useState<'CASH' | 'BANK_TRANSFER' | 'CARD' | 'MOBILE_MONEY'>('BANK_TRANSFER');
  const [payBankId, setPayBankId] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [lines, setLines] = useState<
    {
      productId: string;
      itemCode: string;
      description: string;
      unit: string;
      qty: number;
      unitPriceForeign: number;
      discountPct: number;
      taxRate: number;
    }[]
  >([]);

  const loadData = useCallback(async () => {
    const [dRes, cRes, pRes] = await Promise.all([
      fetch(`/api/sales/documents${tab !== 'ALL' ? `?docType=${tab}` : ''}`, { cache: 'no-store' }),
      fetch('/api/sales/customers', { cache: 'no-store' }),
      fetch('/api/inventory/products', { cache: 'no-store' }),
    ]);
    if (dRes.ok) {
      const data = await dRes.json();
      setDocs(data.documents ?? []);
    }
    if (cRes.ok) {
      const data = await cRes.json();
      const custs = (data.customers ?? []) as CustomerOption[];
      setCustomers(custs);
      setCustomerId((prev) => prev || custs[0]?.id || '');
    }
    if (pRes.ok) {
      const data = await pRes.json();
      const prods = (data.products ?? []) as ProductOption[];
      setProducts(prods);
      setLines((prev) => {
        if (prev.length > 0 || !prods[0]) return prev;
        const p = prods[0];
        return [
          {
            productId: p.id,
            itemCode: p.code,
            description: p.name,
            unit: p.unit,
            qty: 1,
            unitPriceForeign: p.sellingPrice,
            discountPct: 0,
            taxRate: p.taxCode?.rate ?? 15,
          },
        ];
      });
    }
  }, [tab]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      void loadData();
      if (session) {
        if (!branchId && session.branches[0]) setBranchId(session.branches[0].id);
        if (!warehouseId && session.warehouses[0]) setWarehouseId(session.warehouses[0].id);
        if (!payBankId && session.bankAccounts[0]) setPayBankId(session.bankAccounts[0].id);
        if (!salesCode && session.user.salesCode) setSalesCode(session.user.salesCode);
      }
    });
    return () => {
      active = false;
    };
  }, [loadData, session, branchId, warehouseId, payBankId, salesCode]);

  const openNewDoc = (type: string) => {
    setDocType(type);
    setSourceDocumentId(null);
    setReason('');
    setReference('');
    setNotes('');
    setPayImmediately(false);
    setCustomerId((prev) => prev || customers[0]?.id || '');
    if (products[0]) {
      const p = products[0];
      setLines([
        {
          productId: p.id,
          itemCode: p.code,
          description: p.name,
          unit: p.unit,
          qty: 1,
          unitPriceForeign: p.sellingPrice,
          discountPct: 0,
          taxRate: p.taxCode?.rate ?? 15,
        },
      ]);
    }
    setShowBuilder(true);
  };

  const openCreditNoteForInvoice = (inv: SalesDoc) => {
    setDocType('CREDIT_NOTE');
    setSourceDocumentId(inv.id);
    setCustomerId(inv.customer.id);
    setBranchId(inv.branch.id);
    setWarehouseId(inv.warehouse.id);
    setCurrencyCode(inv.currencyCode);
    setPricingMode(inv.pricingMode);
    setReference(inv.docNumber);
    setReason('Customer goods return / billing adjustment');
    setRestockItems(true);
    setPayImmediately(false);
    setLines(
      inv.lines.map((l) => ({
        productId: l.productId ?? '',
        itemCode: l.itemCode,
        description: l.description,
        unit: l.unit,
        qty: l.qty,
        unitPriceForeign: l.unitPriceForeign,
        discountPct: l.discountPct,
        taxRate: l.taxRate,
      }))
    );
    setShowBuilder(true);
  };

  const addLine = () => {
    const p = products[0];
    setLines((prev) => [
      ...prev,
      {
        productId: p?.id ?? '',
        itemCode: p?.code ?? 'ITEM',
        description: p?.name ?? 'Custom Item',
        unit: p?.unit ?? 'Each',
        qty: 1,
        unitPriceForeign: p?.sellingPrice ?? 0,
        discountPct: 0,
        taxRate: p?.taxCode?.rate ?? 15,
      },
    ]);
  };

  const handleProductPick = (idx: number, prodId: string) => {
    const p = products.find((item) => item.id === prodId);
    if (!p) return;
    const currRate =
      session?.currencies.find((c) => c.code === currencyCode)?.unitsPerBase ?? 1;
    setLines((prev) =>
      prev.map((l, i) =>
        i === idx
          ? {
              ...l,
              productId: p.id,
              itemCode: p.code,
              description: p.name,
              unit: p.unit,
              unitPriceForeign: Number((p.sellingPrice * currRate).toFixed(2)),
              taxRate: p.taxCode?.rate ?? 15,
            }
          : l
      )
    );
  };

  const totals = lines.reduce(
    (acc, l) => {
      const c = calculateDocumentLine({
        qty: l.qty,
        unitPrice: l.unitPriceForeign,
        discountPct: l.discountPct,
        taxRate: session?.company.vatEnabled ? l.taxRate : 0,
        pricingMode,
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

  const selectedCustomer = customers.find((c) => c.id === customerId) ?? null;
  const activeCurrencyRate =
    overrideFx
      ? Number(overrideFx)
      : session?.currencies.find((c) => c.code === currencyCode)?.unitsPerBase ?? 1;
  const theme = DOC_THEME[docType] ?? DOC_THEME.TAX_INVOICE;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId || lines.length === 0) {
      notify('Select a customer and at least one item.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/sales/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          docType,
          docDate,
          dueDate,
          branchId,
          warehouseId,
          customerId,
          salesCode: salesCode || null,
          reference: reference || null,
          sourceDocumentId,
          reason: reason || null,
          currencyCode,
          overrideExchangeRate: overrideFx ? Number(overrideFx) : null,
          pricingMode,
          overallDiscountPct,
          restockItems,
          notes: notes || null,
          postImmediately: docType === 'TAX_INVOICE' || docType === 'CREDIT_NOTE',
          lines: lines.map((l) => ({ ...l, productId: l.productId || null })),
          immediatePayment:
            docType === 'TAX_INVOICE' && payImmediately && Number(payAmount) > 0
              ? {
                  paymentMethod: payMethod,
                  bankAccountId: payBankId || null,
                  amountForeign: Number(payAmount),
                }
              : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error ?? 'Failed to save sales document', 'error');
        return;
      }
      notify(`${data.document.docNumber} saved & posted successfully.`);
      await loadData();
    } finally {
      setSubmitting(false);
    }
  };

  const handleConvert = async (sourceId: string, targetDocType: string) => {
    const res = await fetch('/api/sales/documents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CONVERT', sourceDocumentId: sourceId, targetDocType }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error ?? 'Conversion failed', 'error');
      return;
    }
    notify(`Converted to ${data.document.docNumber}.`);
    await loadData();
  };

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';

  return (
    <AppShell
      title="Process Customer Documents"
      subtitle="Color-coded Pastel-style workbench for Invoices, Quotations, Proformas, Sales Orders & Credit Notes"
      actions={
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => openNewDoc('QUOTATION')}
            className="px-2.5 py-1.5 rounded-md text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            + Quote
          </button>
          <button
            type="button"
            onClick={() => openNewDoc('PROFORMA')}
            className="px-2.5 py-1.5 rounded-md text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            + Proforma
          </button>
          <button
            type="button"
            onClick={() => openNewDoc('TAX_INVOICE')}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" /> New Tax Invoice
          </button>
        </div>
      }
    >
      {/* Pastel-Inspired Clean "Process Customer" Document Workbench */}
      {showBuilder && (
        <div className={`mb-6 rounded-xl border shadow-sm overflow-hidden ${theme.surface}`}>
          {/* Window Header Strip */}
          <div className={`px-4 py-2.5 flex items-center justify-between ${theme.header}`}>
            <div className="flex items-center gap-2 text-xs font-bold tracking-wide">
              <FileText className="h-4 w-4" />
              <span>PROCESS CUSTOMER — {docType.replace(/_/g, ' ')}</span>
            </div>
            <button
              type="button"
              onClick={() => setShowBuilder(false)}
              className="p-1 rounded hover:bg-white/15"
              title="Collapse workbench"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-4 space-y-3 text-xs">
            {/* Top 3-Column Header Zone (Doc Type + Delivery Box + Customer Live Card) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-4 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Document Type
                    </label>
                    <select
                      value={docType}
                      onChange={(e) => setDocType(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                    >
                      <option value="TAX_INVOICE">Tax Invoice</option>
                      <option value="PROFORMA">Proforma Invoice</option>
                      <option value="QUOTATION">Quotation</option>
                      <option value="SALES_ORDER">Sales Order</option>
                      <option value="CREDIT_NOTE">Credit Note</option>
                      <option value="DELIVERY_NOTE">Delivery Note</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Number
                    </label>
                    <input
                      readOnly
                      value="*Auto-Number*"
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 font-mono-num text-slate-500"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <label className="flex items-center gap-1.5 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pricingMode === 'INCLUSIVE'}
                      onChange={(e) => setPricingMode(e.target.checked ? 'INCLUSIVE' : 'EXCLUSIVE')}
                    />
                    Inclusive Pricing
                  </label>
                  <label className="flex items-center gap-1.5 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={payImmediately}
                      disabled={docType !== 'TAX_INVOICE'}
                      onChange={(e) => {
                        setPayImmediately(e.target.checked);
                        if (e.target.checked) setPayAmount(totals.total.toFixed(2));
                      }}
                    />
                    Cash / Quick Payment
                  </label>
                </div>
              </div>

              {/* Delivery Address Box */}
              <div className="lg:col-span-4 bg-white/90 dark:bg-slate-900/80 rounded border border-slate-300 dark:border-slate-700 p-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Delivery / Billing Address
                </div>
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  {selectedCustomer?.name ?? 'Select customer'}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">
                  {selectedCustomer?.physicalAddress ||
                    selectedCustomer?.billingAddress ||
                    'No street address on file'}
                </div>
              </div>

              {/* Customer Picker & Live Balance Snapshot */}
              <div className="lg:col-span-4 bg-white/90 dark:bg-slate-900/80 rounded border border-slate-300 dark:border-slate-700 p-2.5 space-y-1.5">
                <div className="flex items-center gap-2">
                  <label className="font-semibold text-[11px] shrink-0">Customer:</label>
                  <select
                    value={customerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    className="flex-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                  >
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1 text-[11px]">
                  <div>
                    <div className="text-slate-400">Terms</div>
                    <div className="font-mono-num font-semibold">
                      {selectedCustomer?.paymentTermsDays ?? 0} Days
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Current Balance</div>
                    <div className="font-mono-num font-bold text-blue-700 dark:text-blue-400">
                      {formatMoney(selectedCustomer?.currentBalanceBase ?? 0, baseCurr)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Credit Limit</div>
                    <div className="font-mono-num font-semibold">
                      {formatMoney(selectedCustomer?.creditLimit ?? 0, baseCurr)}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Compact Middle Parameter Ribbon */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 bg-slate-900 text-white rounded-md p-2 text-[11px]">
              <div>
                <div className="text-slate-400 mb-0.5">Date</div>
                <input
                  type="date"
                  value={docDate}
                  onChange={(e) => setDocDate(e.target.value)}
                  className="w-full px-1.5 py-1 rounded bg-white text-slate-900 font-mono-num"
                />
              </div>
              <div>
                <div className="text-slate-400 mb-0.5">
                  {docType === 'CREDIT_NOTE' ? 'Original Invoice' : 'Customer Ref'}
                </div>
                <input
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="PO / Ref"
                  className="w-full px-1.5 py-1 rounded bg-white text-slate-900"
                />
              </div>
              <div>
                <div className="text-slate-400 mb-0.5">Sales Code</div>
                <input
                  value={salesCode}
                  onChange={(e) => setSalesCode(e.target.value)}
                  placeholder="TM01"
                  className="w-full px-1.5 py-1 rounded bg-white text-slate-900 font-mono-num"
                />
              </div>
              <div>
                <div className="text-slate-400 mb-0.5">Disc %</div>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.1"
                  value={overallDiscountPct}
                  onChange={(e) => setOverallDiscountPct(Number(e.target.value))}
                  className="w-full px-1.5 py-1 rounded bg-white text-slate-900 font-mono-num text-right"
                />
              </div>
              <div>
                <div className="text-slate-400 mb-0.5">Currency</div>
                <select
                  value={currencyCode}
                  onChange={(e) => setCurrencyCode(e.target.value)}
                  className="w-full px-1.5 py-1 rounded bg-white text-slate-900 font-semibold"
                >
                  {session?.currencies.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="text-slate-400 mb-0.5">Exch. Rate</div>
                <input
                  type="number"
                  step="0.0001"
                  value={overrideFx || activeCurrencyRate}
                  disabled={!session?.permissions.canChangeExchangeRates}
                  onChange={(e) => setOverrideFx(e.target.value)}
                  className="w-full px-1.5 py-1 rounded bg-white text-slate-900 font-mono-num text-right disabled:opacity-75"
                />
              </div>
              <div>
                <div className="text-slate-400 mb-0.5">Store / WH</div>
                <select
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  className="w-full px-1.5 py-1 rounded bg-white text-slate-900"
                >
                  {session?.warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="text-slate-400 mb-0.5">Payment Due</div>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full px-1.5 py-1 rounded bg-white text-slate-900 font-mono-num"
                />
              </div>
            </div>

            {docType === 'CREDIT_NOTE' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-2.5 rounded bg-amber-100/80 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800">
                <input
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Reason for Credit Note (required)"
                  className="px-2.5 py-1.5 rounded border border-amber-300 bg-white dark:bg-slate-900"
                />
                <label className="flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={restockItems}
                    onChange={(e) => setRestockItems(e.target.checked)}
                  />
                  Return items to warehouse stock
                </label>
              </div>
            )}

            {/* Fast Spreadsheet Line-Entry Grid */}
            <div className="overflow-x-auto bg-white dark:bg-slate-900 rounded border border-slate-300 dark:border-slate-700">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-b border-slate-300 dark:border-slate-700">
                  <tr>
                    <th className="p-2 text-left border-r border-slate-200 dark:border-slate-700">Item Code</th>
                    <th className="p-2 text-left border-r border-slate-200 dark:border-slate-700">Description</th>
                    <th className="p-2 text-center border-r border-slate-200 dark:border-slate-700 w-16">Unit</th>
                    <th className="p-2 text-right border-r border-slate-200 dark:border-slate-700 w-20">Quantity</th>
                    <th className="p-2 text-right border-r border-slate-200 dark:border-slate-700 w-16">Tax</th>
                    <th className="p-2 text-right border-r border-slate-200 dark:border-slate-700 w-28">
                      {pricingMode === 'INCLUSIVE' ? 'Inc Price' : 'Excl Price'}
                    </th>
                    <th className="p-2 text-right border-r border-slate-200 dark:border-slate-700 w-16">Disc%</th>
                    <th className="p-2 text-right border-r border-slate-200 dark:border-slate-700 w-28">Nett Excl</th>
                    <th className="p-2 text-right w-28">Line Total</th>
                    <th className="p-2 w-8"></th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, idx) => {
                    const calc = calculateDocumentLine({
                      qty: l.qty,
                      unitPrice: l.unitPriceForeign,
                      discountPct: l.discountPct,
                      taxRate: session?.company.vatEnabled ? l.taxRate : 0,
                      pricingMode,
                      overallDiscountPct,
                    });
                    return (
                      <tr key={idx} className="border-b border-slate-200 dark:border-slate-800 hover:bg-blue-50/40 dark:hover:bg-slate-800/40">
                        <td className="p-1.5 border-r border-slate-200 dark:border-slate-800 min-w-[165px]">
                          <select
                            value={l.productId}
                            onChange={(e) => handleProductPick(idx, e.target.value)}
                            className="w-full px-1.5 py-1 rounded bg-transparent focus:bg-white dark:focus:bg-slate-800 font-mono-num font-semibold focus:outline-none"
                          >
                            {products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.code} ({p.isService ? 'Svc' : p.totalOnHand})
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-1.5 border-r border-slate-200 dark:border-slate-800 min-w-[200px]">
                          <input
                            value={l.description}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x))
                              )
                            }
                            className="w-full px-1.5 py-1 bg-transparent focus:bg-white dark:focus:bg-slate-800 rounded focus:outline-none"
                          />
                        </td>
                        <td className="p-1.5 border-r border-slate-200 dark:border-slate-800 text-center text-slate-500">
                          {l.unit}
                        </td>
                        <td className="p-1.5 border-r border-slate-200 dark:border-slate-800">
                          <input
                            type="number"
                            min={0.01}
                            step="0.01"
                            value={l.qty}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, qty: Number(e.target.value) } : x))
                              )
                            }
                            className="w-full text-right px-1.5 py-1 bg-transparent font-mono-num focus:bg-white dark:focus:bg-slate-800 rounded focus:outline-none"
                          />
                        </td>
                        <td className="p-1.5 border-r border-slate-200 dark:border-slate-800">
                          <select
                            value={l.taxRate}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, taxRate: Number(e.target.value) } : x))
                              )
                            }
                            className="w-full text-right bg-transparent font-mono-num focus:outline-none"
                          >
                            <option value={15}>15%</option>
                            <option value={0}>0%</option>
                          </select>
                        </td>
                        <td className="p-1.5 border-r border-slate-200 dark:border-slate-800">
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={l.unitPriceForeign}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x, i) =>
                                  i === idx ? { ...x, unitPriceForeign: Number(e.target.value) } : x
                                )
                              )
                            }
                            className="w-full text-right px-1.5 py-1 bg-transparent font-mono-num focus:bg-white dark:focus:bg-slate-800 rounded focus:outline-none"
                          />
                        </td>
                        <td className="p-1.5 border-r border-slate-200 dark:border-slate-800">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step="0.1"
                            value={l.discountPct}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x, i) =>
                                  i === idx ? { ...x, discountPct: Number(e.target.value) } : x
                                )
                              )
                            }
                            className="w-full text-right px-1.5 py-1 bg-transparent font-mono-num focus:bg-white dark:focus:bg-slate-800 rounded focus:outline-none"
                          />
                        </td>
                        <td className="p-1.5 border-r border-slate-200 dark:border-slate-800 text-right font-mono-num text-slate-500">
                          {formatMoney(calc.lineSubtotalExcl, currencyCode)}
                        </td>
                        <td className="p-1.5 text-right font-mono-num font-bold">
                          {formatMoney(calc.lineTotalIncl, currencyCode)}
                        </td>
                        <td className="p-1.5 text-center">
                          <button
                            type="button"
                            onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-red-500 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Bottom Command Strip & Ledger Totals Box */}
            <div className="flex flex-wrap items-end justify-between gap-4 pt-1">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={addLine}
                    className="px-3 py-1.5 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-semibold hover:bg-slate-100"
                  >
                    + Insert Line
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-1.5 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold hover:bg-slate-800 disabled:opacity-60"
                  >
                    {submitting
                      ? 'Posting...'
                      : docType === 'TAX_INVOICE' || docType === 'CREDIT_NOTE'
                      ? 'Post Document & Update Ledger'
                      : 'Save Document'}
                  </button>
                </div>

                {docType === 'TAX_INVOICE' && payImmediately && (
                  <div className="flex flex-wrap items-center gap-2 p-2 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700">
                    <select
                      value={payMethod}
                      onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="BANK_TRANSFER">Bank Transfer</option>
                      <option value="CASH">Cash</option>
                      <option value="CARD">Card</option>
                      <option value="MOBILE_MONEY">EcoCash / Mobile</option>
                    </select>
                    <select
                      value={payBankId}
                      onChange={(e) => setPayBankId(e.target.value)}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      {session?.bankAccounts.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.bankName}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      className="w-28 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 font-mono-num text-right"
                    />
                  </div>
                )}
              </div>

              {/* Pastel-style Right Totals Ledger Card */}
              <div className="w-full sm:w-64 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded overflow-hidden">
                <div className="flex justify-between px-3 py-1.5 border-b border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500">Exclusive</span>
                  <span className="font-mono-num font-semibold">{formatMoney(totals.excl, currencyCode)}</span>
                </div>
                <div className="flex justify-between px-3 py-1.5 border-b border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500">Tax (VAT)</span>
                  <span className="font-mono-num font-semibold">{formatMoney(totals.tax, currencyCode)}</span>
                </div>
                <div className="flex justify-between px-3 py-2 bg-slate-900 text-white font-bold text-sm">
                  <span>TOTAL</span>
                  <span className="font-mono-num">{formatMoney(totals.total, currencyCode)}</span>
                </div>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Filter Tabs + History Table */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {DOC_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                tab === t.id
                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {!showBuilder && (
          <button
            type="button"
            onClick={() => setShowBuilder(true)}
            className="px-3 py-1.5 rounded-md text-xs font-semibold bg-slate-900 text-white"
          >
            Open Document Workbench
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
              <tr>
                <th className="p-3 font-semibold">Doc #</th>
                <th className="p-3 font-semibold">Type</th>
                <th className="p-3 font-semibold">Date</th>
                <th className="p-3 font-semibold">Customer</th>
                <th className="p-3 font-semibold">Status</th>
                <th className="p-3 font-semibold text-right">Total</th>
                <th className="p-3 font-semibold text-right">Balance Due</th>
                <th className="p-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {docs.map((doc) => (
                <tr
                  key={doc.id}
                  className="border-b last:border-b-0 border-slate-100 dark:border-slate-800 hover:bg-slate-50/60 dark:hover:bg-slate-800/40"
                >
                  <td className="p-3 font-mono-num font-bold">{doc.docNumber}</td>
                  <td className="p-3">
                    <span
                      className={`px-2 py-0.5 rounded font-semibold text-[11px] ${
                        DOC_THEME[doc.docType]?.badge ?? 'bg-slate-100 text-slate-800'
                      }`}
                    >
                      {doc.docType.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="p-3 font-mono-num text-slate-500">
                    {new Date(doc.docDate).toISOString().slice(0, 10)}
                  </td>
                  <td className="p-3 font-medium">{doc.customer.name}</td>
                  <td className="p-3">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                        doc.status === 'PAID'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                          : doc.status === 'POSTED' || doc.status === 'PARTIALLY_PAID'
                          ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300'
                          : doc.status === 'CONVERTED'
                          ? 'bg-slate-200 text-slate-700'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                      }`}
                    >
                      {doc.status}
                    </span>
                  </td>
                  <td className="p-3 text-right font-mono-num font-semibold">
                    {formatMoney(doc.totalForeign, doc.currencyCode)}
                  </td>
                  <td className="p-3 text-right font-mono-num font-semibold text-amber-700 dark:text-amber-400">
                    {doc.docType === 'TAX_INVOICE'
                      ? formatMoney(doc.balanceForeign, doc.currencyCode)
                      : '—'}
                  </td>
                  <td className="p-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      {(doc.docType === 'QUOTATION' ||
                        doc.docType === 'PROFORMA' ||
                        doc.docType === 'SALES_ORDER') &&
                        doc.status !== 'CONVERTED' && (
                          <button
                            type="button"
                            onClick={() => void handleConvert(doc.id, 'TAX_INVOICE')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700"
                          >
                            <ArrowRightCircle className="h-3 w-3" />
                            To Invoice
                          </button>
                        )}
                      {doc.docType === 'TAX_INVOICE' && session?.permissions.canProcessCreditNotes && (
                        <button
                          type="button"
                          onClick={() => openCreditNoteForInvoice(doc)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-300 text-amber-700 dark:text-amber-300 text-[11px] font-semibold"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Credit
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => session && generateSalesDocumentPdf(doc, session.company)}
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700"
                        title="Download PDF"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => window.print()}
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700"
                        title="Print"
                      >
                        <Printer className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
