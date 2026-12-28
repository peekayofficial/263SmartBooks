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
  Eye,
  Search,
  EyeOff,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { A4DocumentPrintout } from '@/components/A4DocumentPrintout';
import { calculateDocumentLine, formatMoney } from '@/lib/money';
import { generateSalesDocumentPdf } from '@/lib/export-utils';
import { getOfflineSnapshotData, offlineSubmit } from '@/lib/offline/sync-client';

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
  sourceModule?: '263 Accounts' | '263 POS';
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
  phone?: string | null;
  email?: string | null;
  taxNumber?: string | null;
  vatNumber?: string | null;
  currencyCode: string;
  paymentTermsDays: number;
  creditLimit: number;
  currentBalanceBase: number;
  billingAddress?: string | null;
  physicalAddress?: string | null;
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
  const [queryFrom, setQueryFrom] = useState('');
  const [queryTo, setQueryTo] = useState('');
  const [querySearch, setQuerySearch] = useState('');
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [showBuilder, setShowBuilder] = useState(true);
  const [billToName, setBillToName] = useState('');
  const [billToAddress, setBillToAddress] = useState('');
  const [billToPhone, setBillToPhone] = useState('');
  const [billToVatNo, setBillToVatNo] = useState('');
  const [billToTinNo, setBillToTinNo] = useState('');
  const [pageNumber, setPageNumber] = useState('1');
  const [salesRep, setSalesRep] = useState('');
  const [showCustomerCredit, setShowCustomerCredit] = useState(false);
  const [quickMode, setQuickMode] = useState(false);
  const [onHold, setOnHold] = useState(false);
  const [dueDate, setDueDate] = useState('');

  React.useEffect(() => {
    const d = new Date();
    const start = new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10);
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0).toISOString().slice(0, 10);
    const due = new Date(d.getTime() + 14 * 86_400_000).toISOString().slice(0, 10);
    Promise.resolve().then(() => {
      setQueryFrom((p) => p || start);
      setQueryTo((p) => p || end);
      setDueDate((p) => p || due);
    });
  }, []);
  const [notes, setNotes] = useState('');
  const [previewDoc, setPreviewDoc] = useState<SalesDoc | null>(null);

  const [docType, setDocType] = useState('QUOTATION');
  const [nextNumbers, setNextNumbers] = useState<Record<string, string>>({});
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
    try {
      const [cRes, pRes, seqRes] = await Promise.all([
        fetch('/api/sales/customers', { cache: 'no-store' }),
        fetch('/api/inventory/products', { cache: 'no-store' }),
        fetch('/api/sales/documents?docType=QUOTATION', { cache: 'no-store' }),
      ]);
      if (seqRes.ok) {
        const seqData = await seqRes.json();
        if (seqData.nextNumbers) setNextNumbers(seqData.nextNumbers);
      }
      if (cRes.ok) {
        const custs = ((await cRes.json()).customers ?? []) as CustomerOption[];
        setCustomers(custs);
        setCustomerId((prev) => prev || custs[0]?.id || '');
        if (custs[0]) {
          const first = custs[0];
          setBillToName((prev) => prev || first.name);
          setBillToAddress((prev) => prev || first.physicalAddress || first.billingAddress || '');
          setBillToPhone((prev) => prev || first.phone || '');
          setBillToVatNo((prev) => prev || first.vatNumber || '');
          setBillToTinNo((prev) => prev || first.taxNumber || '');
        }
      }
      if (pRes.ok) {
        const prods = ((await pRes.json()).products ?? []) as ProductOption[];
        setProducts(prods);
        if (prods[0]) {
          setLines((prev) =>
            prev.length > 0
              ? prev
              : [
                  {
                    productId: prods[0].id,
                    itemCode: prods[0].code,
                    description: prods[0].name,
                    unit: prods[0].unit,
                    qty: 1,
                    unitPriceForeign: prods[0].sellingPrice,
                    discountPct: 0,
                    taxRate: prods[0].taxCode?.rate ?? 15,
                  },
                ]
          );
        }
      }
      if (cRes.ok || pRes.ok) return;
    } catch {
      // Offline snapshot fallback below
    }
    const cid = session?.company.id || (typeof localStorage !== 'undefined' ? localStorage.getItem('sb263_last_company_id') || '' : '');
    const snap = cid ? await getOfflineSnapshotData(cid).catch(() => null) : null;
    if (snap) {
      const custs = (snap.customers ?? []) as CustomerOption[];
      const prods = (snap.products ?? []) as ProductOption[];
      if (custs.length > 0) {
        setCustomers(custs);
        setCustomerId((prev) => prev || custs[0].id);
        setBillToName((prev) => prev || custs[0].name);
      }
      if (prods.length > 0) {
        setProducts(prods);
        setLines((prev) =>
          prev.length > 0
            ? prev
            : [
                {
                  productId: prods[0].id,
                  itemCode: prods[0].code,
                  description: prods[0].name,
                  unit: prods[0].unit,
                  qty: 1,
                  unitPriceForeign: prods[0].sellingPrice,
                  discountPct: 0,
                  taxRate: 15,
                },
              ]
        );
      }
      return;
    }
  }, [session]);

  const runDocumentQuery = useCallback(
    async (overrideTab?: string) => {
      const activeType = overrideTab ?? tab;
      setQueryLoading(true);
      try {
        let allDocs: SalesDoc[] = [];
        let fetchedOk = false;
        try {
          const res = await fetch(
            `/api/sales/documents${activeType !== 'ALL' ? `?docType=${activeType}` : ''}`,
            { cache: 'no-store' }
          );
          if (res.ok) {
            const resJson = await res.json();
            if (resJson.nextNumbers) setNextNumbers(resJson.nextNumbers);
            allDocs = (resJson.documents ?? []) as SalesDoc[];
            fetchedOk = true;
          }
        } catch {
          // Offline fallback below
        }
        if (!fetchedOk && session?.company.id) {
          const snap = await getOfflineSnapshotData(session.company.id).catch(() => null);
          const cachedDocs = ((snap?.salesDocuments ?? []) as SalesDoc[]).filter(
            (d) => activeType === 'ALL' || d.docType === activeType
          );
          allDocs = cachedDocs;
        }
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
      } finally {
        setQueryLoading(false);
      }
    },
    [tab, queryFrom, queryTo, querySearch, session?.company.id]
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
        if (!salesRep) setSalesRep(session.user.salesCode || session.user.username || session.user.name);
      }
    });
    return () => {
      active = false;
    };
  }, [loadLookups, session, branchId, warehouseId, payBankId, salesRep]);

  const applyCustomerFields = (cust: CustomerOption) => {
    setBillToName(cust.name);
    setBillToAddress(cust.physicalAddress || cust.billingAddress || '');
    setBillToPhone(cust.phone || '');
    setBillToVatNo(cust.vatNumber || '');
    setBillToTinNo(cust.taxNumber || '');
  };

  const openNewDoc = (type: string) => {
    setDocType(type);
    setSourceDocumentId(null);
    setReason('');
    setReference('');
    setTerms('');
    setNotes('');
    setPageNumber('1');
    setOverallDiscountPct(0);
    setPayImmediately(false);
    setCustomerId((prev) => prev || customers[0]?.id || '');
    const selectedCust = customers.find((c) => c.id === customerId) ?? customers[0];
    if (selectedCust) {
      applyCustomerFields(selectedCust);
    }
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
      const payload = {
        docType,
        docDate,
        dueDate: dueDate || null,
        expiryDate: docType === 'QUOTATION' ? dueDate || null : null,
        branchId,
        warehouseId,
        customerId,
        salesCode: salesRep || null,
        reference: reference || null,
        sourceDocumentId,
        reason: reason || null,
        notes: notes || null,
        currencyCode,
        pricingMode,
        overallDiscountPct,
        restockItems,
        terms: terms || null,
        customerSnapshotJson: {
          accountCode: selectedCustomer?.code || null,
          name: billToName || selectedCustomer?.name || null,
          address: billToAddress || null,
          phone: billToPhone || null,
          vatNumber: billToVatNo || null,
          taxNumber: billToTinNo || null,
          pageNumber: pageNumber || '1',
          salesRep: salesRep || null,
          validThrough: dueDate || null,
          reason: reason || null,
        },
        postImmediately: !onHold && (docType === 'TAX_INVOICE' || docType === 'CREDIT_NOTE'),
        lines: lines.map((l) => ({ ...l, productId: l.productId || null })),
        immediatePayment:
          docType === 'TAX_INVOICE' && payImmediately && Number(payAmount) > 0
            ? {
                paymentMethod: payMethod,
                bankAccountId: payBankId || null,
                amountForeign: Number(payAmount),
              }
            : null,
      };
      const outcome = await offlineSubmit<{
        document?: SalesDoc;
        pendingApproval?: boolean;
      }>({
        companyId: session?.company.id ?? '',
        entityType: 'SALES_DOC',
        summary: `${docType} for ${billToName || selectedCustomer?.name || 'Customer'} (${currencyCode} ${totals.total.toFixed(2)})`,
        payload,
        onlineEndpoint: '/api/sales/documents',
      });
      if (outcome.mode === 'OFFLINE_QUEUED') {
        notify(
          `Offline Mode: ${docType} (${outcome.queueItem.provisionalNumber}) saved locally & queued for automatic central sync.`,
          'info'
        );
        if (hasQueried) await runDocumentQuery();
        return;
      }
      const d = outcome.data;
      if (d.pendingApproval) {
        notify('Submitted for manager approval (Approval Workflow / SoD).', 'info');
        return;
      }
      if (d.document) {
        notify(`${d.document.docNumber} saved.`);
        setPreviewDoc(d.document);
        if (session?.company.invoiceTemplateJson?.autoPrintInvoice && d.document.docType === 'TAX_INVOICE') {
          setTimeout(() => window.print(), 250);
        }
      }
      void loadLookups();
      if (hasQueried) await runDocumentQuery();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save document', 'error');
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
    void loadLookups();
    if (hasQueried) await runDocumentQuery();
  };

  const accentColor = session?.company.invoiceTemplateJson?.accentColor || '#EC008C';
  const selectedCustomer = customers.find((c) => c.id === customerId);
  const currentRate =
    session?.currencies.find((c) => c.code === currencyCode)?.unitsPerBase ?? 1;
  const periodNumber = Number(docDate.slice(5, 7)) || 12;

  // Pastel Partner color-coding per document type
  const docTheme =
    docType === 'TAX_INVOICE'
      ? {
          headerBg: 'bg-[#1e293b] text-white',
          surfaceBg: 'bg-[#6bb0bd] dark:bg-cyan-950/50 border-[#4d8f9c] dark:border-cyan-800',
          cellHighlight: 'bg-[#8ec5cf] dark:bg-cyan-900/40',
          badge: 'Tax Invoice (Teal)',
        }
      : docType === 'CREDIT_NOTE'
      ? {
          headerBg: 'bg-[#1e293b] text-white',
          surfaceBg: 'bg-[#c89b42] dark:bg-amber-950/50 border-[#a47b2b] dark:border-amber-800',
          cellHighlight: 'bg-[#dbba76] dark:bg-amber-900/40',
          badge: 'Credit Note (Amber)',
        }
      : docType === 'SALES_ORDER' || docType === 'DELIVERY_NOTE'
      ? {
          headerBg: 'bg-[#1e293b] text-white',
          surfaceBg: 'bg-[#8ea4cf] dark:bg-indigo-950/50 border-[#6c83b3] dark:border-indigo-800',
          cellHighlight: 'bg-[#b2c2e3] dark:bg-indigo-900/40',
          badge: docType === 'SALES_ORDER' ? 'Sales Order' : 'Delivery Note',
        }
      : {
          headerBg: 'bg-[#1e293b] text-white',
          surfaceBg: 'bg-[#c5c9ce] dark:bg-slate-800 border-[#9fa4ab] dark:border-slate-700',
          cellHighlight: 'bg-[#d8dce0] dark:bg-slate-700/60',
          badge: docType === 'PROFORMA' ? 'Proforma Invoice' : 'Quotation',
        };

  return (
    <AppShell
      title="263 Accounts"
      subtitle="Color-coded customer documents • Shared Pastel sequence (QT / INV / CN) with 263 POS"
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
          <div className="max-w-[820px] mx-auto mb-3 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 rounded-xl px-4 py-2.5 border border-slate-200 dark:border-slate-800 no-print">
            <div>
              <span className="text-xs font-bold">
                A4 Print Preview — {previewDoc.docNumber}
              </span>
              {session.company.invoiceTemplateJson?.a4PrinterName && (
                <div className="text-[10px] text-slate-500 font-mono-num">
                  Printer: <span className="font-semibold">{session.company.invoiceTemplateJson.a4PrinterName}</span> ({session.company.invoiceTemplateJson.a4PaperSize ?? 'A4'} • {session.company.invoiceTemplateJson.printCopies ?? 1}x • {session.company.invoiceTemplateJson.printMarginMm ?? 8}mm)
                </div>
              )}
            </div>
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

      {/* 263 Accounts Window (Short, Compact, Side-by-Side Layout) */}
      {showBuilder ? (
        <div className={`mb-5 border-2 rounded-lg shadow-md overflow-hidden no-print ${docTheme.surfaceBg}`}>
          <div className={`px-3.5 py-1.5 flex items-center justify-between ${docTheme.headerBg}`}>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold tracking-wide">
                263 Accounts
              </span>
              <span className="px-2 py-0.5 rounded bg-white/15 text-[10px] font-semibold">
                {docTheme.badge}
              </span>
              <span className="hidden sm:inline text-[10px] text-slate-300 font-mono-num">
                • Period {periodNumber} • Rate {currentRate.toFixed(4)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowBuilder(false)}
              className="p-0.5 rounded hover:bg-white/15"
              title="Close 263 Accounts"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-3 space-y-2 text-xs text-slate-900 dark:text-slate-100">
            {/* Compact Single-Row Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white/90 dark:bg-slate-900 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-1">
                  <label className="font-bold text-black dark:text-slate-200 text-[11px]">Type</label>
                  <select
                    value={docType}
                    onChange={(e) => setDocType(e.target.value)}
                    className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold text-xs"
                  >
                    <option value="QUOTATION">Quotation</option>
                    <option value="PROFORMA">Proforma Invoice</option>
                    <option value="SALES_ORDER">Sales Order</option>
                    <option value="TAX_INVOICE">Tax Invoice</option>
                    <option value="CREDIT_NOTE">Credit Note</option>
                    <option value="DELIVERY_NOTE">Delivery Note</option>
                  </select>
                </div>

                <div className="flex items-center gap-1">
                  <label className="font-bold text-black dark:text-slate-200 text-[11px]">No.</label>
                  <input
                    readOnly
                    value={nextNumbers[docType] ?? '*Auto*'}
                    title="Shared sequence with 263 POS"
                    className="w-24 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono-num text-center font-bold text-[11px]"
                  />
                </div>

                <div className="flex items-center gap-1">
                  <label className="font-bold text-black dark:text-slate-200 text-[11px]">Curr</label>
                  <select
                    value={currencyCode}
                    onChange={(e) => setCurrencyCode(e.target.value)}
                    className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold text-xs"
                  >
                    {session?.currencies.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1">
                  <label className="font-bold text-black dark:text-slate-200 text-[11px]">WH</label>
                  <select
                    value={warehouseId}
                    onChange={(e) => setWarehouseId(e.target.value)}
                    className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold text-xs"
                  >
                    {session?.warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1">
                  <label className="font-bold text-black dark:text-slate-200 text-[11px]">Disc%</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.1"
                    value={overallDiscountPct}
                    onChange={(e) => setOverallDiscountPct(Number(e.target.value))}
                    className="w-14 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-right font-mono-num text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-semibold text-black dark:text-slate-200">
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pricingMode === 'INCLUSIVE'}
                    onChange={(e) => setPricingMode(e.target.checked ? 'INCLUSIVE' : 'EXCLUSIVE')}
                  />
                  Incl VAT
                </label>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={quickMode}
                    onChange={(e) => setQuickMode(e.target.checked)}
                  />
                  Quick
                </label>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onHold}
                    onChange={(e) => setOnHold(e.target.checked)}
                  />
                  On Hold
                </label>
                <button
                  type="button"
                  onClick={() => setShowCustomerCredit((v) => !v)}
                  className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-[10px] font-semibold text-black dark:text-slate-200 hover:bg-slate-100"
                >
                  {showCustomerCredit ? 'Hide Bal' : 'Check Bal'}
                </button>
              </div>
            </div>

            {showCustomerCredit && selectedCustomer && (
              <div className="flex items-center justify-between px-3 py-1 rounded bg-white/95 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-[11px] font-mono-num">
                <span className="font-semibold text-black dark:text-slate-200">
                  {selectedCustomer.code} — {selectedCustomer.name}
                </span>
                <span>
                  Balance: <strong>{formatMoney(selectedCustomer.currentBalanceBase, currencyCode)}</strong> • Credit Limit:{' '}
                  <strong>{formatMoney(selectedCustomer.creditLimit, currencyCode)}</strong>
                </span>
              </div>
            )}

            {/* Compact 4-Column Side-by-Side Customer Details Box */}
            <div className="bg-white dark:bg-slate-900 rounded border border-slate-300 dark:border-slate-700 p-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-3 gap-y-1.5 text-[11px]">
                <div className="flex items-center gap-1.5">
                  <label className="w-16 shrink-0 font-bold text-black dark:text-slate-100">Account</label>
                  <select
                    value={customerId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setCustomerId(nextId);
                      const cust = customers.find((c) => c.id === nextId);
                      if (cust) applyCustomerFields(cust);
                    }}
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 font-mono-num font-semibold text-blue-700 dark:text-blue-400 focus:outline-none"
                  >
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="w-14 shrink-0 font-bold text-black dark:text-slate-100">Name</label>
                  <input
                    value={billToName}
                    onChange={(e) => setBillToName(e.target.value)}
                    placeholder="Customer / Company"
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 font-medium focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="w-16 shrink-0 font-bold text-black dark:text-slate-100">Date</label>
                  <input
                    type="date"
                    value={docDate}
                    onChange={(e) => setDocDate(e.target.value)}
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num text-blue-700 dark:text-blue-300 focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="w-16 shrink-0 font-bold text-black dark:text-slate-100">Sales Rep.</label>
                  <input
                    value={salesRep}
                    onChange={(e) => setSalesRep(e.target.value)}
                    placeholder="PS005"
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num text-blue-700 dark:text-blue-300 focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="w-16 shrink-0 font-bold text-black dark:text-slate-100">Address</label>
                  <input
                    value={billToAddress}
                    onChange={(e) => setBillToAddress(e.target.value)}
                    placeholder="Street / City"
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="w-14 shrink-0 font-bold text-black dark:text-slate-100">Phone</label>
                  <input
                    value={billToPhone}
                    onChange={(e) => setBillToPhone(e.target.value)}
                    placeholder="+263 ..."
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num text-blue-700 dark:text-blue-300 focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="w-16 shrink-0 font-bold text-black dark:text-slate-100">Ref No.</label>
                  <input
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="PO / Ref"
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num text-blue-700 dark:text-blue-300 focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="w-16 shrink-0 font-bold text-black dark:text-slate-100">Page</label>
                  <input
                    value={pageNumber}
                    onChange={(e) => setPageNumber(e.target.value)}
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num text-blue-700 dark:text-blue-300 focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="w-16 shrink-0 font-bold text-black dark:text-slate-100">VAT No.</label>
                  <input
                    value={billToVatNo}
                    onChange={(e) => setBillToVatNo(e.target.value)}
                    placeholder="VAT #"
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num text-blue-700 dark:text-blue-300 focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="w-14 shrink-0 font-bold text-black dark:text-slate-100">TIN No.</label>
                  <input
                    value={billToTinNo}
                    onChange={(e) => setBillToTinNo(e.target.value)}
                    placeholder="TIN #"
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num text-blue-700 dark:text-blue-300 focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="w-16 shrink-0 font-bold text-black dark:text-slate-100">Valid To</label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num text-blue-700 dark:text-blue-300 focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="w-16 shrink-0 font-bold text-black dark:text-slate-100">Reason</label>
                  <input
                    required={docType === 'CREDIT_NOTE'}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Note / Handling"
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {docType === 'CREDIT_NOTE' && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-400">
                <span className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                  Credit Note active — enter return reason in the Reason field above.
                </span>
                <label className="flex items-center gap-2 font-semibold text-black dark:text-slate-100">
                  <input
                    type="checkbox"
                    checked={restockItems}
                    onChange={(e) => setRestockItems(e.target.checked)}
                  />
                  Return items to warehouse stock
                </label>
              </div>
            )}

            {/* Pastel Partner Spreadsheet Grid */}
            <div className="overflow-x-auto border border-slate-500 dark:border-slate-700 bg-white dark:bg-slate-900 min-h-[140px]">
              <table className="w-full text-[11px] border-collapse">
                <thead>
                  <tr className="bg-slate-100 dark:bg-slate-800 border-b border-slate-400 dark:border-slate-700 text-slate-700 dark:text-slate-200 divide-x divide-slate-300 dark:divide-slate-700">
                    <th className="p-1.5 text-left w-24 font-semibold">Type</th>
                    <th className="p-1.5 text-left w-36 font-semibold">Code</th>
                    <th className="p-1.5 text-left font-semibold">Description</th>
                    <th className="p-1.5 text-center w-16 font-semibold">Unit</th>
                    <th className="p-1.5 text-right w-20 font-semibold">Quantity</th>
                    <th className="p-1.5 text-center w-16 font-semibold">Tax</th>
                    <th className="p-1.5 text-right w-24 font-semibold">
                      {pricingMode === 'INCLUSIVE' ? 'Inc Price' : 'Exc Price'}
                    </th>
                    <th className="p-1.5 text-right w-16 font-semibold">Disc%</th>
                    <th className={`p-1.5 text-right w-24 font-semibold ${docTheme.cellHighlight}`}>Home</th>
                    <th className={`p-1.5 text-right w-24 font-semibold ${docTheme.cellHighlight}`}>Nett</th>
                    <th className="p-1.5 w-8"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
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
                      <tr key={idx} className="divide-x divide-slate-200 dark:divide-slate-800">
                        <td className="p-1 text-slate-600 dark:text-slate-400">4 Item Code</td>
                        <td className="p-1">
                          <select
                            value={l.productId}
                            onChange={(e) => handleProductPick(idx, e.target.value)}
                            className="w-full px-1 py-1 bg-transparent font-mono-num font-bold focus:outline-none"
                          >
                            {products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.code}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-1 min-w-[180px]">
                          <input
                            value={l.description}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x))
                              )
                            }
                            className="w-full px-1.5 py-1 bg-transparent focus:outline-none"
                          />
                        </td>
                        <td className="p-1 text-center text-slate-500">{l.unit}</td>
                        <td className="p-1">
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
                            className="w-full text-right px-1.5 py-1 bg-transparent font-mono-num focus:outline-none"
                          />
                        </td>
                        <td className="p-1">
                          <select
                            value={l.taxRate}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x, i) =>
                                  i === idx ? { ...x, taxRate: Number(e.target.value) } : x
                                )
                              )
                            }
                            className="w-full px-1 py-1 bg-transparent font-mono-num focus:outline-none"
                          >
                            <option value={15}>01 (15%)</option>
                            <option value={0}>00 (0%)</option>
                          </select>
                        </td>
                        <td className="p-1">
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
                            className="w-full text-right px-1.5 py-1 bg-transparent font-mono-num focus:outline-none"
                          />
                        </td>
                        <td className="p-1">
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
                            className="w-full text-right px-1 py-1 bg-transparent font-mono-num focus:outline-none"
                          />
                        </td>
                        <td className={`p-1.5 text-right font-mono-num ${docTheme.cellHighlight}`}>
                          {formatMoney(calc.lineSubtotalExcl, currencyCode)}
                        </td>
                        <td className={`p-1.5 text-right font-mono-num font-bold ${docTheme.cellHighlight}`}>
                          {formatMoney(calc.lineTotalIncl, currencyCode)}
                        </td>
                        <td className="p-1 text-center">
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

            {/* Bottom Controls + 4-Row Summary Box (Matching Screenshot 1) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end pt-1">
              <div className="lg:col-span-8 space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Document message / notes..."
                    className="px-2.5 py-1.5 border border-slate-400 bg-white dark:bg-slate-900 text-[11px]"
                  />
                  <input
                    value={terms}
                    onChange={(e) => setTerms(e.target.value)}
                    placeholder="Custom terms (uses company default if empty)"
                    className="px-2.5 py-1.5 border border-slate-400 bg-white dark:bg-slate-900 text-[11px]"
                  />
                </div>

                {docType === 'TAX_INVOICE' && (
                  <div className="flex flex-wrap items-center gap-3 bg-white/75 dark:bg-slate-900 px-3 py-1.5 border border-slate-400 text-[11px]">
                    <label className="flex items-center gap-1.5 font-semibold">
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
                          className="px-2 py-0.5 border border-slate-400 bg-white dark:bg-slate-800"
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
                          className="w-24 px-2 py-0.5 border border-slate-400 font-mono-num"
                        />
                      </>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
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
                    className="px-3 py-1.5 border border-slate-500 bg-white dark:bg-slate-900 text-[11px] font-semibold hover:bg-slate-100"
                  >
                    + Insert Line
                  </button>
                  <button
                    type="button"
                    disabled={lines.length === 0}
                    onClick={() => setLines((prev) => prev.slice(0, -1))}
                    className="px-3 py-1.5 border border-slate-500 bg-white dark:bg-slate-900 text-[11px] font-semibold hover:bg-slate-100 disabled:opacity-40"
                  >
                    Delete Last
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-1.5 bg-[#0f172a] hover:bg-slate-800 text-white text-[11px] font-bold shadow-sm disabled:opacity-60"
                  >
                    {submitting
                      ? 'Saving...'
                      : onHold || (docType !== 'TAX_INVOICE' && docType !== 'CREDIT_NOTE')
                      ? 'Save & Print Document'
                      : 'Post & Print Document'}
                  </button>
                </div>
              </div>

              {/* Right 4-Row Summary Box + Close */}
              <div className="lg:col-span-4 space-y-1.5">
                <div className="border border-slate-500 bg-white/90 dark:bg-slate-900 text-[11px] divide-y divide-slate-300 dark:divide-slate-700">
                  <div className="flex justify-between px-2.5 py-1">
                    <span className="font-semibold">Discount ({overallDiscountPct}%)</span>
                    <span className="font-mono-num">
                      {formatMoney((totals.excl * overallDiscountPct) / 100, currencyCode)}
                    </span>
                  </div>
                  <div className="flex justify-between px-2.5 py-1">
                    <span className="font-semibold">Exclusive</span>
                    <span className="font-mono-num">{formatMoney(totals.excl, currencyCode)}</span>
                  </div>
                  <div className="flex justify-between px-2.5 py-1">
                    <span className="font-semibold">Tax</span>
                    <span className="font-mono-num">{formatMoney(totals.tax, currencyCode)}</span>
                  </div>
                  <div className="flex justify-between px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 font-bold text-xs">
                    <span>TOTAL</span>
                    <span className="font-mono-num">{formatMoney(totals.total, currencyCode)}</span>
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setShowBuilder(false)}
                    className="px-5 py-1 border border-slate-500 bg-white dark:bg-slate-900 text-[11px] font-semibold hover:bg-slate-100"
                  >
                    Close
                  </button>
                </div>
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
            Open 263 Accounts Window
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
                    <td className="p-3.5 font-mono-num font-bold">
                      <span>{doc.docNumber}</span>
                      {doc.sourceModule === '263 POS' && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 text-[10px] font-semibold">
                          263 POS
                        </span>
                      )}
                    </td>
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
                        {!doc.id.startsWith('pos-') &&
                          (doc.docType === 'QUOTATION' ||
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
                        {!doc.id.startsWith('pos-') &&
                          doc.docType === 'TAX_INVOICE' &&
                          session?.permissions.canProcessCreditNotes && (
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
