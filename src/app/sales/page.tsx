'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Plus,
  Printer,
  Download,
  ArrowRightCircle,
  RotateCcw,
  Trash2,
  X,
  ChevronDown,
  Eye,
  Search,
  EyeOff,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { A4DocumentPrintout } from '@/components/A4DocumentPrintout';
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
}

const DOC_TABS = [
  { id: 'ALL', label: 'All' },
  { id: 'QUOTATION', label: 'Quotations' },
  { id: 'PROFORMA', label: 'Proforma' },
  { id: 'SALES_ORDER', label: 'Orders' },
  { id: 'TAX_INVOICE', label: 'Tax Invoices' },
  { id: 'CREDIT_NOTE', label: 'Credit Notes' },
  { id: 'DELIVERY_NOTE', label: 'Delivery Notes' },
];

export default function SalesPage() {
  const { session, notify } = useApp();
  const [tab, setTab] = useState('ALL');
  const [docs, setDocs] = useState<SalesDoc[]>([]);
  const [hasQueried, setHasQueried] = useState(false);
  const [queryLoading, setQueryLoading] = useState(false);
  const [queryFrom, setQueryFrom] = useState('2026-12-01');
  const [queryTo, setQueryTo] = useState('2026-12-31');
  const [querySearch, setQuerySearch] = useState('');
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [showBuilder, setShowBuilder] = useState(true);
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<SalesDoc | null>(null);

  const [docType, setDocType] = useState('QUOTATION');
  const [customerId, setCustomerId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [docDate, setDocDate] = useState('2026-12-17');
  const [currencyCode, setCurrencyCode] = useState('USD');
  const [pricingMode, setPricingMode] = useState<'EXCLUSIVE' | 'INCLUSIVE'>('EXCLUSIVE');
  const [overallDiscountPct, setOverallDiscountPct] = useState(0);
  const [reference, setReference] = useState('');
  const [terms, setTerms] = useState('');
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

  const loadLookups = useCallback(async () => {
    const [cRes, pRes] = await Promise.all([
      fetch('/api/sales/customers', { cache: 'no-store' }),
      fetch('/api/inventory/products', { cache: 'no-store' }),
    ]);
    if (cRes.ok) {
      const custs = ((await cRes.json()).customers ?? []) as CustomerOption[];
      setCustomers(custs);
      setCustomerId((prev) => prev || custs[0]?.id || '');
    }
    if (pRes.ok) {
      const prods = ((await pRes.json()).products ?? []) as ProductOption[];
      setProducts(prods);
    }
  }, []);

  const runDocumentQuery = useCallback(
    async (overrideTab?: string) => {
      const activeType = overrideTab ?? tab;
      setQueryLoading(true);
      try {
        const res = await fetch(
          `/api/sales/documents${activeType !== 'ALL' ? `?docType=${activeType}` : ''}`,
          { cache: 'no-store' }
        );
        if (res.ok) {
          const allDocs = ((await res.json()).documents ?? []) as SalesDoc[];
          const searchLower = querySearch.trim().toLowerCase();
          const filtered = allDocs.filter((d) => {
            const iso = new Date(d.docDate).toISOString().slice(0, 10);
            if (queryFrom && iso < queryFrom) return false;
            if (queryTo && iso > queryTo) return false;
            if (
              searchLower &&
              !d.docNumber.toLowerCase().includes(searchLower) &&
              !d.customer.name.toLowerCase().includes(searchLower) &&
              !d.customer.code.toLowerCase().includes(searchLower)
            ) {
              return false;
            }
            return true;
          });
          setDocs(filtered);
          setHasQueried(true);
        }
      } finally {
        setQueryLoading(false);
      }
    },
    [tab, queryFrom, queryTo, querySearch]
  );

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      void loadLookups();
      if (session) {
        if (!branchId && session.branches[0]) setBranchId(session.branches[0].id);
        if (!warehouseId && session.warehouses[0]) setWarehouseId(session.warehouses[0].id);
        if (!payBankId && session.bankAccounts[0]) setPayBankId(session.bankAccounts[0].id);
      }
    });
    return () => {
      active = false;
    };
  }, [loadLookups, session, branchId, warehouseId, payBankId]);

  const openNewDoc = (type: string) => {
    setDocType(type);
    setSourceDocumentId(null);
    setReason('');
    setReference('');
    setTerms('');
    setOverallDiscountPct(0);
    setPayImmediately(false);
    setShowMoreOptions(false);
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
    } else {
      setLines([]);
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
    setReason('Customer goods return');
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
          branchId,
          warehouseId,
          customerId,
          reference: reference || null,
          sourceDocumentId,
          reason: reason || null,
          currencyCode,
          pricingMode,
          overallDiscountPct,
          restockItems,
          terms: terms || null,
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
        notify(data.error ?? 'Failed to save document', 'error');
        return;
      }
      notify(`${data.document.docNumber} saved.`);
      setPreviewDoc(data.document);
      if (hasQueried) await runDocumentQuery();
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
    setPreviewDoc(data.document);
    if (hasQueried) await runDocumentQuery();
  };

  const accentColor = session?.company.invoiceTemplateJson?.accentColor || '#EC008C';

  // Pastel Partner color-coding per document type
  const docTheme =
    docType === 'TAX_INVOICE'
      ? {
          headerBg: 'bg-[#0f768a] text-white',
          surfaceBg: 'bg-[#e6f4f7] dark:bg-cyan-950/25 border-[#7fb9c4] dark:border-cyan-800',
          badge: 'Tax Invoice (Teal)',
        }
      : docType === 'CREDIT_NOTE'
      ? {
          headerBg: 'bg-[#92400e] text-white',
          surfaceBg: 'bg-[#f7e6c4] dark:bg-amber-950/25 border-[#d4a857] dark:border-amber-800',
          badge: 'Credit Note (Amber)',
        }
      : docType === 'SALES_ORDER' || docType === 'DELIVERY_NOTE'
      ? {
          headerBg: 'bg-[#1e3a8a] text-white',
          surfaceBg: 'bg-[#eef2ff] dark:bg-indigo-950/25 border-[#a5b4fc] dark:border-indigo-800',
          badge: docType === 'SALES_ORDER' ? 'Sales Order' : 'Delivery Note',
        }
      : {
          headerBg: 'bg-[#334155] text-white',
          surfaceBg: 'bg-[#f1f5f9] dark:bg-slate-900 border-slate-300 dark:border-slate-700',
          badge: docType === 'PROFORMA' ? 'Proforma Invoice' : 'Quotation',
        };

  return (
    <AppShell
      title="Process Customer"
      subtitle="Color-coded customer document entry • Past documents hidden until queried"
      actions={
        <div className="flex flex-wrap items-center gap-1.5 no-print">
          <button
            type="button"
            onClick={() => openNewDoc('QUOTATION')}
            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            + Quote
          </button>
          <button
            type="button"
            onClick={() => openNewDoc('PROFORMA')}
            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
          >
            + Proforma
          </button>
          <button
            type="button"
            onClick={() => openNewDoc('TAX_INVOICE')}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#0f768a] text-white hover:bg-[#0c6070]"
          >
            <Plus className="h-3.5 w-3.5" /> Tax Invoice
          </button>
          <button
            type="button"
            onClick={() => openNewDoc('CREDIT_NOTE')}
            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#b45309] text-white hover:bg-[#92400e]"
          >
            + Credit Note
          </button>
        </div>
      }
    >
      {/* A4 Printout Modal */}
      {previewDoc && session && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-[820px] mx-auto mb-3 flex items-center justify-between bg-white dark:bg-slate-900 rounded-xl px-4 py-2.5 border border-slate-200 dark:border-slate-800 no-print">
            <span className="text-xs font-bold">
              A4 Print Preview — {previewDoc.docNumber}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void generateSalesDocumentPdf(previewDoc, session.company)}
                style={{ backgroundColor: accentColor }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white"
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
                onClick={() => setPreviewDoc(null)}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <A4DocumentPrintout
            doc={previewDoc}
            company={session.company}
            preparedBy={session.company.tradingName || session.user.name}
          />
        </div>
      )}

      {/* Process Customer Window (Color-coded by Document Type) */}
      {showBuilder ? (
        <div className={`mb-6 border rounded-xl shadow-sm overflow-hidden no-print ${docTheme.surfaceBg}`}>
          <div className={`px-5 py-2.5 flex items-center justify-between ${docTheme.headerBg}`}>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider">
                Process Customer — {docType.replace(/_/g, ' ')}
              </span>
              <span className="px-2 py-0.5 rounded bg-white/15 text-[10px] font-semibold">
                {docTheme.badge}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowBuilder(false)}
              className="p-1 rounded hover:bg-white/15"
              title="Minimize Process Customer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
            {/* Essential Fields Only */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Document Type
                </label>
                <select
                  value={docType}
                  onChange={(e) => setDocType(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                >
                  <option value="QUOTATION">Quotation</option>
                  <option value="PROFORMA">Proforma Invoice</option>
                  <option value="SALES_ORDER">Sales Order</option>
                  <option value="TAX_INVOICE">Tax Invoice</option>
                  <option value="CREDIT_NOTE">Credit Note</option>
                  <option value="DELIVERY_NOTE">Delivery Note</option>
                </select>
              </div>

              <div className="lg:col-span-2">
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Customer
                </label>
                <select
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Date
                </label>
                <input
                  type="date"
                  value={docDate}
                  onChange={(e) => setDocDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Currency &amp; Tax
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={currencyCode}
                    onChange={(e) => setCurrencyCode(e.target.value)}
                    className="w-24 px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                  >
                    {session?.currencies.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </select>
                  <select
                    value={pricingMode}
                    onChange={(e) => setPricingMode(e.target.value as 'EXCLUSIVE' | 'INCLUSIVE')}
                    className="flex-1 px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="EXCLUSIVE">Excl VAT</option>
                    <option value="INCLUSIVE">Incl VAT</option>
                  </select>
                </div>
              </div>
            </div>

            {docType === 'CREDIT_NOTE' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                <input
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Reason for Credit Note (required)"
                  className="px-3 py-1.5 rounded border border-amber-300 bg-white dark:bg-slate-900"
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

            {/* Clean Line Items Table */}
            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="p-2.5 text-left">Item</th>
                    <th className="p-2.5 text-left">Description</th>
                    <th className="p-2.5 text-right w-20">Qty</th>
                    <th className="p-2.5 text-right w-28">Price</th>
                    <th className="p-2.5 text-right w-20">VAT</th>
                    <th className="p-2.5 text-right w-28">Total</th>
                    <th className="p-2.5 w-8"></th>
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
                      <tr key={idx} className="border-t border-slate-100 dark:border-slate-800">
                        <td className="p-2 min-w-[160px]">
                          <select
                            value={l.productId}
                            onChange={(e) => handleProductPick(idx, e.target.value)}
                            className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                          >
                            {products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.code} — {p.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-2 min-w-[200px]">
                          <textarea
                            rows={1}
                            value={l.description}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x))
                              )
                            }
                            className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                          />
                        </td>
                        <td className="p-2">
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
                            className="w-full text-right px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                          />
                        </td>
                        <td className="p-2">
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
                            className="w-full text-right px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                          />
                        </td>
                        <td className="p-2">
                          <select
                            value={l.taxRate}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x, i) =>
                                  i === idx ? { ...x, taxRate: Number(e.target.value) } : x
                                )
                              )
                            }
                            className="w-full px-1.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                          >
                            <option value={15}>15%</option>
                            <option value={0}>0%</option>
                          </select>
                        </td>
                        <td className="p-2 text-right font-mono-num font-bold">
                          {formatMoney(calc.lineTotalIncl, currencyCode)}
                        </td>
                        <td className="p-2 text-center">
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

            {/* Progressive Disclosure: Optional Advanced Settings */}
            <div>
              <button
                type="button"
                onClick={() => setShowMoreOptions((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${showMoreOptions ? 'rotate-180' : ''}`}
                />
                {showMoreOptions ? 'Hide Extra Options' : 'More Options (Discount, Payment, Warehouse, Terms)'}
              </button>

              {showMoreOptions && (
                <div className="mt-3 p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Overall Discount %</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.1"
                      value={overallDiscountPct}
                      onChange={(e) => setOverallDiscountPct(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Warehouse</label>
                    <select
                      value={warehouseId}
                      onChange={(e) => setWarehouseId(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {session?.warehouses.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Reference / PO #</label>
                    <input
                      value={reference}
                      onChange={(e) => setReference(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Custom Terms (One per line)</label>
                    <input
                      value={terms}
                      onChange={(e) => setTerms(e.target.value)}
                      placeholder="Uses company default if empty"
                      className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  {docType === 'TAX_INVOICE' && (
                    <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center gap-3 pt-1">
                      <label className="flex items-center gap-2 font-semibold">
                        <input
                          type="checkbox"
                          checked={payImmediately}
                          onChange={(e) => {
                            setPayImmediately(e.target.checked);
                            if (e.target.checked) setPayAmount(totals.total.toFixed(2));
                          }}
                        />
                        Record Immediate Payment
                      </label>
                      {payImmediately && (
                        <>
                          <select
                            value={payMethod}
                            onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                          >
                            <option value="BANK_TRANSFER">Bank Transfer</option>
                            <option value="CASH">Cash</option>
                            <option value="CARD">Card</option>
                            <option value="MOBILE_MONEY">Mobile Money</option>
                          </select>
                          <input
                            type="number"
                            step="0.01"
                            value={payAmount}
                            onChange={(e) => setPayAmount(e.target.value)}
                            className="w-28 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 font-mono-num"
                          />
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  const p = products[0];
                  setLines((prev) => [
                    ...prev,
                    {
                      productId: p?.id ?? '',
                      itemCode: p?.code ?? 'ITEM',
                      description: p?.name ?? '',
                      unit: p?.unit ?? 'Each',
                      qty: 1,
                      unitPriceForeign: p?.sellingPrice ?? 0,
                      discountPct: 0,
                      taxRate: p?.taxCode?.rate ?? 15,
                    },
                  ]);
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50"
              >
                + Add Item
              </button>

              <div className="flex items-center gap-4">
                <div className="text-right">
                  <div className="text-[11px] text-slate-500">
                    Sub Total: {formatMoney(totals.excl, currencyCode)} • Tax:{' '}
                    {formatMoney(totals.tax, currencyCode)}
                  </div>
                  <div className="text-base font-bold font-mono-num">
                    Grand Total: {formatMoney(totals.total, currencyCode)}
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-semibold hover:from-blue-700 hover:to-indigo-700 disabled:opacity-60"
                >
                  {submitting
                    ? 'Saving...'
                    : docType === 'TAX_INVOICE' || docType === 'CREDIT_NOTE'
                    ? 'Post & Preview A4'
                    : 'Save & Preview A4'}
                </button>
              </div>
            </div>
          </form>
        </div>
      ) : (
        <div className="mb-5 no-print">
          <button
            type="button"
            onClick={() => setShowBuilder(true)}
            className="px-3.5 py-2 rounded-lg bg-[#0f172a] text-white text-xs font-semibold"
          >
            Open Process Customer Window
          </button>
        </div>
      )}

      {/* Query Customer Documents Panel (Figures hidden until queried) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm no-print">
        <div className="px-5 py-3 bg-[#0f172a] text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5 text-blue-400" />
            <span className="text-xs font-bold uppercase tracking-wider">
              Query Customer Documents
            </span>
          </div>
          {hasQueried && (
            <button
              type="button"
              onClick={() => {
                setHasQueried(false);
                setDocs([]);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-[11px] font-semibold"
            >
              <EyeOff className="h-3 w-3" /> Hide Figures
            </button>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runDocumentQuery();
          }}
          className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-3"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {DOC_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                  tab === t.id
                    ? 'bg-[#0f172a] text-white dark:bg-blue-600'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs items-end">
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Date Start
              </label>
              <input
                type="date"
                value={queryFrom}
                onChange={(e) => setQueryFrom(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Date End
              </label>
              <input
                type="date"
                value={queryTo}
                onChange={(e) => setQueryTo(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Customer / Doc #
              </label>
              <input
                value={querySearch}
                onChange={(e) => setQuerySearch(e.target.value)}
                placeholder="Search customer or INV..."
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <button
              type="submit"
              disabled={queryLoading}
              className="px-4 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-semibold hover:from-blue-700 hover:to-indigo-700 disabled:opacity-60"
            >
              {queryLoading ? 'Querying...' : 'OK — Run Query'}
            </button>
          </div>
        </form>

        {!hasQueried ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Sales document history and monetary totals are hidden for privacy. Set your filter above and click{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">OK — Run Query</span> to view matching documents.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                <tr>
                  <th className="p-3.5 font-semibold">Doc #</th>
                  <th className="p-3.5 font-semibold">Type</th>
                  <th className="p-3.5 font-semibold">Date</th>
                  <th className="p-3.5 font-semibold">Customer</th>
                  <th className="p-3.5 font-semibold">Status</th>
                  <th className="p-3.5 font-semibold text-right">Total</th>
                  <th className="p-3.5 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((doc) => (
                  <tr
                    key={doc.id}
                    className="border-b last:border-b-0 border-slate-100 dark:border-slate-800 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                  >
                    <td className="p-3.5 font-mono-num font-bold">{doc.docNumber}</td>
                    <td className="p-3.5 text-slate-600 dark:text-slate-300">
                      {doc.docType.replace(/_/g, ' ')}
                    </td>
                    <td className="p-3.5 font-mono-num text-slate-500">
                      {new Date(doc.docDate).toISOString().slice(0, 10)}
                    </td>
                    <td className="p-3.5 font-medium">{doc.customer.name}</td>
                    <td className="p-3.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                          doc.status === 'PAID'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            : doc.status === 'POSTED' || doc.status === 'PARTIALLY_PAID'
                            ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                            : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {doc.status}
                      </span>
                    </td>
                    <td className="p-3.5 text-right font-mono-num font-bold">
                      {formatMoney(doc.totalForeign, doc.currencyCode)}
                    </td>
                    <td className="p-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPreviewDoc(doc)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Eye className="h-3 w-3 text-blue-600" /> A4 View
                        </button>
                        {(doc.docType === 'QUOTATION' ||
                          doc.docType === 'PROFORMA' ||
                          doc.docType === 'SALES_ORDER') &&
                          doc.status !== 'CONVERTED' && (
                            <button
                              type="button"
                              onClick={() => void handleConvert(doc.id, 'TAX_INVOICE')}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-600 text-white text-[11px] font-semibold"
                            >
                              <ArrowRightCircle className="h-3 w-3" /> Invoice
                            </button>
                          )}
                        {doc.docType === 'TAX_INVOICE' && session?.permissions.canProcessCreditNotes && (
                          <button
                            type="button"
                            onClick={() => openCreditNoteForInvoice(doc)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-amber-300 text-amber-700 dark:text-amber-300 text-[11px] font-semibold"
                          >
                            <RotateCcw className="h-3 w-3" /> Credit
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => session && void generateSalesDocumentPdf(doc, session.company)}
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700"
                          title="Download A4 PDF"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {docs.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-500">
                      No matching documents for this query.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppShell>
  );
}
