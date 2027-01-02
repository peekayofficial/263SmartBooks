'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Save,
  Upload,
  RotateCcw,
  Building,
  Warehouse as WarehouseIcon,
  Printer,
  Plus,
  Trash2,
  UserPlus,
  ShieldCheck,
  Eye,
  EyeOff,
  KeyRound,
  Sliders,
  PackageX,
  CheckCircle2,
  Sparkles,
  X,
  Wifi,
  Bluetooth,
  Crown,
  Radio,
  Mail,
  Activity,
  Pencil,
} from 'lucide-react';
import {
  formatLicenseCode,
} from '@/lib/plans';
import { LicenseVoucherCard } from '@/components/LicenseVoucherCard';
import {
  downloadLicenseVoucherPdf,
  downloadLicenseVoucherPng,
  copyLicenseVoucherText,
  type LicenseVoucherPayload,
} from '@/lib/license-voucher';
import {
  scanBluetoothPrinters,
  scanSerialWirelessPrinter,
  scanUsbPrinters,
  scanNearbyWifiPrinters,
  sendEscPosOverBluetooth,
} from '@/lib/printer-wireless';
import type { UserRole } from '@prisma/client';
import { AppShell } from '@/components/AppShell';
import { useApp, type PrinterProfile } from '@/components/AppContext';
import {
  ALL_MODULES,
  ALL_OPERATIONS,
  ROLE_LABELS,
  deriveLegacyPermissionsFromMatrix,
  getDefaultModuleMatrixForRole,
  type ModuleKey,
  type ModulePermissionMatrix,
} from '@/lib/permissions';

interface StaffRow {
  id: string;
  username: string | null;
  email: string;
  name: string;
  salesCode: string | null;
  isActive: boolean;
  role: UserRole;
  branchAccessMode: string;
  allowedBranchIds: string[];
  maxDiscountPct: number;
  moduleMatrix: ModulePermissionMatrix;
}

interface ProductOption {
  id: string;
  code: string;
  name: string;
  sellingPrice: number;
}

type SalesmanSlotConfig = Record<string, { name?: string; restrictedProductIds?: string[] }>;

const SETTINGS_MODULES_ORDER: { key: ModuleKey; label: string }[] = ALL_MODULES.map((m) => ({
  key: m.key,
  label: m.label,
}));

const SALESMAN_SLOTS = Array.from({ length: 20 }, (_, i) => `SALES${i + 1}`);

function buildEmptyMatrix(role: UserRole): ModulePermissionMatrix {
  return JSON.parse(JSON.stringify(getDefaultModuleMatrixForRole(role))) as ModulePermissionMatrix;
}

function buildRestrictedMatrix(allowedKeys: ModuleKey[]): ModulePermissionMatrix {
  const base = buildEmptyMatrix('READ_ONLY_USER');
  for (const mod of ALL_MODULES) {
    for (const op of ALL_OPERATIONS) {
      base[mod.key][op.key] = false;
    }
  }
  for (const key of allowedKeys) {
    base[key].VIEW = true;
    base[key].CREATE = true;
    base[key].POST = true;
    base[key].PRINT = true;
    if (key === 'QUOTATIONS' || key === 'SALES_ORDERS' || key === 'CUSTOMER_ACCOUNTS') {
      base[key].EDIT = true;
    }
  }
  return base;
}

function generateStrongStaffPassword(): string {
  const uppers = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lowers = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$!*';
  const pick = (s: string) => s[Math.floor(Math.random() * s.length)];
  return `${pick(uppers)}${pick(lowers)}${pick(lowers)}${pick(digits)}${pick(digits)}${pick(symbols)}${pick(uppers)}${pick(lowers)}${pick(digits)}${pick(symbols)}`;
}

function makePrinterId(): string {
  return `prt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

export default function SettingsPage() {
  const { session, notify, refreshSession } = useApp();
  const [activeTab, setActiveTab] = useState<'USERS' | 'PRINTERS' | 'LICENSES' | 'BRANDING' | 'BRANCHES' | 'ADMIN_COMPANIES'>('USERS');
  const [showSalesmanSlotSection, setShowSalesmanSlotSection] = useState(false);
  const [showCreateUserSection, setShowCreateUserSection] = useState(false);
  const [mailForm, setMailForm] = useState({
    mode: 'GMAIL_SMTP' as 'GMAIL_SMTP' | 'CUSTOM_SMTP' | 'RESEND',
    smtpUser: '263smartbooks@gmail.com',
    smtpPass: '',
    smtpHost: 'smtp.gmail.com',
    smtpPort: '465',
    fromEmail: '263 Smart Books <263smartbooks@gmail.com>',
    resendApiKey: '',
    testTo: '263smartbooks@gmail.com',
  });
  const [savingMail, setSavingMail] = useState(false);
  const [testingMail, setTestingMail] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const applyHash = () => {
      const h = window.location.hash.replace('#', '').toUpperCase();
      if (h === 'PRINTERS' || h === 'LICENSES' || h === 'BRANDING' || h === 'BRANCHES' || h === 'USERS' || h === 'ADMIN_COMPANIES') {
        setActiveTab(h as 'USERS' | 'PRINTERS' | 'LICENSES' | 'BRANDING' | 'BRANCHES' | 'ADMIN_COMPANIES');
      }
    };
    const timer = window.setTimeout(applyHash, 0);
    window.addEventListener('hashchange', applyHash);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('hashchange', applyHash);
    };
  }, []);

  const [company, setCompany] = useState({
    name: '',
    tradingName: '',
    logoUrl: '/printcircuit-logo.png',
    address1: '',
    city: '',
    country: 'Zimbabwe',
    phone: '',
    email: '',
    website: '',
    taxNumber: '',
    vatNumber: '',
    defaultTaxRate: 15,
    vatEnabled: true,
    allowNegativeStock: false,
    fiscalYearStartMonth: 1,
    zimraIntegrationMode: 'ARCHITECTURAL_READY',
    accentColor: '#EC008C',
    secondaryColor: '#D8E4F0',
    bankDetailsText: '',
    footerNote: '',
    a4PrinterName: 'Default Office Printer (A4)',
    posPrinterName: 'Default Thermal Receipt Printer (80mm)',
    posPaperSize: '80mm' as '80mm' | '58mm' | 'A4',
    a4PaperSize: 'A4' as 'A4' | 'A4_LANDSCAPE' | 'LETTER',
    printCopies: 1,
    printMarginMm: 8,
    receiptFontScale: 'STANDARD' as 'COMPACT' | 'STANDARD' | 'LARGE',
    showLogoOnReceipt: true,
    showTaxBreakdown: true,
    autoPrintPosReceipt: false,
    autoPrintInvoice: false,
    autoOpenDrawer: false,
    printers: [] as PrinterProfile[],
  });

  const [newPrinter, setNewPrinter] = useState<{
    name: string;
    role: 'POS' | 'A4';
    connection: 'USB_SYSTEM' | 'NETWORK_IP' | 'BLUETOOTH' | 'PDF';
    address: string;
    paperSize: '80mm' | '58mm' | 'A4' | 'A4_LANDSCAPE' | 'LETTER';
    copies: number;
  }>({
    name: '',
    role: 'POS',
    connection: 'USB_SYSTEM',
    address: '',
    paperSize: '80mm',
    copies: 1,
  });

  const [branches, setBranches] = useState<{ id: string; code: string; name: string }[]>([]);
  const [warehouses, setWarehouses] = useState<{ id: string; code: string; name: string }[]>([]);
  const [sequences, setSequences] = useState<
    { id: string; docType: string; prefix: string; nextNumber: number; padding: number }[]
  >([]);
  const [newBranch, setNewBranch] = useState({ code: '', name: '' });
  const [newWh, setNewWh] = useState({ code: '', name: '' });

  // Staff & Salesmen Creation + Access Control state
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [showCreatePwd, setShowCreatePwd] = useState(true);
  const [manualUsername, setManualUsername] = useState(false);
  const [savingUser, setSavingUser] = useState(false);
  const [newUser, setNewUser] = useState({
    name: '',
    username: '',
    email: '',
    password: '',
    role: 'SALESPERSON' as UserRole,
    salesCode: 'SALES1',
    branchAccessMode: 'ALL' as 'ALL' | 'RESTRICTED',
    allowedBranchIds: [] as string[],
    maxDiscountPct: 5,
  });
  const [newMatrix, setNewMatrix] = useState<ModulePermissionMatrix>(() => buildEmptyMatrix('SALESPERSON'));

  const [editingStaff, setEditingStaff] = useState<(StaffRow & { newPassword?: string }) | null>(null);
  const [showEditPwd, setShowEditPwd] = useState(false);

  // Salesman Item Restrictions state
  const [salesmanSlot, setSalesmanSlot] = useState('SALES1');
  const [salesmanConfig, setSalesmanConfig] = useState<SalesmanSlotConfig>({});
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [savingRestrictions, setSavingRestrictions] = useState(false);

  // Company Terms & Conditions (Neon DB isolated per company)
  const [companyTerms, setCompanyTerms] = useState<
    { id?: string; sortOrder: number; title: string; body: string; isSystemDefault?: boolean }[]
  >([]);
  const [savingTerms, setSavingTerms] = useState(false);

  // Wireless Printer Scanner state
  const [showWirelessScanner, setShowWirelessScanner] = useState(false);
  const [scanSubnet, setScanSubnet] = useState('192.168.1');
  const [scanManualIp, setScanManualIp] = useState('');
  const [scanPort, setScanPort] = useState<'9100' | '631' | '80'>('9100');
  const [scanningWireless, setScanningWireless] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);
  const [discoveredPrinters, setDiscoveredPrinters] = useState<
    {
      id: string;
      name: string;
      connection: 'BLUETOOTH' | 'NETWORK_IP' | 'USB_SYSTEM';
      address: string;
      suggestedRole: 'POS' | 'A4';
      suggestedPaper: '80mm' | '58mm' | 'A4';
      detail: string;
    }[]
  >([]);

  // Plan & 24-Digit Licence PIN state (Customer redeem + Percival Admin generator)
  const [shopPlanState, setShopPlanState] = useState<{
    isPlatformAdmin: boolean;
    mailStatus?: {
      configured: boolean;
      source: string;
      provider: string;
      senderEmail: string | null;
      mode: string;
      smtpHost?: string;
      smtpPort?: number;
    };
    plan: { code: string; name: string };
    billingCycle: string;
    isOnTrial: boolean;
    trialDaysLeft: number;
    activatedByLicense: boolean;
    licenseExpiresAt: string | null;
    licenseKeys: {
      id: string;
      code: string;
      formattedCode: string;
      planCode: string;
      billingCycle: string;
      durationDays: number;
      issuedForLabel: string | null;
      status: string;
      redeemedCompanyName: string | null;
      createdAt: string;
    }[];
    popRequests: {
      id: string;
      companyName: string;
      requestedByName: string;
      planCode: string;
      billingCycle: string;
      amountUsd: number;
      paymentMethod: string;
      reference: string;
      status: string;
      createdAt: string;
    }[];
    allShops?: {
      id: string;
      name: string;
      tradingName: string | null;
      companyEmail?: string | null;
      phone?: string | null;
      city?: string | null;
      address1?: string | null;
      ownerUserId?: string | null;
      ownerUsername?: string | null;
      ownerName: string;
      ownerEmail: string | null;
      ownerEmailVerified?: boolean;
      ownerPassword?: string | null;
      lastLoginAt?: string | null;
      loggedInAt?: string | null;
      lastOnlineAt?: string | null;
      isOnlineNow?: boolean;
      isLoggedInNow?: boolean;
      planCode?: 'FREE' | 'BASIC' | 'BUSINESS' | 'PREMIUM';
      planName: string;
      billingCycle: string;
      isOnTrial: boolean;
      trialDaysLeft: number;
      isSuspended: boolean;
      productsCount: number;
      usersCount: number;
      salesCount: number;
      recentActivity?: {
        id: string;
        createdAt: string;
        actor: string;
        module: string;
        action: string;
        reference: string | null;
      }[];
      users?: {
        id: string;
        name: string;
        username: string | null;
        email?: string;
        emailVerified?: boolean;
        salesCode: string | null;
        role: string;
        isActive?: boolean;
        issuedPassword: string | null;
        lastLoginAt: string | null;
        lastOnlineAt?: string | null;
        isOnlineNow?: boolean;
      }[];
    }[];
  } | null>(null);
  const [pinEntry, setPinEntry] = useState('');
  const [redeemingPin, setRedeemingPin] = useState(false);
  const [adminPinForm, setAdminPinForm] = useState({
    planCode: 'BUSINESS' as 'BASIC' | 'BUSINESS' | 'PREMIUM',
    billingCycle: 'MONTHLY' as 'MONTHLY' | 'YEARLY',
    issuedForLabel: '',
  });
  const [generatingPin, setGeneratingPin] = useState(false);
  const [latestAdminVoucher, setLatestAdminVoucher] = useState<LicenseVoucherPayload | null>(null);
  const [sending5PmSales, setSending5PmSales] = useState(false);
  const [deleteCompanyModal, setDeleteCompanyModal] = useState<{
    shopId: string;
    shopName: string;
    adminPassword: string;
    approvalCode: string;
    codeSentHint: string | null;
    sendingCode: boolean;
    submitting: boolean;
  } | null>(null);
  const [companyEditModal, setCompanyEditModal] = useState<{
    shopId: string;
    name: string;
    tradingName: string;
    companyEmail: string;
    phone: string;
    city: string;
    address1: string;
    planCode: 'FREE' | 'BASIC' | 'BUSINESS' | 'PREMIUM';
    billingCycle: 'MONTHLY' | 'YEARLY';
    ownerUserId: string;
    ownerName: string;
    ownerEmail: string;
    ownerUsername: string;
    ownerNewPassword: string;
    markEmailVerified: boolean;
    saving: boolean;
  } | null>(null);
  const [platformUserModal, setPlatformUserModal] = useState<{
    userId: string;
    companyName: string;
    name: string;
    email: string;
    username: string;
    salesCode: string;
    newPassword: string;
    isActive: boolean;
    markEmailVerified: boolean;
    saving: boolean;
  } | null>(null);
  const [companyActivityModal, setCompanyActivityModal] = useState<{
    shopId: string;
    shopName: string;
    loading: boolean;
    logs: {
      id: string;
      createdAt: string;
      userName: string | null;
      username: string | null;
      module: string;
      action: string;
      reference: string | null;
      ipAddress: string | null;
    }[];
    sessions: {
      id: string;
      userName: string;
      userEmail: string;
      username: string | null;
      ipAddress: string | null;
      createdAt: string;
      lastActivityAt: string;
      revokedAt: string | null;
    }[];
    recentDocs: {
      id: string;
      docNumber: string;
      docType: string;
      status: string;
      currencyCode: string;
      totalForeign: number;
      createdAt: string;
    }[];
    recentPos: {
      id: string;
      receiptNumber: string;
      saleType: string;
      status: string;
      currencyCode: string;
      totalForeign: number;
      saleDate: string;
    }[];
  } | null>(null);

  const canManageUsers = Boolean(
    session?.role === 'SYSTEM_ADMIN' ||
      session?.role === 'BUSINESS_OWNER' ||
      session?.permissions?.canManageUsers
  );

  const effectiveTab = !canManageUsers && activeTab === 'USERS' ? 'PRINTERS' : activeTab;

  const loadSettings = useCallback(async () => {
    const res = await fetch('/api/settings', { cache: 'no-store' });
    if (!res.ok) return;
    const d = await res.json();
    if (d.company) {
      const tpl = (d.company.invoiceTemplateJson ?? {}) as Record<string, unknown>;
      setCompany({
        name: d.company.name ?? '',
        tradingName: d.company.tradingName ?? '',
        logoUrl: d.company.logoUrl || '/printcircuit-logo.png',
        address1: d.company.address1 ?? '',
        city: d.company.city ?? '',
        country: d.company.country ?? 'Zimbabwe',
        phone: d.company.phone ?? '',
        email: d.company.email ?? '',
        website: d.company.website ?? '',
        taxNumber: d.company.taxNumber ?? '',
        vatNumber: d.company.vatNumber ?? '',
        defaultTaxRate: Number(d.company.defaultTaxRate ?? 15),
        vatEnabled: Boolean(d.company.vatEnabled),
        allowNegativeStock: Boolean(d.company.allowNegativeStock),
        fiscalYearStartMonth: Number(d.company.fiscalYearStartMonth ?? 1),
        zimraIntegrationMode: d.company.zimraIntegrationMode ?? 'ARCHITECTURAL_READY',
        accentColor: (tpl.accentColor as string) || '#EC008C',
        secondaryColor: (tpl.secondaryColor as string) || '#D8E4F0',
        bankDetailsText: (tpl.bankDetailsText as string) ?? '',
        footerNote: (tpl.footerNote as string) ?? '',
        a4PrinterName: (tpl.a4PrinterName as string) ?? 'Default Office Printer (A4)',
        posPrinterName: (tpl.posPrinterName as string) ?? 'Default Thermal Receipt Printer (80mm)',
        posPaperSize: ((tpl.posPaperSize as string) as '80mm' | '58mm' | 'A4') ?? '80mm',
        a4PaperSize: ((tpl.a4PaperSize as string) as 'A4' | 'A4_LANDSCAPE' | 'LETTER') ?? 'A4',
        printCopies: Number(tpl.printCopies ?? 1),
        printMarginMm: Number(tpl.printMarginMm ?? 8),
        receiptFontScale: ((tpl.receiptFontScale as string) as 'COMPACT' | 'STANDARD' | 'LARGE') ?? 'STANDARD',
        showLogoOnReceipt: tpl.showLogoOnReceipt !== undefined ? Boolean(tpl.showLogoOnReceipt) : true,
        showTaxBreakdown: tpl.showTaxBreakdown !== undefined ? Boolean(tpl.showTaxBreakdown) : true,
        autoPrintPosReceipt: Boolean(tpl.autoPrintPosReceipt),
        autoPrintInvoice: Boolean(tpl.autoPrintInvoice),
        autoOpenDrawer: Boolean(tpl.autoOpenDrawer),
        printers: Array.isArray(tpl.printers) ? (tpl.printers as PrinterProfile[]) : [],
      });
    }
    setBranches(d.branches ?? []);
    setWarehouses(d.warehouses ?? []);
    setSequences(d.sequences ?? []);
    if (Array.isArray(d.companyTerms)) {
      setCompanyTerms(
        d.companyTerms.map((t: { id?: string; sortOrder: number; title: string; body: string; isSystemDefault?: boolean }, idx: number) => ({
          id: t.id,
          sortOrder: Number(t.sortOrder ?? idx + 1),
          title: t.title ?? '',
          body: t.body ?? '',
          isSystemDefault: Boolean(t.isSystemDefault),
        }))
      );
    }
  }, []);

  const loadUsersAndSalesmen = useCallback(async () => {
    const [uRes, posRes, prodRes] = await Promise.all([
      fetch('/api/users', { cache: 'no-store' }),
      fetch('/api/pos', { cache: 'no-store' }),
      fetch('/api/inventory/products', { cache: 'no-store' }),
    ]);
    if (uRes.ok) {
      const ud = await uRes.json();
      setStaff(ud.users ?? []);
    }
    if (posRes.ok) {
      const pd = await posRes.json();
      setSalesmanConfig((pd.salesmanSettings ?? {}) as SalesmanSlotConfig);
    }
    if (prodRes.ok) {
      const pr = await prodRes.json();
      setProducts(
        (pr.products ?? []).map((p: { id: string; code: string; name: string; sellingPrice: number }) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          sellingPrice: Number(p.sellingPrice),
        }))
      );
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      void loadSettings();
      if (canManageUsers) void loadUsersAndSalesmen();
    });
    return () => {
      active = false;
    };
  }, [loadSettings, loadUsersAndSalesmen, canManageUsers]);

  const loadPlanState = useCallback(async () => {
    const res = await fetch('/api/shop', { cache: 'no-store' });
    if (!res.ok) return;
    setShopPlanState(await res.json());
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadPlanState();
    });
    return () => {
      active = false;
    };
  }, [loadPlanState]);

  const formatPin18 = (raw: string) =>
    formatLicenseCode(raw.replace(/\D/g, '').slice(0, 24));

  const handleRedeemPinFromSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = pinEntry.replace(/\D/g, '');
    if (digits.length !== 18 && digits.length !== 24) {
      notify(`Please enter all 18 digits of your licence PIN (${digits.length}/18).`, 'error');
      return;
    }
    setRedeemingPin(true);
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'REDEEM_LICENSE_KEY', licenseCode: digits }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Failed to activate 18-digit licence PIN', 'error');
        return;
      }
      notify(`Activated ${d.plan.name} (${d.billingCycle}) cleanly!`);
      setPinEntry('');
      await loadPlanState();
      await refreshSession();
    } finally {
      setRedeemingPin(false);
    }
  };

  const handleAdminGeneratePin = async (override?: {
    planCode: 'BASIC' | 'BUSINESS' | 'PREMIUM';
    billingCycle: 'MONTHLY' | 'YEARLY';
    issuedForLabel?: string;
    popRequestId?: string;
  }) => {
    setGeneratingPin(true);
    try {
      const p = override ?? adminPinForm;
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'GENERATE_LICENSE_KEY',
          planCode: p.planCode,
          billingCycle: p.billingCycle,
          issuedForLabel: p.issuedForLabel || null,
          popRequestId: override?.popRequestId ?? null,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Failed to generate 18-digit PIN', 'error');
        return;
      }
      setLatestAdminVoucher({
        code: d.licenseKey.code,
        formattedCode: d.licenseKey.formattedCode,
        planCode: d.licenseKey.planCode,
        billingCycle: d.licenseKey.billingCycle,
        durationDays: d.licenseKey.durationDays,
        issuedForLabel: d.licenseKey.issuedForLabel,
        createdAt: d.licenseKey.createdAt,
      });
      notify(`18-Digit PIN Ready: ${d.licenseKey.formattedCode}`);
      if (!override) setAdminPinForm((prev) => ({ ...prev, issuedForLabel: '' }));
      await loadPlanState();
    } finally {
      setGeneratingPin(false);
    }
  };

  const handleSettingsControlShop = async (
    targetCompanyId: string,
    operation: 'SUSPEND' | 'ACTIVATE' | 'EXTEND_TRIAL_30D' | 'SWITCH_INTO_SHOP'
  ) => {
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'ADMIN_CONTROL_SHOP', targetCompanyId, operation }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to control shop', 'error');
      return;
    }
    if (operation === 'SWITCH_INTO_SHOP') {
      await refreshSession();
      notify(`Switched Admin control into "${d.shopName}".`);
      await loadPlanState();
      await loadSettings();
      return;
    }
    notify(`Shop updated (${operation}).`);
    await loadPlanState();
  };

  const handleOpenCompanyActivity = async (shopId: string, shopName: string) => {
    setCompanyActivityModal({
      shopId,
      shopName,
      loading: true,
      logs: [],
      sessions: [],
      recentDocs: [],
      recentPos: [],
    });
    try {
      const res = await fetch(`/api/shop?activityCompanyId=${encodeURIComponent(shopId)}`, {
        cache: 'no-store',
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Failed to load company activity', 'error');
        setCompanyActivityModal(null);
        return;
      }
      setCompanyActivityModal({
        shopId,
        shopName,
        loading: false,
        logs: d.activity?.logs ?? [],
        sessions: d.activity?.sessions ?? [],
        recentDocs: d.activity?.recentDocs ?? [],
        recentPos: d.activity?.recentPos ?? [],
      });
    } catch {
      notify('Unable to load company activity.', 'error');
      setCompanyActivityModal(null);
    }
  };

  const handleSettingsEditUserOrCompanyPassword = async (
    targetUserId: string,
    label: string,
    currentPwd?: string | null
  ) => {
    const nextPwd = window.prompt(
      `Enter new password for ${label} (minimum 6 characters):`,
      currentPwd || ''
    );
    if (!nextPwd || nextPwd.trim().length < 6) return;
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ADMIN_MANAGE_USER',
        targetUserId,
        operation: 'UPDATE',
        newPassword: nextPwd.trim(),
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to update password', 'error');
      return;
    }
    notify(`Password updated cleanly for ${label}.`);
    await loadPlanState();
  };

  const handleScanBluetoothPrinter = async () => {
    setScanningWireless(true);
    setScanNote('Scanning nearby Bluetooth wireless printers...');
    try {
      const res = await scanBluetoothPrinters();
      const discovered = res.printer;
      if (discovered) {
        setDiscoveredPrinters((prev) => [
          discovered,
          ...prev.filter((p) => p.address !== discovered.address),
        ]);
        notify(`Found Bluetooth printer "${discovered.name}".`);
      }
      setScanNote(res.message);
    } finally {
      setScanningWireless(false);
    }
  };

  const handleScanSerialPrinter = async () => {
    setScanningWireless(true);
    setScanNote('Scanning Bluetooth COM / serial wireless ports...');
    try {
      const res = await scanSerialWirelessPrinter();
      const discovered = res.printer;
      if (discovered) {
        setDiscoveredPrinters((prev) => [
          discovered,
          ...prev.filter((p) => p.address !== discovered.address),
        ]);
        notify(`Detected wireless serial printer "${discovered.name}".`);
      }
      setScanNote(res.message);
    } finally {
      setScanningWireless(false);
    }
  };

  const handleScanUsbPrinter = async () => {
    setScanningWireless(true);
    try {
      const res = await scanUsbPrinters();
      const discovered = res.printer;
      if (discovered) {
        setDiscoveredPrinters((prev) => [
          discovered,
          ...prev.filter((p) => p.id !== discovered.id),
        ]);
        notify(`Detected USB printer "${discovered.name}".`);
      }
      setScanNote(res.message);
    } finally {
      setScanningWireless(false);
    }
  };

  const handleScanWifiPrinters = async () => {
    setScanningWireless(true);
    setScanNote(`Scanning nearby Wi-Fi, mDNS (.local) & LAN (${scanSubnet}.x on port ${scanPort})...`);
    try {
      const res = await scanNearbyWifiPrinters({
        subnet: scanSubnet,
        manualIp: scanManualIp,
        port: scanPort,
      });
      if (res.found.length > 0) {
        setDiscoveredPrinters((prev) => [
          ...res.found,
          ...prev.filter((old) => !res.found.some((f) => f.id === old.id)),
        ]);
      }
      setScanNote(res.note);
    } finally {
      setScanningWireless(false);
    }
  };

  const handleConnectDiscoveredPrinter = async (item: (typeof discoveredPrinters)[number]) => {
    const hasSameDefault = company.printers.some((p) =>
      item.suggestedRole === 'POS' ? p.isDefaultPos : p.isDefaultA4
    );
    const created: PrinterProfile = {
      id: makePrinterId(),
      name: item.name,
      role: item.suggestedRole,
      connection: item.connection,
      address: item.address,
      paperSize: item.suggestedPaper,
      copies: 1,
      isDefaultPos: item.suggestedRole === 'POS' && !hasSameDefault,
      isDefaultA4: item.suggestedRole === 'A4' && !hasSameDefault,
    };
    const nextPrinters = [...company.printers, created];
    const nextOverrides: Partial<typeof company> = { printers: nextPrinters };
    if (created.isDefaultPos) nextOverrides.posPrinterName = created.name;
    if (created.isDefaultA4) nextOverrides.a4PrinterName = created.name;
    setCompany((prev) => ({ ...prev, ...nextOverrides }));
    await persistCompanySettings(nextOverrides, `Connected & saved wireless printer "${created.name}".`);
    setShowWirelessScanner(false);
  };

  const buildTemplatePayload = (overrides?: Partial<typeof company>) => {
    const merged = { ...company, ...overrides };
    return {
      accentColor: merged.accentColor,
      secondaryColor: merged.secondaryColor,
      headerStyle: 'PRINT_CIRCUIT_A4',
      showBankDetails: false,
      bankDetailsText: merged.bankDetailsText,
      footerNote: merged.footerNote,
      a4PrinterName: merged.a4PrinterName,
      posPrinterName: merged.posPrinterName,
      posPaperSize: merged.posPaperSize,
      a4PaperSize: merged.a4PaperSize,
      printCopies: Number(merged.printCopies || 1),
      printMarginMm: Number(merged.printMarginMm ?? 8),
      receiptFontScale: merged.receiptFontScale,
      showLogoOnReceipt: merged.showLogoOnReceipt,
      showTaxBreakdown: merged.showTaxBreakdown,
      autoPrintPosReceipt: merged.autoPrintPosReceipt,
      autoPrintInvoice: merged.autoPrintInvoice,
      autoOpenDrawer: merged.autoOpenDrawer,
      printers: merged.printers,
    };
  };

  const persistCompanySettings = async (overrides?: Partial<typeof company>, toastMsg?: string) => {
    const merged = { ...company, ...overrides };
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'UPDATE_COMPANY',
        payload: {
          name: merged.name,
          tradingName: merged.tradingName,
          logoUrl: merged.logoUrl,
          address1: merged.address1,
          city: merged.city,
          country: merged.country,
          phone: merged.phone,
          email: merged.email,
          website: merged.website,
          taxNumber: merged.taxNumber,
          vatNumber: merged.vatNumber,
          defaultTaxRate: merged.defaultTaxRate,
          vatEnabled: merged.vatEnabled,
          allowNegativeStock: merged.allowNegativeStock,
          fiscalYearStartMonth: merged.fiscalYearStartMonth,
          zimraIntegrationMode: merged.zimraIntegrationMode,
          invoiceTemplateJson: buildTemplatePayload(overrides),
        },
      }),
    });
    if (res.ok) {
      notify(toastMsg ?? 'Company settings, access & printing saved.');
      await refreshSession();
      return true;
    }
    const d = await res.json().catch(() => ({}));
    notify(d.error ?? 'Failed to save settings', 'error');
    return false;
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistCompanySettings();
  };

  const handleSaveTerms = async () => {
    const cleaned = companyTerms
      .map((t, idx) => ({
        sortOrder: idx + 1,
        title: t.title.trim(),
        body: t.body.trim(),
      }))
      .filter((t) => t.title && t.body);
    if (cleaned.length === 0) {
      notify('Add at least one Terms & Conditions entry before saving.', 'error');
      return;
    }
    setSavingTerms(true);
    try {
      const res = await fetch('/api/settings/terms', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SAVE_TERMS', items: cleaned }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(d.error ?? 'Failed to save Terms & Conditions', 'error');
        return;
      }
      if (Array.isArray(d.terms)) {
        setCompanyTerms(d.terms);
      }
      if (typeof d.formattedText === 'string') {
        setCompany((prev) => ({ ...prev, footerNote: d.formattedText }));
      }
      notify('Company Terms & Conditions saved to database.');
      await refreshSession();
    } finally {
      setSavingTerms(false);
    }
  };

  const handleRestoreDefaultTerms = async () => {
    setSavingTerms(true);
    try {
      const res = await fetch('/api/settings/terms', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'RESTORE_DEFAULTS' }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(d.error ?? 'Failed to restore default Terms & Conditions', 'error');
        return;
      }
      if (Array.isArray(d.terms)) {
        setCompanyTerms(d.terms);
      }
      if (typeof d.formattedText === 'string') {
        setCompany((prev) => ({ ...prev, footerNote: d.formattedText }));
      }
      notify('Restored 263 Smart Books system default Terms & Conditions.');
      await refreshSession();
    } finally {
      setSavingTerms(false);
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCompany((prev) => ({ ...prev, logoUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  // Printer manager handlers
  const handleAddPrinter = async () => {
    const cleanName = newPrinter.name.trim();
    if (!cleanName) {
      notify('Enter a printer name before adding.', 'error');
      return;
    }
    const hasSameRoleDefault = company.printers.some((p) =>
      newPrinter.role === 'POS' ? p.isDefaultPos : p.isDefaultA4
    );
    const created: PrinterProfile = {
      id: makePrinterId(),
      name: cleanName,
      role: newPrinter.role,
      connection: newPrinter.connection,
      address: newPrinter.address.trim() || undefined,
      paperSize: newPrinter.paperSize,
      copies: Math.max(1, Math.min(3, Number(newPrinter.copies) || 1)),
      isDefaultPos: newPrinter.role === 'POS' && !hasSameRoleDefault,
      isDefaultA4: newPrinter.role === 'A4' && !hasSameRoleDefault,
    };

    const nextPrinters = [...company.printers, created];
    const nextOverrides: Partial<typeof company> = { printers: nextPrinters };
    if (created.isDefaultPos) {
      nextOverrides.posPrinterName = created.name;
      if (created.paperSize === '80mm' || created.paperSize === '58mm' || created.paperSize === 'A4') {
        nextOverrides.posPaperSize = created.paperSize;
      }
    }
    if (created.isDefaultA4) {
      nextOverrides.a4PrinterName = created.name;
      if (
        created.paperSize === 'A4' ||
        created.paperSize === 'A4_LANDSCAPE' ||
        created.paperSize === 'LETTER'
      ) {
        nextOverrides.a4PaperSize = created.paperSize;
      }
    }

    setCompany((prev) => ({ ...prev, ...nextOverrides }));
    setNewPrinter({
      name: '',
      role: newPrinter.role,
      connection: 'USB_SYSTEM',
      address: '',
      paperSize: newPrinter.role === 'POS' ? '80mm' : 'A4',
      copies: 1,
    });
    await persistCompanySettings(nextOverrides, `Added printer "${cleanName}".`);
  };

  const handleSetDefaultPrinter = async (printer: PrinterProfile) => {
    const nextPrinters = company.printers.map((p) => {
      if (printer.role === 'POS') {
        return p.role === 'POS' ? { ...p, isDefaultPos: p.id === printer.id } : p;
      }
      return p.role === 'A4' ? { ...p, isDefaultA4: p.id === printer.id } : p;
    });
    const nextOverrides: Partial<typeof company> = { printers: nextPrinters };
    if (printer.role === 'POS') {
      nextOverrides.posPrinterName = printer.name;
      if (printer.paperSize === '80mm' || printer.paperSize === '58mm' || printer.paperSize === 'A4') {
        nextOverrides.posPaperSize = printer.paperSize;
      }
    } else {
      nextOverrides.a4PrinterName = printer.name;
      if (
        printer.paperSize === 'A4' ||
        printer.paperSize === 'A4_LANDSCAPE' ||
        printer.paperSize === 'LETTER'
      ) {
        nextOverrides.a4PaperSize = printer.paperSize;
      }
    }
    nextOverrides.printCopies = printer.copies;
    setCompany((prev) => ({ ...prev, ...nextOverrides }));
    await persistCompanySettings(nextOverrides, `Default ${printer.role} printer set to "${printer.name}".`);
  };

  const handleRemovePrinter = async (id: string) => {
    const nextPrinters = company.printers.filter((p) => p.id !== id);
    const nextOverrides: Partial<typeof company> = { printers: nextPrinters };
    setCompany((prev) => ({ ...prev, ...nextOverrides }));
    await persistCompanySettings(nextOverrides, 'Printer removed.');
  };

  const handleTestReceiptPrint = (printerOverride?: PrinterProfile) => {
    const targetName = printerOverride?.name ?? company.posPrinterName;
    if (printerOverride?.connection === 'BLUETOOTH') {
      void sendEscPosOverBluetooth([
        company.tradingName || company.name || '263 Smart Books',
        'WIRELESS BLUETOOTH TEST',
        `Printer: ${targetName}`,
        new Date().toLocaleString(),
        '--------------------------------',
        '263 POS Printer Ready',
      ]).then((sent) => {
        if (sent) notify(`Printed wireless Bluetooth test slip on ${targetName}.`);
      });
    }
    const paper = printerOverride?.paperSize ?? company.posPaperSize;
    const copies = printerOverride?.copies ?? company.printCopies;
    const widthMm = paper === '58mm' ? '52mm' : paper === 'A4' ? '190mm' : '72mm';
    const pageSize = paper === '58mm' ? '58mm auto' : paper === 'A4' ? 'A4 portrait' : '80mm auto';
    const fontSizePx =
      company.receiptFontScale === 'COMPACT' ? '10px' : company.receiptFontScale === 'LARGE' ? '14px' : '12px';
    const win = window.open('', '_blank', 'width=380,height=540');
    if (!win) {
      notify('Allow pop-ups to run test receipt printing.', 'error');
      return;
    }
    win.document.write(`
      <html><head><title>Printer Test — ${targetName}</title>
      <style>@page{margin:${Math.max(2, Math.min(12, company.printMarginMm))}mm;size:${pageSize};}body{font-family:monospace;font-size:${fontSizePx};width:${widthMm};margin:0 auto;color:#000;}</style>
      </head><body>
        <div style="text-align:center;border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:6px;">
          <strong>${company.tradingName || company.name || '263smartbooks'}</strong><br/>
          PRINTER TEST SLIP<br/>
          Printer: ${targetName}<br/>
          Paper: ${paper} | Copies: ${copies} | Scale: ${company.receiptFontScale}
        </div>
        <div>Logo on Slip: ${company.showLogoOnReceipt ? 'Enabled' : 'Hidden'}</div>
        <div>VAT/TIN Line: ${company.showTaxBreakdown ? 'Enabled' : 'Hidden'}</div>
        <div>Date: ${new Date().toLocaleString()}</div>
        <div style="text-align:center;border-top:1px dashed #000;margin-top:8px;padding-top:6px;">263 POS Printer Ready</div>
      </body></html>
    `);
    win.document.close();
    win.focus();
    win.print();
  };

  const handleTestA4Print = (printerOverride?: PrinterProfile) => {
    const targetName = printerOverride?.name ?? company.a4PrinterName;
    const format = printerOverride?.paperSize ?? company.a4PaperSize;
    const copies = printerOverride?.copies ?? company.printCopies;
    const sizeCss =
      format === 'A4_LANDSCAPE'
        ? 'A4 landscape'
        : format === 'LETTER'
          ? 'letter portrait'
          : 'A4 portrait';
    const win = window.open('', '_blank', 'width=820,height=640');
    if (!win) {
      notify('Allow pop-ups to run test A4 printing.', 'error');
      return;
    }
    win.document.write(`
      <html><head><title>A4 Printer Test — ${targetName}</title>
      <style>@page{margin:${company.printMarginMm}mm;size:${sizeCss};}body{font-family:sans-serif;color:#111;padding:24px;}</style>
      </head><body>
        <h2 style="margin:0 0 8px 0;color:${company.accentColor};">${company.tradingName || company.name || '263smartbooks'} — A4 Printer Test</h2>
        <p>Configured Document Printer: <strong>${targetName}</strong></p>
        <p>Paper Format: <strong>${format}</strong> • Margin: <strong>${company.printMarginMm}mm</strong> • Copies: <strong>${copies}</strong></p>
        <hr/>
        <p style="font-size:12px;color:#555;">When browser print dialog opens, choose <strong>${targetName}</strong> once and it will be remembered for A4 Quotes &amp; Tax Invoices.</p>
      </body></html>
    `);
    win.document.close();
    win.focus();
    win.print();
  };

  // User & Salesman Account handlers inside Settings
  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUser(true);
    try {
      const payload = {
        name: newUser.name.trim(),
        username: newUser.username.trim(),
        email: newUser.email.trim(),
        password: newUser.password,
        role: newUser.role,
        salesCode: newUser.salesCode || undefined,
        branchAccessMode: newUser.branchAccessMode,
        allowedBranchIds: newUser.allowedBranchIds,
        maxDiscountPct: Number(newUser.maxDiscountPct),
        moduleMatrix: newMatrix,
        permissions: deriveLegacyPermissionsFromMatrix(newMatrix),
      };
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Failed to create user account', 'error');
        return;
      }
      notify(
        `Created ${d.user.name} (${ROLE_LABELS[d.user.role as UserRole] ?? d.user.role}). They can now sign in with their password.`
      );
      setNewUser({
        name: '',
        username: '',
        email: '',
        password: '',
        role: 'SALESPERSON',
        salesCode: 'SALES1',
        branchAccessMode: 'ALL',
        allowedBranchIds: [],
        maxDiscountPct: 5,
      });
      setManualUsername(false);
      setNewMatrix(buildEmptyMatrix('SALESPERSON'));
      setShowCreateUserSection(false);
      await loadUsersAndSalesmen();
    } finally {
      setSavingUser(false);
    }
  };

  const handleSaveEditedStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff) return;
    setSavingUser(true);
    try {
      const payload: Record<string, unknown> = {
        userId: editingStaff.id,
        name: editingStaff.name,
        username: editingStaff.username || undefined,
        salesCode: editingStaff.salesCode || null,
        role: editingStaff.role,
        branchAccessMode: editingStaff.branchAccessMode,
        allowedBranchIds: editingStaff.allowedBranchIds,
        maxDiscountPct: Number(editingStaff.maxDiscountPct),
        moduleMatrix: editingStaff.moduleMatrix,
        permissions: deriveLegacyPermissionsFromMatrix(editingStaff.moduleMatrix),
        isActive: editingStaff.isActive,
      };
      if (editingStaff.newPassword && editingStaff.newPassword.trim()) {
        payload.newPassword = editingStaff.newPassword.trim();
      }
      const res = await fetch('/api/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Failed to update access settings', 'error');
        return;
      }
      notify(`Updated access & credentials for ${editingStaff.name}.`);
      setEditingStaff(null);
      await loadUsersAndSalesmen();
    } finally {
      setSavingUser(false);
    }
  };

  const handleToggleUserActive = async (u: StaffRow) => {
    const res = await fetch('/api/users', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: u.id, isActive: !u.isActive }),
    });
    if (res.ok) {
      notify(`${u.name} ${!u.isActive ? 'activated' : 'deactivated'}.`);
      await loadUsersAndSalesmen();
    } else {
      const d = await res.json().catch(() => ({}));
      notify(d.error ?? 'Failed to update status', 'error');
    }
  };

  const toggleCreateMatrixMod = (mod: ModuleKey, enabled: boolean) => {
    setNewMatrix((prev) => ({
      ...prev,
      [mod]: {
        ...prev[mod],
        VIEW: enabled,
        CREATE: enabled,
        EDIT: enabled && (mod === 'QUOTATIONS' || mod === 'SALES_ORDERS' || mod === 'CUSTOMER_ACCOUNTS'),
        POST: enabled,
        PRINT: enabled,
        EXPORT: enabled,
      },
    }));
  };

  const toggleEditMatrixOp = (mod: ModuleKey, op: (typeof ALL_OPERATIONS)[number]['key']) => {
    if (!editingStaff) return;
    setEditingStaff({
      ...editingStaff,
      moduleMatrix: {
        ...editingStaff.moduleMatrix,
        [mod]: {
          ...editingStaff.moduleMatrix[mod],
          [op]: !editingStaff.moduleMatrix[mod][op],
        },
      },
    });
  };

  const handleSaveSalesmanRestrictions = async () => {
    setSavingRestrictions(true);
    try {
      const res = await fetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_SALESMAN_RESTRICTIONS',
          salesmanSettings: salesmanConfig,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Failed to save salesman item restrictions', 'error');
        return;
      }
      notify(`Saved restricted items for ${salesmanSlot}.`);
    } finally {
      setSavingRestrictions(false);
    }
  };

  const currentSlotRestrictedIds = useMemo(
    () => new Set(salesmanConfig[salesmanSlot]?.restrictedProductIds ?? []),
    [salesmanConfig, salesmanSlot]
  );

  const filteredRestrictionProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products.slice(0, 40);
    return products
      .filter((p) => p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q))
      .slice(0, 40);
  }, [products, productSearch]);

  const showSection = (section: typeof activeTab) => effectiveTab === section;

  return (
    <AppShell
      title="Settings"
      subtitle="Manage users, printers, 18-digit licence PINs, company branding, and branches"
    >
      {/* Clean Focused Section Dropdown (shows 1 section at a time so Settings stays uncluttered) */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 shadow-xs text-xs">
        <label className="flex items-center gap-2 font-bold text-slate-700 dark:text-slate-200">
          <span>Settings Section:</span>
          <select
            value={effectiveTab}
            onChange={(e) => setActiveTab(e.target.value as typeof activeTab)}
            aria-label="Settings Section"
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {canManageUsers && <option value="USERS">Users &amp; Access</option>}
            <option value="PRINTERS">Printers &amp; Scan</option>
            <option value="LICENSES">Plans &amp; 18-Digit PINs</option>
            <option value="BRANDING">Company &amp; A4 Template</option>
            <option value="BRANCHES">Branches &amp; Sequences</option>
            {shopPlanState?.isPlatformAdmin && (
              <option value="ADMIN_COMPANIES">
                Companies &amp; Passwords ({shopPlanState.allShops?.length ?? 0})
              </option>
            )}
          </select>
        </label>
        {shopPlanState?.isPlatformAdmin && !shopPlanState.mailStatus?.configured && effectiveTab !== 'ADMIN_COMPANIES' && (
          <button
            type="button"
            onClick={() => setActiveTab('ADMIN_COMPANIES')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 font-bold hover:bg-amber-200"
          >
            <Mail className="h-3.5 w-3.5" />
            Configure Email Sender (Gmail / SMTP) →
          </button>
        )}
      </div>

      {/* SECTION 1: USERS, SALESMEN & RESTRICTED ACCESS */}
      {canManageUsers && showSection('USERS') && (
        <div className="space-y-5 mb-6 text-xs">
          {showCreateUserSection && (
            <form
              onSubmit={handleCreateUser}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs"
            >
              <div className="px-5 py-3 bg-[#0f172a] text-white flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-xs tracking-wide">
                  <UserPlus className="h-4 w-4 text-emerald-400" />
                  Create User / Salesman Account (Password-Only Login + Assigned Access)
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-[11px] text-slate-300 hidden sm:inline">
                    Assign a unique password — staff log in on /login with password only and see only checked modules
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCreateUserSection(false)}
                    className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-[11px] font-semibold"
                  >
                    Hide
                  </button>
                </div>
              </div>

              <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Full Name *</label>
                  <input
                    required
                    placeholder="e.g. Tinashe Sales 1"
                    value={newUser.name}
                    onChange={(e) => {
                      const val = e.target.value;
                      const autoUser = val
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, '.')
                        .replace(/^\.+|\.+$/g, '')
                        .slice(0, 30);
                      setNewUser((prev) => ({
                        ...prev,
                        name: val,
                        username: !manualUsername ? autoUser : prev.username,
                      }));
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">Username *</label>
                  <input
                    required
                    placeholder="e.g. tinashe.sales1"
                    value={newUser.username}
                    onChange={(e) => {
                      setManualUsername(true);
                      setNewUser({ ...newUser, username: e.target.value });
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">Email (Optional)</label>
                  <input
                    type="email"
                    placeholder="Auto-generated if blank"
                    value={newUser.email}
                    onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-semibold">Login Password *</label>
                    <button
                      type="button"
                      onClick={() => {
                        setNewUser((p) => ({ ...p, password: generateStrongStaffPassword() }));
                        setShowCreatePwd(true);
                      }}
                      className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-600 hover:underline"
                    >
                      <Sparkles className="h-3 w-3" /> Generate Strong
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      required
                      minLength={8}
                      type={showCreatePwd ? 'text' : 'password'}
                      placeholder="8+ chars, Upper/Lower/Num/Sym"
                      value={newUser.password}
                      onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                      className="w-full px-3 py-2 pr-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCreatePwd((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                      tabIndex={-1}
                    >
                      {showCreatePwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold mb-1">Role Profile</label>
                  <select
                    value={newUser.role}
                    onChange={(e) => {
                      const nextRole = e.target.value as UserRole;
                      setNewUser((prev) => ({
                        ...prev,
                        role: nextRole,
                        maxDiscountPct: nextRole === 'SALESPERSON' ? 5 : nextRole === 'CASHIER' ? 0 : 100,
                      }));
                      setNewMatrix(buildEmptyMatrix(nextRole));
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                  >
                    {(Object.keys(ROLE_LABELS) as UserRole[]).map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold mb-1">Salesman Slot (263 POS)</label>
                  <select
                    value={newUser.salesCode}
                    onChange={(e) => setNewUser({ ...newUser, salesCode: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  >
                    <option value="">None (Back-office User)</option>
                    {SALESMAN_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                        {salesmanConfig[slot]?.name ? ` — ${salesmanConfig[slot].name}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold mb-1">Max Discount % Limit</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={newUser.maxDiscountPct}
                    onChange={(e) =>
                      setNewUser({ ...newUser, maxDiscountPct: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">Branch Access</label>
                  <select
                    value={newUser.branchAccessMode}
                    onChange={(e) =>
                      setNewUser({ ...newUser, branchAccessMode: e.target.value as 'ALL' | 'RESTRICTED' })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="ALL">All Company Branches</option>
                    <option value="RESTRICTED">Restrict to Selected Branches</option>
                  </select>
                </div>
              </div>

              {newUser.branchAccessMode === 'RESTRICTED' && branches.length > 0 && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center gap-3">
                  <span className="font-bold text-slate-600 dark:text-slate-300">Allowed Branches:</span>
                  {branches.map((b) => {
                    const checked = newUser.allowedBranchIds.includes(b.id);
                    return (
                      <label key={b.id} className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...newUser.allowedBranchIds, b.id]
                              : newUser.allowedBranchIds.filter((x) => x !== b.id);
                            setNewUser({ ...newUser, allowedBranchIds: next });
                          }}
                        />
                        <span>
                          {b.code} ({b.name})
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}

              {/* Quick Assigned Module Access Checkboxes */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-blue-600" />
                    Assigned Module Access (Unchecked modules are hidden &amp; blocked on server)
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setNewMatrix(buildRestrictedMatrix(['POS', 'INVENTORY']))}
                      className="px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold hover:bg-emerald-100"
                    >
                      POS Till Only
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setNewMatrix(
                          buildRestrictedMatrix([
                            'POS',
                            'QUOTATIONS',
                            'TAX_INVOICES',
                            'RECEIPTS',
                            'CUSTOMER_ACCOUNTS',
                            'INVENTORY',
                          ])
                        )
                      }
                      className="px-2.5 py-1 rounded-md bg-blue-50 text-blue-700 border border-blue-200 font-semibold hover:bg-blue-100"
                    >
                      Salesman (POS + Quotes &amp; Invoices)
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewMatrix(buildEmptyMatrix(newUser.role))}
                      className="px-2.5 py-1 rounded-md bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-semibold"
                    >
                      Reset to Role Default
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 pt-1">
                  {SETTINGS_MODULES_ORDER.map((m) => {
                    const enabled = Boolean(newMatrix[m.key]?.VIEW);
                    return (
                      <label
                        key={m.key}
                        className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                          enabled
                            ? 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-300 dark:border-blue-800 font-semibold text-slate-900 dark:text-white'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-500'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={enabled}
                          onChange={(e) => toggleCreateMatrixMod(m.key, e.target.checked)}
                        />
                        <span className="truncate text-[11px]">{m.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCreateUserSection(false)}
                    className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingUser}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold shadow-xs disabled:opacity-60"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    {savingUser ? 'Creating User...' : 'Create User / Salesman Account'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Existing Staff & Salesman Accounts Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
            <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold">Company Users &amp; Salesman Accounts ({staff.length})</h2>
                <p className="text-[11px] text-slate-500">
                  Manage module restrictions, password-only login credentials, and salesman codes for every user.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateUserSection((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>{showCreateUserSection ? 'Hide Create User Bar' : '+ Create User / Salesman'}</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                  <tr>
                    <th className="p-3">User</th>
                    <th className="p-3">Role</th>
                    <th className="p-3">Sales Slot</th>
                    <th className="p-3">Allowed Modules</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {staff.map((u) => {
                    const allowedCount = ALL_MODULES.filter((m) => u.moduleMatrix[m.key]?.VIEW).length;
                    return (
                      <tr key={u.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                        <td className="p-3">
                          <div className="font-bold text-slate-900 dark:text-white">{u.name}</div>
                          <div className="text-[11px] text-slate-500 font-mono-num">
                            @{u.username ?? u.email}
                          </div>
                        </td>
                        <td className="p-3 font-semibold">{ROLE_LABELS[u.role] ?? u.role}</td>
                        <td className="p-3 font-mono-num">
                          {u.salesCode ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-bold">
                              {u.salesCode}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="p-3 font-mono-num">
                          {u.role === 'SYSTEM_ADMIN' || u.role === 'BUSINESS_OWNER' ? (
                            <span className="text-blue-600 font-semibold">Full Access (All 26)</span>
                          ) : (
                            <span>
                              {allowedCount} / {ALL_MODULES.length} module(s) • Max Disc {u.maxDiscountPct}%
                            </span>
                          )}
                        </td>
                        <td className="p-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              u.isActive
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                : 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                            }`}
                          >
                            {u.isActive ? 'ACTIVE' : 'DISABLED'}
                          </span>
                        </td>
                        <td className="p-3 text-right space-x-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingStaff({ ...u, newPassword: '' });
                              setShowEditPwd(false);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-900 dark:bg-blue-600 text-white font-semibold"
                          >
                            <KeyRound className="h-3 w-3" /> Edit Access / Password
                          </button>
                          {u.id !== session?.user.id && (
                            <button
                              type="button"
                              onClick={() => void handleToggleUserActive(u)}
                              className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              {u.isActive ? 'Deactivate' : 'Activate'}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Salesman Item-Level Restrictions (Sales 1..Sales 20) — Collapsible for clean view */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <PackageX className="h-4 w-4 text-rose-600" />
                  Salesman Product Restrictions (Sales 1 – Sales 20)
                </h2>
                <p className="text-[11px] text-slate-500">
                  Block selected inventory items from being sold by a specific salesman slot in 263 POS.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {showSalesmanSlotSection && (
                  <button
                    type="button"
                    disabled={savingRestrictions}
                    onClick={() => void handleSaveSalesmanRestrictions()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white font-bold disabled:opacity-60"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {savingRestrictions ? 'Saving...' : `Save ${salesmanSlot}`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowSalesmanSlotSection((v) => !v)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {showSalesmanSlotSection ? 'Hide' : 'Configure Slots'}
                </button>
              </div>
            </div>

            {showSalesmanSlotSection && (
            <div className="px-5 pb-5 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Salesman Slot</label>
                <select
                  value={salesmanSlot}
                  onChange={(e) => setSalesmanSlot(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num font-bold"
                >
                  {SALESMAN_SLOTS.map((s) => (
                    <option key={s} value={s}>
                      {s} ({salesmanConfig[s]?.restrictedProductIds?.length ?? 0} restricted)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Salesman Label / Name</label>
                <input
                  placeholder="e.g. Tinashe Moyo"
                  value={salesmanConfig[salesmanSlot]?.name ?? ''}
                  onChange={(e) =>
                    setSalesmanConfig((prev) => ({
                      ...prev,
                      [salesmanSlot]: {
                        ...prev[salesmanSlot],
                        name: e.target.value,
                        restrictedProductIds: prev[salesmanSlot]?.restrictedProductIds ?? [],
                      },
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Filter Inventory Items</label>
                <input
                  placeholder="Search item code or name..."
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </div>

            <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
              {filteredRestrictionProducts.map((p) => {
                const isBlocked = currentSlotRestrictedIds.has(p.id);
                return (
                  <label
                    key={p.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border cursor-pointer ${
                      isBlocked
                        ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 font-semibold'
                        : 'bg-slate-50/50 dark:bg-slate-800/30 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={isBlocked}
                        onChange={(e) => {
                          const existing = salesmanConfig[salesmanSlot]?.restrictedProductIds ?? [];
                          const next = e.target.checked
                            ? Array.from(new Set([...existing, p.id]))
                            : existing.filter((x) => x !== p.id);
                          setSalesmanConfig((prev) => ({
                            ...prev,
                            [salesmanSlot]: {
                              name: prev[salesmanSlot]?.name ?? '',
                              restrictedProductIds: next,
                            },
                          }));
                        }}
                      />
                      <span className="truncate">
                        <span className="font-mono-num font-bold mr-1">{p.code}</span>
                        {p.name}
                      </span>
                    </div>
                    <span className="text-[10px] shrink-0 font-bold">
                      {isBlocked ? 'BLOCKED' : 'Allowed'}
                    </span>
                  </label>
                );
              })}
            </div>
            </div>
            )}
          </div>
        </div>
      )}

      {/* Company & Branding + Printers Form */}
      <form onSubmit={handleSaveCompany} className="space-y-6 mb-6 text-xs">
        {/* SECTION 2: ADD PRINTERS & ADJUST PRINTING OPTIONS */}
        {showSection('PRINTERS') && (
          <div id="printers" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
            <div className="px-5 py-3 bg-[#0f172a] text-white flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-xs">
                <Printer className="h-4 w-4 text-sky-400" />
                Add Printers &amp; Printing Options
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleTestReceiptPrint()}
                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-[11px] font-semibold"
                >
                  Test POS Receipt Print
                </button>
                <button
                  type="button"
                  onClick={() => handleTestA4Print()}
                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-[11px] font-semibold"
                >
                  Test A4 Invoice Print
                </button>
              </div>
            </div>

            <div className="p-5 space-y-5">
              {/* Add New Printer Bar */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <Plus className="h-3.5 w-3.5 text-blue-600" /> Add or Scan Wireless Printer
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowWirelessScanner((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold shadow-xs"
                  >
                    <Radio className="h-3.5 w-3.5" />
                    {showWirelessScanner ? 'Hide Wireless Scanner' : 'Scan Wireless Printers (Bluetooth / Wi-Fi)'}
                  </button>
                </div>

                {showWirelessScanner && (
                  <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={scanningWireless}
                        onClick={() => void handleScanBluetoothPrinter()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] disabled:opacity-60"
                      >
                        <Bluetooth className="h-3.5 w-3.5" /> Scan Bluetooth Printer
                      </button>
                      <button
                        type="button"
                        disabled={scanningWireless}
                        onClick={() => void handleScanSerialPrinter()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-300 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 font-bold text-[11px] text-blue-700 dark:text-blue-200 hover:bg-blue-100 disabled:opacity-60"
                      >
                        <Radio className="h-3.5 w-3.5" /> Bluetooth Serial / COM
                      </button>
                      <button
                        type="button"
                        disabled={scanningWireless}
                        onClick={() => void handleScanUsbPrinter()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-bold text-[11px] hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Printer className="h-3.5 w-3.5 text-blue-600" /> Detect USB / OTG Printer
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
                      <div>
                        <label className="block font-semibold mb-1">Wi-Fi Subnet</label>
                        <input
                          value={scanSubnet}
                          onChange={(e) => setScanSubnet(e.target.value)}
                          placeholder="192.168.1"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono-num"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Or Direct Printer IP</label>
                        <input
                          value={scanManualIp}
                          onChange={(e) => setScanManualIp(e.target.value)}
                          placeholder="e.g. 192.168.1.100"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono-num"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Port Protocol</label>
                        <select
                          value={scanPort}
                          onChange={(e) => setScanPort(e.target.value as '9100' | '631' | '80')}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono-num"
                        >
                          <option value="9100">RAW ESC/POS (9100)</option>
                          <option value="631">IPP AirPrint / A4 (631)</option>
                          <option value="80">HTTP Web Print (80)</option>
                        </select>
                      </div>
                      <button
                        type="button"
                        disabled={scanningWireless}
                        onClick={() => void handleScanWifiPrinters()}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0f172a] hover:bg-slate-800 text-white font-bold text-[11px] disabled:opacity-60"
                      >
                        <Wifi className="h-3.5 w-3.5 text-sky-400" />
                        {scanningWireless ? 'Scanning...' : 'Scan Wi-Fi Network'}
                      </button>
                    </div>

                    {scanNote && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-300 bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-800/60 rounded-lg px-3 py-2">
                        {scanNote}
                      </div>
                    )}

                    {discoveredPrinters.length > 0 && (
                      <div className="space-y-1.5">
                        {discoveredPrinters.map((d) => (
                          <div
                            key={d.id}
                            className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div>
                              <div className="font-bold text-slate-900 dark:text-white">{d.name}</div>
                              <div className="text-[11px] text-slate-500 font-mono-num">{d.detail}</div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleConnectDiscoveredPrinter(d)}
                              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px]"
                            >
                              Connect &amp; Save
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <datalist id="printer-name-presets">
                  <option value="Epson TM-T20III (80mm Thermal)" />
                  <option value="Xprinter XP-80C (80mm)" />
                  <option value="Xprinter XP-58IIH (58mm)" />
                  <option value="HP LaserJet Pro M404" />
                  <option value="Canon PIXMA G3411" />
                  <option value="Epson EcoTank L3250" />
                  <option value="Microsoft Print to PDF" />
                </datalist>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end">
                  <div className="lg:col-span-2">
                    <label className="block font-semibold mb-1">Printer Name</label>
                    <input
                      list="printer-name-presets"
                      placeholder="e.g. Till 1 Epson 80mm / Front Desk HP"
                      value={newPrinter.name}
                      onChange={(e) => setNewPrinter({ ...newPrinter, name: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Printer Type</label>
                    <select
                      value={newPrinter.role}
                      onChange={(e) => {
                        const r = e.target.value as 'POS' | 'A4';
                        setNewPrinter({
                          ...newPrinter,
                          role: r,
                          paperSize: r === 'POS' ? '80mm' : 'A4',
                        });
                      }}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                    >
                      <option value="POS">POS Receipt (Thermal)</option>
                      <option value="A4">Office A4 Document</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Connection</label>
                    <select
                      value={newPrinter.connection}
                      onChange={(e) =>
                        setNewPrinter({
                          ...newPrinter,
                          connection: e.target.value as typeof newPrinter.connection,
                        })
                      }
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="USB_SYSTEM">USB / System Printer</option>
                      <option value="NETWORK_IP">Network IP / LAN</option>
                      <option value="BLUETOOTH">Bluetooth Mobile</option>
                      <option value="PDF">PDF Document Driver</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Paper &amp; Port/IP</label>
                    <div className="flex gap-1.5">
                      <select
                        value={newPrinter.paperSize}
                        onChange={(e) =>
                          setNewPrinter({
                            ...newPrinter,
                            paperSize: e.target.value as typeof newPrinter.paperSize,
                          })
                        }
                        className="w-24 px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                      >
                        <option value="80mm">80mm</option>
                        <option value="58mm">58mm</option>
                        <option value="A4">A4</option>
                        <option value="A4_LANDSCAPE">A4 Wide</option>
                        <option value="LETTER">Letter</option>
                      </select>
                      <input
                        placeholder="IP / USB"
                        value={newPrinter.address}
                        onChange={(e) => setNewPrinter({ ...newPrinter, address: e.target.value })}
                        className="flex-1 min-w-0 px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                      />
                    </div>
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={() => void handleAddPrinter()}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Printer
                    </button>
                  </div>
                </div>

                {/* Configured Printers List */}
                {company.printers.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2">
                    {company.printers.map((prt) => {
                      const isDef = prt.role === 'POS' ? prt.isDefaultPos : prt.isDefaultA4;
                      return (
                        <div
                          key={prt.id}
                          className={`p-3 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
                            isDef
                              ? 'bg-white dark:bg-slate-900 border-blue-400 dark:border-blue-700'
                              : 'bg-white/70 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  prt.role === 'POS'
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : 'bg-indigo-100 text-indigo-700'
                                }`}
                              >
                                {prt.role}
                              </span>
                              <span className="font-bold truncate">{prt.name}</span>
                              {isDef && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-600 text-white text-[9px] font-bold">
                                  <CheckCircle2 className="h-2.5 w-2.5" /> Default
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono-num mt-0.5">
                              {prt.connection} {prt.address ? `(${prt.address})` : ''} • {prt.paperSize} •{' '}
                              {prt.copies} cop{prt.copies === 1 ? 'y' : 'ies'}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {!isDef && (
                              <button
                                type="button"
                                onClick={() => void handleSetDefaultPrinter(prt)}
                                className="px-2 py-1 rounded border border-blue-300 text-blue-700 font-semibold hover:bg-blue-50"
                              >
                                Set Default
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                prt.role === 'POS' ? handleTestReceiptPrint(prt) : handleTestA4Print(prt)
                              }
                              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 font-semibold"
                            >
                              Test
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRemovePrinter(prt.id)}
                              aria-label="Remove printer"
                              className="p-1.5 rounded text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Adjust Printing Options */}
              <div className="space-y-3">
                <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                  <Sliders className="h-3.5 w-3.5 text-blue-600" /> Adjust Printing Options
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Active Office A4 Printer</label>
                    <input
                      value={company.a4PrinterName}
                      onChange={(e) => setCompany({ ...company, a4PrinterName: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Active POS Receipt Printer</label>
                    <input
                      value={company.posPrinterName}
                      onChange={(e) => setCompany({ ...company, posPrinterName: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">POS Paper Width</label>
                    <select
                      value={company.posPaperSize}
                      onChange={(e) =>
                        setCompany({ ...company, posPaperSize: e.target.value as '80mm' | '58mm' | 'A4' })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="80mm">80mm Thermal Roll</option>
                      <option value="58mm">58mm Mini Thermal Roll</option>
                      <option value="A4">A4 Full Sheet</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">A4 Paper Layout</label>
                    <select
                      value={company.a4PaperSize}
                      onChange={(e) =>
                        setCompany({
                          ...company,
                          a4PaperSize: e.target.value as 'A4' | 'A4_LANDSCAPE' | 'LETTER',
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="A4">A4 Portrait (210 × 297mm)</option>
                      <option value="A4_LANDSCAPE">A4 Landscape</option>
                      <option value="LETTER">US Letter (8.5 × 11in)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">Page Margins</label>
                    <select
                      value={company.printMarginMm}
                      onChange={(e) => setCompany({ ...company, printMarginMm: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    >
                      <option value={2}>Narrow (2mm)</option>
                      <option value={5}>Compact (5mm)</option>
                      <option value={8}>Standard (8mm)</option>
                      <option value={12}>Wide (12mm)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">Receipt Text Size</label>
                    <select
                      value={company.receiptFontScale}
                      onChange={(e) =>
                        setCompany({
                          ...company,
                          receiptFontScale: e.target.value as 'COMPACT' | 'STANDARD' | 'LARGE',
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="COMPACT">Compact (10px)</option>
                      <option value="STANDARD">Standard (12px)</option>
                      <option value="LARGE">Large (14px)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">Default Copies</label>
                    <select
                      value={company.printCopies}
                      onChange={(e) => setCompany({ ...company, printCopies: Number(e.target.value) || 1 })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    >
                      <option value={1}>1 Copy</option>
                      <option value={2}>2 Copies (Original + File)</option>
                      <option value={3}>3 Copies (Customer + Accounts + Dispatch)</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
                  <label className="flex items-center gap-2 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={company.showLogoOnReceipt}
                      onChange={(e) => setCompany({ ...company, showLogoOnReceipt: e.target.checked })}
                    />
                    Print company logo on thermal receipts
                  </label>
                  <label className="flex items-center gap-2 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={company.showTaxBreakdown}
                      onChange={(e) => setCompany({ ...company, showTaxBreakdown: e.target.checked })}
                    />
                    Show VAT &amp; TIN breakdown on printouts
                  </label>
                  <label className="flex items-center gap-2 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={company.autoPrintPosReceipt}
                      onChange={(e) => setCompany({ ...company, autoPrintPosReceipt: e.target.checked })}
                    />
                    Auto-print slip after 263 POS sale
                  </label>
                  <label className="flex items-center gap-2 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={company.autoPrintInvoice}
                      onChange={(e) => setCompany({ ...company, autoPrintInvoice: e.target.checked })}
                    />
                    Auto-open print preview on Tax Invoice
                  </label>
                  <label className="flex items-center gap-2 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={company.autoOpenDrawer}
                      onChange={(e) => setCompany({ ...company, autoOpenDrawer: e.target.checked })}
                    />
                    Cash Drawer Kick signal on cash receipt
                  </label>
                </div>

                <div className="pt-2 flex justify-end">
                  <button
                    type="submit"
                    style={{ backgroundColor: company.accentColor }}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg text-white font-semibold hover:opacity-90"
                  >
                    <Save className="h-3.5 w-3.5" /> Save Printer &amp; Print Options
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* SECTION 3: CUSTOM LOGO & A4 BRANDING */}
        {showSection('BRANDING') && (
          <>
            <div id="branding" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-bold">A4 Document Branding &amp; Custom Logo</h2>
                  <p className="text-slate-500">
                    Every business can upload its own logo and brand colors for Quotes &amp; Invoices.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0f172a] text-white font-semibold cursor-pointer hover:bg-slate-800">
                    <Upload className="h-3.5 w-3.5" /> Upload Your Logo
                    <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setCompany((prev) => ({
                        ...prev,
                        logoUrl: '/printcircuit-logo.png',
                        accentColor: '#EC008C',
                        secondaryColor: '#D8E4F0',
                      }))
                    }
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Reset to Print Circuit
                  </button>
                </div>
              </div>

              <div className="border border-slate-300 dark:border-slate-700 rounded-lg overflow-hidden bg-white text-slate-900">
                <div
                  className="px-6 py-4 border-b-2 border-slate-800 flex items-center gap-4"
                  style={{ background: 'linear-gradient(180deg, #e5e7eb 0%, #cfd4dc 100%)' }}
                >
                  <div className="w-12 h-12 shrink-0 flex items-center justify-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={company.logoUrl || '/printcircuit-logo.png'}
                      alt="Preview logo"
                      className="max-w-full max-h-full object-contain"
                    />
                  </div>
                  <div className="flex-1 text-center pr-12">
                    <div className="text-lg font-bold text-black">
                      {company.tradingName || company.name || 'Print Circuit'} Quotation
                    </div>
                    <div className="text-[11px] font-semibold text-slate-800">
                      {[company.address1, company.city].filter(Boolean).join(', ')}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-800">
                      {[company.email, company.phone].filter(Boolean).join(' | ')}
                    </div>
                  </div>
                </div>
                <div className="p-4">
                  <div
                    className="py-1.5 text-center text-white font-bold text-xs border border-black"
                    style={{ backgroundColor: company.accentColor }}
                  >
                    Pricing
                  </div>
                  <div
                    className="py-1 text-center text-black font-bold text-[11px] border-x border-b border-black grid grid-cols-5"
                    style={{ backgroundColor: company.secondaryColor }}
                  >
                    <span className="col-span-2">Name</span>
                    <span>Qty</span>
                    <span>Price</span>
                    <span>Total</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                <div>
                  <label className="block font-semibold mb-1">A4 Primary Accent Color</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={company.accentColor}
                      onChange={(e) => setCompany({ ...company, accentColor: e.target.value })}
                      className="h-9 w-12 rounded border border-slate-200 cursor-pointer"
                    />
                    <input
                      value={company.accentColor}
                      onChange={(e) => setCompany({ ...company, accentColor: e.target.value })}
                      className="flex-1 px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-semibold mb-1">A4 Table Header Tint</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={company.secondaryColor}
                      onChange={(e) => setCompany({ ...company, secondaryColor: e.target.value })}
                      className="h-9 w-12 rounded border border-slate-200 cursor-pointer"
                    />
                    <input
                      value={company.secondaryColor}
                      onChange={(e) => setCompany({ ...company, secondaryColor: e.target.value })}
                      className="flex-1 px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1">Document Footer Override (Optional Quick Summary)</label>
                  <textarea
                    rows={2}
                    value={company.footerNote}
                    onChange={(e) => setCompany({ ...company, footerNote: e.target.value })}
                    className="w-full px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              {/* Universal & Company-Isolated Terms & Conditions Manager */}
              <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-blue-800 dark:text-blue-300">
                      Terms &amp; Conditions (Quotations, Tax Invoices, Credit Notes &amp; Receipts)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Saved per company in Neon PostgreSQL. Existing finalised documents keep their own snapshotted terms.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setCompanyTerms((prev) => [
                          ...prev,
                          {
                            sortOrder: prev.length + 1,
                            title: `Condition ${prev.length + 1}`,
                            body: '',
                            isSystemDefault: false,
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 font-semibold hover:bg-blue-50 dark:hover:bg-blue-950/30"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Condition
                    </button>
                    <button
                      type="button"
                      disabled={savingTerms}
                      onClick={handleRestoreDefaultTerms}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Restore System Defaults
                    </button>
                    <button
                      type="button"
                      disabled={savingTerms}
                      onClick={handleSaveTerms}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" /> {savingTerms ? 'Saving...' : 'Save Terms'}
                    </button>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {companyTerms.map((term, idx) => (
                    <div
                      key={term.id ?? `term-${idx}`}
                      className="p-3 rounded-lg border border-blue-100 dark:border-slate-700 bg-blue-50/40 dark:bg-slate-800/40 space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-blue-700 text-white text-[11px] font-bold shrink-0">
                          {idx + 1}
                        </span>
                        <input
                          value={term.title}
                          onChange={(e) =>
                            setCompanyTerms((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, title: e.target.value } : item))
                            )
                          }
                          placeholder="Condition Heading (e.g. Payment Terms)"
                          className="flex-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                        />
                        {companyTerms.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setCompanyTerms((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label={`Remove term ${idx + 1}`}
                            className="p-1.5 rounded text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={2}
                        value={term.body}
                        onChange={(e) =>
                          setCompanyTerms((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, body: e.target.value } : item))
                          )
                        }
                        placeholder="Condition wording..."
                        className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <h2 className="text-sm font-bold">Business Profile &amp; Tax Controls</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block font-semibold mb-1">Registered Company Name</label>
                  <input value={company.name} onChange={(e) => setCompany({ ...company, name: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Document Header Brand Name</label>
                  <input value={company.tradingName} onChange={(e) => setCompany({ ...company, tradingName: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Website (Printed at A4 Footer)</label>
                  <input value={company.website} onChange={(e) => setCompany({ ...company, website: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Street Address</label>
                  <input value={company.address1} onChange={(e) => setCompany({ ...company, address1: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">City</label>
                  <input value={company.city} onChange={(e) => setCompany({ ...company, city: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Sales Email</label>
                  <input value={company.email} onChange={(e) => setCompany({ ...company, email: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Phone</label>
                  <input value={company.phone} onChange={(e) => setCompany({ ...company, phone: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">TIN / VAT Registration #</label>
                  <div className="grid grid-cols-2 gap-2">
                    <input value={company.taxNumber} onChange={(e) => setCompany({ ...company, taxNumber: e.target.value })} placeholder="TIN" className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
                    <input value={company.vatNumber} onChange={(e) => setCompany({ ...company, vatNumber: e.target.value })} placeholder="VAT" className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
                  </div>
                </div>
                <div className="flex flex-col justify-end gap-2 pb-1">
                  <label className="flex items-center gap-2 font-semibold">
                    <input type="checkbox" checked={company.vatEnabled} onChange={(e) => setCompany({ ...company, vatEnabled: e.target.checked })} />
                    Enable VAT Calculation ({company.defaultTaxRate}%)
                  </label>
                  <label className="flex items-center gap-2 font-semibold">
                    <input type="checkbox" checked={company.allowNegativeStock} onChange={(e) => setCompany({ ...company, allowNegativeStock: e.target.checked })} />
                    Allow Negative Stock (Admin Override)
                  </label>
                </div>
              </div>

              <button
                type="submit"
                style={{ backgroundColor: company.accentColor }}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg text-white font-semibold hover:opacity-90"
              >
                <Save className="h-3.5 w-3.5" /> Save Company &amp; Template
              </button>
            </div>
          </>
        )}
      </form>

      {/* SECTION 4: PLANS, 18-DIGIT LICENCE PIN & ADMIN GENERATOR */}
      {showSection('LICENSES') && (
        <div id="licenses" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs mb-6 text-xs">
          <div className="px-5 py-3 bg-[#0f172a] text-white flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-xs">
              <Crown className="h-4 w-4 text-amber-400" />
              Subscription Plan &amp; 18-Digit Licence PIN
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-blue-600 text-[11px] font-bold">
              {shopPlanState?.plan?.name ?? 'Premium'} •{' '}
              {shopPlanState?.isOnTrial
                ? `${shopPlanState.trialDaysLeft}d Free Trial`
                : shopPlanState?.billingCycle ?? 'MONTHLY'}
            </span>
          </div>

          <div className="p-5 space-y-5">
            {/* Enter 18-Digit Licence PIN (All Businesses) */}
            <form
              onSubmit={handleRedeemPinFromSettings}
              className="p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5 text-blue-600" /> Activate Paid Plan with 18-Digit Licence PIN
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                    Enter your 18-digit PIN issued by Admin after Proof of Payment (POP). Need a PIN?{' '}
                    <strong className="font-mono-num">0717761048</strong>
                  </div>
                </div>
                <a
                  href="/plan"
                  className="px-3 py-1.5 rounded-lg border border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300 font-bold"
                >
                  View Plans &amp; Send POP →
                </a>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  value={pinEntry}
                  onChange={(e) => setPinEntry(formatPin18(e.target.value))}
                  placeholder="000000-000000-000000 (18 digits)"
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num font-bold tracking-wider"
                />
                <button
                  type="submit"
                  disabled={
                    redeemingPin ||
                    (pinEntry.replace(/\D/g, '').length !== 18 &&
                      pinEntry.replace(/\D/g, '').length !== 24)
                  }
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-50"
                >
                  {redeemingPin ? 'Activating...' : 'Activate Licence PIN'}
                </button>
              </div>
            </form>

            {/* PERCIVAL ADMIN ONLY: 18-Digit Licence PIN Generator + Branded Voucher (PDF/Image/Copy) */}
            {shopPlanState?.isPlatformAdmin && (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-blue-300 dark:border-blue-800 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Sparkles className="h-4 w-4 text-blue-600" />
                    Platform Admin Only: Generate 18-Digit PIN Voucher for Paid Customer
                  </div>
                  <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 text-[10px] font-bold">
                    PDF · PNG Image · Copy Ready
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                  <div>
                    <label className="block font-semibold mb-1">Select Paid Plan</label>
                    <select
                      value={adminPinForm.planCode}
                      onChange={(e) =>
                        setAdminPinForm((p) => ({
                          ...p,
                          planCode: e.target.value as 'BASIC' | 'BUSINESS' | 'PREMIUM',
                        }))
                      }
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                    >
                      <option value="BASIC">Basic ($1.50/mo · $18/yr)</option>
                      <option value="BUSINESS">Business ($4.50/mo · $45/yr)</option>
                      <option value="PREMIUM">Premium ($9.50/mo · $95/yr)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Billing Period</label>
                    <select
                      value={adminPinForm.billingCycle}
                      onChange={(e) =>
                        setAdminPinForm((p) => ({
                          ...p,
                          billingCycle: e.target.value as 'MONTHLY' | 'YEARLY',
                        }))
                      }
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                    >
                      <option value="MONTHLY">Monthly (30 days)</option>
                      <option value="YEARLY">Yearly (365 days)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Customer / Shop Label</label>
                    <input
                      placeholder="e.g. Acme Trading (POP #123)"
                      value={adminPinForm.issuedForLabel}
                      onChange={(e) =>
                        setAdminPinForm((p) => ({ ...p, issuedForLabel: e.target.value }))
                      }
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={generatingPin}
                    onClick={() => void handleAdminGeneratePin()}
                    className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-60"
                  >
                    {generatingPin ? 'Generating...' : 'Generate 18-Digit PIN'}
                  </button>
                </div>

                {latestAdminVoucher && (
                  <LicenseVoucherCard voucher={latestAdminVoucher} onNotify={notify} />
                )}

                {(shopPlanState.licenseKeys?.length ?? 0) > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="font-bold text-slate-800 dark:text-slate-100">
                      Recent 18-Digit Licence PINs ({shopPlanState.licenseKeys.length})
                    </div>
                    <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900">
                      <table className="w-full text-[11px]">
                        <thead className="bg-slate-50 dark:bg-slate-800 text-left text-slate-500">
                          <tr>
                            <th className="p-2">18-Digit PIN</th>
                            <th className="p-2">Plan</th>
                            <th className="p-2">For</th>
                            <th className="p-2">Status</th>
                            <th className="p-2 text-right">PDF / Image / Copy</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {shopPlanState.licenseKeys.slice(0, 8).map((k) => {
                            const vp: LicenseVoucherPayload = {
                              code: k.code,
                              formattedCode: k.formattedCode,
                              planCode: k.planCode,
                              billingCycle: k.billingCycle,
                              durationDays: k.durationDays,
                              issuedForLabel: k.redeemedCompanyName || k.issuedForLabel,
                              createdAt: k.createdAt,
                            };
                            return (
                              <tr key={k.id}>
                                <td className="p-2 font-mono-num font-bold whitespace-nowrap">
                                  {k.formattedCode}
                                </td>
                                <td className="p-2">{k.planCode} ({k.billingCycle})</td>
                                <td className="p-2 text-slate-500 truncate max-w-[130px]">
                                  {k.redeemedCompanyName || k.issuedForLabel || 'Open'}
                                </td>
                                <td className="p-2">
                                  <span
                                    className={`px-1.5 py-0.5 rounded font-bold ${
                                      k.status === 'AVAILABLE'
                                        ? 'bg-blue-100 text-blue-800'
                                        : k.status === 'REDEEMED'
                                          ? 'bg-emerald-100 text-emerald-700'
                                          : 'bg-rose-100 text-rose-700'
                                    }`}
                                  >
                                    {k.status}
                                  </span>
                                </td>
                                <td className="p-2 text-right whitespace-nowrap space-x-1">
                                  <button
                                    type="button"
                                    onClick={() => void downloadLicenseVoucherPdf(vp)}
                                    className="px-2 py-0.5 rounded bg-blue-600 text-white font-semibold"
                                  >
                                    PDF
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void downloadLicenseVoucherPng(vp)}
                                    className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 font-semibold"
                                  >
                                    Image
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void copyLicenseVoucherText(vp);
                                      notify('Copied 18-digit PIN & instructions!');
                                    }}
                                    className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold"
                                  >
                                    Copy
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {(shopPlanState.popRequests?.filter((r) => r.status === 'PENDING').length ?? 0) > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-bold text-slate-800 dark:text-slate-100">
                      Pending Customer POP Requests
                    </div>
                    {shopPlanState.popRequests
                      .filter((r) => r.status === 'PENDING')
                      .map((pop) => (
                        <div
                          key={pop.id}
                          className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div>
                            <strong>{pop.companyName}</strong> — {pop.planCode} ({pop.billingCycle} · $
                            {pop.amountUsd.toFixed(2)}) • Ref: <strong>{pop.reference}</strong>
                          </div>
                          <button
                            type="button"
                            disabled={generatingPin}
                            onClick={() =>
                              void handleAdminGeneratePin({
                                planCode: pop.planCode as 'BASIC' | 'BUSINESS' | 'PREMIUM',
                                billingCycle: pop.billingCycle as 'MONTHLY' | 'YEARLY',
                                issuedForLabel: `${pop.companyName} (${pop.reference})`,
                                popRequestId: pop.id,
                              })
                            }
                            className="px-3 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px]"
                          >
                            Approve POP &amp; Generate PIN
                          </button>
                        </div>
                      ))}
                  </div>
                )}

                {(shopPlanState.allShops?.length ?? 0) > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-700">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-slate-800 dark:text-slate-100">
                        Master Control — Logged-In Companies, Passwords &amp; Created Users ({shopPlanState.allShops?.length})
                      </div>
                      <a
                        href="/plan"
                        className="text-[11px] font-bold text-blue-600 hover:underline"
                      >
                        Open Full Admin Console →
                      </a>
                    </div>
                    <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900">
                      <table className="w-full text-[11px]">
                        <thead className="bg-slate-50 dark:bg-slate-800 text-left text-slate-500">
                          <tr>
                            <th className="p-2">Company, Login Date/Time, Password &amp; Users</th>
                            <th className="p-2">Plan</th>
                            <th className="p-2">Usage</th>
                            <th className="p-2 text-right">Control</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {shopPlanState.allShops?.map((sh) => (
                            <tr key={sh.id}>
                              <td className="p-2">
                                <div className="font-bold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                                  <span>{sh.tradingName || sh.name}</span>
                                  {sh.isOnlineNow ? (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-[9px] font-bold">
                                      ● ONLINE NOW
                                    </span>
                                  ) : sh.isLoggedInNow ? (
                                    <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300 text-[9px] font-bold">
                                      LOGGED IN
                                    </span>
                                  ) : (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 text-[9px] font-bold">
                                      OFFLINE
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-slate-500 mt-0.5">
                                  {sh.ownerName} • {sh.ownerEmail || sh.ownerUsername || '—'}
                                </div>
                                <div className="text-[10px] font-mono-num text-slate-600 dark:text-slate-300 mt-0.5">
                                  Logged in: <strong>{sh.lastLoginAt ? new Date(sh.lastLoginAt).toLocaleString() : 'Never'}</strong>
                                  {' • '}Last online: <strong>{sh.lastOnlineAt ? new Date(sh.lastOnlineAt).toLocaleString() : 'Never'}</strong>
                                </div>
                                <div className="text-[10px] mt-0.5 flex flex-wrap items-center gap-1.5">
                                  <span>
                                    Company Password:{' '}
                                    <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">
                                      {sh.ownerPassword || 'Set / Edit →'}
                                    </strong>
                                  </span>
                                  {sh.ownerUserId && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleSettingsEditUserOrCompanyPassword(
                                          sh.ownerUserId!,
                                          sh.tradingName || sh.name,
                                          sh.ownerPassword
                                        )
                                      }
                                      className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold hover:underline"
                                    >
                                      Edit Pwd
                                    </button>
                                  )}
                                </div>
                                {(sh.users?.length ?? 0) > 0 && (
                                  <div className="mt-1.5 pl-2 border-l-2 border-blue-300 dark:border-blue-800 space-y-0.5 text-[10px] font-mono-num text-slate-600 dark:text-slate-300">
                                    {sh.users?.map((u) => (
                                      <div key={u.id} className="flex flex-wrap items-center gap-1.5">
                                        <span>
                                          • <strong>{u.name}</strong> (@{u.username}, {u.salesCode || u.role})
                                        </span>
                                        <span>
                                          • Pwd: <strong className="text-blue-700 dark:text-blue-300">{u.issuedPassword || 'Set'}</strong>
                                        </span>
                                        <span className="text-slate-400">
                                          • {u.isOnlineNow ? 'Online Now' : u.lastOnlineAt ? new Date(u.lastOnlineAt).toLocaleString() : 'Never'}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void handleSettingsEditUserOrCompanyPassword(
                                              u.id,
                                              `${u.name} (@${u.username})`,
                                              u.issuedPassword
                                            )
                                          }
                                          className="text-blue-600 hover:underline font-sans font-semibold"
                                        >
                                          Edit Pwd
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td className="p-2">
                                <strong>{sh.planName}</strong> ({sh.isOnTrial ? `${sh.trialDaysLeft}d Trial` : sh.billingCycle})
                                {sh.isSuspended && (
                                  <span className="ml-1 px-1 py-0.5 rounded bg-rose-100 text-rose-700 text-[9px] font-bold">
                                    SUSPENDED
                                  </span>
                                )}
                              </td>
                              <td className="p-2 font-mono-num">
                                {sh.productsCount} items · {sh.usersCount} staff
                              </td>
                              <td className="p-2 text-right whitespace-nowrap space-x-1">
                                <button
                                  type="button"
                                  onClick={() => void handleSettingsControlShop(sh.id, 'SWITCH_INTO_SHOP')}
                                  className="px-2 py-0.5 rounded bg-blue-600 text-white font-semibold"
                                >
                                  Open Shop
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAdminPinForm((p) => ({
                                      ...p,
                                      issuedForLabel: sh.tradingName || sh.name,
                                    }))
                                  }
                                  className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold"
                                >
                                  Issue PIN
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleSettingsControlShop(sh.id, 'EXTEND_TRIAL_30D')}
                                  className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold"
                                >
                                  +30d Trial
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleSettingsControlShop(
                                      sh.id,
                                      sh.isSuspended ? 'ACTIVATE' : 'SUSPEND'
                                    )
                                  }
                                  className={`px-2 py-0.5 rounded font-semibold ${
                                    sh.isSuspended
                                      ? 'bg-emerald-100 text-emerald-700'
                                      : 'bg-rose-100 text-rose-700'
                                  }`}
                                >
                                  {sh.isSuspended ? 'Activate' : 'Suspend'}
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 5: SEQUENCES, BRANCHES & WAREHOUSES */}
      {showSection('BRANCHES') && (
        <>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 mb-6 space-y-3 text-xs">
            <div>
              <h2 className="text-sm font-bold">
                Shared Document Number Sequences (263 POS &amp; 263 Accounts)
              </h2>
              <p className="text-slate-500">
                Quotations, Tax Invoices, and Credit Notes / Returns share one continuous sequence across 263 POS and 263 Accounts.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {sequences
                .filter((s) =>
                  ['QUOTATION', 'TAX_INVOICE', 'CREDIT_NOTE', 'PROFORMA', 'SALES_ORDER', 'DELIVERY_NOTE'].includes(
                    s.docType
                  )
                )
                .map((seq) => (
                  <div
                    key={seq.id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-800 dark:text-slate-100">
                        {seq.docType.replace(/_/g, ' ')}
                      </span>
                      <span className="font-mono-num text-[11px] font-bold text-blue-600 dark:text-blue-400">
                        Next: {seq.prefix}
                        {String(seq.nextNumber).padStart(seq.padding, '0')}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        value={seq.prefix}
                        onChange={(e) =>
                          setSequences((prev) =>
                            prev.map((x) => (x.id === seq.id ? { ...x, prefix: e.target.value } : x))
                          )
                        }
                        className="w-20 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num"
                        placeholder="Prefix"
                      />
                      <input
                        type="number"
                        min={1}
                        value={seq.nextNumber}
                        onChange={(e) =>
                          setSequences((prev) =>
                            prev.map((x) =>
                              x.id === seq.id ? { ...x, nextNumber: Math.max(1, Number(e.target.value) || 1) } : x
                            )
                          )
                        }
                        className="flex-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          fetch('/api/settings', {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              action: 'UPDATE_SEQUENCE',
                              payload: {
                                docType: seq.docType,
                                prefix: seq.prefix,
                                nextNumber: seq.nextNumber,
                                padding: seq.padding,
                              },
                            }),
                          }).then(async (r) => {
                            if (r.ok) {
                              notify(`Updated ${seq.docType} sequence.`);
                              await loadSettings();
                            } else {
                              const err = await r.json();
                              notify(err.error ?? 'Failed to update sequence', 'error');
                            }
                          })
                        }
                        className="px-2.5 py-1 rounded bg-slate-900 text-white font-semibold"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="font-bold text-sm flex items-center gap-2"><Building className="h-4 w-4" /> Branches</div>
              <div className="flex gap-2">
                <input placeholder="Code" value={newBranch.code} onChange={(e) => setNewBranch({ ...newBranch, code: e.target.value })} className="w-24 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                <input placeholder="Branch Name" value={newBranch.name} onChange={(e) => setNewBranch({ ...newBranch, name: e.target.value })} className="flex-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                <button
                  type="button"
                  onClick={() =>
                    fetch('/api/settings', {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'ADD_BRANCH', payload: newBranch }),
                    }).then(() => {
                      setNewBranch({ code: '', name: '' });
                      void loadSettings();
                      void refreshSession();
                    })
                  }
                  className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold"
                >
                  Add
                </button>
              </div>
              {branches.map((b) => (
                <div key={b.id} className="p-2 rounded bg-slate-50 dark:bg-slate-800/60 flex justify-between">
                  <span className="font-semibold">{b.name}</span>
                  <span className="font-mono-num text-slate-500">{b.code}</span>
                </div>
              ))}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="font-bold text-sm flex items-center gap-2"><WarehouseIcon className="h-4 w-4" /> Warehouses</div>
              <div className="flex gap-2">
                <input placeholder="Code" value={newWh.code} onChange={(e) => setNewWh({ ...newWh, code: e.target.value })} className="w-24 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                <input placeholder="Warehouse Name" value={newWh.name} onChange={(e) => setNewWh({ ...newWh, name: e.target.value })} className="flex-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                <button
                  type="button"
                  onClick={() =>
                    fetch('/api/settings', {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'ADD_WAREHOUSE', payload: newWh }),
                    }).then(() => {
                      setNewWh({ code: '', name: '' });
                      void loadSettings();
                      void refreshSession();
                    })
                  }
                  className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold"
                >
                  Add
                </button>
              </div>
              {warehouses.map((w) => (
                <div key={w.id} className="p-2 rounded bg-slate-50 dark:bg-slate-800/60 flex justify-between">
                  <span className="font-semibold">{w.name}</span>
                  <span className="font-mono-num text-slate-500">{w.code}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Modal: Edit Existing User / Salesman Access & Password */}
      {editingStaff && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveEditedStaff}
            className="w-full max-w-4xl bg-white dark:bg-slate-900 rounded-xl border border-slate-300 dark:border-slate-700 shadow-2xl overflow-hidden text-xs my-6"
          >
            <div className="px-5 py-3 bg-[#0f172a] text-white flex items-center justify-between">
              <span className="font-bold flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                Edit User Access &amp; Password — {editingStaff.name}
              </span>
              <button type="button" onClick={() => setEditingStaff(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Full Name</label>
                  <input
                    required
                    value={editingStaff.name}
                    onChange={(e) => setEditingStaff({ ...editingStaff, name: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Role</label>
                  <select
                    value={editingStaff.role}
                    onChange={(e) => {
                      const nextRole = e.target.value as UserRole;
                      setEditingStaff({
                        ...editingStaff,
                        role: nextRole,
                        moduleMatrix: buildEmptyMatrix(nextRole),
                      });
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                  >
                    {(Object.keys(ROLE_LABELS) as UserRole[]).map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Salesman Slot</label>
                  <select
                    value={editingStaff.salesCode ?? ''}
                    onChange={(e) => setEditingStaff({ ...editingStaff, salesCode: e.target.value || null })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  >
                    <option value="">None</option>
                    {SALESMAN_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-semibold">New Password (Optional)</label>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingStaff({ ...editingStaff, newPassword: generateStrongStaffPassword() });
                        setShowEditPwd(true);
                      }}
                      className="text-[10px] font-bold text-blue-600 hover:underline"
                    >
                      Generate
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showEditPwd ? 'text' : 'password'}
                      placeholder="Leave blank to keep"
                      value={editingStaff.newPassword ?? ''}
                      onChange={(e) => setEditingStaff({ ...editingStaff, newPassword: e.target.value })}
                      className="w-full px-3 py-2 pr-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                    <button
                      type="button"
                      onClick={() => setShowEditPwd((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                      tabIndex={-1}
                    >
                      {showEditPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-[11px]">
                  <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="p-2 text-left">Module</th>
                      {['VIEW', 'CREATE', 'EDIT', 'POST', 'PRINT', 'APPROVE', 'DELETE'].map((op) => (
                        <th key={op} className="p-2 text-center">
                          {op}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {ALL_MODULES.map((m) => (
                      <tr key={m.key} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                        <td className="p-2 font-semibold">{m.label}</td>
                        {(['VIEW', 'CREATE', 'EDIT', 'POST', 'PRINT', 'APPROVE', 'DELETE'] as const).map((op) => (
                          <td key={op} className="p-2 text-center">
                            <input
                              type="checkbox"
                              checked={Boolean(editingStaff.moduleMatrix[m.key]?.[op])}
                              onChange={() => toggleEditMatrixOp(m.key, op)}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingStaff(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-60"
                >
                  {savingUser ? 'Saving...' : 'Save Access & Password'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
      {/* SECTION 6: PLATFORM ADMIN — LOGGED-IN COMPANIES, PASSWORDS, EMAIL SENDER & CREATED USERS */}
      {shopPlanState?.isPlatformAdmin && showSection('ADMIN_COMPANIES') && (
        <div className="space-y-5 mb-6 text-xs">
          <div className="rounded-xl border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 p-4 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <Mail className="h-4 w-4 text-blue-600" />
                <span>Email Verification Sender (Platform Admin)</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    shopPlanState.mailStatus?.configured
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                  }`}
                >
                  {shopPlanState.mailStatus?.configured
                    ? `Active (${shopPlanState.mailStatus.provider}: ${shopPlanState.mailStatus.senderEmail || 'Configured'})`
                    : 'Not Configured — Verification Emails Waiting'}
                </span>
              </div>
              <span className="text-[11px] text-slate-500">
                Use a 16-char Google App Password for {mailForm.smtpUser} (Google Account → Security → App passwords) or Resend API key.
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
              <div>
                <label className="block font-semibold mb-1">Provider Mode</label>
                <select
                  value={mailForm.mode}
                  onChange={(e) =>
                    setMailForm((p) => ({
                      ...p,
                      mode: e.target.value as 'GMAIL_SMTP' | 'CUSTOM_SMTP' | 'RESEND',
                    }))
                  }
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                >
                  <option value="GMAIL_SMTP">Gmail SMTP (Any .com / .zw email)</option>
                  <option value="CUSTOM_SMTP">Domain Webmail SMTP (mail.263smartbooks.co.zw)</option>
                  <option value="RESEND">Resend API Key</option>
                </select>
              </div>
              {mailForm.mode !== 'RESEND' ? (
                <>
                  <div>
                    <label className="block font-semibold mb-1">Sender Gmail / SMTP User</label>
                    <input
                      value={mailForm.smtpUser}
                      onChange={(e) => setMailForm((p) => ({ ...p, smtpUser: e.target.value }))}
                      placeholder="263smartbooks@gmail.com"
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Gmail App Password (16 chars)</label>
                    <input
                      type="password"
                      value={mailForm.smtpPass}
                      onChange={(e) => setMailForm((p) => ({ ...p, smtpPass: e.target.value }))}
                      placeholder="xxxx xxxx xxxx xxxx"
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </div>
                  {mailForm.mode === 'CUSTOM_SMTP' && (
                    <div>
                      <label className="block font-semibold mb-1">SMTP Host : Port</label>
                      <div className="flex gap-1.5">
                        <input
                          value={mailForm.smtpHost}
                          onChange={(e) => setMailForm((p) => ({ ...p, smtpHost: e.target.value }))}
                          placeholder="smtp.example.com"
                          className="flex-1 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                        />
                        <input
                          value={mailForm.smtpPort}
                          onChange={(e) => setMailForm((p) => ({ ...p, smtpPort: e.target.value }))}
                          placeholder="465"
                          className="w-20 px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                        />
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1">Resend API Key (re_...)</label>
                  <input
                    type="password"
                    value={mailForm.resendApiKey}
                    onChange={(e) => setMailForm((p) => ({ ...p, resendApiKey: e.target.value }))}
                    placeholder="re_xxxxxxxx..."
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={savingMail}
                  onClick={async () => {
                    setSavingMail(true);
                    try {
                      const res = await fetch('/api/shop', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          action: 'ADMIN_MAIL_CONFIG',
                          mode: mailForm.mode,
                          smtpUser: mailForm.smtpUser.trim(),
                          smtpPass: mailForm.smtpPass.trim(),
                          smtpHost: mailForm.smtpHost.trim(),
                          smtpPort: Number(mailForm.smtpPort) || 465,
                          fromEmail: mailForm.fromEmail.trim(),
                          resendApiKey: mailForm.resendApiKey.trim(),
                        }),
                      });
                      const d = await res.json();
                      if (!res.ok) {
                        notify(d.error ?? 'Failed to save mail configuration', 'error');
                        return;
                      }
                      notify('Encrypted email transport saved! Now test delivery below.');
                      await loadUsersAndSalesmen();
                    } finally {
                      setSavingMail(false);
                    }
                  }}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-50"
                >
                  {savingMail ? 'Saving...' : 'Save Mail Sender'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <span className="font-semibold text-slate-600 dark:text-slate-300">Send Test Email To:</span>
              <input
                type="email"
                value={mailForm.testTo}
                onChange={(e) => setMailForm((p) => ({ ...p, testTo: e.target.value }))}
                className="w-64 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <button
                type="button"
                disabled={testingMail}
                onClick={async () => {
                  setTestingMail(true);
                  try {
                    const res = await fetch('/api/shop', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'ADMIN_TEST_MAIL', testTo: mailForm.testTo }),
                    });
                    const d = await res.json();
                    if (!res.ok) {
                      notify(d.error ?? 'Test email failed', 'error');
                      return;
                    }
                    notify(d.message || 'Test email dispatched successfully!');
                  } finally {
                    setTestingMail(false);
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-50"
              >
                {testingMail ? 'Sending Test...' : 'Send Test Email'}
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
          <div className="px-5 py-3 bg-[#0f172a] text-white flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-xs">
              <Building className="h-4 w-4 text-sky-400" />
              Admin Master Control — Companies, Emails, Passwords, Created Users &amp; Delete
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={sending5PmSales}
                onClick={async () => {
                  setSending5PmSales(true);
                  try {
                    const res = await fetch('/api/cron/daily-sales', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ force: true }),
                    });
                    const d = await res.json();
                    if (!res.ok) {
                      notify(d.error ?? 'Failed to broadcast 5:00 PM sales messages', 'error');
                      return;
                    }
                    notify(
                      `Sent daily 5:00 PM sales update to ${d.processedCompanies} signed-in company(ies) (${d.emailsDispatched} email(s) sent).`
                    );
                  } finally {
                    setSending5PmSales(false);
                  }
                }}
                className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold disabled:opacity-50"
              >
                {sending5PmSales ? 'Sending 5PM Updates...' : 'Send 5:00 PM Sales Update Now'}
              </button>
              <a href="/plan" className="text-[11px] font-bold text-sky-300 hover:underline">
                Full Console →
              </a>
            </div>
          </div>
          <div className="p-4 overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 dark:bg-slate-800 text-left text-slate-500">
                <tr>
                  <th className="p-2.5">Company, Email, Activity &amp; Password</th>
                  <th className="p-2.5">Created Users (Email &amp; Password)</th>
                  <th className="p-2.5">Plan &amp; Usage</th>
                  <th className="p-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(shopPlanState.allShops ?? []).map((sh) => (
                  <tr key={sh.id} className="align-top">
                    <td className="p-2.5">
                      <div className="font-bold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                        <span>{sh.tradingName || sh.name}</span>
                        {sh.isOnlineNow ? (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-[9px] font-bold">
                            ● ONLINE NOW
                          </span>
                        ) : sh.isLoggedInNow ? (
                          <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300 text-[9px] font-bold">
                            LOGGED IN
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 text-[9px] font-bold">
                            OFFLINE
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-600 dark:text-slate-300 mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span>
                          Company Email: <strong>{sh.companyEmail || sh.ownerEmail || '—'}</strong>
                        </span>
                        <span
                          className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                            sh.ownerEmailVerified
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          }`}
                        >
                          {sh.ownerEmailVerified ? 'Email Verified' : 'Pending Verify'}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        Owner: <strong>{sh.ownerName}</strong> ({sh.ownerEmail || sh.ownerUsername || '—'})
                      </div>
                      <div className="text-[10px] font-mono-num text-slate-600 dark:text-slate-300 mt-1">
                        Logged in: <strong>{sh.lastLoginAt ? new Date(sh.lastLoginAt).toLocaleString() : 'Never'}</strong>
                      </div>
                      <div className="text-[10px] font-mono-num text-slate-600 dark:text-slate-300">
                        Last online: <strong>{sh.lastOnlineAt ? new Date(sh.lastOnlineAt).toLocaleString() : 'Never'}</strong>
                      </div>
                      {sh.recentActivity && sh.recentActivity.length > 0 && (
                        <div className="mt-1 px-2 py-1 rounded bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-[10px] text-slate-600 dark:text-slate-300">
                          Latest activity: <strong>{sh.recentActivity[0].action}</strong>
                          {sh.recentActivity[0].reference ? ` · ${sh.recentActivity[0].reference}` : ''}
                          {' '}({new Date(sh.recentActivity[0].createdAt).toLocaleDateString()})
                        </div>
                      )}
                      <div className="text-[10px] mt-1 flex flex-wrap items-center gap-1.5">
                        <span>
                          Company Pwd:{' '}
                          <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">
                            {sh.ownerPassword || 'Set / Edit →'}
                          </strong>
                        </span>
                        {sh.ownerUserId && (
                          <button
                            type="button"
                            onClick={() =>
                              setCompanyEditModal({
                                shopId: sh.id,
                                name: sh.name,
                                tradingName: sh.tradingName || sh.name,
                                companyEmail: sh.companyEmail || sh.ownerEmail || '',
                                phone: sh.phone || '',
                                city: sh.city || '',
                                address1: sh.address1 || '',
                                planCode: (sh.planCode as 'FREE' | 'BASIC' | 'BUSINESS' | 'PREMIUM') || 'PREMIUM',
                                billingCycle: (sh.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY'),
                                ownerUserId: sh.ownerUserId || '',
                                ownerName: sh.ownerName || '',
                                ownerEmail: sh.ownerEmail || '',
                                ownerUsername: sh.ownerUsername || '',
                                ownerNewPassword: sh.ownerPassword || '',
                                markEmailVerified: Boolean(sh.ownerEmailVerified),
                                saving: false,
                              })
                            }
                            className="px-1.5 py-0.5 rounded bg-blue-600 text-white font-semibold"
                          >
                            Edit Company / Pwd
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="p-2.5">
                      {(sh.users?.length ?? 0) === 0 ? (
                        <span className="text-slate-400">No users</span>
                      ) : (
                        <div className="space-y-1 text-[10px] font-mono-num">
                          {sh.users?.map((u) => (
                            <div key={u.id} className="p-1.5 rounded bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                              <div className="flex flex-wrap items-center justify-between gap-1">
                                <span className="font-sans font-bold text-slate-900 dark:text-white">
                                  {u.name} (@{u.username || 'user'})
                                </span>
                                <span className="px-1 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-[9px]">
                                  {u.salesCode || u.role}
                                </span>
                              </div>
                              <div className="text-slate-500 font-sans truncate">
                                Email: <strong>{u.email || '—'}</strong>{' '}
                                {u.emailVerified === false && (
                                  <span className="text-amber-600 font-bold">(Unverified)</span>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2">
                                <span>
                                  Pwd: <strong className="text-emerald-700 dark:text-emerald-400">{u.issuedPassword || 'Set New'}</strong>
                                </span>
                                <span className="text-slate-400">
                                  {u.isOnlineNow ? '● Online Now' : u.lastOnlineAt ? new Date(u.lastOnlineAt).toLocaleString() : 'Never logged in'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPlatformUserModal({
                                      userId: u.id,
                                      companyName: sh.tradingName || sh.name,
                                      name: u.name,
                                      email: u.email || '',
                                      username: u.username || '',
                                      salesCode: u.salesCode || '',
                                      newPassword: u.issuedPassword || '',
                                      isActive: u.isActive !== false,
                                      markEmailVerified: u.emailVerified !== false,
                                      saving: false,
                                    })
                                  }
                                  className="text-blue-600 hover:underline font-sans font-bold ml-auto"
                                >
                                  Edit User / Pwd
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="p-2.5">
                      <div className="font-bold">{sh.planName}</div>
                      <div className="text-[10px] text-slate-500">
                        {sh.isOnTrial ? `${sh.trialDaysLeft}d Trial` : sh.billingCycle}
                      </div>
                      <div className="text-[10px] font-mono-num mt-1">
                        {sh.productsCount} items · {sh.usersCount} staff · {sh.salesCount} sales
                      </div>
                    </td>
                    <td className="p-2.5 text-right whitespace-nowrap space-x-1">
                      <button
                        type="button"
                        onClick={() => void handleSettingsControlShop(sh.id, 'SWITCH_INTO_SHOP')}
                        className="px-2 py-1 rounded bg-blue-600 text-white font-semibold"
                      >
                        Open Shop
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleOpenCompanyActivity(sh.id, sh.tradingName || sh.name)}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white font-semibold inline-flex items-center gap-1"
                      >
                        <Activity className="h-3 w-3" /> Activity
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCompanyEditModal({
                            shopId: sh.id,
                            name: sh.name,
                            tradingName: sh.tradingName || sh.name,
                            companyEmail: sh.companyEmail || sh.ownerEmail || '',
                            phone: sh.phone || '',
                            city: sh.city || '',
                            address1: sh.address1 || '',
                            planCode: (sh.planCode as 'FREE' | 'BASIC' | 'BUSINESS' | 'PREMIUM') || 'PREMIUM',
                            billingCycle: (sh.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY'),
                            ownerUserId: sh.ownerUserId || '',
                            ownerName: sh.ownerName || '',
                            ownerEmail: sh.ownerEmail || '',
                            ownerUsername: sh.ownerUsername || '',
                            ownerNewPassword: sh.ownerPassword || '',
                            markEmailVerified: Boolean(sh.ownerEmailVerified),
                            saving: false,
                          })
                        }
                        className="px-2 py-1 rounded bg-indigo-600 hover:bg-indigo-700 text-white font-semibold inline-flex items-center gap-1"
                      >
                        <Pencil className="h-3 w-3" /> Edit
                      </button>
                      {sh.id !== session?.company.id && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              void handleSettingsControlShop(
                                sh.id,
                                sh.isSuspended ? 'ACTIVATE' : 'SUSPEND'
                              )
                            }
                            className={`px-2 py-1 rounded font-semibold ${
                              sh.isSuspended
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {sh.isSuspended ? 'Activate' : 'Suspend'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteCompanyModal({
                                shopId: sh.id,
                                shopName: sh.tradingName || sh.name,
                                adminPassword: '',
                                approvalCode: '',
                                codeSentHint: null,
                                sendingCode: false,
                                submitting: false,
                              })
                            }
                            className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white font-semibold"
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </div>

          {deleteCompanyModal && (
            <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
              <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-rose-300 dark:border-rose-800 shadow-2xl overflow-hidden text-xs">
                <div className="px-4 py-3 bg-rose-700 text-white flex items-center justify-between font-bold">
                  <span>Delete Company — {deleteCompanyModal.shopName}</span>
                  <button type="button" onClick={() => setDeleteCompanyModal(null)}>
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setDeleteCompanyModal((m) => (m ? { ...m, submitting: true } : m));
                    try {
                      const res = await fetch('/api/shop', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          action: 'ADMIN_DELETE_COMPANY_SECURED',
                          targetCompanyId: deleteCompanyModal.shopId,
                          adminPassword: deleteCompanyModal.adminPassword,
                          approvalCode: deleteCompanyModal.approvalCode,
                        }),
                      });
                      const d = await res.json();
                      if (!res.ok) {
                        notify(d.error ?? 'Failed to delete company', 'error');
                        return;
                      }
                      notify(`Deleted company "${deleteCompanyModal.shopName}".`);
                      setDeleteCompanyModal(null);
                      await loadUsersAndSalesmen();
                    } finally {
                      setDeleteCompanyModal((m) => (m ? { ...m, submitting: false } : m));
                    }
                  }}
                  className="p-4 space-y-3"
                >
                  <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300">
                    Permanently deletes this company and its data. Enter your Admin Password, request a 6-digit security approval code, then confirm.
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">1. Admin Password *</label>
                    <input
                      type="password"
                      required
                      value={deleteCompanyModal.adminPassword}
                      onChange={(e) =>
                        setDeleteCompanyModal((m) =>
                          m ? { ...m, adminPassword: e.target.value } : m
                        )
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold">2. Request Approval Code</span>
                      <button
                        type="button"
                        disabled={deleteCompanyModal.sendingCode}
                        onClick={async () => {
                          if (!deleteCompanyModal.adminPassword.trim()) {
                            notify('Enter your Admin Password first.', 'error');
                            return;
                          }
                          setDeleteCompanyModal((m) => (m ? { ...m, sendingCode: true } : m));
                          try {
                            const res = await fetch('/api/shop', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                action: 'REQUEST_COMPANY_SECURITY_CODE',
                                targetCompanyId: deleteCompanyModal.shopId,
                                operation: 'DELETE_COMPANY',
                                adminPassword: deleteCompanyModal.adminPassword,
                              }),
                            });
                            const d = await res.json();
                            if (!res.ok) {
                              notify(d.error ?? 'Could not issue security code', 'error');
                              return;
                            }
                            notify(d.devNotice ?? `Code sent to ${d.sentTo}`);
                            setDeleteCompanyModal((m) =>
                              m ? { ...m, codeSentHint: d.devNotice ?? `Sent to ${d.sentTo}` } : m
                            );
                          } finally {
                            setDeleteCompanyModal((m) => (m ? { ...m, sendingCode: false } : m));
                          }
                        }}
                        className="px-2.5 py-1 rounded bg-blue-600 text-white font-bold"
                      >
                        {deleteCompanyModal.sendingCode ? 'Sending...' : 'Email 6-Digit Code'}
                      </button>
                    </div>
                    {deleteCompanyModal.codeSentHint && (
                      <div className="text-[11px] text-blue-700 dark:text-blue-300">
                        {deleteCompanyModal.codeSentHint}
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">3. Enter 6-Digit Security Code *</label>
                    <input
                      required
                      placeholder="123456"
                      value={deleteCompanyModal.approvalCode}
                      onChange={(e) =>
                        setDeleteCompanyModal((m) =>
                          m ? { ...m, approvalCode: e.target.value } : m
                        )
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num font-bold"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setDeleteCompanyModal(null)}
                      className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={deleteCompanyModal.submitting}
                      className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold disabled:opacity-50"
                    >
                      {deleteCompanyModal.submitting ? 'Deleting...' : 'Confirm Delete Company'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal: Platform Admin Edit Company, Email & Owner Password */}
      {companyEditModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl border border-indigo-300 dark:border-indigo-800 shadow-2xl overflow-hidden text-xs my-6">
            <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between font-bold">
              <span>Edit Company &amp; Credentials — {companyEditModal.tradingName || companyEditModal.name}</span>
              <button type="button" onClick={() => setCompanyEditModal(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setCompanyEditModal((m) => (m ? { ...m, saving: true } : m));
                try {
                  const res = await fetch('/api/shop', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      action: 'ADMIN_CONTROL_EDIT_COMPANY',
                      targetCompanyId: companyEditModal.shopId,
                      name: companyEditModal.name,
                      tradingName: companyEditModal.tradingName || companyEditModal.name,
                      companyEmail: companyEditModal.companyEmail.trim() || null,
                      phone: companyEditModal.phone.trim() || null,
                      city: companyEditModal.city.trim() || null,
                      address1: companyEditModal.address1.trim() || null,
                      planCode: companyEditModal.planCode,
                      billingCycle: companyEditModal.billingCycle,
                      ownerUserId: companyEditModal.ownerUserId || null,
                      ownerName: companyEditModal.ownerName.trim() || undefined,
                      ownerEmail: companyEditModal.ownerEmail.trim() || undefined,
                      ownerUsername: companyEditModal.ownerUsername.trim() || undefined,
                      ownerNewPassword: companyEditModal.ownerNewPassword.trim() || undefined,
                      markEmailVerified: companyEditModal.markEmailVerified,
                    }),
                  });
                  const d = await res.json();
                  if (!res.ok) {
                    notify(d.error ?? 'Failed to update company details', 'error');
                    return;
                  }
                  notify(`Updated company details, email & credentials for "${companyEditModal.tradingName || companyEditModal.name}".`);
                  setCompanyEditModal(null);
                  await loadPlanState();
                } finally {
                  setCompanyEditModal((m) => (m ? { ...m, saving: false } : m));
                }
              }}
              className="p-4 space-y-3 max-h-[82vh] overflow-y-auto"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold mb-1">Company Name</label>
                  <input
                    required
                    value={companyEditModal.name}
                    onChange={(e) => setCompanyEditModal({ ...companyEditModal, name: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Trading Name</label>
                  <input
                    value={companyEditModal.tradingName}
                    onChange={(e) => setCompanyEditModal({ ...companyEditModal, tradingName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Company Email</label>
                  <input
                    type="email"
                    value={companyEditModal.companyEmail}
                    onChange={(e) => setCompanyEditModal({ ...companyEditModal, companyEmail: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Phone</label>
                  <input
                    value={companyEditModal.phone}
                    onChange={(e) => setCompanyEditModal({ ...companyEditModal, phone: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">City</label>
                  <input
                    value={companyEditModal.city}
                    onChange={(e) => setCompanyEditModal({ ...companyEditModal, city: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Plan / Billing</label>
                  <div className="flex gap-1.5">
                    <select
                      value={companyEditModal.planCode}
                      onChange={(e) =>
                        setCompanyEditModal({
                          ...companyEditModal,
                          planCode: e.target.value as 'FREE' | 'BASIC' | 'BUSINESS' | 'PREMIUM',
                        })
                      }
                      className="flex-1 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                    >
                      <option value="FREE">Free</option>
                      <option value="BASIC">Basic</option>
                      <option value="BUSINESS">Business</option>
                      <option value="PREMIUM">Premium</option>
                    </select>
                    <select
                      value={companyEditModal.billingCycle}
                      onChange={(e) =>
                        setCompanyEditModal({
                          ...companyEditModal,
                          billingCycle: e.target.value as 'MONTHLY' | 'YEARLY',
                        })
                      }
                      className="w-24 px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                    >
                      <option value="MONTHLY">Monthly</option>
                      <option value="YEARLY">Yearly</option>
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">Address</label>
                <input
                  value={companyEditModal.address1}
                  onChange={(e) => setCompanyEditModal({ ...companyEditModal, address1: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="p-3 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 space-y-2.5">
                <div className="font-bold text-blue-900 dark:text-blue-200">
                  Owner / Primary Login Credentials (On Their Behalf)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-semibold mb-1">Owner Name</label>
                    <input
                      value={companyEditModal.ownerName}
                      onChange={(e) => setCompanyEditModal({ ...companyEditModal, ownerName: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Owner Login Email</label>
                    <input
                      type="email"
                      value={companyEditModal.ownerEmail}
                      onChange={(e) => setCompanyEditModal({ ...companyEditModal, ownerEmail: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Owner Username</label>
                    <input
                      value={companyEditModal.ownerUsername}
                      onChange={(e) => setCompanyEditModal({ ...companyEditModal, ownerUsername: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Set / Change Password</label>
                    <input
                      type="text"
                      placeholder="Leave blank to keep existing"
                      value={companyEditModal.ownerNewPassword}
                      onChange={(e) => setCompanyEditModal({ ...companyEditModal, ownerNewPassword: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={companyEditModal.markEmailVerified}
                    onChange={(e) =>
                      setCompanyEditModal({ ...companyEditModal, markEmailVerified: e.target.checked })
                    }
                    className="h-4 w-4 accent-blue-600"
                  />
                  <span>Email Verified (allow immediate sign-in)</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCompanyEditModal(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={companyEditModal.saving}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-50"
                >
                  {companyEditModal.saving ? 'Saving...' : 'Save Company Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Platform Admin Edit Any User Email & Password */}
      {platformUserModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-blue-300 dark:border-blue-800 shadow-2xl overflow-hidden text-xs">
            <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between font-bold">
              <span>Edit User — {platformUserModal.companyName}</span>
              <button type="button" onClick={() => setPlatformUserModal(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setPlatformUserModal((u) => (u ? { ...u, saving: true } : u));
                try {
                  const res = await fetch('/api/shop', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      action: 'ADMIN_MANAGE_USER',
                      targetUserId: platformUserModal.userId,
                      operation: 'UPDATE',
                      name: platformUserModal.name.trim(),
                      email: platformUserModal.email.trim(),
                      username: platformUserModal.username.trim() || undefined,
                      salesCode: platformUserModal.salesCode.trim() || null,
                      newPassword: platformUserModal.newPassword.trim() || undefined,
                      isActive: platformUserModal.isActive,
                      markEmailVerified: platformUserModal.markEmailVerified,
                    }),
                  });
                  const d = await res.json();
                  if (!res.ok) {
                    notify(d.error ?? 'Failed to update user', 'error');
                    return;
                  }
                  notify(`Updated credentials for "${platformUserModal.name}".`);
                  setPlatformUserModal(null);
                  await loadPlanState();
                } finally {
                  setPlatformUserModal((u) => (u ? { ...u, saving: false } : u));
                }
              }}
              className="p-4 space-y-3"
            >
              <div>
                <label className="block font-semibold mb-1">Full Name</label>
                <input
                  required
                  value={platformUserModal.name}
                  onChange={(e) => setPlatformUserModal({ ...platformUserModal, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Email Used</label>
                <input
                  type="email"
                  required
                  value={platformUserModal.email}
                  onChange={(e) => setPlatformUserModal({ ...platformUserModal, email: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1">Username</label>
                  <input
                    value={platformUserModal.username}
                    onChange={(e) => setPlatformUserModal({ ...platformUserModal, username: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Sales Slot</label>
                  <input
                    placeholder="SALES1..SALES20"
                    value={platformUserModal.salesCode}
                    onChange={(e) => setPlatformUserModal({ ...platformUserModal, salesCode: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Password (set on user&apos;s behalf)</label>
                <input
                  type="text"
                  placeholder="Min 6 chars or leave blank"
                  value={platformUserModal.newPassword}
                  onChange={(e) => setPlatformUserModal({ ...platformUserModal, newPassword: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                />
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={platformUserModal.isActive}
                    onChange={(e) => setPlatformUserModal({ ...platformUserModal, isActive: e.target.checked })}
                    className="h-4 w-4 accent-blue-600"
                  />
                  Account Active
                </label>
                <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={platformUserModal.markEmailVerified}
                    onChange={(e) =>
                      setPlatformUserModal({ ...platformUserModal, markEmailVerified: e.target.checked })
                    }
                    className="h-4 w-4 accent-blue-600"
                  />
                  Email Verified
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPlatformUserModal(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={platformUserModal.saving}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-50"
                >
                  {platformUserModal.saving ? 'Saving...' : 'Save User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Platform Admin Live Company Activity */}
      {companyActivityModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-3xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-300 dark:border-slate-700 shadow-2xl overflow-hidden text-xs my-6">
            <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between font-bold">
              <span className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-sky-400" />
                Live Company Activity — {companyActivityModal.shopName}
              </span>
              <button type="button" onClick={() => setCompanyActivityModal(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 max-h-[78vh] overflow-y-auto space-y-4">
              {companyActivityModal.loading ? (
                <div className="py-10 text-center text-slate-500 font-semibold">Loading company activity...</div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <div className="font-bold mb-2 text-slate-900 dark:text-white">Recent Documents ({companyActivityModal.recentDocs.length})</div>
                      {companyActivityModal.recentDocs.length === 0 ? (
                        <div className="text-slate-400">No invoices or quotes yet.</div>
                      ) : (
                        <div className="space-y-1 max-h-40 overflow-y-auto font-mono-num text-[11px]">
                          {companyActivityModal.recentDocs.map((d) => (
                            <div key={d.id} className="flex justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-1">
                              <span>{d.docNumber} ({d.docType})</span>
                              <strong>{d.currencyCode} {d.totalForeign.toFixed(2)}</strong>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <div className="font-bold mb-2 text-slate-900 dark:text-white">Recent POS Sales ({companyActivityModal.recentPos.length})</div>
                      {companyActivityModal.recentPos.length === 0 ? (
                        <div className="text-slate-400">No POS sales yet.</div>
                      ) : (
                        <div className="space-y-1 max-h-40 overflow-y-auto font-mono-num text-[11px]">
                          {companyActivityModal.recentPos.map((p) => (
                            <div key={p.id} className="flex justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-1">
                              <span>{p.receiptNumber} ({p.saleType})</span>
                              <strong>{p.currencyCode} {p.totalForeign.toFixed(2)}</strong>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <div className="font-bold mb-2 text-slate-900 dark:text-white">
                      Audit Trail &amp; User Actions ({companyActivityModal.logs.length})
                    </div>
                    {companyActivityModal.logs.length === 0 ? (
                      <div className="text-slate-400">No audit activity recorded yet.</div>
                    ) : (
                      <div className="space-y-1.5 max-h-60 overflow-y-auto text-[11px]">
                        {companyActivityModal.logs.map((l) => (
                          <div key={l.id} className="p-2 rounded bg-slate-50 dark:bg-slate-800/60 flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <strong className="text-slate-900 dark:text-white">{l.action}</strong>{' '}
                              <span className="text-slate-500">({l.module})</span>
                              {l.reference && <span className="ml-1.5 font-mono-num text-blue-600">{l.reference}</span>}
                              <div className="text-[10px] text-slate-500">
                                By {l.userName || l.username || 'System'}
                                {l.ipAddress ? ` · IP ${l.ipAddress}` : ''}
                              </div>
                            </div>
                            <span className="text-[10px] font-mono-num text-slate-400">
                              {new Date(l.createdAt).toLocaleString()}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
