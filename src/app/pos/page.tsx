'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  ShieldAlert,
  CheckCircle2,
  Pencil,
  SlidersHorizontal,
  MoreHorizontal,
  Mail,
  Package,
  ShoppingBag,
  Radio,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { A4DocumentPrintout } from '@/components/A4DocumentPrintout';
import { SystematicSearchModal } from '@/components/SystematicSearchModal';
import { WirelessPrinterModal } from '@/components/WirelessPrinterModal';
import { FirstTimeGuidePointer, markGuideSeen } from '@/components/FirstTimeGuidePointer';
import {
  SalesModuleSwitcher,
  readLastSalesModulePreference,
  saveLastSalesModulePreference,
} from '@/components/SalesModuleSwitcher';
import { useApp } from '@/components/AppContext';
import { calculateDocumentLine, formatMoney } from '@/lib/money';
import { sendEscPosOverBluetooth } from '@/lib/printer-wireless';
import {
  allocateSharedOfflineDocNumber,
  getOfflineSnapshotData,
  offlineSubmit,
  queueOfflineTransaction,
} from '@/lib/offline/sync-client';
import { generateSalesDocumentPdf, resolveDocumentBrandTitle, type PrintableSalesDoc } from '@/lib/export-utils';

interface PosProduct {
  id: string;
  code: string;
  barcode: string | null;
  name: string;
  imageUrl?: string | null;
  category?: { id: string; code: string; name: string } | null;
  sellingPrice: number;
  wholesalePrice?: number;
  retailPrice?: number;
  taxCode: { rate: number } | null;
  totalOnHand: number;
  isService: boolean;
}

interface PosCustomer {
  id: string;
  code: string;
  name: string;
  priceLevel?: string;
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
  cashPaidOutBase?: number;
  supervisorApprovedByName?: string | null;
  supervisorApprovedAt?: string | null;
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
  subtotalForeign: number;
  taxForeign: number;
  totalForeign: number;
  totalBase: number;
  tenderedForeign: number;
  changeForeign: number;
  salesmanCode?: string | null;
  salesmanName?: string | null;
  termsSnapshot?: string | null;
  notes?: string | null;
  status: string;
  customer: PosCustomer | null;
  payments: { paymentMethod: string; amountForeign: number }[];
  lines: {
    productId?: string | null;
    itemCode: string;
    description: string;
    qty: number;
    unitPriceForeign: number;
    discountPct: number;
    taxRate: number;
    lineTotalForeign: number;
  }[];
}

interface OpenQuoteRow {
  id: string;
  docNumber: string;
  docType: string;
  status?: string;
  docDate: string;
  dueDate?: string | null;
  currencyCode: string;
  pricingMode?: 'INCLUSIVE' | 'EXCLUSIVE';
  overallDiscountPct: number;
  subtotalForeign?: number;
  taxForeign?: number;
  totalForeign: number;
  amountPaidForeign?: number;
  balanceForeign?: number;
  reference?: string | null;
  reason?: string | null;
  terms?: string | null;
  notes?: string | null;
  salesCode?: string | null;
  customerId: string;
  customer: PosCustomer;
  customerSnapshotJson?: Record<string, string | null> | null;
  lines: {
    productId: string | null;
    itemCode: string;
    description: string;
    unit?: string;
    qty: number;
    unitPriceForeign: number;
    discountPct: number;
    taxRate: number;
    lineSubtotalForeign?: number;
    lineTaxForeign?: number;
    lineTotalForeign?: number;
  }[];
}

interface UnifiedPosDocItem {
  key: string;
  source: 'SALES_DOC' | 'POS_SALE';
  rawId: string;
  docNumber: string;
  docType: 'QUOTATION' | 'TAX_INVOICE' | 'CREDIT_NOTE';
  status: string;
  docDate: string;
  accountCode: string;
  accountName: string;
  telephone: string;
  salesRep: string;
  currencyCode: string;
  overallDiscountPct: number;
  subtotalForeign: number;
  taxForeign: number;
  totalForeign: number;
  amountPaidForeign: number;
  balanceForeign: number;
  tenderedForeign?: number;
  changeForeign?: number;
  paymentSummary: string;
  terms?: string | null;
  notes?: string | null;
  reference?: string | null;
  customerId?: string | null;
  customer?: PosCustomer | null;
  customerSnapshotJson?: Record<string, string | null> | null;
  rawPosSale?: PosSaleRow;
  rawSalesDoc?: OpenQuoteRow;
  lines: {
    productId: string | null;
    itemCode: string;
    description: string;
    qty: number;
    qtyLeft: number;
    unitPriceForeign: number;
    discountPct: number;
    taxRate: number;
    lineSubtotalForeign: number;
    lineTaxForeign: number;
    lineTotalForeign: number;
  }[];
}

type SalesmanSettingMap = Record<string, { name?: string; restrictedProductIds?: string[] }>;

type TenderMethod =
  | 'CASH'
  | 'ECOCASH'
  | 'ZIPIT'
  | 'INNBUCKS'
  | 'ONEMONEY'
  | 'CARD'
  | 'BANK_TRANSFER'
  | 'CREDIT_ACCOUNT';

interface OfflinePosQueuedTx {
  clientTxId: string;
  queuedAt: string;
  receiptLabel: string;
  totalForeign: number;
  currencyCode: string;
  payload: Record<string, unknown>;
}

const SALESMAN_SLOTS = Array.from({ length: 20 }, (_, i) => ({
  code: `SALES${i + 1}`,
  label: `Sales ${i + 1}`,
}));

const EXTRA_DIGITAL_TENDERS: { method: TenderMethod; fkey: string; label: string }[] = [
  { method: 'BANK_TRANSFER', fkey: 'F7', label: 'Bank Trans' },
  { method: 'ZIPIT', fkey: 'F6', label: 'ZIPIT' },
  { method: 'INNBUCKS', fkey: 'F8', label: 'InnBucks' },
  { method: 'ONEMONEY', fkey: 'F10', label: 'OneMoney' },
];

export default function PosPage() {
  const { session, notify } = useApp();
  const [posLayout, setPosLayout] = useState<'QUICK' | 'TILL'>('QUICK');
  const [quickCategory, setQuickCategory] = useState<string>('ALL');
  const [quickPayOpen, setQuickPayOpen] = useState(false);
  const [quickPayMethod, setQuickPayMethod] = useState<TenderMethod>('CASH');
  const [quickCashGiven, setQuickCashGiven] = useState('');
  const [quickSubmitting, setQuickSubmitting] = useState(false);
  const [mode, setMode] = useState<'QUOTATION' | 'SALES' | 'RETURNS' | 'SHIFTS'>('SALES');
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [customers, setCustomers] = useState<PosCustomer[]>([]);
  const [shifts, setShifts] = useState<PosShift[]>([]);
  const [sales, setSales] = useState<PosSaleRow[]>([]);
  const [openQuotes, setOpenQuotes] = useState<OpenQuoteRow[]>([]);
  const [posDocuments, setPosDocuments] = useState<OpenQuoteRow[]>([]);
  const [nextNumbers, setNextNumbers] = useState<Record<string, string>>({});
  const [recalledQuoteId, setRecalledQuoteId] = useState<string | null>(null);
  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [editingDocNumber, setEditingDocNumber] = useState<string | null>(null);
  const [showRecallQuotes, setShowRecallQuotes] = useState(false);
  const [showActionsDropdown, setShowActionsDropdown] = useState(false);
  const [showOptionsDropdown, setShowOptionsDropdown] = useState(false);
  const [extraTenderMethod, setExtraTenderMethod] = useState<TenderMethod>('BANK_TRANSFER');
  const [showReprintModal, setShowReprintModal] = useState(false);
  const [reprintFilter, setReprintFilter] = useState<'ALL' | 'QUOTATION' | 'TAX_INVOICE' | 'CREDIT_NOTE'>('ALL');
  const [reprintSearch, setReprintSearch] = useState('');
  const [reprintTab, setReprintTab] = useState<'DOCUMENTS' | 'RECEIPTS'>('DOCUMENTS');
  const [selectedReprintKey, setSelectedReprintKey] = useState<string>('');
  const [showEditModal, setShowEditModal] = useState(false);
  const [editFilter, setEditFilter] = useState<'ALL' | 'QUOTATION' | 'TAX_INVOICE' | 'CREDIT_NOTE'>('ALL');
  const [editSearch, setEditSearch] = useState('');
  const [selectedEditKey, setSelectedEditKey] = useState<string>('');
  const [showEditDetails, setShowEditDetails] = useState(true);
  const [salesmanSettings, setSalesmanSettings] = useState<SalesmanSettingMap>({});
  const cashInputRef = React.useRef<HTMLInputElement | null>(null);

  // Salesman 1..20 + Typed Salesperson Name
  const [salesmanCode, setSalesmanCode] = useState('SALES1');
  const [salesmanName, setSalesmanName] = useState('');

  // Admin Restriction Modal State
  const [showRestrictionsModal, setShowRestrictionsModal] = useState(false);
  const [configSlot, setConfigSlot] = useState('SALES1');
  const [configSearch, setConfigSearch] = useState('');
  const [savingRestrictions, setSavingRestrictions] = useState(false);

  const [query, setQuery] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [cardSwipeRef, setCardSwipeRef] = useState('');
  const [posEmailTo, setPosEmailTo] = useState('');
  const [sendingDocEmail, setSendingDocEmail] = useState(false);
  const [showItemSearchModal, setShowItemSearchModal] = useState(false);
  const [overallDiscountPct, setOverallDiscountPct] = useState(0);
  const [includeVat, setIncludeVat] = useState(false);
  const [revealHistory, setRevealHistory] = useState(false);
  const [showRecallReceipts, setShowRecallReceipts] = useState(false);
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [quotePreview, setQuotePreview] = useState<PrintableSalesDoc | null>(null);
  const [quotePreviewMeta, setQuotePreviewMeta] = useState<{
    posSaleId?: string | null;
    salesDocumentId?: string | null;
  } | null>(null);
  const [thermalPaperPreview, setThermalPaperPreview] = useState<'80mm' | '58mm'>('80mm');
  const [showWirelessPrinterModal, setShowWirelessPrinterModal] = useState(false);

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

  // Per-tender amount boxes underneath payment tabs
  const [tenderAmounts, setTenderAmounts] = useState<Record<TenderMethod, string>>({
    CASH: '',
    ECOCASH: '',
    ZIPIT: '',
    INNBUCKS: '',
    ONEMONEY: '',
    CARD: '',
    BANK_TRANSFER: '',
    CREDIT_ACCOUNT: '',
  });
  const [openingFloat, setOpeningFloat] = useState('250');
  const [shiftBranchId, setShiftBranchId] = useState('');
  const [shiftWarehouseId, setShiftWarehouseId] = useState('');
  const [posCurrency, setPosCurrency] = useState('USD');
  const [countedCash, setCountedCash] = useState('');
  const [showCloseShift, setShowCloseShift] = useState(false);
  const [showPaidOut, setShowPaidOut] = useState(false);
  const [paidOutForm, setPaidOutForm] = useState({ amountBase: '', reason: '', kind: 'PAID_OUT' as 'PAID_OUT' | 'CASH_DROP' });
  const [lastReceipt, setLastReceipt] = useState<PosSaleRow | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [offlineQueue, setOfflineQueue] = useState<OfflinePosQueuedTx[]>([]);
  const [syncingOffline, setSyncingOffline] = useState(false);

  const loadPos = useCallback(async () => {
    try {
      const [posRes, prodRes, custRes] = await Promise.all([
        fetch('/api/pos', { cache: 'no-store' }),
        fetch('/api/inventory/products', { cache: 'no-store' }),
        fetch('/api/sales/customers', { cache: 'no-store' }),
      ]);
      if (posRes.ok) {
        const d = await posRes.json();
        setShifts(d.shifts ?? []);
        setSales(d.sales ?? []);
        setOpenQuotes(d.openQuotes ?? []);
        setPosDocuments(d.posDocuments ?? []);
        if (d.nextNumbers) setNextNumbers(d.nextNumbers);
        if (d.salesmanSettings) {
          setSalesmanSettings(d.salesmanSettings);
          const firstDefaultName = d.salesmanSettings['SALES1']?.name;
          if (firstDefaultName) {
            setSalesmanName((prev) => prev || firstDefaultName);
          }
        }
        try {
          localStorage.setItem('sb263_pos_shifts', JSON.stringify(d.shifts ?? []));
        } catch {}
      }
      if (prodRes.ok) {
        const p = await prodRes.json();
        const activeProds = (p.products ?? []).filter((x: { isActive: boolean }) => x.isActive);
        setProducts(activeProds);
        try {
          localStorage.setItem('sb263_pos_products', JSON.stringify(activeProds));
        } catch {}
      }
      if (custRes.ok) {
        const c = await custRes.json();
        setCustomers(c.customers ?? []);
        try {
          localStorage.setItem('sb263_pos_customers', JSON.stringify(c.customers ?? []));
        } catch {}
      }
    } catch {
      // Load cached catalog from IndexedDB / localStorage for offline POS continuity
      const cid = session?.company.id || localStorage.getItem('sb263_last_company_id') || '';
      const snap = cid ? await getOfflineSnapshotData(cid).catch(() => null) : null;
      if (snap) {
        if (Array.isArray(snap.products)) setProducts(snap.products as PosProduct[]);
        if (Array.isArray(snap.customers)) setCustomers(snap.customers as PosCustomer[]);
        if (Array.isArray(snap.posShifts)) setShifts(snap.posShifts as PosShift[]);
        if (Array.isArray(snap.posSales)) setSales(snap.posSales as PosSaleRow[]);
        if (Array.isArray(snap.salesDocuments)) setPosDocuments(snap.salesDocuments as OpenQuoteRow[]);
      }
      try {
        const cachedP = localStorage.getItem('sb263_pos_products');
        const cachedC = localStorage.getItem('sb263_pos_customers');
        const cachedS = localStorage.getItem('sb263_pos_shifts');
        if (!snap && cachedP) setProducts(JSON.parse(cachedP));
        if (!snap && cachedC) setCustomers(JSON.parse(cachedC));
        if (!snap && cachedS) setShifts(JSON.parse(cachedS));
      } catch {}
    }
  }, [session?.company.id]);

  const syncOfflineTransactions = useCallback(async () => {
    const raw = localStorage.getItem('sb263_pos_offline_queue');
    const queue: OfflinePosQueuedTx[] = raw ? JSON.parse(raw) : [];
    if (queue.length === 0) return;
    setSyncingOffline(true);
    try {
      const res = await fetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SYNC_OFFLINE',
          transactions: queue.map((q) => q.payload),
        }),
      });
      if (!res.ok) return;
      const data = await res.json();
      const results = (data.results ?? []) as { clientTxId: string | null; ok: boolean; receiptNumber?: string; error?: string }[];
      const failedIds = new Set(results.filter((r) => !r.ok).map((r) => r.clientTxId));
      const remaining = queue.filter((q) => failedIds.has(q.clientTxId));
      localStorage.setItem('sb263_pos_offline_queue', JSON.stringify(remaining));
      setOfflineQueue(remaining);
      const syncedCount = results.filter((r) => r.ok).length;
      if (syncedCount > 0) {
        notify(`Synced ${syncedCount} offline POS sale(s) to accounting & stock ledger.`);
        await loadPos();
      }
      if (remaining.length > 0) {
        notify(`${remaining.length} offline sale(s) had sync conflicts and need review.`, 'error');
      }
    } finally {
      setSyncingOffline(false);
    }
  }, [loadPos, notify]);

  useEffect(() => {
    let active = true;
    const onOnline = () => {
      setIsOnline(true);
      void syncOfflineTransactions();
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    Promise.resolve().then(() => {
      if (!active) return;
      if (typeof window !== 'undefined') {
        setIsOnline(navigator.onLine);
        try {
          const sp = new URLSearchParams(window.location.search);
          const requestedMod = sp.get('module');
          if (requestedMod === 'pos') {
            setPosLayout('TILL');
            saveLastSalesModulePreference('POS_TILL', session?.user.id, session?.company.id);
          } else if (requestedMod === 'quick') {
            setPosLayout('QUICK');
            saveLastSalesModulePreference('QUICK_SALE', session?.user.id, session?.company.id);
          } else if (session?.user.id) {
            const remembered = readLastSalesModulePreference(session.user.id, session.company.id);
            if (remembered === 'POS_TILL') {
              setPosLayout('TILL');
            }
          }
        } catch {}
        try {
          const raw = localStorage.getItem('sb263_pos_offline_queue');
          if (raw) setOfflineQueue(JSON.parse(raw));
        } catch {}
      }
      void loadPos();
    });
    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [loadPos, syncOfflineTransactions, session?.user.id, session?.company.id]);

  const canConfigureRestrictions = Boolean(
    session?.permissions.canManageSettings ||
      session?.permissions.canManageUsers ||
      session?.role === 'SALES_MANAGER' ||
      session?.role === 'BUSINESS_OWNER' ||
      session?.role === 'SYSTEM_ADMIN'
  );

  const canOverridePriceOrDiscount = Boolean(
    session?.isPlatformAdmin ||
      session?.role === 'SYSTEM_ADMIN' ||
      session?.role === 'BUSINESS_OWNER'
  );

  useEffect(() => {
    if (!session) return;
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      if (!shiftBranchId && session.branches[0]) setShiftBranchId(session.branches[0].id);
      if (!shiftWarehouseId && session.warehouses[0]) setShiftWarehouseId(session.warehouses[0].id);
      setPosCurrency((prev) => prev || session.company.baseCurrencyCode || 'USD');

      const userCode = session.user.salesCode?.toUpperCase();
      const matchedSlot = userCode && /^SALES([1-9]|1[0-9]|20)$/.test(userCode) ? userCode : null;
      if (!canConfigureRestrictions) {
        setSalesmanCode(matchedSlot ?? 'SALES1');
        setSalesmanName(session.user.name);
      } else {
        if (matchedSlot) setSalesmanCode(matchedSlot);
        setSalesmanName((prev) => prev || session.user.name);
      }
    });
    return () => {
      active = false;
    };
  }, [session, shiftBranchId, shiftWarehouseId, canConfigureRestrictions]);

  const openShift = shifts.find((s) => s.status === 'OPEN') ?? null;
  const selectedCustomer = customers.find((c) => c.id === customerId) ?? null;

  const activeRestrictedIds = useMemo(() => {
    return new Set(salesmanSettings[salesmanCode]?.restrictedProductIds ?? []);
  }, [salesmanSettings, salesmanCode]);

  const handleSalesmanChange = (nextCode: string) => {
    setSalesmanCode(nextCode);
    const savedName = salesmanSettings[nextCode]?.name;
    if (savedName) setSalesmanName(savedName);
    const nextRestricted = new Set(salesmanSettings[nextCode]?.restrictedProductIds ?? []);
    if (nextRestricted.size > 0) {
      setCart((prev) => {
        const filtered = prev.filter((item) => !nextRestricted.has(item.productId));
        if (filtered.length < prev.length) {
          notify(`Removed restricted item(s) not permitted for ${nextCode.replace('SALES', 'Sales ')}.`, 'error');
        }
        return filtered;
      });
    }
  };

  const activeCurrencyRate =
    session?.currencies.find((c) => c.code === posCurrency)?.unitsPerBase ?? 1;

  const getProductPriceForCustomer = useCallback(
    (prod: PosProduct, cust: PosCustomer | null) => {
      const basePrice =
        cust?.priceLevel === 'WHOLESALE' && (prod.wholesalePrice ?? 0) > 0
          ? Number(prod.wholesalePrice)
          : prod.sellingPrice;
      return Number((basePrice * activeCurrencyRate).toFixed(2));
    },
    [activeCurrencyRate]
  );

  const selectCustomer = (nextId: string) => {
    setCustomerId(nextId);
    const c = customers.find((x) => x.id === nextId) ?? null;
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
    setCart((prev) =>
      prev.map((item) => {
        const p = products.find((x) => x.id === item.productId);
        return p ? { ...item, price: getProductPriceForCustomer(p, c) } : item;
      })
    );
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
      const custPayload = {
        code,
        name: custDetails.name.trim(),
        phone: custDetails.phone || null,
        billingAddress: custDetails.address || null,
        physicalAddress: custDetails.address || null,
        vatNumber: custDetails.vatNumber || null,
        taxNumber: custDetails.taxNumber || null,
        currencyCode: posCurrency || session?.company.baseCurrencyCode || 'USD',
        creditLimit: 2000,
        paymentTermsDays: 30,
      };
      const outcome = await offlineSubmit<{ customer: PosCustomer }>({
        companyId: session?.company.id ?? '',
        entityType: 'CUSTOMER',
        summary: `New POS Customer ${code} (${custPayload.name})`,
        provisionalNumber: code,
        payload: custPayload,
        onlineEndpoint: '/api/sales/customers',
      });
      if (outcome.mode === 'OFFLINE_QUEUED') {
        const offlineCust: PosCustomer = {
          id: outcome.queueItem.localTempId || outcome.queueItem.clientTxId,
          code,
          name: custPayload.name,
          phone: custPayload.phone,
          physicalAddress: custPayload.physicalAddress,
          billingAddress: custPayload.billingAddress,
          vatNumber: custPayload.vatNumber,
          taxNumber: custPayload.taxNumber,
        };
        setCustomers((prev) => [offlineCust, ...prev]);
        setCustomerId(offlineCust.id);
        setCustDetails((p) => ({ ...p, accountCode: code }));
        setShowCustomerDropdown(false);
        notify(`Offline: Customer ${code} saved locally & queued for sync.`, 'info');
        return;
      }
      notify(`Customer ${outcome.data.customer.code} added and selected.`);
      await loadPos();
      setCustomerId(outcome.data.customer.id);
      setCustDetails((p) => ({ ...p, accountCode: outcome.data.customer.code }));
      setShowCustomerDropdown(false);
    } finally {
      setSavingCustomer(false);
    }
  };

  const addToCart = useCallback(
    (prod: PosProduct) => {
      if (activeRestrictedIds.has(prod.id)) {
        notify(
          `Access Denied: ${prod.code} (${prod.name}) is restricted for ${salesmanCode.replace('SALES', 'Sales ')}.`,
          'error'
        );
        return;
      }
      markGuideSeen('pos-add-item');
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
            price: getProductPriceForCustomer(prod, selectedCustomer),
            discountPct: 0,
            taxRate: includeVat ? (prod.taxCode?.rate || 15) : 0,
          },
        ];
      });
    },
    [activeRestrictedIds, salesmanCode, notify, getProductPriceForCustomer, selectedCustomer, includeVat]
  );

  const toggleIncludeVat = useCallback((enabled: boolean) => {
    setIncludeVat(enabled);
    setCart((prev) => prev.map((c) => ({ ...c, taxRate: enabled ? 15 : 0 })));
  }, []);

  // Only reveal search matches while typing a search query (never expose open product list)
  const searchMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter(
        (p) =>
          p.code.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          (p.barcode ?? '').toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [products, query]);

  const handleBarcodeEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = query.trim().toLowerCase();
    if (!q) return;
    const exactMatch =
      products.find((p) => p.barcode?.toLowerCase() === q || p.code.toLowerCase() === q) ??
      (searchMatches.length === 1 ? searchMatches[0] : undefined);
    if (exactMatch) {
      addToCart(exactMatch);
      setQuery('');
    } else if (searchMatches.length === 0) {
      notify(`No item found matching "${query.trim()}".`, 'error');
    }
  };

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

  const enteredPayments = useMemo(() => {
    return (Object.entries(tenderAmounts) as [TenderMethod, string][])
      .map(([method, val]) => ({ method, amount: Number(val) || 0 }))
      .filter((x) => x.amount > 0);
  }, [tenderAmounts]);

  const totalTenderedEntered = useMemo(
    () => enteredPayments.reduce((s, p) => s + p.amount, 0),
    [enteredPayments]
  );

  const displayTendered = totalTenderedEntered;
  const changeDue = Math.max(0, totalTenderedEntered - cartTotals.total);

  const clearTenders = useCallback(() => {
    setCardSwipeRef('');
    setTenderAmounts({
      CASH: '',
      ECOCASH: '',
      ZIPIT: '',
      INNBUCKS: '',
      ONEMONEY: '',
      CARD: '',
      BANK_TRANSFER: '',
      CREDIT_ACCOUNT: '',
    });
  }, []);

  const posSaleToPrintableDoc = useCallback(
    (sale: PosSaleRow): PrintableSalesDoc => {
      const docTypeMapped = sale.saleType === 'REFUND' ? 'CREDIT_NOTE' : 'TAX_INVOICE';
      const isCredit = sale.payments.some((p) => p.paymentMethod === 'CREDIT_ACCOUNT');
      const termsResolved =
        sale.termsSnapshot ||
        session?.company.termsText ||
        session?.company.invoiceTemplateJson?.footerNote ||
        '';
      return {
        docNumber: sale.receiptNumber,
        docType: docTypeMapped,
        docDate: sale.saleDate,
        currencyCode: sale.currencyCode,
        pricingMode: 'INCLUSIVE',
        subtotalForeign: sale.subtotalForeign,
        taxForeign: sale.taxForeign,
        totalForeign: sale.totalForeign,
        amountPaidForeign: isCredit ? 0 : sale.totalForeign,
        balanceForeign: isCredit ? sale.totalForeign : 0,
        tenderedForeign: sale.tenderedForeign,
        changeForeign: sale.changeForeign,
        terms: termsResolved,
        notes: sale.notes,
        reference: sale.payments.map((p) => p.paymentMethod).join(' + ') || 'POS',
        salesCode: sale.salesmanCode ?? null,
        preparedBy: sale.salesmanName ?? session?.user.name ?? null,
        payments: sale.payments,
        customerSnapshotJson: sale.salesmanName
          ? {
              salesRep: `${sale.salesmanCode ?? ''} ${sale.salesmanName}`.trim(),
            }
          : null,
        customer: sale.customer ?? {
          code: 'CASHUS',
          name: 'Walk-In POS Customer',
        },
        lines: sale.lines.map((l) => {
          const rate = l.taxRate ?? 0;
          const excl =
            rate > 0
              ? Number((l.lineTotalForeign / (1 + rate / 100)).toFixed(2))
              : l.lineTotalForeign;
          return {
            itemCode: l.itemCode,
            description: l.description,
            unit: 'Each',
            qty: l.qty,
            unitPriceForeign: l.unitPriceForeign,
            discountPct: l.discountPct ?? 0,
            taxRate: rate,
            lineSubtotalForeign: excl,
            lineTaxForeign: Number((l.lineTotalForeign - excl).toFixed(2)),
            lineTotalForeign: l.lineTotalForeign,
          };
        }),
      };
    },
    [session]
  );

  const logDocumentGeneration = useCallback(
    async (params: {
      posSaleId?: string | null;
      salesDocumentId?: string | null;
      docData?: PrintableSalesDoc;
      format: 'THERMAL_80MM' | 'THERMAL_58MM' | 'A4_PRINT' | 'A4_PDF' | 'PREVIEW';
      isReprint?: boolean;
    }) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (!params.posSaleId && !params.salesDocumentId && !params.docData) return;
      try {
        await fetch('/api/documents/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            posSaleId: params.posSaleId ?? null,
            salesDocumentId: params.salesDocumentId ?? null,
            docData: !params.posSaleId && !params.salesDocumentId ? params.docData : undefined,
            format: params.format,
            isReprint: params.isReprint ?? false,
          }),
        });
      } catch {
        // Non-blocking audit log when offline
      }
    },
    []
  );

  const printThermalReceipt = useCallback(
    (sale: PosSaleRow, paperOverride?: '80mm' | '58mm', isReprint = false) => {
      const tpl = session?.company.invoiceTemplateJson;
      const defaultPosProfile = tpl?.printers?.find((p) => p.role === 'POS' && p.isDefaultPos);
      const posPaper: '80mm' | '58mm' =
        paperOverride ?? (tpl?.posPaperSize === '58mm' ? '58mm' : '80mm');
      const resolvedTerms =
        sale.termsSnapshot ||
        session?.company.termsText ||
        tpl?.footerNote ||
        '';
      const termsHtmlBlock = resolvedTerms
        ? `<div style="border-top:1px dashed #000;margin-top:6px;padding-top:5px;font-size:10px;"><div style="font-weight:bold;margin-bottom:2px;">Terms &amp; Conditions</div>${resolvedTerms
            .split(/\r?\n/)
            .filter(Boolean)
            .map((t) => `<div>${t}</div>`)
            .join('')}</div>`
        : '';

      if (sale.id && !sale.id.startsWith('offline_')) {
        void logDocumentGeneration({
          posSaleId: sale.id,
          format: posPaper === '58mm' ? 'THERMAL_58MM' : 'THERMAL_80MM',
          isReprint,
        });
      }

      if (defaultPosProfile?.connection === 'BLUETOOTH') {
        const compTitle = session?.company
          ? resolveDocumentBrandTitle(session.company)
          : '263 POS';
        void sendEscPosOverBluetooth([
          compTitle,
          `${sale.saleType === 'REFUND' ? 'CREDIT NOTE / RETURN' : 'TAX INVOICE RECEIPT'}`,
          `No: ${sale.receiptNumber}  ${new Date(sale.saleDate).toLocaleString()}`,
          `Customer: ${sale.customer?.name ?? 'CASH / Walk-In'}`,
          '--------------------------------',
          ...sale.lines.map(
            (l) => `${l.qty}x ${l.description}  ${formatMoney(l.lineTotalForeign, sale.currencyCode)}`
          ),
          '--------------------------------',
          `TOTAL: ${formatMoney(sale.totalForeign, sale.currencyCode)}`,
          ...sale.payments.map(
            (p) => `${p.paymentMethod}: ${formatMoney(p.amountForeign, sale.currencyCode)}`
          ),
          `Tendered: ${formatMoney(sale.tenderedForeign, sale.currencyCode)} | Change: ${formatMoney(sale.changeForeign, sale.currencyCode)}`,
          ...(resolvedTerms ? ['--------------------------------', resolvedTerms] : []),
          'Powered by 263 Smart Books',
          '263smartbooks.co.zw | 0717761048',
        ]);
      }

      const win = window.open('', '_blank', 'width=390,height=680');
      if (!win) return;
      const compName = session?.company
        ? resolveDocumentBrandTitle(session.company)
        : '263 POS';
      const posPrinter = tpl?.posPrinterName;
      const marginMm = Math.max(2, Math.min(12, Number(tpl?.printMarginMm ?? 4)));
      const fontPx =
        posPaper === '58mm'
          ? '10px'
          : tpl?.receiptFontScale === 'COMPACT'
            ? '10px'
            : tpl?.receiptFontScale === 'LARGE'
              ? '14px'
              : '12px';
      const showLogo = tpl?.showLogoOnReceipt !== false && Boolean(session?.company.logoUrl);
      const showTax = tpl?.showTaxBreakdown !== false;
      const widthMm = posPaper === '58mm' ? '52mm' : '72mm';
      const pageCss = posPaper === '58mm' ? '58mm auto' : '80mm auto';
      const linesHtml = sale.lines
        .map(
          (l) =>
            `<div style="display:flex;justify-content:space-between;margin:3px 0;"><span>${l.qty}x ${l.description}</span><span>${formatMoney(l.lineTotalForeign, sale.currencyCode)}</span></div>`
        )
        .join('');
      const paysHtml = sale.payments
        .map(
          (p) =>
            `<div style="display:flex;justify-content:space-between;"><span>${p.paymentMethod}</span><span>${formatMoney(p.amountForeign, sale.currencyCode)}</span></div>`
        )
        .join('');
      win.document.write(`
        <html><head><title>Receipt ${sale.receiptNumber}${posPrinter ? ` — ${posPrinter}` : ''}</title>
        <style>@page{margin:${marginMm}mm;size:${pageCss};}body{font-family:monospace;font-size:${fontPx};width:${widthMm};margin:0 auto;color:#000;}</style>
        </head><body>
          <div style="text-align:center;border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:6px;">
            ${showLogo && session?.company.logoUrl ? `<img src="${session.company.logoUrl}" alt="logo" style="max-height:36px;margin:0 auto 4px auto;display:block;object-fit:contain;" />` : ''}
            <strong style="font-size:14px;">${compName}</strong><br/>
            ${session?.company.address1 ?? ''} ${session?.company.city ?? ''}<br/>
            ${session?.company.phone ?? ''}${showTax ? ` | TIN:${session?.company.taxNumber ?? '-'}` : ''}<br/>
            <strong>${sale.saleType === 'REFUND' ? 'CREDIT NOTE / RETURN' : 'TAX INVOICE RECEIPT'}</strong><br/>
            No: ${sale.receiptNumber} | ${new Date(sale.saleDate).toLocaleString()}
            ${posPrinter ? `<div style="font-size:9px;color:#555;margin-top:2px;">Printer: ${posPrinter} (${posPaper})</div>` : ''}
          </div>
          <div>Customer: ${sale.customer?.name ?? 'CASH / Walk-In'}</div>
          ${sale.salesmanCode ? `<div>Cashier / Rep: ${sale.salesmanCode} ${sale.salesmanName ?? ''}</div>` : ''}
          <div style="border-top:1px dashed #000;border-bottom:1px dashed #000;padding:6px 0;margin:6px 0;">${linesHtml}</div>
          ${showTax && sale.taxForeign > 0 ? `<div style="display:flex;justify-content:space-between;font-size:11px;"><span>Subtotal Excl VAT</span><span>${formatMoney(sale.subtotalForeign, sale.currencyCode)}</span></div><div style="display:flex;justify-content:space-between;font-size:11px;"><span>VAT</span><span>${formatMoney(sale.taxForeign, sale.currencyCode)}</span></div>` : ''}
          <div style="display:flex;justify-content:space-between;font-weight:bold;font-size:14px;margin-top:2px;"><span>TOTAL</span><span>${formatMoney(sale.totalForeign, sale.currencyCode)}</span></div>
          <div style="font-size:11px;margin-top:4px;">${paysHtml}</div>
          <div style="display:flex;justify-content:space-between;margin-top:4px;"><span>Tendered:</span><span>${formatMoney(sale.tenderedForeign, sale.currencyCode)}</span></div>
          <div style="display:flex;justify-content:space-between;"><span>Change:</span><span>${formatMoney(sale.changeForeign, sale.currencyCode)}</span></div>
          ${termsHtmlBlock}
          <div style="text-align:center;border-top:1px dashed #000;margin-top:8px;padding-top:6px;font-size:10px;">
            <strong style="color:#1e40af;">Powered by 263 Smart Books</strong><br/>
            263smartbooks.co.zw | 0717761048
          </div>
        </body></html>
      `);
      win.document.close();
      win.focus();
      win.print();
    },
    [session, logDocumentGeneration]
  );

  const openPosA4Preview = useCallback(
    (
      printableDoc: PrintableSalesDoc,
      meta?: { posSaleId?: string | null; salesDocumentId?: string | null },
      opts?: { autoPrint?: boolean; isReprint?: boolean }
    ) => {
      setQuotePreview(printableDoc);
      setQuotePreviewMeta(meta ?? null);
      setPosEmailTo(printableDoc.customer?.email || '');
      if (meta?.posSaleId || meta?.salesDocumentId) {
        void logDocumentGeneration({
          posSaleId: meta.posSaleId,
          salesDocumentId: meta.salesDocumentId,
          format: opts?.autoPrint ? 'A4_PRINT' : 'PREVIEW',
          isReprint: opts?.isReprint,
        });
      }
      if (opts?.autoPrint) {
        setTimeout(() => window.print(), 250);
      }
    },
    [logDocumentGeneration]
  );

  const downloadPosA4Pdf = useCallback(
    async (
      printableDoc: PrintableSalesDoc,
      meta?: { posSaleId?: string | null; salesDocumentId?: string | null },
      isReprint = false
    ) => {
      if (!session) return;
      if (
        typeof navigator !== 'undefined' &&
        navigator.onLine &&
        (meta?.posSaleId || meta?.salesDocumentId)
      ) {
        try {
          const qs = new URLSearchParams({
            format: 'A4_PDF',
            download: '1',
            isReprint: isReprint ? '1' : '0',
          });
          if (meta.posSaleId) qs.set('posSaleId', meta.posSaleId);
          if (meta.salesDocumentId) qs.set('salesDocumentId', meta.salesDocumentId);
          const res = await fetch(`/api/documents/generate?${qs.toString()}`);
          if (res.ok) {
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${printableDoc.docNumber}.pdf`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            notify(`Downloaded A4 PDF ${printableDoc.docNumber}.pdf`);
            return;
          }
        } catch {
          // Fallback to client-side jsPDF if server request interrupted
        }
      }
      await generateSalesDocumentPdf(printableDoc, session.company);
      notify(`Saved A4 PDF ${printableDoc.docNumber}.pdf`);
    },
    [session, notify]
  );

  const handleCompletedSaleOutput = useCallback(
    (sale: PosSaleRow) => {
      const preferred = session?.company.invoiceTemplateJson?.posPaperSize ?? '80mm';
      if (preferred === 'A4') {
        openPosA4Preview(posSaleToPrintableDoc(sale), { posSaleId: sale.id }, { autoPrint: true });
      } else {
        printThermalReceipt(sale, preferred === '58mm' ? '58mm' : '80mm');
      }
    },
    [session, openPosA4Preview, posSaleToPrintableDoc, printThermalReceipt]
  );

  const emailPosSale = useCallback(
    async (
      printableDoc: PrintableSalesDoc,
      emailFormat: 'A4_PDF' | 'THERMAL_RECEIPT' = 'A4_PDF',
      meta?: { posSaleId?: string | null; salesDocumentId?: string | null },
      explicitRecipient?: string
    ) => {
      if (!session) return;
      const candidate = (explicitRecipient ?? posEmailTo).trim() ||
        printableDoc.customer?.email ||
        window.prompt(`Enter customer email to send ${printableDoc.docNumber}:`) ||
        '';
      if (!candidate.trim()) {
        notify('Enter a valid customer email address.', 'error');
        return;
      }
      setSendingDocEmail(true);
      try {
        const pdfDataUri =
          emailFormat === 'A4_PDF' && !meta?.posSaleId && !meta?.salesDocumentId
            ? await generateSalesDocumentPdf(printableDoc, session.company, { returnDataUri: true })
            : undefined;
        const res = await fetch('/api/documents/email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            toEmail: candidate.trim(),
            entityId: meta?.salesDocumentId ?? null,
            posSaleId: meta?.posSaleId ?? null,
            docNumber: printableDoc.docNumber,
            docType: printableDoc.docType,
            emailFormat,
            totalFormatted: formatMoney(printableDoc.totalForeign, printableDoc.currencyCode),
            customerName: printableDoc.customer?.name || 'Customer',
            pdfBase64: pdfDataUri ?? null,
          }),
        });
        const d = await res.json();
        if (!res.ok) {
          notify(d.error ?? 'Failed to email document', 'error');
        } else if (d.delivered) {
          notify(`Document ${printableDoc.docNumber} emailed to ${candidate.trim()}.`);
        } else if (d.mailtoFallback) {
          window.open(d.mailtoFallback, '_blank');
          notify('Opened your mail client to finish sending this document.', 'info');
        } else {
          notify(`Email logged for ${candidate.trim()} (server mail key not active).`, 'info');
        }
      } finally {
        setSendingDocEmail(false);
      }
    },
    [session, posEmailTo, notify]
  );

  const savePosQuotation = useCallback(async () => {
    if (cart.length === 0) {
      notify('Search or scan at least one item to create a POS quotation.', 'error');
      return;
    }
    const targetCustomerId = customerId || customers[0]?.id;
    const branchId = session?.branches[0]?.id;
    const warehouseId = session?.warehouses[0]?.id;
    if (!targetCustomerId || !branchId || !warehouseId) {
      notify('Select or create a customer account first.', 'error');
      return;
    }
    const repLabel = salesmanName.trim()
      ? `${salesmanCode.replace('SALES', 'Sales ')} (${salesmanName.trim()})`
      : salesmanCode.replace('SALES', 'Sales ');

    const quotePayload = {
      docType: 'QUOTATION',
      docDate: new Date().toISOString().slice(0, 10),
      dueDate: custDetails.validThrough || null,
      expiryDate: custDetails.validThrough || null,
      branchId,
      warehouseId,
      customerId: targetCustomerId,
      salesCode: salesmanCode,
      reference: orderNumber || 'POS Quotation',
      reason: custDetails.reason || null,
      currencyCode: posCurrency || session?.company.baseCurrencyCode || 'USD',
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
        salesRep: repLabel,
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
    };

    let sharedQuoteNum: string | undefined;
    if (!navigator.onLine && session?.company.id) {
      try {
        sharedQuoteNum = await allocateSharedOfflineDocNumber({
          companyId: session.company.id,
          companyName: session.company.name,
          docType: 'QUOTATION',
        });
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Offline quotation number block exhausted.',
          'error'
        );
        return;
      }
    }

    const outcome = await offlineSubmit<{ document: Parameters<typeof A4DocumentPrintout>[0]['doc'] }>({
      companyId: session?.company.id ?? '',
      entityType: 'SALES_DOC',
      action: editingDocId ? 'UPDATE_DRAFT' : 'CREATE',
      summary: `${editingDocId ? 'Updated' : 'POS'} Quotation by ${repLabel} (${quotePayload.currencyCode})`,
      provisionalNumber: sharedQuoteNum,
      payload: editingDocId ? { ...quotePayload, id: editingDocId, action: 'UPDATE_DRAFT' } : quotePayload,
      onlineEndpoint: '/api/sales/documents',
      onlineMethod: editingDocId ? 'PATCH' : 'POST',
    });
    if (outcome.mode === 'OFFLINE_QUEUED') {
      notify(
        `Offline: Quotation ${outcome.queueItem.provisionalNumber} saved locally & queued for sync.`,
        'info'
      );
      setCart([]);
      setOrderNumber('');
      setRecalledQuoteId(null);
      setEditingDocId(null);
      setEditingDocNumber(null);
      return;
    }
    notify(`Quotation ${outcome.data.document.docNumber} ${editingDocId ? 'updated' : 'saved'} by ${repLabel}.`);
    setQuotePreview(outcome.data.document);
    setQuickPayOpen(false);
    setCart([]);
    setOrderNumber('');
    setRecalledQuoteId(null);
    setEditingDocId(null);
    setEditingDocNumber(null);
    await loadPos();
  }, [cart, customerId, customers, session, salesmanCode, salesmanName, posCurrency, orderNumber, overallDiscountPct, custDetails, selectedCustomer, editingDocId, notify, loadPos]);

  const submitSplitSale = useCallback(async () => {
    if (!openShift) {
      notify('Open a cashier shift first.', 'error');
      return;
    }
    if (cart.length === 0) {
      notify('Add at least one item first.', 'error');
      return;
    }
    if (enteredPayments.length === 0) {
      notify('Enter an amount under one or more payment tabs first.', 'error');
      return;
    }
    const total = Number(cartTotals.total.toFixed(2));
    if (total <= 0) {
      notify('Enter a unit price above 0 (or click Save as Quotation).', 'error');
      return;
    }
    if (totalTenderedEntered + 0.01 < total) {
      notify(
        `Entered amount (${formatMoney(totalTenderedEntered, session?.company.baseCurrencyCode ?? 'USD')}) is less than Total Due (${formatMoney(total, session?.company.baseCurrencyCode ?? 'USD')}).`,
        'error'
      );
      return;
    }
    const usesCredit = enteredPayments.some((p) => p.method === 'CREDIT_ACCOUNT');
    if (usesCredit && !customerId) {
      notify('Select a customer account for On Account tenders.', 'error');
      setShowCustomerDropdown(true);
      return;
    }
    const usesCard = enteredPayments.some((p) => p.method === 'CARD');
    if (usesCard && !cardSwipeRef.trim()) {
      notify('Card / Swipe requires an EcoCash or Swipe receipt number before completing Tax Invoice.', 'error');
      return;
    }
    const clientTxId = `pos_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const salePayload = {
      action: 'SALE',
      clientTxId,
      shiftId: openShift.id,
      customerId: customerId || null,
      sourceDocumentId: recalledQuoteId || null,
      salesmanCode,
      salesmanName: salesmanName.trim() || null,
      currencyCode: posCurrency || session?.company.baseCurrencyCode || 'USD',
      pricingMode: 'INCLUSIVE' as const,
      overallDiscountPct: canOverridePriceOrDiscount ? overallDiscountPct : 0,
      tenderedForeign: Number(totalTenderedEntered.toFixed(2)),
      notes: custDetails.name
        ? `${custDetails.name}${orderNumber ? ` • Ref: ${orderNumber}` : ''}`
        : orderNumber || null,
      lines: cart.map((c) => ({
        productId: c.productId,
        qty: c.qty,
        unitPriceForeign: c.price,
        discountPct: canOverridePriceOrDiscount ? c.discountPct : 0,
        taxRate: c.taxRate,
      })),
      payments: enteredPayments.map((p) => ({
        paymentMethod: p.method,
        amountForeign: Number(p.amount.toFixed(2)),
        reference: p.method === 'CARD' ? cardSwipeRef.trim() : orderNumber || undefined,
      })),
    };

    const queueOfflineSale = async () => {
      let seqNum = `OFFLINE-${clientTxId.slice(-6).toUpperCase()}`;
      if (session?.company.id) {
        try {
          seqNum = await allocateSharedOfflineDocNumber({
            companyId: session.company.id,
            companyName: session.company.name,
            docType: 'TAX_INVOICE',
          });
        } catch (err) {
          notify(
            err instanceof Error ? err.message : 'Offline Tax Invoice number block exhausted.',
            'error'
          );
          return;
        }
      }
      const queuedTx: OfflinePosQueuedTx = {
        clientTxId,
        queuedAt: new Date().toISOString(),
        receiptLabel: seqNum,
        totalForeign: total,
        currencyCode: salePayload.currencyCode,
        payload: salePayload,
      };
      if (session?.company.id) {
        void queueOfflineTransaction({
          companyId: session.company.id,
          entityType: 'POS_SALE',
          summary: `POS Split Sale ${salePayload.currencyCode} ${total.toFixed(2)}`,
          provisionalNumber: queuedTx.receiptLabel,
          payload: salePayload,
          clientTxId,
        });
      }
      const nextQueue = [...offlineQueue, queuedTx];
      setOfflineQueue(nextQueue);
      try {
        localStorage.setItem('sb263_pos_offline_queue', JSON.stringify(nextQueue));
      } catch {}
      notify(`Offline mode: queued ${queuedTx.receiptLabel} for auto-sync when connection returns.`, 'info');
      setCart([]);
      setRecalledQuoteId(null);
      clearTenders();
    };

    if (!navigator.onLine) {
      await queueOfflineSale();
      return;
    }

    try {
      const res = await fetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(salePayload),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error ?? 'Split payment failed', 'error');
        return;
      }
      notify(`Tax Invoice ${data.sale.receiptNumber} completed.`);
      setLastReceipt(data.sale);
      handleCompletedSaleOutput(data.sale);
      setCart([]);
      setRecalledQuoteId(null);
      clearTenders();
      await loadPos();
    } catch {
      await queueOfflineSale();
    }
  }, [openShift, cart, enteredPayments, totalTenderedEntered, cartTotals.total, customerId, recalledQuoteId, salesmanCode, salesmanName, posCurrency, session, overallDiscountPct, canOverridePriceOrDiscount, cardSwipeRef, custDetails.name, orderNumber, offlineQueue, notify, loadPos, handleCompletedSaleOutput, clearTenders]);

  const processTender = useCallback(
    async (method: TenderMethod) => {
      if (!openShift) {
        notify('Open a cashier shift first.', 'error');
        return;
      }
      if (cart.length === 0) {
        notify(
          mode === 'RETURNS'
            ? 'Search or scan returned items to process a refund or credit note.'
            : 'Search or scan at least one item to complete sale.',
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
    if (total <= 0) {
      notify('Enter a unit price above 0 (or click Save as Quotation).', 'error');
      return;
    }

      if (mode === 'RETURNS') {
        const res = await fetch('/api/pos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'DIRECT_RETURN',
            shiftId: openShift.id,
            customerId: customerId || null,
            salesmanCode,
            salesmanName: salesmanName.trim() || null,
            currencyCode: posCurrency || session?.company.baseCurrencyCode || 'USD',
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
        clearTenders();
        await loadPos();
        return;
      }

      // If cashier entered amounts across multiple tabs, submit split payment
      if (enteredPayments.length > 1) {
        await submitSplitSale();
        return;
      }

      const typedForThisTab = Number(tenderAmounts[method] || 0);
      const amountGiven = typedForThisTab > 0 ? typedForThisTab : total;

      if (amountGiven + 0.01 < total) {
        notify(
          `Amount given (${amountGiven.toFixed(2)}) is less than Total Due (${total.toFixed(2)}). Add another tender method or enter full amount.`,
          'error'
        );
        return;
      }

      if (method === 'CARD' && !cardSwipeRef.trim()) {
        const enteredRef = window.prompt('Enter EcoCash / Swipe receipt number for this Card payment:');
        if (!enteredRef || !enteredRef.trim()) {
          notify('Card / Swipe requires an EcoCash or Swipe receipt reference.', 'error');
          return;
        }
        setCardSwipeRef(enteredRef.trim());
        const clientTxId = `pos_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const cardPayload = {
          action: 'SALE',
          clientTxId,
          shiftId: openShift.id,
          customerId: customerId || null,
          sourceDocumentId: recalledQuoteId || null,
          salesmanCode,
          salesmanName: salesmanName.trim() || null,
          currencyCode: posCurrency || session?.company.baseCurrencyCode || 'USD',
          pricingMode: 'INCLUSIVE' as const,
          overallDiscountPct: canOverridePriceOrDiscount ? overallDiscountPct : 0,
          tenderedForeign: Number(amountGiven.toFixed(2)),
          notes: custDetails.name
            ? `${custDetails.name}${orderNumber ? ` • Ref: ${orderNumber}` : ''}`
            : orderNumber || null,
          lines: cart.map((c) => ({
            productId: c.productId,
            qty: c.qty,
            unitPriceForeign: c.price,
            discountPct: canOverridePriceOrDiscount ? c.discountPct : 0,
            taxRate: c.taxRate,
          })),
          payments: [{ paymentMethod: 'CARD', amountForeign: total, reference: enteredRef.trim() }],
        };
        try {
          const res = await fetch('/api/pos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(cardPayload),
          });
          const data = await res.json();
          if (!res.ok) {
            notify(data.error ?? 'Card checkout failed', 'error');
            return;
          }
          notify(`Tax Invoice ${data.sale.receiptNumber} completed (Card • Ref ${enteredRef.trim()}).`);
          setLastReceipt(data.sale);
          handleCompletedSaleOutput(data.sale);
          setCart([]);
          setRecalledQuoteId(null);
          clearTenders();
          await loadPos();
        } catch {
          notify('Card checkout queued — verify internet connection.', 'error');
        }
        return;
      }

      const clientTxId = `pos_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const salePayload = {
        action: 'SALE',
        clientTxId,
        shiftId: openShift.id,
        customerId: customerId || null,
        sourceDocumentId: recalledQuoteId || null,
        salesmanCode,
        salesmanName: salesmanName.trim() || null,
        currencyCode: posCurrency || session?.company.baseCurrencyCode || 'USD',
        pricingMode: 'INCLUSIVE' as const,
        overallDiscountPct: canOverridePriceOrDiscount ? overallDiscountPct : 0,
        tenderedForeign: Number(amountGiven.toFixed(2)),
        notes: custDetails.name
          ? `${custDetails.name}${orderNumber ? ` • Ref: ${orderNumber}` : ''}`
          : orderNumber || null,
        lines: cart.map((c) => ({
          productId: c.productId,
          qty: c.qty,
          unitPriceForeign: c.price,
          discountPct: canOverridePriceOrDiscount ? c.discountPct : 0,
          taxRate: c.taxRate,
        })),
        payments: [
          {
            paymentMethod: method,
            amountForeign: total,
            reference: method === 'CARD' ? cardSwipeRef.trim() : orderNumber || undefined,
          },
        ],
      };

      const queueSingleOffline = async () => {
        let seqNum = `OFFLINE-${clientTxId.slice(-6).toUpperCase()}`;
        if (session?.company.id) {
          try {
            seqNum = await allocateSharedOfflineDocNumber({
              companyId: session.company.id,
              companyName: session.company.name,
              docType: 'TAX_INVOICE',
            });
          } catch (err) {
            notify(
              err instanceof Error ? err.message : 'Offline Tax Invoice number block exhausted.',
              'error'
            );
            return;
          }
        }
        const queuedTx: OfflinePosQueuedTx = {
          clientTxId,
          queuedAt: new Date().toISOString(),
          receiptLabel: seqNum,
          totalForeign: total,
          currencyCode: salePayload.currencyCode,
          payload: salePayload,
        };
        if (session?.company.id) {
          void queueOfflineTransaction({
            companyId: session.company.id,
            entityType: 'POS_SALE',
            summary: `POS ${method} Sale ${salePayload.currencyCode} ${total.toFixed(2)}`,
            provisionalNumber: queuedTx.receiptLabel,
            payload: salePayload,
            clientTxId,
          });
        }
        const nextQueue = [...offlineQueue, queuedTx];
        setOfflineQueue(nextQueue);
        try {
          localStorage.setItem('sb263_pos_offline_queue', JSON.stringify(nextQueue));
        } catch {}
        notify(`Offline mode: queued ${queuedTx.receiptLabel} for auto-sync.`, 'info');
        setCart([]);
        setRecalledQuoteId(null);
        clearTenders();
      };

      if (!navigator.onLine) {
        await queueSingleOffline();
        return;
      }

      try {
        const res = await fetch('/api/pos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(salePayload),
        });
        const data = await res.json();
        if (!res.ok) {
          notify(data.error ?? 'Checkout failed', 'error');
          return;
        }
        notify(`Tax Invoice ${data.sale.receiptNumber} completed (${method}).`);
        setLastReceipt(data.sale);
        handleCompletedSaleOutput(data.sale);
        setCart([]);
        setRecalledQuoteId(null);
        clearTenders();
        await loadPos();
      } catch {
        await queueSingleOffline();
      }
    },
    [openShift, cart, mode, customerId, recalledQuoteId, cartTotals.total, enteredPayments.length, tenderAmounts, submitSplitSale, salesmanCode, salesmanName, posCurrency, session, overallDiscountPct, canOverridePriceOrDiscount, cardSwipeRef, custDetails, orderNumber, offlineQueue, notify, loadPos, handleCompletedSaleOutput, clearTenders]
  );

  const unifiedPosDocuments = useMemo<UnifiedPosDocItem[]>(() => {
    const mappedSalesDocs: UnifiedPosDocItem[] = posDocuments
      .filter((d) => ['QUOTATION', 'PROFORMA', 'SALES_ORDER', 'TAX_INVOICE', 'CREDIT_NOTE'].includes(d.docType))
      .map((d) => {
        const mappedType: UnifiedPosDocItem['docType'] =
          d.docType === 'CREDIT_NOTE'
            ? 'CREDIT_NOTE'
            : d.docType === 'TAX_INVOICE'
              ? 'TAX_INVOICE'
              : 'QUOTATION';
        const snap = d.customerSnapshotJson ?? null;
        return {
          key: `doc-${d.id}`,
          source: 'SALES_DOC',
          rawId: d.id,
          docNumber: d.docNumber,
          docType: mappedType,
          status: d.status ?? 'POSTED',
          docDate: d.docDate,
          accountCode: snap?.accountCode || d.customer?.code || 'CASHUS',
          accountName: snap?.name || d.customer?.name || 'Walk-In Customer',
          telephone: snap?.phone || d.customer?.phone || '',
          salesRep: snap?.salesRep || d.salesCode || '',
          currencyCode: d.currencyCode || 'USD',
          overallDiscountPct: Number(d.overallDiscountPct ?? 0),
          subtotalForeign: Number(d.subtotalForeign ?? d.totalForeign ?? 0),
          taxForeign: Number(d.taxForeign ?? 0),
          totalForeign: Number(d.totalForeign ?? 0),
          amountPaidForeign: Number(d.amountPaidForeign ?? 0),
          balanceForeign: Number(d.balanceForeign ?? 0),
          paymentSummary: d.reference || mappedType.replace('_', ' '),
          terms: d.terms ?? null,
          notes: d.notes ?? null,
          reference: d.reference ?? null,
          customerId: d.customerId,
          customer: d.customer,
          customerSnapshotJson: snap,
          rawSalesDoc: d,
          lines: (d.lines ?? []).map((l) => ({
            productId: l.productId ?? null,
            itemCode: l.itemCode,
            description: l.description,
            qty: Number(l.qty),
            qtyLeft: Number(l.qty),
            unitPriceForeign: Number(l.unitPriceForeign),
            discountPct: Number(l.discountPct ?? 0),
            taxRate: Number(l.taxRate ?? 0),
            lineSubtotalForeign: Number(l.lineSubtotalForeign ?? l.qty * l.unitPriceForeign),
            lineTaxForeign: Number(l.lineTaxForeign ?? 0),
            lineTotalForeign: Number(l.lineTotalForeign ?? l.qty * l.unitPriceForeign),
          })),
        };
      });

    const mappedPos: UnifiedPosDocItem[] = sales.map((s) => {
      const mappedType: UnifiedPosDocItem['docType'] =
        s.saleType === 'REFUND' ? 'CREDIT_NOTE' : 'TAX_INVOICE';
      return {
        key: `pos-${s.id}`,
        source: 'POS_SALE',
        rawId: s.id,
        docNumber: s.receiptNumber,
        docType: mappedType,
        status: s.status || 'POSTED',
        docDate: s.saleDate,
        accountCode: s.customer?.code || 'CASHUS',
        accountName: s.customer?.name || 'CASH',
        telephone: s.customer?.phone || '',
        salesRep: [s.salesmanCode, s.salesmanName].filter(Boolean).join(' '),
        currencyCode: s.currencyCode || 'USD',
        overallDiscountPct: 0,
        subtotalForeign: Number(s.subtotalForeign),
        taxForeign: Number(s.taxForeign),
        totalForeign: Number(s.totalForeign),
        amountPaidForeign: s.payments.some((p) => p.paymentMethod === 'CREDIT_ACCOUNT')
          ? 0
          : Number(s.totalForeign),
        balanceForeign: s.payments.some((p) => p.paymentMethod === 'CREDIT_ACCOUNT')
          ? Number(s.totalForeign)
          : 0,
        tenderedForeign: Number(s.tenderedForeign),
        changeForeign: Number(s.changeForeign),
        paymentSummary: s.payments.map((p) => p.paymentMethod).join(' + ') || 'CASH',
        terms: s.termsSnapshot ?? null,
        notes: s.notes ?? null,
        reference: s.payments.map((p) => p.paymentMethod).join(' + ') || 'POS',
        customerId: s.customer?.id ?? null,
        customer: s.customer,
        rawPosSale: s,
        lines: s.lines.map((l) => {
          const rate = l.taxRate ?? 0;
          const excl = rate > 0 ? Number((l.lineTotalForeign / (1 + rate / 100)).toFixed(2)) : l.lineTotalForeign;
          return {
            productId: l.productId ?? null,
            itemCode: l.itemCode,
            description: l.description,
            qty: Number(l.qty),
            qtyLeft: Number(l.qty),
            unitPriceForeign: Number(l.unitPriceForeign),
            discountPct: Number(l.discountPct ?? 0),
            taxRate: rate,
            lineSubtotalForeign: excl,
            lineTaxForeign: Number((l.lineTotalForeign - excl).toFixed(2)),
            lineTotalForeign: Number(l.lineTotalForeign),
          };
        }),
      };
    });

    return [...mappedSalesDocs, ...mappedPos].sort(
      (a, b) => new Date(b.docDate).getTime() - new Date(a.docDate).getTime()
    );
  }, [posDocuments, sales]);

  const toPrintableSalesDoc = (doc: UnifiedPosDocItem): PrintableSalesDoc => ({
    docNumber: doc.docNumber,
    docType: doc.docType,
    docDate: doc.docDate,
    currencyCode: doc.currencyCode,
    pricingMode: 'INCLUSIVE',
    subtotalForeign: doc.subtotalForeign,
    taxForeign: doc.taxForeign,
    totalForeign: doc.totalForeign,
    amountPaidForeign: doc.amountPaidForeign,
    balanceForeign: doc.balanceForeign,
    tenderedForeign: doc.tenderedForeign,
    changeForeign: doc.changeForeign,
    terms:
      doc.terms ||
      session?.company.termsText ||
      session?.company.invoiceTemplateJson?.footerNote ||
      '',
    notes: doc.notes,
    reference: doc.reference,
    salesCode: doc.salesRep || null,
    payments: doc.rawPosSale?.payments,
    customerSnapshotJson: doc.customerSnapshotJson ?? null,
    customer: doc.customer ?? { code: doc.accountCode, name: doc.accountName, phone: doc.telephone },
    lines: doc.lines.map((l) => ({
      itemCode: l.itemCode,
      description: l.description,
      unit: 'Each',
      qty: l.qty,
      unitPriceForeign: l.unitPriceForeign,
      discountPct: l.discountPct,
      taxRate: l.taxRate,
      lineSubtotalForeign: l.lineSubtotalForeign,
      lineTaxForeign: l.lineTaxForeign,
      lineTotalForeign: l.lineTotalForeign,
    })),
  });

  const handleOpenReprintModal = useCallback(
    (forceType?: 'ALL' | 'QUOTATION' | 'TAX_INVOICE' | 'CREDIT_NOTE') => {
      const defFilter: 'ALL' | 'QUOTATION' | 'TAX_INVOICE' | 'CREDIT_NOTE' =
        forceType ??
        (mode === 'QUOTATION' ? 'QUOTATION' : mode === 'RETURNS' ? 'CREDIT_NOTE' : 'TAX_INVOICE');
      setReprintFilter(defFilter);
      setReprintSearch('');
      setReprintTab(defFilter === 'QUOTATION' ? 'DOCUMENTS' : 'RECEIPTS');
      const firstMatch = unifiedPosDocuments.find(
        (d) => defFilter === 'ALL' || d.docType === defFilter
      );
      setSelectedReprintKey(firstMatch?.key ?? unifiedPosDocuments[0]?.key ?? '');
      setShowReprintModal(true);
      setShowActionsDropdown(false);
    },
    [mode, unifiedPosDocuments]
  );

  const handleOpenEditModal = useCallback(
    (forceType?: 'ALL' | 'QUOTATION' | 'TAX_INVOICE' | 'CREDIT_NOTE') => {
      const defFilter: 'ALL' | 'QUOTATION' | 'TAX_INVOICE' | 'CREDIT_NOTE' =
        forceType ??
        (mode === 'QUOTATION' ? 'QUOTATION' : mode === 'RETURNS' ? 'CREDIT_NOTE' : 'TAX_INVOICE');
      setEditFilter(defFilter);
      setEditSearch('');
      const firstMatch = unifiedPosDocuments.find(
        (d) => defFilter === 'ALL' || d.docType === defFilter
      );
      setSelectedEditKey(firstMatch?.key ?? unifiedPosDocuments[0]?.key ?? '');
      setShowEditModal(true);
      setShowActionsDropdown(false);
    },
    [mode, unifiedPosDocuments]
  );

  const loadDocumentIntoPosForEdit = (doc: UnifiedPosDocItem) => {
    const nextMode =
      doc.docType === 'QUOTATION' ? 'QUOTATION' : doc.docType === 'CREDIT_NOTE' ? 'RETURNS' : 'SALES';
    setMode(nextMode);
    setPosLayout('TILL');
    if (doc.customerId) {
      selectCustomer(doc.customerId);
    } else {
      setCustomerId('');
      setCustDetails((prev) => ({
        ...prev,
        accountCode: doc.accountCode,
        name: doc.accountName,
        phone: doc.telephone,
      }));
    }
    setPosCurrency(doc.currencyCode || session?.company.baseCurrencyCode || 'USD');
    setOrderNumber(doc.reference || doc.docNumber);
    setOverallDiscountPct(doc.overallDiscountPct || 0);
    setCart(
      doc.lines.map((l, idx) => ({
        productId: l.productId || products.find((p) => p.code === l.itemCode)?.id || `line-${idx}`,
        code: l.itemCode,
        name: l.description,
        qty: l.qty,
        price: l.unitPriceForeign,
        discountPct: l.discountPct,
        taxRate: l.taxRate,
      }))
    );

    const isEditableDraft =
      doc.source === 'SALES_DOC' && ['DRAFT', 'SENT', 'ACCEPTED'].includes(doc.status);
    if (isEditableDraft) {
      setEditingDocId(doc.rawId);
      setEditingDocNumber(doc.docNumber);
      setRecalledQuoteId(null);
      notify(`Editing Draft ${doc.docNumber} — save updates to overwrite this quotation cleanly.`);
    } else {
      setEditingDocId(null);
      setEditingDocNumber(null);
      setRecalledQuoteId(doc.source === 'SALES_DOC' && doc.docType === 'QUOTATION' ? doc.rawId : null);
      notify(
        `Loaded ${doc.docNumber} lines into 263 POS to process amended ${doc.docType === 'CREDIT_NOTE' ? 'Return / Credit Note' : 'Tax Invoice'} (posted original preserved for audit trail).`,
        'info'
      );
    }
    clearTenders();
    setShowEditModal(false);
  };

  const handlePaymentTabPress = useCallback(
    async (method: TenderMethod) => {
      if (!openShift) {
        notify('Open a cashier shift first.', 'error');
        return;
      }
      if (cart.length === 0) {
        notify(
          mode === 'RETURNS'
            ? 'Search or scan returned items to process a refund or credit note.'
            : 'Search or scan at least one item to complete sale.',
          'error'
        );
        return;
      }
      if (method === 'CREDIT_ACCOUNT' && !customerId) {
        notify('Select a customer account (or add via Customer Details) for On-Account transactions.', 'error');
        setShowCustomerDropdown(true);
        return;
      }

      if (mode === 'RETURNS') {
        await processTender(method);
        return;
      }

      const total = Number(cartTotals.total.toFixed(2));
    if (total <= 0) {
      notify('Enter a unit price above 0 (or click Save as Quotation).', 'error');
      return;
    }
      const existingVal = Number(tenderAmounts[method] || 0);

      // Cash MUST be entered manually — never auto-fill Cash
      if (method === 'CASH') {
        if (existingVal <= 0 && totalTenderedEntered + 0.01 < total) {
          cashInputRef.current?.focus();
          notify('Enter the physical Cash amount given manually below <F2> Cash.', 'info');
          return;
        }
        await processTender('CASH');
        return;
      }

      // EcoCash, Card, ZIPIT, InnBucks, OneMoney, Bank Trans, On Account:
      // 1st click auto-fills the exact remaining charged amount into the box below!
      const otherTotal = enteredPayments
        .filter((p) => p.method !== method)
        .reduce((sum, p) => sum + p.amount, 0);
      const remainingToCharge = Number(Math.max(0, total - otherTotal).toFixed(2));

      if (existingVal <= 0 && remainingToCharge > 0) {
        setTenderAmounts((prev) => ({
          ...prev,
          [method]: remainingToCharge.toFixed(2),
        }));
        notify(
          `Filled ${method.replace('_', ' ')} with ${formatMoney(remainingToCharge, posCurrency || 'USD')}. Press again or click Complete Sale to post.`,
          'info'
        );
        return;
      }

      await processTender(method);
    },
    [
      openShift,
      cart.length,
      mode,
      customerId,
      cartTotals.total,
      tenderAmounts,
      totalTenderedEntered,
      enteredPayments,
      posCurrency,
      notify,
      processTender,
    ]
  );

  const handleSaveRestrictions = async () => {
    setSavingRestrictions(true);
    try {
      const res = await fetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SAVE_SALESMAN_SETTINGS',
          salesmanSettings,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Failed to save salesman restrictions', 'error');
        return;
      }
      notify('Salesman restrictions saved.');
      setShowRestrictionsModal(false);
    } finally {
      setSavingRestrictions(false);
    }
  };

  // 263 POS Function-Key Shortcuts (F2 Cash, F3 EcoCash, F4 Card, F5 Save Quote, F6-F10 Tenders, F12 Reprint)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (mode === 'SHIFTS') return;
      if (e.key === 'F12') {
        e.preventDefault();
        handleOpenReprintModal();
        return;
      }
      if (e.ctrlKey && (e.key === 'd' || e.key === 'D')) {
        e.preventDefault();
        setCart((prev) => prev.slice(0, -1));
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
        void handlePaymentTabPress('CASH');
      } else if (e.key === 'F3') {
        e.preventDefault();
        void handlePaymentTabPress('ECOCASH');
      } else if (e.key === 'F4') {
        e.preventDefault();
        void handlePaymentTabPress('CARD');
      } else if (e.key === 'F6') {
        e.preventDefault();
        setExtraTenderMethod('ZIPIT');
        void handlePaymentTabPress('ZIPIT');
      } else if (e.key === 'F7') {
        e.preventDefault();
        setExtraTenderMethod('BANK_TRANSFER');
        void handlePaymentTabPress('BANK_TRANSFER');
      } else if (e.key === 'F8') {
        e.preventDefault();
        setExtraTenderMethod('INNBUCKS');
        void handlePaymentTabPress('INNBUCKS');
      } else if (e.key === 'F9') {
        e.preventDefault();
        void handlePaymentTabPress('CREDIT_ACCOUNT');
      } else if (e.key === 'F10') {
        e.preventDefault();
        setExtraTenderMethod('ONEMONEY');
        void handlePaymentTabPress('ONEMONEY');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, cart.length, handlePaymentTabPress, savePosQuotation, handleOpenReprintModal]);

  const quickCategories = useMemo(() => {
    const names = new Set<string>();
    for (const p of products) {
      if (p.category?.name) names.add(p.category.name);
    }
    return ['ALL', ...Array.from(names).sort((a, b) => a.localeCompare(b))];
  }, [products]);

  const quickFilteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products
      .filter((p) => !activeRestrictedIds.has(p.id))
      .filter((p) => quickCategory === 'ALL' || p.category?.name === quickCategory)
      .filter((p) => {
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.code.toLowerCase().includes(q) ||
          (p.barcode ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [products, activeRestrictedIds, quickCategory, query]);

  const updateCartQty = useCallback((productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) =>
          item.productId === productId ? { ...item, qty: item.qty + delta } : item
        )
        .filter((item) => item.qty > 0)
    );
  }, []);

  const submitQuickCheckout = useCallback(async () => {
    if (cart.length === 0) return;
    if (quickPayMethod === 'CREDIT_ACCOUNT' && !customerId) {
      notify('Select a customer account for On Account sales.', 'error');
      return;
    }
    if (quickPayMethod === 'CARD' && !cardSwipeRef.trim()) {
      notify('Enter swipe or EcoCash receipt number for Card payment.', 'error');
      return;
    }
    const total = Number(cartTotals.total.toFixed(2));
    if (total <= 0) {
      notify('Enter a unit price above 0 (or click Save as Quotation).', 'error');
      return;
    }
    const givenNum =
      quickPayMethod === 'CASH'
        ? Number(quickCashGiven || 0) || total
        : total;
    if (quickPayMethod === 'CASH' && givenNum + 0.01 < total) {
      notify(`Cash given (${givenNum.toFixed(2)}) is less than ${total.toFixed(2)}.`, 'error');
      return;
    }

    setQuickSubmitting(true);
    try {
      let shiftIdToUse = openShift?.id ?? null;
      if (!shiftIdToUse && navigator.onLine) {
        const branchId = shiftBranchId || session?.branches[0]?.id;
        const warehouseId = shiftWarehouseId || session?.warehouses[0]?.id;
        if (branchId && warehouseId) {
          const openRes = await fetch('/api/pos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'OPEN_SHIFT',
              branchId,
              warehouseId,
              openingFloatBase: Number(openingFloat || 0),
            }),
          });
          if (openRes.ok) {
            const opened = await openRes.json();
            shiftIdToUse = opened.shift?.id ?? null;
          }
        }
      }

      if (!shiftIdToUse) {
        notify('Open a cashier shift first.', 'error');
        return;
      }

      const clientTxId = `pos_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const currCode = posCurrency || session?.company.baseCurrencyCode || 'USD';
      const salePayload = {
        action: 'SALE',
        clientTxId,
        shiftId: shiftIdToUse,
        customerId: customerId || null,
        sourceDocumentId: recalledQuoteId || null,
        salesmanCode,
        salesmanName: salesmanName.trim() || null,
        currencyCode: currCode,
        pricingMode: 'INCLUSIVE' as const,
        overallDiscountPct: canOverridePriceOrDiscount ? overallDiscountPct : 0,
        tenderedForeign: Number(givenNum.toFixed(2)),
        notes: custDetails.name ? custDetails.name : null,
        lines: cart.map((c) => ({
          productId: c.productId,
          qty: c.qty,
          unitPriceForeign: c.price,
          discountPct: canOverridePriceOrDiscount ? c.discountPct : 0,
          taxRate: c.taxRate,
        })),
        payments: [
          {
            paymentMethod: quickPayMethod,
            amountForeign: total,
            reference: quickPayMethod === 'CARD' ? cardSwipeRef.trim() : undefined,
          },
        ],
      };

      if (!navigator.onLine) {
        let seqNum = `OFFLINE-${clientTxId.slice(-6).toUpperCase()}`;
        if (session?.company.id) {
          try {
            seqNum = await allocateSharedOfflineDocNumber({
              companyId: session.company.id,
              companyName: session.company.name,
              docType: 'TAX_INVOICE',
            });
          } catch (err) {
            notify(
              err instanceof Error ? err.message : 'Offline Tax Invoice number block exhausted.',
              'error'
            );
            return;
          }
        }
        const queuedTx: OfflinePosQueuedTx = {
          clientTxId,
          queuedAt: new Date().toISOString(),
          receiptLabel: seqNum,
          totalForeign: total,
          currencyCode: currCode,
          payload: salePayload,
        };
        if (session?.company.id) {
          void queueOfflineTransaction({
            companyId: session.company.id,
            entityType: 'POS_SALE',
            summary: `Quick Sale ${currCode} ${total.toFixed(2)}`,
            provisionalNumber: seqNum,
            payload: salePayload,
            clientTxId,
          });
        }
        const nextQueue = [...offlineQueue, queuedTx];
        setOfflineQueue(nextQueue);
        try {
          localStorage.setItem('sb263_pos_offline_queue', JSON.stringify(nextQueue));
        } catch {}
        notify(`Offline: Saved ${seqNum}.`, 'info');
        setCart([]);
        setQuickCashGiven('');
        setQuickPayOpen(false);
        clearTenders();
        return;
      }

      const res = await fetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(salePayload),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error ?? 'Sale failed', 'error');
        return;
      }
      notify(`Sale ${data.sale.receiptNumber} completed!`);
      setLastReceipt(data.sale);
      handleCompletedSaleOutput(data.sale);
      setCart([]);
      setRecalledQuoteId(null);
      setQuickCashGiven('');
      setQuickPayOpen(false);
      clearTenders();
      await loadPos();
    } finally {
      setQuickSubmitting(false);
    }
  }, [
    cart,
    quickPayMethod,
    customerId,
    cardSwipeRef,
    cartTotals.total,
    quickCashGiven,
    openShift,
    shiftBranchId,
    shiftWarehouseId,
    session,
    openingFloat,
    posCurrency,
    recalledQuoteId,
    salesmanCode,
    salesmanName,
    canOverridePriceOrDiscount,
    overallDiscountPct,
    custDetails.name,
    offlineQueue,
    notify,
    clearTenders,
    handleCompletedSaleOutput,
    loadPos,
  ]);

  const handleOpenShift = async () => {
    const branchId = shiftBranchId || session?.branches[0]?.id;
    const warehouseId = shiftWarehouseId || session?.warehouses[0]?.id;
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

  const handleVoidSale = async (saleId: string) => {
    const reason = custDetails.reason || window.prompt('Enter reason for voiding this receipt:');
    if (!reason || reason.trim().length < 3) return;
    const res = await fetch('/api/pos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'VOID', originalSaleId: saleId, reason }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Void failed', 'error');
      return;
    }
    notify(`Receipt voided & reversed in General Ledger and inventory.`);
    await loadPos();
  };

  const handlePaidOut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openShift) return;
    const res = await fetch('/api/pos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'CASH_PAID_OUT',
        shiftId: openShift.id,
        amountBase: Number(paidOutForm.amountBase),
        reason: paidOutForm.reason,
        kind: paidOutForm.kind,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Cash paid out failed', 'error');
      return;
    }
    notify(`Recorded ${paidOutForm.kind === 'CASH_DROP' ? 'Cash Drop' : 'Cash Paid Out'}.`);
    setPaidOutForm({ amountBase: '', reason: '', kind: 'PAID_OUT' });
    setShowPaidOut(false);
    await loadPos();
  };

  const handleApproveShift = async (shiftId: string) => {
    const res = await fetch('/api/pos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE_SHIFT', shiftId }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Approval failed', 'error');
      return;
    }
    notify(`Shift ${d.shift.shiftNumber} cash-up approved.`);
    await loadPos();
  };

  const baseCurr = posCurrency || session?.company.baseCurrencyCode || 'USD';
  const companyBaseCurr = session?.company.baseCurrencyCode ?? 'USD';

  const tillTheme =
    mode === 'QUOTATION'
      ? {
          shellBorder: 'border-[#8e949e] dark:border-slate-700',
          chromeBand:
            'bg-gradient-to-b from-[#d1d5db] to-[#b5bac2] dark:from-slate-800 dark:to-slate-900 text-slate-900 dark:text-slate-100',
          tabActive: 'bg-white text-slate-900 shadow-xs border-slate-400',
          tabIdle: 'bg-black/10 hover:bg-black/15 text-slate-800 dark:text-slate-200 border-transparent',
          bannerBar: 'bg-[#d8dce2] dark:bg-slate-800 border-[#a5aab3] text-slate-900 dark:text-slate-100',
          btnTile:
            'bg-gradient-to-b from-[#e5e7eb] to-[#cbd0d8] hover:from-white hover:to-[#d7dce3] text-slate-900 border-[#8f959f]',
          labelTag: 'QUOTATION',
        }
      : mode === 'RETURNS'
      ? {
          shellBorder: 'border-[#a44949] dark:border-rose-900',
          chromeBand:
            'bg-gradient-to-b from-[#d97d7d] to-[#be5c5c] dark:from-rose-900 dark:to-rose-950 text-white',
          tabActive: 'bg-white text-[#9f3333] shadow-xs border-white',
          tabIdle: 'bg-black/15 hover:bg-black/25 text-white border-transparent',
          bannerBar: 'bg-[#e7b2b2] dark:bg-rose-950/60 border-[#b96666] text-[#450a0a] dark:text-rose-100',
          btnTile:
            'bg-gradient-to-b from-[#f3c6c6] to-[#df9999] hover:from-[#fae0e0] hover:to-[#e7acac] text-[#450a0a] border-[#9f4545]',
          labelTag: 'CREDIT NOTE / RETURN',
        }
      : {
          shellBorder: 'border-[#4d56a8] dark:border-indigo-900',
          chromeBand:
            'bg-gradient-to-b from-[#747ed6] to-[#5660bd] dark:from-indigo-800 dark:to-indigo-950 text-white',
          tabActive: 'bg-white text-[#343d8f] shadow-xs border-white',
          tabIdle: 'bg-black/15 hover:bg-black/25 text-white border-transparent',
          bannerBar: 'bg-[#c5cbf2] dark:bg-indigo-950/60 border-[#6a74c9] text-[#1e1b4b] dark:text-indigo-100',
          btnTile:
            'bg-gradient-to-b from-[#d5daf7] to-[#b2b9eb] hover:from-[#eceefe] hover:to-[#c6ccf4] text-[#171b4a] border-[#4e57a5]',
          labelTag: 'CASH / TAX INVOICE',
        };

  const tenderIcon = (m: TenderMethod) => {
    if (m === 'CASH') return <Banknote className="h-3.5 w-3.5" />;
    if (m === 'ECOCASH' || m === 'INNBUCKS' || m === 'ONEMONEY') return <Smartphone className="h-3.5 w-3.5" />;
    if (m === 'CARD') return <CreditCard className="h-3.5 w-3.5" />;
    if (m === 'BANK_TRANSFER' || m === 'ZIPIT') return <Landmark className="h-3.5 w-3.5" />;
    return <UserCheck className="h-3.5 w-3.5" />;
  };

  return (
    <AppShell
      title={posLayout === 'QUICK' && (mode === 'SALES' || mode === 'QUOTATION') ? 'Sale — Quick Sale' : 'Sale — 263 POS'}
      actions={
        <div className="flex flex-wrap items-center gap-2 no-print relative">
          <SalesModuleSwitcher
            currentModule={posLayout === 'TILL' ? 'POS_TILL' : 'QUICK_SALE'}
            hasUnsavedData={cart.length > 0}
            unsavedSummary={`You currently have ${cart.length} item(s) in your active sale cart (${formatMoney(cartTotals.total, baseCurr)}).`}
            onSelectLocalModule={(next) => {
              if (next === 'QUICK_SALE') {
                setPosLayout('QUICK');
                if (mode !== 'SALES' && mode !== 'QUOTATION') {
                  setMode('SALES');
                }
              } else {
                setPosLayout('TILL');
              }
            }}
          />
          <span
            className={`px-2 py-1 rounded text-[11px] font-bold ${
              isOnline
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                : 'bg-red-600 text-white'
            }`}
          >
            {isOnline ? 'Online' : 'Offline Mode'}
          </span>
          {offlineQueue.length > 0 && (
            <button
              type="button"
              disabled={!isOnline || syncingOffline}
              onClick={() => void syncOfflineTransactions()}
              className="px-2.5 py-1 rounded bg-amber-500 text-white text-[11px] font-bold disabled:opacity-50"
            >
              {syncingOffline ? 'Syncing...' : `Sync ${offlineQueue.length} Queued`}
            </button>
          )}
          {openShift ? (
            <span className="px-2.5 py-1 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-xs font-semibold font-mono-num">
              {openShift.shiftNumber}
            </span>
          ) : posLayout === 'TILL' ? (
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                value={openingFloat}
                onChange={(e) => setOpeningFloat(e.target.value)}
                title="Opening Cash Float"
                className="w-16 px-2 py-1 rounded border border-slate-300 text-xs font-mono-num"
              />
              <button
                type="button"
                onClick={() => void handleOpenShift()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-600 text-white"
              >
                <Unlock className="h-3.5 w-3.5" /> Open Shift
              </button>
            </div>
          ) : null}

          {/* Dropdown hiding secondary till controls so main bar stays clean */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowActionsDropdown((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 shadow-xs"
            >
              <MoreHorizontal className="h-3.5 w-3.5 text-blue-600" />
              <span>Till Menu</span>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showActionsDropdown ? 'rotate-180' : ''}`} />
            </button>

            {showActionsDropdown && (
              <div className="absolute right-0 top-full mt-1.5 w-60 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl py-1.5 z-50 text-xs">
                <button
                  type="button"
                  onClick={() => handleOpenReprintModal()}
                  className="w-full px-3.5 py-2 text-left flex items-center justify-between hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                >
                  <span className="flex items-center gap-2">
                    <Printer className="h-3.5 w-3.5 text-blue-600" /> Reprint POS Documents
                  </span>
                  <span className="text-[10px] text-slate-400">F12</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenEditModal()}
                  className="w-full px-3.5 py-2 text-left flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                >
                  <Pencil className="h-3.5 w-3.5 text-indigo-600" /> Edit / Select Document
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowWirelessPrinterModal(true);
                    setShowActionsDropdown(false);
                  }}
                  className="w-full px-3.5 py-2 text-left flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                >
                  <Radio className="h-3.5 w-3.5 text-blue-600" /> Scan Wireless Printers
                </button>
                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                {canConfigureRestrictions && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfigSlot(salesmanCode);
                      setShowRestrictionsModal(true);
                      setShowActionsDropdown(false);
                    }}
                    className="w-full px-3.5 py-2 text-left flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <ShieldAlert className="h-3.5 w-3.5 text-amber-600" /> Restrict Salesman Items
                  </button>
                )}
                {openShift ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPaidOut((v) => !v);
                        setShowActionsDropdown(false);
                      }}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Banknote className="h-3.5 w-3.5 text-emerald-600" /> Cash Paid Out / Drop
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCountedCash(String(openShift.expectedCashBase));
                        setShowCloseShift((v) => !v);
                        setShowActionsDropdown(false);
                      }}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2 text-amber-700 dark:text-amber-400 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                    >
                      <Lock className="h-3.5 w-3.5" /> Close Shift &amp; Cash-Up
                    </button>
                  </>
                ) : (
                  session &&
                  (session.branches.length > 1 || session.warehouses.length > 1) && (
                    <div className="px-3.5 py-2 space-y-2 border-t border-slate-100 dark:border-slate-800">
                      <select
                        value={shiftBranchId}
                        onChange={(e) => setShiftBranchId(e.target.value)}
                        className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      >
                        {session.branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            Branch: {b.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={shiftWarehouseId}
                        onChange={(e) => setShiftWarehouseId(e.target.value)}
                        className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      >
                        {session.warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            Store: {w.code}
                          </option>
                        ))}
                      </select>
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        </div>
      }
    >
      {/* Reprint POS Documents Window (263 POS Two-Pane Preview) */}
      {showReprintModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-2 sm:p-5 no-print">
          <div className="w-full max-w-4xl max-h-[92vh] flex flex-col bg-[#eceef2] dark:bg-slate-900 rounded-xl border-2 border-slate-400 dark:border-slate-700 shadow-2xl overflow-hidden text-xs">
            <div className="px-4 py-2.5 bg-gradient-to-r from-[#0f172a] via-[#1e3a8a] to-[#2563eb] text-white flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/263smartbooks-mark.png" alt="263" className="h-5 w-5 rounded object-contain" />
                <span>Reprint POS Documents</span>
              </div>
              <button
                type="button"
                onClick={() => setShowReprintModal(false)}
                className="p-1 rounded hover:bg-white/15"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {(() => {
              const filteredDocs = unifiedPosDocuments.filter((d) => {
                if (reprintFilter !== 'ALL' && d.docType !== reprintFilter) return false;
                const q = reprintSearch.trim().toLowerCase();
                if (!q) return true;
                return (
                  d.docNumber.toLowerCase().includes(q) ||
                  d.accountCode.toLowerCase().includes(q) ||
                  d.accountName.toLowerCase().includes(q)
                );
              });
              const activeDoc =
                filteredDocs.find((d) => d.key === selectedReprintKey) ?? filteredDocs[0] ?? null;

              return (
                <div className="p-3.5 space-y-3">
                  {/* Type Filter + Search Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-slate-700 dark:text-slate-300">Document Type:</span>
                      <select
                        value={reprintFilter}
                        onChange={(e) => {
                          const v = e.target.value as 'ALL' | 'QUOTATION' | 'TAX_INVOICE' | 'CREDIT_NOTE';
                          setReprintFilter(v);
                          const nextFirst = unifiedPosDocuments.find((d) => v === 'ALL' || d.docType === v);
                          setSelectedReprintKey(nextFirst?.key ?? '');
                        }}
                        className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                      >
                        <option value="QUOTATION">Quotations</option>
                        <option value="TAX_INVOICE">Tax Invoices</option>
                        <option value="CREDIT_NOTE">Returns / Credit Notes</option>
                        <option value="ALL">All Documents</option>
                      </select>
                    </div>
                    <input
                      value={reprintSearch}
                      onChange={(e) => setReprintSearch(e.target.value)}
                      placeholder="Search Document # or Customer..."
                      className="w-60 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>

                  {/* Two-Pane Body matching 263 Reprint Window */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                    <div className="lg:col-span-6 flex flex-col gap-2">
                      <div className="bg-white dark:bg-slate-950 border border-slate-400 dark:border-slate-700 h-72 overflow-y-auto">
                        <table className="w-full text-[11px]">
                          <thead className="sticky top-0 bg-slate-200 dark:bg-slate-800 border-b border-slate-300 dark:border-slate-700 text-left">
                            <tr>
                              <th className="px-2 py-1.5">Document Number</th>
                              <th className="px-2 py-1.5">Date</th>
                              <th className="px-2 py-1.5">Account Code</th>
                              <th className="px-2 py-1.5">Account Name</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredDocs.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="p-6 text-center text-slate-400">
                                  No matching documents found.
                                </td>
                              </tr>
                            ) : (
                              filteredDocs.map((d) => {
                                const isSel = activeDoc?.key === d.key;
                                return (
                                  <tr
                                    key={d.key}
                                    onClick={() => setSelectedReprintKey(d.key)}
                                    className={`cursor-pointer border-b border-slate-100 dark:border-slate-800 ${
                                      isSel
                                        ? 'bg-blue-600 text-white font-semibold'
                                        : 'hover:bg-blue-50 dark:hover:bg-slate-800/70'
                                    }`}
                                  >
                                    <td className="px-2 py-1 font-mono-num">{d.docNumber}</td>
                                    <td className="px-2 py-1 font-mono-num">
                                      {new Date(d.docDate).toLocaleDateString()}
                                    </td>
                                    <td className="px-2 py-1">{d.accountCode}</td>
                                    <td className="px-2 py-1 truncate max-w-[140px]">{d.accountName}</td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>

                      {/* Bottom Format Tabs inside Left Pane */}
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setReprintTab('DOCUMENTS')}
                          className={`py-2 rounded border font-bold shadow-xs ${
                            reprintTab === 'DOCUMENTS'
                              ? 'bg-[#0f172a] text-white border-[#0f172a]'
                              : 'bg-white dark:bg-slate-800 border-slate-400 dark:border-slate-700'
                          }`}
                        >
                          Documents (A4 / PDF)
                        </button>
                        <button
                          type="button"
                          onClick={() => setReprintTab('RECEIPTS')}
                          className={`py-2 rounded border font-bold shadow-xs ${
                            reprintTab === 'RECEIPTS'
                              ? 'bg-[#0f172a] text-white border-[#0f172a]'
                              : 'bg-white dark:bg-slate-800 border-slate-400 dark:border-slate-700'
                          }`}
                        >
                          Receipts (80mm Slip)
                        </button>
                      </div>
                    </div>

                    {/* Right Pane: Live Document / Receipt Preview */}
                    <div className="lg:col-span-6 bg-white dark:bg-slate-950 border border-slate-400 dark:border-slate-700 h-80 overflow-y-auto p-3.5 font-mono text-[11px] text-slate-900 dark:text-slate-100">
                      {!activeDoc ? (
                        <div className="h-full flex items-center justify-center text-slate-400">
                          Select a document on the left to preview
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex justify-between font-bold">
                            <span>
                              {activeDoc.docType === 'QUOTATION'
                                ? 'Quotation / Proforma'
                                : activeDoc.docType === 'CREDIT_NOTE'
                                  ? 'Credit Note / Return'
                                  : 'Tax Invoice'}
                            </span>
                            <span>{activeDoc.docNumber}</span>
                          </div>
                          <div className="flex justify-between text-slate-600 dark:text-slate-400">
                            <span>{new Date(activeDoc.docDate).toLocaleDateString()}</span>
                            <span>{new Date(activeDoc.docDate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          </div>

                          <div className="pt-1 border-t border-dashed border-slate-300 dark:border-slate-700">
                            <div className="font-bold">{session?.company.tradingName || session?.company.name}</div>
                            {session?.company.address1 && <div>{session.company.address1}</div>}
                            {session?.company.city && <div>{session.company.city}</div>}
                            <div className="pt-1">
                              {session?.company.taxNumber && <div>BP / TIN: {session.company.taxNumber}</div>}
                              {session?.company.vatNumber && <div>VAT No.: {session.company.vatNumber}</div>}
                              {session?.company.phone && <div>Tel: {session.company.phone}</div>}
                            </div>
                          </div>

                          <div className="pt-1 border-t border-dashed border-slate-300 dark:border-slate-700">
                            <div>
                              Customer: <strong>{activeDoc.accountCode} — {activeDoc.accountName}</strong>
                            </div>
                            {activeDoc.salesRep && <div>Sales Rep: {activeDoc.salesRep}</div>}
                          </div>

                          <div className="pt-1 border-t border-dashed border-slate-300 dark:border-slate-700">
                            <div className="grid grid-cols-12 font-bold border-b border-slate-300 pb-0.5 mb-1">
                              <span className="col-span-3">Code</span>
                              <span className="col-span-5">Description</span>
                              <span className="col-span-2 text-right">Qty</span>
                              <span className="col-span-2 text-right">Value</span>
                            </div>
                            {activeDoc.lines.map((l, idx) => (
                              <div key={`${l.itemCode}-${idx}`} className="grid grid-cols-12 py-0.5">
                                <span className="col-span-3 truncate">{l.itemCode}</span>
                                <span className="col-span-5 truncate">{l.description}</span>
                                <span className="col-span-2 text-right">{l.qty.toFixed(2)}</span>
                                <span className="col-span-2 text-right">{l.lineTotalForeign.toFixed(2)}</span>
                              </div>
                            ))}
                          </div>

                          <div className="pt-1 border-t border-dashed border-slate-300 dark:border-slate-700 space-y-0.5">
                            <div className="flex justify-between">
                              <span>VAT / Tax:</span>
                              <span>{formatMoney(activeDoc.taxForeign, activeDoc.currencyCode)}</span>
                            </div>
                            <div className="flex justify-between font-bold text-xs">
                              <span>TOTAL ({activeDoc.currencyCode}):</span>
                              <span>{formatMoney(activeDoc.totalForeign, activeDoc.currencyCode)}</span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Modal Footer Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {activeDoc && (
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <span className="font-semibold text-slate-600 dark:text-slate-300">Paper:</span>
                        {(['80mm', '58mm'] as const).map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => setThermalPaperPreview(sz)}
                            className={`px-2 py-1 rounded border font-bold ${
                              thermalPaperPreview === sz
                                ? 'bg-blue-700 text-white border-blue-700'
                                : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700'
                            }`}
                          >
                            {sz}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {activeDoc && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              openPosA4Preview(
                                toPrintableSalesDoc(activeDoc),
                                activeDoc.rawPosSale
                                  ? { posSaleId: activeDoc.rawPosSale.id }
                                  : { salesDocumentId: activeDoc.rawId },
                                { isReprint: true }
                              );
                              setShowReprintModal(false);
                            }}
                            className="px-3 py-1.5 rounded border border-slate-400 bg-white dark:bg-slate-800 font-bold hover:bg-slate-50 inline-flex items-center gap-1"
                          >
                            <FileText className="h-3.5 w-3.5" /> Preview A4
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void downloadPosA4Pdf(
                                toPrintableSalesDoc(activeDoc),
                                activeDoc.rawPosSale
                                  ? { posSaleId: activeDoc.rawPosSale.id }
                                  : { salesDocumentId: activeDoc.rawId },
                                true
                              )
                            }
                            className="px-3.5 py-1.5 rounded border border-blue-600 text-blue-700 dark:text-blue-300 bg-white dark:bg-slate-800 font-bold hover:bg-blue-50 inline-flex items-center gap-1"
                          >
                            <Download className="h-3.5 w-3.5" /> Save A4 PDF
                          </button>
                          <button
                            type="button"
                            disabled={sendingDocEmail}
                            onClick={() =>
                              void emailPosSale(
                                toPrintableSalesDoc(activeDoc),
                                'A4_PDF',
                                activeDoc.rawPosSale
                                  ? { posSaleId: activeDoc.rawPosSale.id }
                                  : { salesDocumentId: activeDoc.rawId }
                              )
                            }
                            className="px-3 py-1.5 rounded border border-emerald-600 text-emerald-700 dark:text-emerald-300 bg-white dark:bg-slate-800 font-bold hover:bg-emerald-50 inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <Mail className="h-3.5 w-3.5" /> Email PDF
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (reprintTab === 'RECEIPTS' && activeDoc.rawPosSale) {
                                printThermalReceipt(activeDoc.rawPosSale, thermalPaperPreview, true);
                              } else {
                                openPosA4Preview(
                                  toPrintableSalesDoc(activeDoc),
                                  activeDoc.rawPosSale
                                    ? { posSaleId: activeDoc.rawPosSale.id }
                                    : { salesDocumentId: activeDoc.rawId },
                                  { autoPrint: true, isReprint: true }
                                );
                                setShowReprintModal(false);
                              }
                            }}
                            className="px-5 py-1.5 rounded bg-[#0f172a] hover:bg-slate-800 text-white font-bold inline-flex items-center gap-1.5 shadow-xs"
                          >
                            <Printer className="h-3.5 w-3.5" /> {reprintTab === 'RECEIPTS' ? `Print ${thermalPaperPreview}` : 'Print A4'}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowReprintModal(false)}
                        className="px-4 py-1.5 rounded border border-slate-400 bg-white dark:bg-slate-800 font-bold hover:bg-slate-50"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Edit / Reference Document Window (Master List + Lower Details Grid) */}
      {showEditModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-3 sm:p-5 no-print">
          <div className="w-full max-w-4xl bg-[#eceef2] dark:bg-slate-900 rounded-xl border-2 border-slate-400 dark:border-slate-700 shadow-2xl overflow-hidden text-xs">
            <div className="px-4 py-2.5 bg-gradient-to-r from-[#0f172a] via-[#1e3a8a] to-[#2563eb] text-white flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/263smartbooks-mark.png" alt="263" className="h-5 w-5 rounded object-contain" />
                <span>Reference Document — Edit / Recall Transaction</span>
              </div>
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                className="p-1 rounded hover:bg-white/15"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {(() => {
              const filteredDocs = unifiedPosDocuments.filter((d) => {
                if (editFilter !== 'ALL' && d.docType !== editFilter) return false;
                const q = editSearch.trim().toLowerCase();
                if (!q) return true;
                return (
                  d.docNumber.toLowerCase().includes(q) ||
                  d.accountCode.toLowerCase().includes(q) ||
                  d.accountName.toLowerCase().includes(q)
                );
              });
              const activeDoc =
                filteredDocs.find((d) => d.key === selectedEditKey) ?? filteredDocs[0] ?? null;

              return (
                <div className="p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={editFilter}
                        onChange={(e) => {
                          const v = e.target.value as 'ALL' | 'QUOTATION' | 'TAX_INVOICE' | 'CREDIT_NOTE';
                          setEditFilter(v);
                          const nextFirst = unifiedPosDocuments.find((d) => v === 'ALL' || d.docType === v);
                          setSelectedEditKey(nextFirst?.key ?? '');
                        }}
                        className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                      >
                        <option value="QUOTATION">Quotations (Editable Drafts)</option>
                        <option value="TAX_INVOICE">Tax Invoices</option>
                        <option value="CREDIT_NOTE">Returns / Credit Notes</option>
                        <option value="ALL">All Documents</option>
                      </select>
                      <input
                        value={editSearch}
                        onChange={(e) => setEditSearch(e.target.value)}
                        placeholder="Search document # or account..."
                        className="w-56 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={!activeDoc}
                        onClick={() => activeDoc && loadDocumentIntoPosForEdit(activeDoc)}
                        className="px-5 py-1.5 rounded bg-[#0f172a] hover:bg-slate-800 text-white font-bold disabled:opacity-45 shadow-xs"
                      >
                        Select
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowEditModal(false)}
                        className="px-4 py-1.5 rounded border border-slate-400 bg-white dark:bg-slate-800 font-bold"
                      >
                        Close
                      </button>
                    </div>
                  </div>

                  {/* Upper Table: Document Header List */}
                  <div className="bg-white dark:bg-slate-950 border border-slate-400 dark:border-slate-700 h-44 overflow-y-auto">
                    <table className="w-full text-[11px]">
                      <thead className="sticky top-0 bg-slate-200 dark:bg-slate-800 border-b border-slate-300 dark:border-slate-700 text-left">
                        <tr>
                          <th className="px-2 py-1">Document Number</th>
                          <th className="px-2 py-1">Account Code</th>
                          <th className="px-2 py-1">Account Name</th>
                          <th className="px-2 py-1">Document Date</th>
                          <th className="px-2 py-1">Status</th>
                          <th className="px-2 py-1 text-right">Total</th>
                          <th className="px-2 py-1">Telephone</th>
                          <th className="px-2 py-1">Sales Rep</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredDocs.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="p-6 text-center text-slate-400">
                              No documents found for this filter.
                            </td>
                          </tr>
                        ) : (
                          filteredDocs.map((d) => {
                            const isSel = activeDoc?.key === d.key;
                            return (
                              <tr
                                key={d.key}
                                onClick={() => setSelectedEditKey(d.key)}
                                onDoubleClick={() => loadDocumentIntoPosForEdit(d)}
                                className={`cursor-pointer border-b border-slate-100 dark:border-slate-800 ${
                                  isSel
                                    ? 'bg-blue-600 text-white font-semibold'
                                    : 'hover:bg-blue-50 dark:hover:bg-slate-800/70'
                                }`}
                              >
                                <td className="px-2 py-1 font-mono-num">{d.docNumber}</td>
                                <td className="px-2 py-1">{d.accountCode}</td>
                                <td className="px-2 py-1 truncate max-w-[140px]">{d.accountName}</td>
                                <td className="px-2 py-1 font-mono-num">
                                  {new Date(d.docDate).toLocaleDateString()}
                                </td>
                                <td className="px-2 py-1">{d.status}</td>
                                <td className="px-2 py-1 text-right font-mono-num">
                                  {d.totalForeign.toFixed(2)}
                                </td>
                                <td className="px-2 py-1">{d.telephone || '—'}</td>
                                <td className="px-2 py-1 truncate max-w-[100px]">{d.salesRep || '—'}</td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Show Details Checkbox matching 263 Reference Document window */}
                  <div className="flex items-center justify-between">
                    <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showEditDetails}
                        onChange={(e) => setShowEditDetails(e.target.checked)}
                      />
                      <span>Show Details</span>
                    </label>
                    {activeDoc && (
                      <span className="text-[11px] text-slate-600 dark:text-slate-400">
                        {activeDoc.source === 'SALES_DOC' &&
                        ['DRAFT', 'SENT', 'ACCEPTED'].includes(activeDoc.status)
                          ? `Draft ${activeDoc.docNumber} can be edited directly.`
                          : `Posted ${activeDoc.docNumber} loads items to issue an amended / credit document.`}
                      </span>
                    )}
                  </div>

                  {/* Lower Table: Document Line Details */}
                  {showEditDetails && (
                    <div className="bg-white dark:bg-slate-950 border border-slate-400 dark:border-slate-700 h-36 overflow-y-auto">
                      <table className="w-full text-[11px]">
                        <thead className="sticky top-0 bg-slate-200 dark:bg-slate-800 border-b border-slate-300 dark:border-slate-700 text-left">
                          <tr>
                            <th className="px-2 py-1">Code</th>
                            <th className="px-2 py-1">Description</th>
                            <th className="px-2 py-1 text-right">Quantity</th>
                            <th className="px-2 py-1 text-right">Qty Left</th>
                            <th className="px-2 py-1 text-right">Unit Price</th>
                            <th className="px-2 py-1 text-right">Line Total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {!activeDoc || activeDoc.lines.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="p-4 text-center text-slate-400">
                                Select a document above to view line items.
                              </td>
                            </tr>
                          ) : (
                            activeDoc.lines.map((l, idx) => (
                              <tr key={`${l.itemCode}-${idx}`} className="border-b border-slate-100 dark:border-slate-800">
                                <td className="px-2 py-1 font-mono-num font-semibold">{l.itemCode}</td>
                                <td className="px-2 py-1">{l.description}</td>
                                <td className="px-2 py-1 text-right font-mono-num">{l.qty.toFixed(2)}</td>
                                <td className="px-2 py-1 text-right font-mono-num">{l.qtyLeft.toFixed(2)}</td>
                                <td className="px-2 py-1 text-right font-mono-num">
                                  {l.unitPriceForeign.toFixed(2)}
                                </td>
                                <td className="px-2 py-1 text-right font-mono-num font-bold">
                                  {l.lineTotalForeign.toFixed(2)}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Admin / Manager Modal: Configure Restricted Items per Sales 1..20 */}
      {showRestrictionsModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 no-print">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-xl border border-slate-300 dark:border-slate-700 shadow-xl overflow-hidden text-xs">
            <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold">
                <ShieldAlert className="h-4 w-4 text-amber-400" />
                <span>Salesman Account Item Restrictions (Sales 1 – Sales 20)</span>
              </div>
              <button type="button" onClick={() => setShowRestrictionsModal(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-black dark:text-slate-200 mb-1">
                    Salesman Account
                  </label>
                  <select
                    value={configSlot}
                    onChange={(e) => setConfigSlot(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                  >
                    {SALESMAN_SLOTS.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.label} ({(salesmanSettings[s.code]?.restrictedProductIds ?? []).length} restricted)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-black dark:text-slate-200 mb-1">
                    Default Salesperson Name
                  </label>
                  <input
                    value={salesmanSettings[configSlot]?.name ?? ''}
                    onChange={(e) =>
                      setSalesmanSettings((prev) => ({
                        ...prev,
                        [configSlot]: {
                          ...prev[configSlot],
                          name: e.target.value,
                          restrictedProductIds: prev[configSlot]?.restrictedProductIds ?? [],
                        },
                      }))
                    }
                    placeholder="Optional default name..."
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-bold text-black dark:text-slate-200 mb-1">
                    Filter Items
                  </label>
                  <input
                    value={configSearch}
                    onChange={(e) => setConfigSearch(e.target.value)}
                    placeholder="Search code or item..."
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-700 rounded-lg max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {products
                  .filter((p) => {
                    const f = configSearch.trim().toLowerCase();
                    return !f || p.code.toLowerCase().includes(f) || p.name.toLowerCase().includes(f);
                  })
                  .map((p) => {
                    const restrictedList = salesmanSettings[configSlot]?.restrictedProductIds ?? [];
                    const isRestricted = restrictedList.includes(p.id);
                    return (
                      <label
                        key={p.id}
                        className="flex items-center justify-between px-3 py-2 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60"
                      >
                        <div className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={isRestricted}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setSalesmanSettings((prev) => {
                                const current = prev[configSlot]?.restrictedProductIds ?? [];
                                const nextIds = checked
                                  ? Array.from(new Set([...current, p.id]))
                                  : current.filter((id) => id !== p.id);
                                return {
                                  ...prev,
                                  [configSlot]: {
                                    ...prev[configSlot],
                                    restrictedProductIds: nextIds,
                                  },
                                };
                              });
                            }}
                          />
                          <span className="font-mono-num font-bold">{p.code}</span>
                          <span>{p.name}</span>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                            isRestricted
                              ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                              : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                          }`}
                        >
                          {isRestricted ? 'Restricted' : 'Allowed'}
                        </span>
                      </label>
                    );
                  })}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRestrictionsModal(false)}
                  className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingRestrictions}
                  onClick={() => void handleSaveRestrictions()}
                  className="px-4 py-1.5 rounded bg-blue-600 text-white font-bold disabled:opacity-50"
                >
                  {savingRestrictions ? 'Saving...' : 'Save Restrictions'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Quotation / Tax Invoice / Credit Note A4 Print Preview Modal */}
      {quotePreview && session && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-[820px] mx-auto mb-3 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 rounded-xl px-4 py-2.5 border border-slate-200 dark:border-slate-800 no-print">
            <span className="text-xs font-bold">
              263 POS A4 Preview — {quotePreview.docNumber}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="email"
                value={posEmailTo}
                onChange={(e) => setPosEmailTo(e.target.value)}
                placeholder="Customer email..."
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs w-44"
              />
              <button
                type="button"
                disabled={sendingDocEmail || !posEmailTo.trim()}
                onClick={() =>
                  void emailPosSale(
                    quotePreview,
                    'A4_PDF',
                    quotePreviewMeta ?? undefined,
                    posEmailTo.trim()
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white disabled:opacity-50"
              >
                <Mail className="h-3.5 w-3.5" /> {sendingDocEmail ? 'Sending...' : 'Email A4 PDF'}
              </button>
              <button
                type="button"
                disabled={sendingDocEmail || !posEmailTo.trim() || !quotePreviewMeta?.posSaleId}
                onClick={() =>
                  void emailPosSale(
                    quotePreview,
                    'THERMAL_RECEIPT',
                    quotePreviewMeta ?? undefined,
                    posEmailTo.trim()
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-emerald-600 text-emerald-700 dark:text-emerald-300 disabled:opacity-40"
              >
                <Receipt className="h-3.5 w-3.5" /> Email Receipt
              </button>
              <button
                type="button"
                onClick={() => void downloadPosA4Pdf(quotePreview, quotePreviewMeta ?? undefined)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-700 text-white"
              >
                <Download className="h-3.5 w-3.5" /> Save A4 PDF
              </button>
              <button
                type="button"
                onClick={() => {
                  if (quotePreviewMeta?.posSaleId || quotePreviewMeta?.salesDocumentId) {
                    void logDocumentGeneration({
                      posSaleId: quotePreviewMeta.posSaleId,
                      salesDocumentId: quotePreviewMeta.salesDocumentId,
                      format: 'A4_PRINT',
                      isReprint: true,
                    });
                  }
                  window.print();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white"
              >
                <Printer className="h-3.5 w-3.5" /> Print A4
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuotePreview(null);
                  setQuotePreviewMeta(null);
                }}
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

      {showPaidOut && openShift && (
        <form
          onSubmit={handlePaidOut}
          className="mb-4 p-4 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 text-xs no-print"
        >
          <div className="font-bold">Till Cash Paid Out / Bank Drop ({openShift.shiftNumber})</div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={paidOutForm.kind}
              onChange={(e) => setPaidOutForm({ ...paidOutForm, kind: e.target.value as 'PAID_OUT' | 'CASH_DROP' })}
              className="px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="PAID_OUT">Cash Paid Out (Petty Expense)</option>
              <option value="CASH_DROP">Cash Safe / Bank Drop</option>
            </select>
            <input
              type="number"
              step="0.01"
              required
              placeholder="Amount"
              value={paidOutForm.amountBase}
              onChange={(e) => setPaidOutForm({ ...paidOutForm, amountBase: e.target.value })}
              className="w-28 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
            />
            <input
              required
              placeholder="Reason / Voucher..."
              value={paidOutForm.reason}
              onChange={(e) => setPaidOutForm({ ...paidOutForm, reason: e.target.value })}
              className="w-52 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <button type="submit" className="px-3 py-1.5 rounded bg-[#0f172a] text-white font-semibold">
              Post Paid Out
            </button>
          </div>
        </form>
      )}

      {/* Close Shift Banner */}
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

      {/* QUICK SALE SIMPLE VIEW (Default Clean Customer Layout) OR FULL TILL */}
      {posLayout === 'QUICK' && (mode === 'SALES' || mode === 'QUOTATION') ? (
        <div className="max-w-2xl mx-auto pb-36 md:pb-28 space-y-3 no-print">
          {/* Top Document Switcher: Tax Invoice | Quotation */}
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-1 shadow-xs">
              <button
                type="button"
                onClick={() => setMode('SALES')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  mode === 'SALES'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                Tax Invoice
              </button>
              <button
                type="button"
                onClick={() => setMode('QUOTATION')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  mode === 'QUOTATION'
                    ? 'bg-[#0f172a] dark:bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                Quotation
              </button>
            </div>
            <span className="text-[11px] font-mono-num font-bold text-slate-500">
              {mode === 'QUOTATION'
                ? nextNumbers.QUOTATION || 'QT-Auto'
                : nextNumbers.TAX_INVOICE || 'INV-Auto'}
            </span>
          </div>

          {/* Clean Search Bar */}
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleBarcodeEnter}
              placeholder="Search products or scan barcode..."
              aria-label="Search products"
              className="w-full pl-10 pr-24 py-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-12 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                aria-label="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowItemSearchModal(true)}
              title="A–Z Search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300"
            >
              A–Z
            </button>
          </div>

          {/* Clean Category Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {quickCategories.map((cat) => {
              const active = quickCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setQuickCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {cat === 'ALL' ? 'All' : cat}
                </button>
              );
            })}
          </div>

          {/* Clean Product List Cards (No Clutter) */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 shadow-xs">
            {quickFilteredProducts.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No products match your search.
              </div>
            ) : (
              quickFilteredProducts.map((p, idx) => {
                const inCart = cart.find((c) => c.productId === p.id);
                const price = getProductPriceForCustomer(p, selectedCustomer);
                return (
                  <div
                    key={p.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-11 w-11 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center shrink-0 overflow-hidden">
                        {p.imageUrl ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={p.imageUrl}
                            alt={p.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Package className="h-5 w-5 text-blue-600/80" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {p.name}
                        </div>
                        <div className="text-xs text-slate-500 font-mono-num">
                          {price > 0 ? formatMoney(price, baseCurr) : 'Quote · Custom price'}
                          {!p.isService && ` · ${p.totalOnHand} left`}
                        </div>
                      </div>
                    </div>

                    {inCart ? (
                      <div className="flex items-center gap-1.5 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 rounded-full px-1.5 py-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => updateCartQty(p.id, -1)}
                          aria-label={`Decrease ${p.name}`}
                          className="h-7 w-7 rounded-full bg-white dark:bg-slate-800 text-slate-800 dark:text-white flex items-center justify-center shadow-xs"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="min-w-5 text-center text-xs font-extrabold font-mono-num text-blue-900 dark:text-blue-100">
                          {inCart.qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => addToCart(p)}
                          aria-label={`Increase ${p.name}`}
                          className="h-7 w-7 rounded-full bg-blue-600 text-white flex items-center justify-center shadow-xs"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="relative inline-flex shrink-0">
                        <button
                          type="button"
                          onClick={() => addToCart(p)}
                          aria-label={`Add ${p.name}`}
                          className="h-9 w-9 rounded-full bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center shrink-0 shadow-xs transition-colors"
                        >
                          <Plus className="h-4.5 w-4.5" />
                        </button>
                        {idx === 0 && (
                          <FirstTimeGuidePointer
                            guideId="pos-add-item"
                            label="Tap + to sell"
                            active={cart.length === 0}
                            placement="bottom"
                            align="end"
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Last Completed Sale Quick Receipt & A4 / PDF Action Strip */}
          {lastReceipt && cart.length === 0 && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                Completed: <strong className="font-mono-num">{lastReceipt.receiptNumber}</strong> ·{' '}
                {formatMoney(lastReceipt.totalForeign, lastReceipt.currencyCode)}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => printThermalReceipt(lastReceipt, '80mm', true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 font-bold"
                >
                  <Receipt className="h-3.5 w-3.5" /> 80mm
                </button>
                <button
                  type="button"
                  onClick={() => printThermalReceipt(lastReceipt, '58mm', true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 font-bold"
                >
                  <Receipt className="h-3.5 w-3.5" /> 58mm
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openPosA4Preview(
                      posSaleToPrintableDoc(lastReceipt),
                      { posSaleId: lastReceipt.id },
                      { autoPrint: true, isReprint: true }
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 font-bold"
                >
                  <Printer className="h-3.5 w-3.5" /> Print A4
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void downloadPosA4Pdf(
                      posSaleToPrintableDoc(lastReceipt),
                      { posSaleId: lastReceipt.id },
                      true
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-bold"
                >
                  <Download className="h-3.5 w-3.5" /> A4 PDF
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openPosA4Preview(
                      posSaleToPrintableDoc(lastReceipt),
                      { posSaleId: lastReceipt.id },
                      { autoPrint: false, isReprint: false }
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-bold"
                >
                  <FileText className="h-3.5 w-3.5" /> Preview
                </button>
                <button
                  type="button"
                  disabled={sendingDocEmail}
                  onClick={() =>
                    void emailPosSale(
                      posSaleToPrintableDoc(lastReceipt),
                      'A4_PDF',
                      { posSaleId: lastReceipt.id }
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-50"
                >
                  <Mail className="h-3.5 w-3.5" /> Email PDF
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenReprintModal('ALL')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-bold"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reprint
                </button>
              </div>
            </div>
          )}

          {/* Sticky Bottom Checkout Bar */}
          {cart.length > 0 && (
            <div className="fixed bottom-20 md:bottom-4 left-1/2 -translate-x-1/2 w-[calc(100%-1.5rem)] max-w-2xl z-40">
              <div className="rounded-2xl bg-[#0f172a] text-white px-4 py-3 shadow-2xl border border-blue-500/40 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-xl bg-blue-600 flex items-center justify-center shrink-0">
                    <ShoppingBag className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <div className="text-xs text-blue-200">
                      {cart.reduce((s, c) => s + c.qty, 0)} item(s)
                    </div>
                    <div className="text-base font-extrabold font-mono-num">
                      {formatMoney(cartTotals.total, baseCurr)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCart([])}
                    className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickCashGiven('');
                      setQuickPayOpen(true);
                    }}
                    className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-extrabold shadow-md"
                  >
                    {mode === 'QUOTATION' ? 'Quote →' : 'Pay →'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Clean Quick Pay Checkout Modal */}
          {quickPayOpen && (
            <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4">
              <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden text-xs">
                <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between">
                  <span className="font-bold text-sm">
                    {mode === 'QUOTATION' ? 'Quotation' : 'Tax Invoice'} ·{' '}
                    {formatMoney(cartTotals.total, baseCurr)}
                  </span>
                  <button type="button" onClick={() => setQuickPayOpen(false)}>
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="p-4 space-y-3.5 max-h-[82vh] overflow-y-auto">
                  {/* Cart Review */}
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 divide-y divide-slate-200/70 dark:divide-slate-700 max-h-40 overflow-y-auto">
                    {cart.map((c) => (
                      <div key={c.productId} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold truncate">{c.name}</div>
                          <div className="text-[11px] text-slate-500 font-mono-num flex items-center gap-1 mt-0.5">
                            <span>{c.qty} ×</span>
                            {canOverridePriceOrDiscount ? (
                              <input
                                type="number"
                                step="0.01"
                                min={0}
                                aria-label={`Price for ${c.name}`}
                                value={c.price}
                                onChange={(e) => {
                                  const val = Math.max(0, Number(e.target.value) || 0);
                                  setCart((prev) =>
                                    prev.map((x) =>
                                      x.productId === c.productId ? { ...x, price: val } : x
                                    )
                                  );
                                }}
                                className="w-16 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-mono-num text-[11px] font-bold text-slate-900 dark:text-white"
                              />
                            ) : (
                              <span>{c.price > 0 ? formatMoney(c.price, baseCurr) : 'Quote'}</span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => updateCartQty(c.productId, -1)}
                            className="h-6 w-6 rounded border border-slate-300 dark:border-slate-600 flex items-center justify-center"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => updateCartQty(c.productId, 1)}
                            className="h-6 w-6 rounded border border-slate-300 dark:border-slate-600 flex items-center justify-center"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                          <span className="w-16 text-right font-mono-num font-bold">
                            {formatMoney(c.qty * c.price, baseCurr)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Optional Customer Select */}
                  <div>
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Customer (Optional)
                    </label>
                    <select
                      value={customerId}
                      onChange={(e) => selectCustomer(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                    >
                      <option value="">Walk-In Customer</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  {mode === 'QUOTATION' && !customerId && (
                    <div>
                      <input
                        type="text"
                        placeholder="Client Name (Optional)"
                        value={custDetails.name}
                        onChange={(e) => setCustDetails((p) => ({ ...p, name: e.target.value }))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                      />
                    </div>
                  )}

                  {session?.company.vatEnabled && (
                    <label className="flex items-center justify-between px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 cursor-pointer">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        Add 15% VAT to this {mode === 'QUOTATION' ? 'quotation' : 'invoice'}
                      </span>
                      <input
                        type="checkbox"
                        checked={includeVat}
                        onChange={(e) => toggleIncludeVat(e.target.checked)}
                        className="h-4 w-4 accent-blue-600"
                      />
                    </label>
                  )}

                  {mode === 'SALES' ? (
                    <>
                      {/* Payment Method Pills */}
                      <div>
                        <div className="font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                          Payment
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(
                            [
                              { id: 'CASH', label: 'Cash' },
                              { id: 'ECOCASH', label: 'EcoCash' },
                              { id: 'CARD', label: 'Card' },
                              { id: 'BANK_TRANSFER', label: 'Bank Trans' },
                              { id: 'INNBUCKS', label: 'InnBucks' },
                              { id: 'CREDIT_ACCOUNT', label: 'On Account' },
                            ] as { id: TenderMethod; label: string }[]
                          ).map((pm) => (
                            <button
                              key={pm.id}
                              type="button"
                              onClick={() => setQuickPayMethod(pm.id)}
                              className={`py-2 px-2 rounded-xl border font-bold transition-colors ${
                                quickPayMethod === pm.id
                                  ? 'bg-blue-600 border-blue-600 text-white'
                                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {pm.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {quickPayMethod === 'CASH' && (
                        <div className="flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
                          <div className="flex-1">
                            <label className="block font-semibold mb-1">Cash Received</label>
                            <input
                              type="number"
                              step="0.01"
                              min={0}
                              placeholder={cartTotals.total.toFixed(2)}
                              value={quickCashGiven}
                              onChange={(e) => setQuickCashGiven(e.target.value)}
                              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-mono-num font-bold text-sm"
                            />
                          </div>
                          <div className="text-right">
                            <div className="text-[11px] text-slate-500">Change</div>
                            <div className="text-sm font-extrabold font-mono-num text-emerald-600">
                              {formatMoney(
                                Math.max(
                                  0,
                                  (Number(quickCashGiven || 0) || cartTotals.total) - cartTotals.total
                                ),
                                baseCurr
                              )}
                            </div>
                          </div>
                        </div>
                      )}

                      {quickPayMethod === 'CARD' && (
                        <div>
                          <label className="block font-semibold mb-1">
                            Receipt Ref *
                          </label>
                          <input
                            value={cardSwipeRef}
                            onChange={(e) => setCardSwipeRef(e.target.value)}
                            placeholder="Ref #"
                            className="w-full px-3 py-2 rounded-xl border border-amber-400 bg-amber-50/50 dark:bg-slate-800 font-mono-num font-bold"
                          />
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={quickSubmitting}
                        onClick={() => void submitQuickCheckout()}
                        className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-extrabold shadow-md"
                      >
                        {quickSubmitting
                          ? 'Saving...'
                          : `Complete Sale · ${formatMoney(cartTotals.total, baseCurr)}`}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={quickSubmitting}
                      onClick={() => void savePosQuotation()}
                      className="w-full py-3 rounded-xl bg-[#0f172a] hover:bg-slate-800 dark:bg-blue-600 disabled:opacity-50 text-white text-sm font-extrabold shadow-md"
                    >
                      Save &amp; Print Quotation · {formatMoney(cartTotals.total, baseCurr)}
                    </button>
                  )}

                  <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500">
                    <button
                      type="button"
                      onClick={() => {
                        setMode(mode === 'SALES' ? 'QUOTATION' : 'SALES');
                      }}
                      className="text-blue-600 font-semibold hover:underline"
                    >
                      {mode === 'SALES' ? 'Switch to Quotation' : 'Switch to Tax Invoice'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        saveLastSalesModulePreference('POS_TILL', session?.user.id, session?.company.id);
                        setQuickPayOpen(false);
                        setPosLayout('TILL');
                      }}
                      className="text-slate-600 dark:text-slate-300 font-semibold hover:underline"
                    >
                      263 POS
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : mode !== 'SHIFTS' ? (
        <div className={`border-2 rounded-xl shadow-md overflow-hidden no-print ${tillTheme.shellBorder}`}>
          {/* Top Chrome Band */}
          <div className={`p-3 space-y-2.5 relative ${tillTheme.chromeBand}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-xs font-bold">
                  <span className="opacity-80">Mode:</span>
                  <select
                    value={mode}
                    onChange={(e) => {
                      setMode(e.target.value as 'QUOTATION' | 'SALES' | 'RETURNS' | 'SHIFTS');
                      setShowRecallReceipts(false);
                      setShowRecallQuotes(false);
                    }}
                    aria-label="POS Transaction Mode"
                    className={`px-3 py-1.5 rounded border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-blue-500 ${tillTheme.tabActive}`}
                  >
                    <option value="SALES">Tax Invoice (Sales)</option>
                    <option value="QUOTATION">Quotation</option>
                    <option value="RETURNS">Returns / Credit Note</option>
                    <option value="SHIFTS">Shift Reports</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {mode === 'SALES' && (
                  <button
                    type="button"
                    onClick={() => setShowRecallQuotes((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-white/60 bg-white/90 text-[#1e1b4b] text-xs font-bold shadow-xs hover:bg-white"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>Recall Quote ({openQuotes.length})</span>
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showRecallQuotes ? 'rotate-180' : ''}`} />
                  </button>
                )}

                {mode === 'RETURNS' && (
                  <button
                    type="button"
                    onClick={() => setShowRecallReceipts((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-white/60 bg-white/90 text-[#7f1d1d] text-xs font-bold shadow-xs hover:bg-white"
                  >
                    <Receipt className="h-3.5 w-3.5" />
                    <span>Recall Receipt</span>
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showRecallReceipts ? 'rotate-180' : ''}`} />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowOptionsDropdown((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-white/60 bg-white/90 text-slate-900 text-xs font-bold shadow-xs hover:bg-white"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-slate-600" />
                  <span>Options ({posCurrency}{overallDiscountPct > 0 ? ` • ${overallDiscountPct}% Off` : ''})</span>
                  <ChevronDown className={`h-3 w-3 transition-transform ${showOptionsDropdown ? 'rotate-180' : ''}`} />
                </button>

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

            {/* Pop-Down Till Options Card (Hides Currency, Order No, Overall Discount % until clicked) */}
            {showOptionsDropdown && (
              <div className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border-2 border-slate-400 shadow-xl p-3 text-xs z-30">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-200 dark:border-slate-700">
                  <span className="font-bold">Till Transaction Options</span>
                  <button type="button" onClick={() => setShowOptionsDropdown(false)}>
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold mb-1">Currency</label>
                    <select
                      value={posCurrency}
                      onChange={(e) => {
                        const nextCurr = e.target.value;
                        setPosCurrency(nextCurr);
                        const nextRate =
                          session?.currencies.find((c) => c.code === nextCurr)?.unitsPerBase ?? 1;
                        setCart((prev) =>
                          prev.map((item) => {
                            const p = products.find((x) => x.id === item.productId);
                            if (!p) return item;
                            const baseP =
                              selectedCustomer?.priceLevel === 'WHOLESALE' && (p.wholesalePrice ?? 0) > 0
                                ? Number(p.wholesalePrice)
                                : p.sellingPrice;
                            return { ...item, price: Number((baseP * nextRate).toFixed(2)) };
                          })
                        );
                      }}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                    >
                      {session?.currencies.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code} — {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Order Number / Ref</label>
                    <input
                      value={orderNumber}
                      onChange={(e) => setOrderNumber(e.target.value)}
                      placeholder="Optional ref..."
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">
                      Overall Discount % {!canOverridePriceOrDiscount && <span className="text-[10px] text-amber-600">(Admin Only)</span>}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      disabled={!canOverridePriceOrDiscount}
                      value={overallDiscountPct}
                      onChange={(e) => setOverallDiscountPct(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num font-bold disabled:opacity-50"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Pop-Down Customer Details Card (Only visible when clicked) */}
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

            {/* Recall Quote Pop-Down (Sales Mode Only, Shared with 263 Accounts) */}
            {mode === 'SALES' && showRecallQuotes && (
              <div className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-lg border-2 border-indigo-300 shadow-lg p-3 text-xs">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-bold text-black dark:text-white">
                    Recall Open Quotation (from 263 Accounts or 263 POS) into Tax Invoice
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowRecallQuotes(false)}
                    className="text-slate-500 font-semibold"
                  >
                    Close
                  </button>
                </div>
                <div className="max-h-44 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 text-left">
                      <tr>
                        <th className="p-2">Quote #</th>
                        <th className="p-2">Date</th>
                        <th className="p-2">Customer</th>
                        <th className="p-2 text-right">Total</th>
                        <th className="p-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {openQuotes.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="p-4 text-center text-slate-500">
                            No open quotations waiting for conversion.
                          </td>
                        </tr>
                      ) : (
                        openQuotes.map((q) => (
                          <tr key={q.id} className="border-t border-slate-100 dark:border-slate-800">
                            <td className="p-2 font-mono-num font-bold">{q.docNumber}</td>
                            <td className="p-2 font-mono-num text-slate-500">
                              {new Date(q.docDate).toLocaleDateString()}
                            </td>
                            <td className="p-2">{q.customer.name}</td>
                            <td className="p-2 text-right font-mono-num font-semibold">
                              {formatMoney(q.totalForeign, q.currencyCode)}
                            </td>
                            <td className="p-2 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  selectCustomer(q.customerId);
                                  setOrderNumber(q.docNumber);
                                  setOverallDiscountPct(q.overallDiscountPct || 0);
                                  setRecalledQuoteId(q.id);
                                  setCart(
                                    q.lines
                                      .filter((l) => l.productId)
                                      .map((l) => ({
                                        productId: l.productId!,
                                        code: l.itemCode,
                                        name: l.description,
                                        qty: l.qty,
                                        price: l.unitPriceForeign,
                                        discountPct: l.discountPct,
                                        taxRate: l.taxRate,
                                      }))
                                  );
                                  setShowRecallQuotes(false);
                                  notify(`Loaded ${q.docNumber} into 263 POS. Complete tender to issue next Tax Invoice.`);
                                }}
                                className="px-2.5 py-1 rounded bg-indigo-600 text-white text-[11px] font-semibold"
                              >
                                Load Quote
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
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
                            <td className="p-2 text-right space-x-1.5">
                              <button
                                type="button"
                                onClick={() => void handleRefund(s.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold"
                              >
                                <RotateCcw className="h-3 w-3" /> Refund
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleVoidSale(s.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 text-white text-[11px] font-semibold"
                              >
                                Void
                              </button>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Compact Document Info + Digital Readouts (Currency / Order / Discount neatly inside Options dropdown) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-stretch">
              <div className="lg:col-span-4 bg-white/85 dark:bg-slate-900/90 text-slate-900 dark:text-slate-100 rounded border border-black/25 p-2 space-y-1 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-black dark:text-slate-300">Document Number</span>
                  <span
                    title="Shared sequence across 263 POS & 263 Accounts"
                    className="font-mono-num font-bold px-2 py-0.5 bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded min-w-[115px] text-center"
                  >
                    {editingDocNumber && mode === 'QUOTATION'
                      ? `${editingDocNumber} (EDIT)`
                      : mode === 'QUOTATION'
                        ? nextNumbers.QUOTATION || 'QT-*Auto*'
                        : mode === 'RETURNS'
                          ? nextNumbers.CREDIT_NOTE || 'CN-*Auto*'
                          : nextNumbers.TAX_INVOICE || 'INV-*Auto*'}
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
                <div className="flex items-center justify-between gap-1.5">
                  <span className="font-semibold text-black dark:text-slate-300 shrink-0">Salesman</span>
                  <select
                    value={salesmanCode}
                    onChange={(e) => handleSalesmanChange(e.target.value)}
                    className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold text-[11px]"
                  >
                    {SALESMAN_SLOTS.map((slot) => (
                      <option key={slot.code} value={slot.code}>
                        {slot.label}
                      </option>
                    ))}
                  </select>
                  <input
                    value={salesmanName}
                    onChange={(e) => setSalesmanName(e.target.value)}
                    placeholder="Rep name..."
                    className="flex-1 min-w-0 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium text-blue-700 dark:text-blue-300 focus:outline-none"
                  />
                </div>
              </div>

              <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-3 gap-2">
                <div className="col-span-2 sm:col-span-1 bg-white/95 dark:bg-slate-900 text-black dark:text-white rounded border border-black/30 p-2 flex flex-col justify-between text-right min-w-0">
                  <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">Total Due</div>
                  <div className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono-num truncate">
                    {formatMoney(cartTotals.total, baseCurr)}
                  </div>
                </div>

                <div className="bg-white/95 dark:bg-slate-900 text-black dark:text-white rounded border border-black/30 p-2 flex flex-col justify-between text-right min-w-0">
                  <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                    Tendered {totalTenderedEntered > 0 ? '(Entered)' : ''}
                  </div>
                  <div className="text-base sm:text-2xl lg:text-3xl font-bold font-mono-num text-blue-700 dark:text-emerald-400 truncate">
                    {formatMoney(mode === 'QUOTATION' ? 0 : displayTendered, baseCurr)}
                  </div>
                </div>

                <div className="bg-white/95 dark:bg-slate-900 text-black dark:text-white rounded border border-black/30 p-2 flex flex-col justify-between text-right min-w-0">
                  <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">Change</div>
                  <div className="text-base sm:text-2xl lg:text-3xl font-bold font-mono-num text-amber-700 dark:text-amber-400 truncate">
                    {formatMoney(mode === 'QUOTATION' ? 0 : changeDue, baseCurr)}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Customer / CASH Banner Strip */}
          <div className={`px-3 sm:px-4 py-1 border-y flex flex-wrap items-center justify-between gap-1.5 text-xs font-bold ${tillTheme.bannerBar}`}>
            <span>
              {custDetails.name || selectedCustomer?.name || 'CASH'}
              {salesmanName ? ` • ${salesmanCode.replace('SALES', 'Sales ')} (${salesmanName})` : ''}
            </span>
            <span className="font-mono-num">
              Inclusive Net: {formatMoney(cartTotals.total, baseCurr)}
            </span>
          </div>

          {/* Full-Width Search / Scan POS Grid (No exposed item catalogue list) */}
          <div className="bg-white dark:bg-slate-900 flex flex-col">
            <div className="relative px-3 py-2.5 bg-blue-50/90 dark:bg-slate-800 border-b-2 border-blue-500/70 flex items-center gap-2">
              <span className="hidden sm:inline px-2 py-0.5 rounded bg-blue-700 text-white text-[10px] font-bold uppercase tracking-wide shrink-0">
                Code / Barcode
              </span>
              <Search className="h-4 w-4 text-blue-600 shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleBarcodeEnter}
                placeholder="Scan barcode or type item code / description (press Enter to add)..."
                className="flex-1 min-w-0 bg-white dark:bg-slate-900 px-2.5 py-1 rounded border border-blue-300 dark:border-blue-700 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => setShowItemSearchModal(true)}
                className="inline-flex items-center gap-1 px-3 py-1 rounded bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold shrink-0 shadow-xs"
                title="Open Alphabetical Inventory Search"
              >
                <Search className="h-3.5 w-3.5" />
                <span>Search A–Z</span>
              </button>
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}

              {/* Search-only pop-down results (only visible while user types a search query) */}
              {searchMatches.length > 0 && (
                <div className="absolute left-3 right-3 top-full mt-1 bg-white dark:bg-slate-900 border-2 border-slate-300 dark:border-slate-700 rounded-lg shadow-xl z-20 max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {searchMatches.map((p) => {
                    const isBlocked = activeRestrictedIds.has(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          addToCart(p);
                          if (!isBlocked) setQuery('');
                        }}
                        className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-3 ${
                          isBlocked
                            ? 'bg-red-50/70 dark:bg-red-950/30 opacity-75 cursor-not-allowed'
                            : 'hover:bg-blue-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                            {p.code}
                          </span>
                          <span className="truncate font-medium">{p.name}</span>
                          {p.barcode && (
                            <span className="text-[10px] font-mono-num text-slate-400">[{p.barcode}]</span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          {isBlocked ? (
                            <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300 text-[10px] font-bold">
                              Restricted ({salesmanCode.replace('SALES', 'Sales ')})
                            </span>
                          ) : (
                            <>
                              <span className="text-[11px] text-slate-500 font-mono-num">
                                Stock: {p.isService ? 'Svc' : p.totalOnHand}
                              </span>
                              <span className="font-mono-num font-bold text-blue-600 dark:text-blue-400">
                                {formatMoney(p.sellingPrice, baseCurr)}
                              </span>
                            </>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="overflow-x-auto min-h-[240px]">
              <table className="w-full text-xs">
                <thead className="bg-slate-100 dark:bg-slate-800 border-b border-slate-300 dark:border-slate-700 text-black dark:text-slate-200">
                  <tr>
                    <th className="p-2.5 text-left">Code</th>
                    <th className="p-2.5 text-center">Quantity</th>
                    <th className="p-2.5 text-left">Description</th>
                    <th className="p-2.5 text-right">Inclusive Price</th>
                    <th className="p-2.5 text-right">Discount %</th>
                    <th className="p-2.5 text-right">Inclusive Net</th>
                    <th className="p-2.5 w-8"></th>
                  </tr>
                </thead>
                <tbody>
                  {cart.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-16 text-center text-slate-400">
                        {mode === 'RETURNS'
                          ? 'Scan barcode or search item code above to process a Return / Credit Note, or click Recall Receipt.'
                          : mode === 'QUOTATION'
                          ? 'Scan barcode or search item code above to build a POS Quotation.'
                          : 'Scan barcode or search item code above to add items to the Till.'}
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
                                className="w-14 text-center font-mono-num font-bold bg-transparent"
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
                          <td className="p-2 text-right font-mono-num">
                            {canOverridePriceOrDiscount ? (
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={item.price}
                                onChange={(e) =>
                                  setCart((prev) =>
                                    prev.map((x) =>
                                      x.productId === item.productId
                                        ? { ...x, price: Math.max(0, Number(e.target.value) || 0) }
                                        : x
                                    )
                                  )
                                }
                                className="w-20 text-right font-mono-num bg-slate-50 dark:bg-slate-800 px-1.5 py-0.5 rounded border border-blue-300 dark:border-blue-700"
                              />
                            ) : (
                              formatMoney(item.price, baseCurr)
                            )}
                          </td>
                          <td className="p-2 text-right">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step="0.5"
                              disabled={!canOverridePriceOrDiscount}
                              title={canOverridePriceOrDiscount ? 'Admin discount %' : 'Admin account only'}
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
                              className="w-14 text-right font-mono-num bg-slate-50 dark:bg-slate-800 px-1.5 py-0.5 rounded disabled:opacity-50"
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

            {/* Last Transaction Banner + Total Tax Strip */}
            <div className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 border-t border-slate-300 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 text-[11px]">
              <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300">
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => setCart((prev) => prev.slice(0, -1))}
                  className="hover:underline font-semibold disabled:opacity-40"
                >
                  Delete Line &lt;Ctrl D&gt;
                </button>
                {lastReceipt && (
                  <span className="inline-flex flex-wrap items-center gap-1.5 px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-black dark:text-white font-semibold">
                    <span>
                      Last {lastReceipt.saleType === 'REFUND' ? 'Credit Note' : 'Tax Invoice'}:{' '}
                      <strong className="font-mono-num">{lastReceipt.receiptNumber}</strong> (
                      {formatMoney(lastReceipt.totalForeign, lastReceipt.currencyCode)})
                    </span>
                    <button
                      type="button"
                      onClick={() => printThermalReceipt(lastReceipt, '80mm', true)}
                      className="text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-0.5 font-semibold"
                    >
                      <Receipt className="h-3 w-3" /> 80mm
                    </button>
                    <button
                      type="button"
                      onClick={() => printThermalReceipt(lastReceipt, '58mm', true)}
                      className="text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-0.5 font-semibold"
                    >
                      58mm
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openPosA4Preview(
                          posSaleToPrintableDoc(lastReceipt),
                          { posSaleId: lastReceipt.id },
                          { autoPrint: true, isReprint: true }
                        )
                      }
                      className="text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-0.5"
                    >
                      <Printer className="h-3 w-3" /> Print A4
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadPosA4Pdf(
                          posSaleToPrintableDoc(lastReceipt),
                          { posSaleId: lastReceipt.id },
                          true
                        )
                      }
                      className="text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-0.5"
                    >
                      <Download className="h-3 w-3" /> Save PDF
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openPosA4Preview(
                          posSaleToPrintableDoc(lastReceipt),
                          { posSaleId: lastReceipt.id },
                          { autoPrint: false, isReprint: false }
                        )
                      }
                      className="text-slate-700 dark:text-slate-300 hover:underline inline-flex items-center gap-0.5"
                    >
                      Preview
                    </button>
                    <button
                      type="button"
                      disabled={sendingDocEmail}
                      onClick={() =>
                        void emailPosSale(
                          posSaleToPrintableDoc(lastReceipt),
                          'A4_PDF',
                          { posSaleId: lastReceipt.id }
                        )
                      }
                      className="text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-0.5 disabled:opacity-50"
                    >
                      <Mail className="h-3 w-3" /> Email PDF
                    </button>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3 font-mono-num">
                {session?.company.vatEnabled && (
                  <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 font-sans font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeVat}
                      onChange={(e) => toggleIncludeVat(e.target.checked)}
                      className="h-3.5 w-3.5 accent-blue-600"
                    />
                    <span>Add 15% VAT</span>
                  </label>
                )}
                <div>
                  <span className="text-slate-600 dark:text-slate-300 mr-2">Total Tax:</span>
                  <strong className="text-black dark:text-white">{formatMoney(cartTotals.tax, baseCurr)}</strong>
                </div>
              </div>
            </div>
          </div>

          {/* Bottom 263 POS Chrome Bar: 5 Clean Payment Columns (with Dropdown for Extra Wallets/Bank) + <F12> Reprint & Edit */}
          <div className={`p-2.5 border-t border-black/25 space-y-2 ${tillTheme.chromeBand}`}>
            {mode === 'QUOTATION' ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold">
                  {editingDocNumber
                    ? `Editing ${editingDocNumber} — updates saved draft without affecting inventory.`
                    : 'Quotation Mode — generates Customer Quotation & A4 printout without deducting stock.'}
                </span>
                <div className="flex items-center gap-2">
                  {editingDocId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingDocId(null);
                        setEditingDocNumber(null);
                        setCart([]);
                      }}
                      className="px-3 py-2 rounded border border-slate-400 bg-white text-slate-900 text-xs font-bold"
                    >
                      New Blank Quote
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={cart.length === 0}
                    onClick={() => void savePosQuotation()}
                    className={`inline-flex items-center gap-2 py-2 px-5 rounded border font-bold text-xs shadow-xs disabled:opacity-45 ${tillTheme.btnTile}`}
                  >
                    <FileText className="h-4 w-4" />
                    <span>
                      &lt;F5 / F9&gt; {editingDocId ? `Update ${editingDocNumber}` : 'Save & Print A4 Quotation'}
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1.5">
                  {/* 1. Cash <F2> (Manual Entry Required) */}
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      disabled={cart.length === 0}
                      onClick={() => void handlePaymentTabPress('CASH')}
                      className={`flex flex-col items-center justify-center py-1.5 px-2 rounded border text-xs font-bold shadow-xs disabled:opacity-45 transition-colors ${tillTheme.btnTile}`}
                    >
                      <div className="flex items-center gap-1">
                        {tenderIcon('CASH')}
                        <span>&lt;F2&gt;</span>
                      </div>
                      <span>{mode === 'RETURNS' ? 'Cash Refund' : 'Cash'}</span>
                    </button>
                    <input
                      ref={cashInputRef}
                      type="number"
                      step="0.01"
                      min={0}
                      disabled={mode === 'RETURNS'}
                      value={tenderAmounts.CASH}
                      onChange={(e) =>
                        setTenderAmounts((prev) => ({ ...prev, CASH: e.target.value }))
                      }
                      placeholder={mode === 'RETURNS' ? 'Auto' : 'Enter Cash 0.00'}
                      className="w-full px-2 py-1 rounded border border-black/30 bg-white dark:bg-slate-900 text-black dark:text-white text-right text-xs font-mono-num font-bold focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                    />
                  </div>

                  {/* 2. EcoCash <F3> (Auto-fills Charged Amount when Clicked) */}
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      disabled={cart.length === 0}
                      onClick={() => void handlePaymentTabPress('ECOCASH')}
                      className={`flex flex-col items-center justify-center py-1.5 px-2 rounded border text-xs font-bold shadow-xs disabled:opacity-45 transition-colors ${tillTheme.btnTile}`}
                    >
                      <div className="flex items-center gap-1">
                        {tenderIcon('ECOCASH')}
                        <span>&lt;F3&gt;</span>
                      </div>
                      <span>EcoCash</span>
                    </button>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      disabled={mode === 'RETURNS'}
                      value={tenderAmounts.ECOCASH}
                      onChange={(e) =>
                        setTenderAmounts((prev) => ({ ...prev, ECOCASH: e.target.value }))
                      }
                      placeholder={mode === 'RETURNS' ? 'Auto' : 'Auto on tap'}
                      className="w-full px-2 py-1 rounded border border-black/30 bg-white dark:bg-slate-900 text-black dark:text-white text-right text-xs font-mono-num font-bold focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                    />
                  </div>

                  {/* 3. Card <F4> (Auto-fills Charged Amount when Clicked) */}
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      disabled={cart.length === 0}
                      onClick={() => void handlePaymentTabPress('CARD')}
                      className={`flex flex-col items-center justify-center py-1.5 px-2 rounded border text-xs font-bold shadow-xs disabled:opacity-45 transition-colors ${tillTheme.btnTile}`}
                    >
                      <div className="flex items-center gap-1">
                        {tenderIcon('CARD')}
                        <span>&lt;F4&gt;</span>
                      </div>
                      <span>Card</span>
                    </button>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      disabled={mode === 'RETURNS'}
                      value={tenderAmounts.CARD}
                      onChange={(e) =>
                        setTenderAmounts((prev) => ({ ...prev, CARD: e.target.value }))
                      }
                      placeholder={mode === 'RETURNS' ? 'Auto' : 'Auto on tap'}
                      className="w-full px-2 py-1 rounded border border-black/30 bg-white dark:bg-slate-900 text-black dark:text-white text-right text-xs font-mono-num font-bold focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                    />
                    {(Number(tenderAmounts.CARD || 0) > 0 || cardSwipeRef.trim().length > 0) && mode === 'SALES' && (
                      <input
                        type="text"
                        value={cardSwipeRef}
                        onChange={(e) => setCardSwipeRef(e.target.value)}
                        placeholder="EcoCash / Swipe Receipt # *"
                        className="w-full px-2 py-0.5 rounded border border-amber-500 bg-amber-50 text-slate-900 text-[10px] font-mono-num font-bold focus:outline-none"
                      />
                    )}
                  </div>

                  {/* 4. Dropdown Payment Channel (Bank Trans / ZIPIT / InnBucks / OneMoney) */}
                  {(() => {
                    const extraMeta =
                      EXTRA_DIGITAL_TENDERS.find((x) => x.method === extraTenderMethod) ??
                      EXTRA_DIGITAL_TENDERS[0];
                    return (
                      <div className="flex flex-col gap-1">
                        <div className={`flex flex-col items-center justify-center py-1 px-1.5 rounded border text-xs font-bold shadow-xs ${tillTheme.btnTile}`}>
                          <div className="w-full flex items-center justify-between gap-1">
                            <button
                              type="button"
                              disabled={cart.length === 0}
                              onClick={() => void handlePaymentTabPress(extraMeta.method)}
                              className="flex-1 flex items-center justify-center gap-1 text-xs font-bold disabled:opacity-45"
                            >
                              {tenderIcon(extraMeta.method)}
                              <span>&lt;{extraMeta.fkey}&gt; {extraMeta.label}</span>
                            </button>
                          </div>
                          <select
                            aria-label="Other payment method"
                            value={extraMeta.method}
                            onChange={(e) => setExtraTenderMethod(e.target.value as TenderMethod)}
                            className="mt-0.5 w-full bg-white/85 text-slate-900 rounded px-1 py-0 text-[10px] font-semibold border border-black/20 focus:outline-none"
                          >
                            {EXTRA_DIGITAL_TENDERS.map((opt) => (
                              <option key={opt.method} value={opt.method}>
                                {opt.label} ({opt.fkey})
                              </option>
                            ))}
                          </select>
                        </div>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          disabled={mode === 'RETURNS'}
                          value={tenderAmounts[extraMeta.method]}
                          onChange={(e) =>
                            setTenderAmounts((prev) => ({
                              ...prev,
                              [extraMeta.method]: e.target.value,
                            }))
                          }
                          placeholder={mode === 'RETURNS' ? 'Auto' : 'Auto on tap'}
                          className="w-full px-2 py-1 rounded border border-black/30 bg-white dark:bg-slate-900 text-black dark:text-white text-right text-xs font-mono-num font-bold focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                        />
                      </div>
                    );
                  })()}

                  {/* 5. On Account <F9> (Auto-fills Charged Amount when Clicked) */}
                  <div className="flex flex-col gap-1 col-span-2 sm:col-span-1">
                    <button
                      type="button"
                      disabled={cart.length === 0}
                      onClick={() => void handlePaymentTabPress('CREDIT_ACCOUNT')}
                      className={`flex flex-col items-center justify-center py-1.5 px-2 rounded border text-xs font-bold shadow-xs disabled:opacity-45 transition-colors ${tillTheme.btnTile}`}
                    >
                      <div className="flex items-center gap-1">
                        {tenderIcon('CREDIT_ACCOUNT')}
                        <span>&lt;F9&gt;</span>
                      </div>
                      <span>{mode === 'RETURNS' ? 'On Account (Credit)' : 'On Account'}</span>
                    </button>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      disabled={mode === 'RETURNS'}
                      value={tenderAmounts.CREDIT_ACCOUNT}
                      onChange={(e) =>
                        setTenderAmounts((prev) => ({ ...prev, CREDIT_ACCOUNT: e.target.value }))
                      }
                      placeholder={mode === 'RETURNS' ? 'Auto' : 'Auto on tap'}
                      className="w-full px-2 py-1 rounded border border-black/30 bg-white dark:bg-slate-900 text-black dark:text-white text-right text-xs font-mono-num font-bold focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                    />
                  </div>
                </div>

                {mode === 'SALES' && enteredPayments.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded bg-black/20 text-xs font-semibold">
                    <span>
                      Entered Tender Total:{' '}
                      <strong className="font-mono-num">{formatMoney(totalTenderedEntered, baseCurr)}</strong>
                      {' • '}
                      Remaining:{' '}
                      <strong className="font-mono-num">
                        {formatMoney(Math.max(0, cartTotals.total - totalTenderedEntered), baseCurr)}
                      </strong>
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={clearTenders}
                        className="px-2.5 py-1 rounded bg-white/15 hover:bg-white/25 text-[11px]"
                      >
                        Clear Amounts
                      </button>
                      <button
                        type="button"
                        disabled={cart.length === 0 || totalTenderedEntered + 0.01 < cartTotals.total}
                        onClick={() => void submitSplitSale()}
                        className="inline-flex items-center gap-1 px-3.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold disabled:opacity-45"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Complete Sale
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Bottom 263 POS Utility Strip: <F12> Reprint | Edit | Clear/Next */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-black/15">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleOpenReprintModal()}
                  className="px-3.5 py-1 rounded border border-black/30 bg-white/90 hover:bg-white text-slate-900 text-[11px] font-bold shadow-xs inline-flex items-center gap-1.5"
                >
                  <Printer className="h-3.5 w-3.5 text-blue-700" />
                  <span>&lt;F12&gt; Reprint</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenEditModal()}
                  className="px-3.5 py-1 rounded border border-black/30 bg-white/90 hover:bg-white text-slate-900 text-[11px] font-bold shadow-xs inline-flex items-center gap-1.5"
                >
                  <Pencil className="h-3.5 w-3.5 text-indigo-700" />
                  <span>Edit Document</span>
                </button>
              </div>
              <span className="text-[11px] font-medium opacity-85">
                {custDetails.name || selectedCustomer?.name || tillTheme.labelTag}
              </span>
            </div>
          </div>
        </div>
      ) : (
        /* Shift Reports View (Query-First Privacy) */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
              <span>Mode:</span>
              <select
                value={mode}
                onChange={(e) =>
                  setMode(e.target.value as 'QUOTATION' | 'SALES' | 'RETURNS' | 'SHIFTS')
                }
                aria-label="POS Mode"
                className="px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="QUOTATION">Quotation</option>
                <option value="SALES">Sales</option>
                <option value="RETURNS">Returns / Credit Note</option>
                <option value="SHIFTS">Shift Reports</option>
              </select>
            </label>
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
                    <th className="py-2 text-right">Paid Out</th>
                    <th className="py-2 text-right">Expected Cash</th>
                    <th className="py-2 text-right">Variance</th>
                    <th className="py-2 text-right">Supervisor Sign-Off</th>
                  </tr>
                </thead>
                <tbody>
                  {shifts.map((sh) => (
                    <tr key={sh.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                      <td className="py-2 font-mono-num font-bold">{sh.shiftNumber}</td>
                      <td className="py-2">{sh.cashier.name}</td>
                      <td className="py-2">{sh.status}</td>
                      <td className="py-2 text-right font-mono-num">{formatMoney(sh.totalSalesBase, companyBaseCurr)}</td>
                      <td className="py-2 text-right font-mono-num text-rose-600">{formatMoney(sh.totalRefundsBase, companyBaseCurr)}</td>
                      <td className="py-2 text-right font-mono-num text-amber-600">{formatMoney(sh.cashPaidOutBase ?? 0, companyBaseCurr)}</td>
                      <td className="py-2 text-right font-mono-num">{formatMoney(sh.expectedCashBase, companyBaseCurr)}</td>
                      <td className="py-2 text-right font-mono-num">
                        {sh.cashVarianceBase !== null ? formatMoney(sh.cashVarianceBase, companyBaseCurr) : '—'}
                      </td>
                      <td className="py-2 text-right">
                        {sh.supervisorApprovedByName ? (
                          <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                            ✓ {sh.supervisorApprovedByName}
                          </span>
                        ) : sh.status === 'CLOSED' ? (
                          <button
                            type="button"
                            onClick={() => void handleApproveShift(sh.id)}
                            className="px-2 py-1 rounded bg-blue-600 text-white text-[11px] font-semibold"
                          >
                            Approve Cash-Up
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Alphabetical Inventory Item Search Window */}
      <SystematicSearchModal
        open={showItemSearchModal}
        title="Inventory Item Search — 263 POS"
        items={products}
        getKey={(p) => p.id}
        modes={[
          { id: 'code', label: 'Code', getSortValue: (p) => p.code },
          { id: 'description', label: 'Description', getSortValue: (p) => p.name },
          { id: 'barcode', label: 'Barcode', getSortValue: (p) => p.barcode || p.code },
        ]}
        getSearchableText={(p) => `${p.code} ${p.name} ${p.barcode || ''}`}
        columns={[
          { id: 'code', label: 'Code', render: (p) => <span className="font-mono-num font-bold">{p.code}</span> },
          { id: 'desc', label: 'Description', render: (p) => p.name },
          {
            id: 'price',
            label: 'Price',
            align: 'right',
            render: (p) => formatMoney(getProductPriceForCustomer(p, selectedCustomer), baseCurr),
          },
          {
            id: 'hand',
            label: 'Qty On Hand',
            align: 'right',
            render: (p) => (p.isService ? 'Svc' : String(p.totalOnHand)),
          },
        ]}
        onSelect={(item) => {
          addToCart(item);
          setShowItemSearchModal(false);
        }}
        onClose={() => setShowItemSearchModal(false)}
      />

      <WirelessPrinterModal
        open={showWirelessPrinterModal}
        onClose={() => setShowWirelessPrinterModal(false)}
        defaultRole="POS"
      />
    </AppShell>
  );
}
