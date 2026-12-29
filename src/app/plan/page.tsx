'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Barcode,
  Check,
  CheckCircle2,
  ChevronDown,
  Crown,
  HardDriveDownload,
  KeyRound,
  LifeBuoy,
  Mail,
  MessageCircle,
  Minus,
  Phone,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  WifiOff,
  X,
  Pencil,
  Lock,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import {
  formatLicenseCode,
  type BillingCycle,
  type PlanCode,
  type PlanDefinition,
} from '@/lib/plans';
import { LicenseVoucherCard } from '@/components/LicenseVoucherCard';
import {
  downloadLicenseVoucherPdf,
  downloadLicenseVoucherPng,
  copyLicenseVoucherText,
  type LicenseVoucherPayload,
} from '@/lib/license-voucher';

interface LicenseKeyItem {
  id: string;
  code: string;
  formattedCode: string;
  planCode: string;
  billingCycle: string;
  durationDays: number;
  issuedForLabel: string | null;
  status: 'AVAILABLE' | 'REDEEMED' | 'REVOKED';
  redeemedCompanyName: string | null;
  redeemedAt: string | null;
  createdAt: string;
}

interface PopRequestItem {
  id: string;
  companyId: string;
  companyName: string;
  requestedByName: string;
  requestedByEmail: string | null;
  planCode: string;
  billingCycle: string;
  amountUsd: number;
  paymentMethod: string;
  reference: string;
  popNotes: string | null;
  popAttachmentUrl: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  generatedLicenseId: string | null;
  createdAt: string;
}

interface PlatformUserItem {
  id: string;
  username: string;
  name: string;
  email: string | null;
  role: string;
  salesCode: string | null;
  issuedPassword: string | null;
  isActive: boolean;
  isPlatformAdmin: boolean;
  companyId: string;
  companyName: string;
  lastLoginAt: string | null;
  lastOnlineAt?: string | null;
  isOnlineNow?: boolean;
}

interface PlatformShopItem {
  id: string;
  name: string;
  tradingName: string | null;
  companyEmail?: string | null;
  baseCurrencyCode: string;
  planCode: string;
  planName: string;
  billingCycle: string;
  isOnTrial: boolean;
  trialDaysLeft: number;
  activatedByLicense: boolean;
  licenseExpiresAt: string | null;
  isSuspended: boolean;
  suspendedReason: string | null;
  shopJoinCode: string | null;
  ownerUserId?: string | null;
  ownerUsername?: string | null;
  ownerName: string;
  ownerEmail: string | null;
  ownerPassword?: string | null;
  lastLoginAt: string | null;
  loggedInAt?: string | null;
  lastOnlineAt?: string | null;
  isOnlineNow?: boolean;
  isLoggedInNow?: boolean;
  users?: {
    id: string;
    username: string;
    email?: string | null;
    name: string;
    salesCode: string | null;
    role: string;
    issuedPassword: string | null;
    lastLoginAt: string | null;
    lastOnlineAt?: string | null;
    isOnlineNow?: boolean;
  }[];
  productsCount: number;
  usersCount: number;
  salesCount: number;
  createdAt: string;
}

interface PlanApiResponse {
  company: {
    id: string;
    name: string;
    tradingName: string | null;
    planCode: string;
    planBillingCycle: string;
  };
  isPlatformAdmin: boolean;
  plan: PlanDefinition;
  billingCycle: BillingCycle;
  isOnTrial: boolean;
  trialDaysLeft: number;
  trialEndsAt: string | null;
  activatedByLicense: boolean;
  licenseExpiresAt: string | null;
  licenseDaysLeft?: number;
  expiringWithinFiveDays?: boolean;
  stackedPaidAfterTrial?: boolean;
  usage: {
    productsCount: number;
    usersCount: number;
    shopsCount: number;
  };
  catalog: PlanDefinition[];
  support: {
    helplineDisplay: string;
    whatsappUrl: string;
    whatsappGroupUrl?: string;
    email: string;
  };
  licenseKeys: LicenseKeyItem[];
  popRequests: PopRequestItem[];
  allShops?: PlatformShopItem[];
  activeCompanies?: PlatformShopItem[];
  platformUsers?: PlatformUserItem[];
}

function formatCodeInput(val: string): string {
  return formatLicenseCode(val.replace(/\D/g, '').slice(0, 24));
}

const PLAN_CARD_THEME: Record<
  PlanCode,
  {
    border: string;
    headerAccent: string;
    badgeCls: string;
    btnCls: string;
  }
> = {
  PREMIUM: {
    border: 'border-violet-400/80 dark:border-violet-500/50',
    headerAccent: 'from-violet-600 to-blue-600',
    badgeCls: 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300',
    btnCls: 'bg-gradient-to-r from-violet-600 to-blue-600 hover:from-violet-700 hover:to-blue-700 text-white',
  },
  BUSINESS: {
    border: 'border-amber-400/85 dark:border-amber-500/50',
    headerAccent: 'from-amber-400 to-orange-500',
    badgeCls: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300',
    btnCls: 'bg-amber-400 hover:bg-amber-300 text-slate-950',
  },
  BASIC: {
    border: 'border-cyan-400/80 dark:border-cyan-500/50',
    headerAccent: 'from-cyan-500 to-sky-600',
    badgeCls: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300',
    btnCls: 'bg-cyan-600 hover:bg-cyan-500 text-white',
  },
  FREE: {
    border: 'border-slate-300 dark:border-slate-700',
    headerAccent: 'from-slate-500 to-slate-600',
    badgeCls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    btnCls: 'bg-slate-900 hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600 text-white',
  },
};

export default function PlanPage() {
  const { notify, refreshSession } = useApp();
  const [data, setData] = useState<PlanApiResponse | null>(null);
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('MONTHLY');
  const [expandedPlan, setExpandedPlan] = useState<Record<PlanCode, boolean>>({
    FREE: false,
    BASIC: false,
    BUSINESS: false,
    PREMIUM: false,
  });
  const [showAllIncludes, setShowAllIncludes] = useState(false);
  const [showAdminDrawer, setShowAdminDrawer] = useState(false);
  const [adminDrawerTab, setAdminDrawerTab] = useState<'GENERATE' | 'POP' | 'KEYS' | 'SHOPS' | 'USERS'>('GENERATE');
  const [editingPlatformUser, setEditingPlatformUser] = useState<PlatformUserItem | null>(null);
  const [userEditForm, setUserEditForm] = useState({
    name: '',
    username: '',
    salesCode: '',
    password: '',
  });
  const [companySecurityModal, setCompanySecurityModal] = useState<{
    mode: 'EDIT' | 'DELETE';
    shop: PlatformShopItem;
    name: string;
    tradingName: string;
    phone: string;
    planCode: PlanCode;
    adminPassword: string;
    securityCode: string;
    codeSentHint: string | null;
    sendingCode: boolean;
    submitting: boolean;
  } | null>(null);
  const [savingCode, setSavingCode] = useState<PlanCode | null>(null);

  // 24-Digit License Activation Modal
  const [licenseModalOpen, setLicenseModalOpen] = useState(false);
  const [targetPaidPlan, setTargetPaidPlan] = useState<Exclude<PlanCode, 'FREE'> | null>(null);
  const [licenseCodeInput, setLicenseCodeInput] = useState('');
  const [redeeming, setRedeeming] = useState(false);

  // Contact Admin & POP Submission Modal
  const [popModalOpen, setPopModalOpen] = useState(false);
  const [popForm, setPopForm] = useState<{
    planCode: Exclude<PlanCode, 'FREE'>;
    billingCycle: BillingCycle;
    paymentMethod: string;
    reference: string;
    popNotes: string;
    popAttachmentUrl: string;
  }>({
    planCode: 'BUSINESS',
    billingCycle: 'MONTHLY',
    paymentMethod: 'ECOCASH',
    reference: '',
    popNotes: '',
    popAttachmentUrl: '',
  });
  const [submittingPop, setSubmittingPop] = useState(false);

  // Admin 18-Digit Generator State
  const [genForm, setGenForm] = useState<{
    planCode: Exclude<PlanCode, 'FREE'>;
    billingCycle: BillingCycle;
    issuedForLabel: string;
  }>({
    planCode: 'BUSINESS',
    billingCycle: 'MONTHLY',
    issuedForLabel: '',
  });
  const [generatingKey, setGeneratingKey] = useState(false);
  const [lastGeneratedVoucher, setLastGeneratedVoucher] = useState<LicenseVoucherPayload | null>(null);

  const loadPlan = useCallback(async () => {
    const res = await fetch('/api/shop', { cache: 'no-store' });
    if (!res.ok) return;
    const json = (await res.json()) as PlanApiResponse;
    setData(json);
    setBillingCycle(json.billingCycle || 'MONTHLY');
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadPlan();
    });
    return () => {
      active = false;
    };
  }, [loadPlan]);

  const handlePlanButtonClick = async (planCode: PlanCode) => {
    if (planCode === 'FREE') {
      setSavingCode('FREE');
      try {
        const res = await fetch('/api/shop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'CHANGE_PLAN', planCode: 'FREE', billingCycle }),
        });
        const json = await res.json();
        if (!res.ok) {
          notify(json.error ?? 'Failed to switch to Free plan', 'error');
          return;
        }
        notify('Switched to Free Plan ($0 · No licence code needed).');
        await loadPlan();
        await refreshSession();
      } finally {
        setSavingCode(null);
      }
      return;
    }

    setTargetPaidPlan(planCode);
    setLicenseCodeInput('');
    setPopForm((prev) => ({ ...prev, planCode, billingCycle }));
    setLicenseModalOpen(true);
  };

  const handleRedeemLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = licenseCodeInput.replace(/\D/g, '');
    if (digits.length !== 18 && digits.length !== 24) {
      notify(`Enter all 18 digits of your licence PIN (currently ${digits.length}/18).`, 'error');
      return;
    }
    setRedeeming(true);
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'REDEEM_LICENSE_KEY',
          licenseCode: digits,
          expectedPlanCode: targetPaidPlan ?? undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify(json.error ?? 'Licence activation failed', 'error');
        return;
      }
      notify(
        `Activated ${json.plan.name} (${json.billingCycle}) cleanly with 18-digit licence PIN!`
      );
      setLicenseModalOpen(false);
      setLicenseCodeInput('');
      await loadPlan();
      await refreshSession();
    } finally {
      setRedeeming(false);
    }
  };

  const handlePopFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 180_000) {
      notify('POP image too large (keep under 180KB) or paste payment reference number.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPopForm((prev) => ({ ...prev, popAttachmentUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitPop = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingPop(true);
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SUBMIT_POP_REQUEST',
          planCode: popForm.planCode,
          billingCycle: popForm.billingCycle,
          paymentMethod: popForm.paymentMethod,
          reference: popForm.reference,
          popNotes: popForm.popNotes,
          popAttachmentUrl: popForm.popAttachmentUrl || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify(json.error ?? 'Failed to submit POP request', 'error');
        return;
      }
      notify(
        `POP submitted to Admin! Contact 0717761048 on WhatsApp or await your 18-digit PIN.`
      );
      setPopModalOpen(false);
      setPopForm((p) => ({ ...p, reference: '', popNotes: '', popAttachmentUrl: '' }));
      await loadPlan();
    } finally {
      setSubmittingPop(false);
    }
  };

  const handleGenerateKey = async (override?: {
    planCode: Exclude<PlanCode, 'FREE'>;
    billingCycle: BillingCycle;
    issuedForLabel?: string;
    popRequestId?: string;
  }) => {
    setGeneratingKey(true);
    try {
      const payload = override ?? genForm;
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'GENERATE_LICENSE_KEY',
          planCode: payload.planCode,
          billingCycle: payload.billingCycle,
          issuedForLabel: payload.issuedForLabel || null,
          popRequestId: override?.popRequestId ?? null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify(json.error ?? 'Failed to generate 18-digit licence PIN', 'error');
        return;
      }
      setLastGeneratedVoucher({
        code: json.licenseKey.code,
        formattedCode: json.licenseKey.formattedCode,
        planCode: json.licenseKey.planCode,
        billingCycle: json.licenseKey.billingCycle,
        durationDays: json.licenseKey.durationDays,
        issuedForLabel: json.licenseKey.issuedForLabel,
        createdAt: json.licenseKey.createdAt,
      });
      setAdminDrawerTab('GENERATE');
      notify(`Generated 18-digit PIN: ${json.licenseKey.formattedCode}`);
      if (!override) setGenForm((p) => ({ ...p, issuedForLabel: '' }));
      await loadPlan();
    } finally {
      setGeneratingKey(false);
    }
  };

  const handleRevokeKey = async (licenseKeyId: string) => {
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'REVOKE_LICENSE_KEY', licenseKeyId }),
    });
    if (res.ok) {
      notify('Licence key revoked.');
      await loadPlan();
    }
  };

  const handleAdminControlShop = async (
    targetCompanyId: string,
    operation: 'SUSPEND' | 'ACTIVATE' | 'SET_PLAN' | 'EXTEND_TRIAL_30D' | 'SWITCH_INTO_SHOP'
  ) => {
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'ADMIN_CONTROL_SHOP', targetCompanyId, operation }),
    });
    const json = await res.json();
    if (!res.ok) {
      notify(json.error ?? 'Action failed', 'error');
      return;
    }
    if (operation === 'SWITCH_INTO_SHOP') {
      await refreshSession();
      notify(`Switched Platform Admin control into "${json.shopName}".`);
      await loadPlan();
      return;
    }
    notify(`Shop updated cleanly (${operation}).`);
    await loadPlan();
  };

  const handleQuickEditOwnerPassword = async (sh: PlatformShopItem) => {
    if (!sh.ownerUserId) {
      notify('No owner user attached to this shop.', 'error');
      return;
    }
    const nextPwd = window.prompt(
      `Enter new password for ${sh.tradingName || sh.name} (${sh.ownerEmail || sh.ownerUsername || sh.ownerName}):`,
      sh.ownerPassword || ''
    );
    if (!nextPwd || nextPwd.trim().length < 6) return;
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ADMIN_MANAGE_USER',
        targetUserId: sh.ownerUserId,
        operation: 'UPDATE',
        newPassword: nextPwd.trim(),
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to update company password', 'error');
      return;
    }
    notify(`Updated password for ${sh.tradingName || sh.name} cleanly.`);
    await loadPlan();
  };

  const handleSavePlatformUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlatformUser) return;
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ADMIN_MANAGE_USER',
        targetUserId: editingPlatformUser.id,
        operation: 'UPDATE',
        name: userEditForm.name.trim(),
        username: userEditForm.username.trim(),
        salesCode: userEditForm.salesCode.trim() || null,
        newPassword: userEditForm.password.trim() || undefined,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to update user', 'error');
      return;
    }
    notify(`Updated ${userEditForm.username} cleanly.`);
    setEditingPlatformUser(null);
    await loadPlan();
  };

  const handleDeletePlatformUser = async (u: PlatformUserItem) => {
    if (!window.confirm(`Delete or deactivate user ${u.username} (${u.name})?`)) return;
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ADMIN_MANAGE_USER',
        targetUserId: u.id,
        operation: 'DELETE',
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Delete user failed', 'error');
      return;
    }
    notify(d.deactivated ? `User ${u.username} deactivated (history preserved).` : `User ${u.username} deleted.`);
    await loadPlan();
  };

  const handleRequestCompanySecurityCode = async () => {
    if (!companySecurityModal) return;
    if (!companySecurityModal.adminPassword.trim()) {
      notify('Enter your Admin Password first before requesting the email security code.', 'error');
      return;
    }
    setCompanySecurityModal((m) => (m ? { ...m, sendingCode: true } : m));
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'REQUEST_COMPANY_SECURITY_CODE',
          targetCompanyId: companySecurityModal.shop.id,
          operation: companySecurityModal.mode === 'DELETE' ? 'DELETE_COMPANY' : 'EDIT_COMPANY',
          adminPassword: companySecurityModal.adminPassword,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Failed to request security code', 'error');
        return;
      }
      notify(d.devNotice ?? `Security code sent to ${d.sentTo || 'Admin email'}.`);
      setCompanySecurityModal((m) =>
        m ? { ...m, codeSentHint: d.devNotice || `Code emailed to ${d.sentTo || 'Admin'}.` } : m
      );
    } finally {
      setCompanySecurityModal((m) => (m ? { ...m, sendingCode: false } : m));
    }
  };

  const handleConfirmSecuredCompanyAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companySecurityModal) return;
    setCompanySecurityModal((m) => (m ? { ...m, submitting: true } : m));
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          companySecurityModal.mode === 'DELETE'
            ? {
                action: 'ADMIN_DELETE_COMPANY_SECURED',
                targetCompanyId: companySecurityModal.shop.id,
                adminPassword: companySecurityModal.adminPassword,
                approvalCode: companySecurityModal.securityCode,
              }
            : {
                action: 'ADMIN_UPDATE_COMPANY_SECURED',
                targetCompanyId: companySecurityModal.shop.id,
                adminPassword: companySecurityModal.adminPassword,
                approvalCode: companySecurityModal.securityCode,
                name: companySecurityModal.name,
                tradingName: companySecurityModal.tradingName,
                phone: companySecurityModal.phone || null,
                planCode: companySecurityModal.planCode,
              }
        ),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Company security verification failed', 'error');
        return;
      }
      notify(
        companySecurityModal.mode === 'DELETE'
          ? `Company "${companySecurityModal.shop.name}" deleted cleanly.`
          : `Company "${companySecurityModal.name}" updated cleanly.`
      );
      setCompanySecurityModal(null);
      await loadPlan();
    } finally {
      setCompanySecurityModal((m) => (m ? { ...m, submitting: false } : m));
    }
  };

  const orderedPlans = [...(data?.catalog ?? [])].sort((a, b) => {
    const rank: Record<PlanCode, number> = { PREMIUM: 1, BUSINESS: 2, BASIC: 3, FREE: 4 };
    return (rank[a.code] ?? 9) - (rank[b.code] ?? 9);
  });

  const activePlan = data?.plan;
  const pendingPopsCount =
    data?.popRequests?.filter((r) => r.status === 'PENDING').length ?? 0;
  const digitsEntered = licenseCodeInput.replace(/\D/g, '').length;

  const featureRows = (p: PlanDefinition): { label: string; value: string; included: boolean }[] => [
    { label: 'Products', value: p.limits.products === null ? 'Unlimited' : String(p.limits.products), included: true },
    { label: 'People, you included', value: p.limits.people === null ? 'Unlimited' : String(p.limits.people), included: true },
    { label: 'Shops', value: p.limits.shops === null ? 'Unlimited shops' : `${p.limits.shops} shop`, included: true },
    { label: 'Sales / month', value: p.limits.salesPerMonth === null ? 'Unlimited' : String(p.limits.salesPerMonth), included: true },
    { label: 'Quotes / month', value: p.limits.quotesPerMonth === null ? 'Unlimited' : String(p.limits.quotesPerMonth), included: true },
    { label: 'Currencies at once', value: p.limits.currenciesAtOnce === null ? 'Unlimited' : String(p.limits.currenciesAtOnce), included: true },
    { label: 'Expenses / month', value: p.limits.expensesPerMonth === null ? 'Unlimited' : String(p.limits.expensesPerMonth), included: true },
    { label: 'Cash book / month', value: p.limits.cashbookEntriesPerMonth === null ? 'Unlimited' : String(p.limits.cashbookEntriesPerMonth), included: true },
    { label: 'Records kept for', value: p.limits.recordsKeptLabel, included: true },
    { label: 'Receipt printing', value: p.features.receiptPrinting ? 'Included' : 'Not included', included: p.features.receiptPrinting },
    { label: 'Your logo on quotes & invoices', value: p.features.logoOnQuotesAndInvoices ? 'Included' : 'Not included', included: p.features.logoOnQuotesAndInvoices },
    { label: 'Invoices & payment tracking', value: p.features.invoicesAndWhoHasPaid ? 'Included' : 'Not included', included: p.features.invoicesAndWhoHasPaid },
    { label: 'Customers who buy on credit', value: p.features.creditCustomers ? 'Included' : 'Not included', included: p.features.creditCustomers },
    { label: 'ZIMRA fiscalisation & ITF263', value: p.features.zimraFiscalisation ? 'Included' : 'Not included', included: p.features.zimraFiscalisation },
    { label: 'Suppliers & purchase orders', value: p.features.suppliersAndOrders ? 'Included' : 'Not included', included: p.features.suppliersAndOrders },
    { label: 'Sales by staff, till count & payroll', value: p.features.staffSalesTillAndAttendance ? 'Included' : 'Not included', included: p.features.staffSalesTillAndAttendance },
    { label: 'Reports scope', value: p.features.reportsScope, included: true },
    { label: 'Sales, profit & stock value reports', value: p.features.salesAndProfitReport ? 'Included' : 'Not included', included: p.features.salesAndProfitReport },
    { label: 'Top sellers & slow-moving stock', value: p.features.topSellersAndSlowMoving ? 'Included' : 'Not included', included: p.features.topSellersAndSlowMoving },
    { label: 'Files for your accountant', value: p.features.filesForAccountant ? 'Included' : 'Not included', included: p.features.filesForAccountant },
  ];

  return (
    <AppShell
      title="Plans & 18-Digit Licence PIN"
      subtitle="30-day free Premium trial for first-time businesses · Enter an 18-digit PIN to activate paid plans"
      actions={
        <Link
          href="/shop"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Shop Hub
        </Link>
      }
    >
      <div className="max-w-4xl mx-auto space-y-4">
        {/* Clean Blue Active Plan / 30-Day Trial Banner */}
        <div className="rounded-2xl bg-gradient-to-br from-[#0f172a] via-[#1e3a8a] to-[#2563eb] text-white p-5 shadow-md border border-blue-500/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-blue-200 uppercase tracking-wider">
              {data?.company.tradingName || data?.company.name || 'Your Workspace'}
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[11px] font-extrabold">
              {data?.isOnTrial
                ? data.stackedPaidAfterTrial
                  ? `30-Day Trial (${data.trialDaysLeft}d left) + ${data.licenseDaysLeft}d Paid Queued`
                  : `30-Day Free Trial • ${data.trialDaysLeft} days left`
                : data?.activatedByLicense
                  ? `Licensed • ${data.licenseDaysLeft ?? 0}d left (${data.billingCycle})`
                  : `${activePlan?.name ?? 'Premium'} • ${data?.billingCycle ?? 'MONTHLY'}`}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-2xl font-extrabold tracking-tight flex items-center gap-2">
                <Crown className="h-6 w-6 text-amber-300 shrink-0" />
                {activePlan?.name ?? 'Premium'}
              </h2>
              <p className="text-xs text-blue-100 mt-1 max-w-xl">
                {data?.isOnTrial && data.trialEndsAt
                  ? data.stackedPaidAfterTrial
                    ? `Your 30-day free Premium trial runs until ${new Date(data.trialEndsAt).toLocaleDateString()}. Your paid plan days start automatically right after your trial ends.`
                    : `First-time business trial active until ${new Date(data.trialEndsAt).toLocaleDateString()}. Enter an 18-digit licence PIN anytime — your paid days will begin after your free trial finishes.`
                  : data?.expiringWithinFiveDays
                    ? `Attention: Your subscription expires in ${data.licenseDaysLeft} day(s). Send POP or enter a new 18-digit PIN to avoid interruption.`
                    : activePlan?.tagline}
              </p>
            </div>
            {data && (
              <div className="flex flex-wrap gap-3 text-[11px] bg-white/10 rounded-xl px-3.5 py-2 font-mono-num">
                <span>
                  Items: <strong>{data.usage.productsCount}</strong>/{activePlan?.limits.products ?? '∞'}
                </span>
                <span>
                  Staff: <strong>{data.usage.usersCount}</strong>/{activePlan?.limits.people ?? '∞'}
                </span>
                <span>
                  Shops: <strong>{data.usage.shopsCount}</strong>/{activePlan?.limits.shops ?? '∞'}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Contact Admin with POP (Proof of Payment) Bar */}
        <div className="rounded-2xl bg-blue-50 dark:bg-blue-950/35 border border-blue-200 dark:border-blue-800/80 p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="text-xs">
            <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <KeyRound className="h-4 w-4 text-blue-600 shrink-0" />
              Need an 18-digit licence PIN? Contact Admin with POP
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
              Pay via EcoCash, ZIPIT, Bank Transfer or Cash USD → send POP to{' '}
              <strong className="font-mono-num">0717761048</strong> ({SUPPORT_MAIL_DISPLAY}) and enter your 18-digit PIN.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPopModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs"
            >
              <Send className="h-3.5 w-3.5" /> Send POP / Contact Admin
            </button>
            <button
              type="button"
              onClick={() => {
                setTargetPaidPlan(null);
                setLicenseCodeInput('');
                setLicenseModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300 text-xs font-bold hover:bg-blue-100/50"
            >
              <KeyRound className="h-3.5 w-3.5" /> Enter 18-Digit PIN
            </button>
            <a
              href={data?.support?.whatsappGroupUrl || 'https://chat.whatsapp.com/IvdFi3ioiNpKbwvyDDeEck?s=cl&p=a&iam=2'}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
            >
              <MessageCircle className="h-3.5 w-3.5" /> Join 263 Group
            </a>
          </div>
        </div>

        {/* Platform Admin Only: Collapsible 18-Digit Licence Generator, Vouchers & Master Control */}
        {data?.isPlatformAdmin && (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-blue-300 dark:border-blue-800 shadow-xs overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdminDrawer((v) => !v)}
              className="w-full px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between text-xs font-bold"
            >
              <span className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-sky-400" />
                Admin 18-Digit PIN Generator &amp; Master Control
                {pendingPopsCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-extrabold">
                    {pendingPopsCount} New POP
                  </span>
                )}
              </span>
              <ChevronDown
                className={`h-4 w-4 transition-transform ${showAdminDrawer ? 'rotate-180' : ''}`}
              />
            </button>

            {showAdminDrawer && (
              <div className="p-4 space-y-4 text-xs">
                {/* Clean Sub-Tabs inside Admin Drawer to keep view uncluttered */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
                    <span>Admin View:</span>
                    <select
                      value={adminDrawerTab}
                      onChange={(e) =>
                        setAdminDrawerTab(
                          e.target.value as 'GENERATE' | 'KEYS' | 'POP' | 'SHOPS' | 'USERS'
                        )
                      }
                      aria-label="Platform Admin Drawer View"
                      className="px-3 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-slate-800 text-xs font-bold text-blue-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="GENERATE">Generate 18-Digit PIN</option>
                      <option value="KEYS">Issued PINs ({data.licenseKeys?.length ?? 0})</option>
                      <option value="POP">POP Inbox ({pendingPopsCount})</option>
                      <option value="SHOPS">Companies ({data.allShops?.length ?? 0})</option>
                      <option value="USERS">Users &amp; Passwords ({data.platformUsers?.length ?? 0})</option>
                    </select>
                  </label>
                </div>

                {/* Generator Form + Branded PDF/Image/Copy Voucher */}
                {adminDrawerTab === 'GENERATE' && (
                  <div className="space-y-4">
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 p-3.5 space-y-3">
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Sparkles className="h-4 w-4 text-blue-600" />
                        Generate New 18-Digit Licence PIN
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                        <div>
                          <label className="block font-semibold mb-1">Plan Tier</label>
                          <select
                            value={genForm.planCode}
                            onChange={(e) =>
                              setGenForm((p) => ({
                                ...p,
                                planCode: e.target.value as Exclude<PlanCode, 'FREE'>,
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
                          <label className="block font-semibold mb-1">Duration</label>
                          <select
                            value={genForm.billingCycle}
                            onChange={(e) =>
                              setGenForm((p) => ({
                                ...p,
                                billingCycle: e.target.value as BillingCycle,
                              }))
                            }
                            className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                          >
                            <option value="MONTHLY">Monthly (30 days)</option>
                            <option value="YEARLY">Yearly (365 days)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block font-semibold mb-1">Shop / Customer Name</label>
                          <input
                            placeholder="e.g. Harare Hardware"
                            value={genForm.issuedForLabel}
                            onChange={(e) =>
                              setGenForm((p) => ({ ...p, issuedForLabel: e.target.value }))
                            }
                            className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={generatingKey}
                          onClick={() => void handleGenerateKey()}
                          className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-60"
                        >
                          {generatingKey ? 'Generating...' : 'Generate 18-Digit PIN'}
                        </button>
                      </div>
                    </div>

                    {lastGeneratedVoucher && (
                      <LicenseVoucherCard voucher={lastGeneratedVoucher} onNotify={notify} />
                    )}
                  </div>
                )}

                {/* POP Requests Inbox */}
                {adminDrawerTab === 'POP' && (
                  (data.popRequests?.length ?? 0) === 0 ? (
                    <div className="p-4 text-center text-slate-500">No POP submissions yet.</div>
                  ) : (
                    <div className="space-y-2 max-h-72 overflow-y-auto">
                      {data.popRequests.map((pop) => (
                        <div
                          key={pop.id}
                          className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="space-y-0.5">
                            <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                              <span>{pop.companyName}</span>
                              <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 text-[10px]">
                                {pop.planCode} • {pop.billingCycle} (${pop.amountUsd.toFixed(2)})
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  pop.status === 'APPROVED'
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {pop.status}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {pop.paymentMethod} Ref: <strong>{pop.reference}</strong> • By{' '}
                              {pop.requestedByName}
                              {pop.popNotes ? ` — ${pop.popNotes}` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {pop.popAttachmentUrl && (
                              <a
                                href={pop.popAttachmentUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 font-semibold"
                              >
                                View POP
                              </a>
                            )}
                            {pop.status === 'PENDING' && (
                              <button
                                type="button"
                                disabled={generatingKey}
                                onClick={() =>
                                  void handleGenerateKey({
                                    planCode: pop.planCode as Exclude<PlanCode, 'FREE'>,
                                    billingCycle: pop.billingCycle as BillingCycle,
                                    issuedForLabel: `${pop.companyName} (${pop.reference})`,
                                    popRequestId: pop.id,
                                  })
                                }
                                className="px-3 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-bold"
                              >
                                Approve &amp; Issue 18-Digit PIN
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                )}

                {/* Issued Keys Ledger with PDF / Image / Copy Voucher Actions */}
                {adminDrawerTab === 'KEYS' && (
                  (data.licenseKeys?.length ?? 0) === 0 ? (
                    <div className="p-4 text-center text-slate-500">No 18-digit licence PINs issued yet.</div>
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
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
                          {data.licenseKeys.slice(0, 20).map((k) => {
                            const vPayload: LicenseVoucherPayload = {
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
                                <td className="p-2">
                                  {k.planCode} ({k.billingCycle})
                                </td>
                                <td className="p-2 text-slate-500 truncate max-w-[140px]">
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
                                    onClick={() => void downloadLicenseVoucherPdf(vPayload)}
                                    className="px-2 py-0.5 rounded bg-blue-600 text-white font-semibold"
                                  >
                                    PDF
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void downloadLicenseVoucherPng(vPayload)}
                                    className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 font-semibold"
                                  >
                                    Image
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void copyLicenseVoucherText(vPayload);
                                      notify('Copied 18-digit PIN & activation message!');
                                    }}
                                    className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold"
                                  >
                                    Copy
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setLastGeneratedVoucher(vPayload);
                                      setAdminDrawerTab('GENERATE');
                                    }}
                                    className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold"
                                  >
                                    Voucher
                                  </button>
                                  {k.status === 'AVAILABLE' && (
                                    <button
                                      type="button"
                                      onClick={() => void handleRevokeKey(k.id)}
                                      className="px-1.5 py-0.5 rounded text-rose-600 hover:bg-rose-50 font-semibold"
                                      title="Revoke unused PIN"
                                    >
                                      <Trash2 className="h-3 w-3 inline" />
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )
                )}

                {/* Master Control: All Registered Shops on the Platform */}
                {adminDrawerTab === 'SHOPS' && (
                  (data.allShops?.length ?? 0) === 0 ? (
                    <div className="p-4 text-center text-slate-500">No shops registered yet.</div>
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                      <table className="w-full text-[11px]">
                        <thead className="bg-slate-50 dark:bg-slate-800 text-left text-slate-500">
                          <tr>
                            <th className="p-2">Shop &amp; Owner Account</th>
                            <th className="p-2">Plan / Status</th>
                            <th className="p-2">Usage</th>
                            <th className="p-2 text-right">Admin Control</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {data.allShops?.map((sh) => (
                            <tr key={sh.id} className={sh.id === data.company.id ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''}>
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
                                  {sh.id === data.company.id && (
                                    <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[9px]">
                                      OPEN
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-slate-500 mt-0.5">
                                  {sh.ownerName} • {sh.ownerEmail || sh.companyEmail || sh.ownerUsername || 'No email'}
                                  {sh.companyEmail && sh.ownerEmail && sh.companyEmail !== sh.ownerEmail
                                    ? ` (Company: ${sh.companyEmail})`
                                    : ''}
                                </div>
                                <div className="text-[10px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono-num">
                                  Logged in: <strong>{sh.lastLoginAt ? new Date(sh.lastLoginAt).toLocaleString() : 'Never'}</strong>
                                  {' • '}Last online: <strong>{sh.lastOnlineAt ? new Date(sh.lastOnlineAt).toLocaleString() : 'Never'}</strong>
                                </div>
                                <div className="text-[10px] mt-0.5 flex flex-wrap items-center gap-1.5">
                                  <span>
                                    Company Password:{' '}
                                    <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">
                                      {sh.ownerPassword || 'Set / Reset →'}
                                    </strong>
                                  </span>
                                  {sh.ownerUserId && (
                                    <button
                                      type="button"
                                      onClick={() => void handleQuickEditOwnerPassword(sh)}
                                      className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold hover:underline"
                                    >
                                      Edit Pwd
                                    </button>
                                  )}
                                </div>
                                {(sh.users?.length ?? 0) > 0 && (
                                  <div className="mt-1.5 pl-2 border-l-2 border-blue-300 dark:border-blue-800 space-y-0.5 text-[10px] font-mono-num text-slate-600 dark:text-slate-300">
                                    <div className="font-sans font-bold text-slate-500">Created Users ({sh.users?.length}):</div>
                                    {sh.users?.map((u) => (
                                      <div key={u.id} className="flex flex-wrap items-center gap-1.5">
                                        <span>
                                          • <strong>{u.name}</strong> (@{u.username}, {u.salesCode || u.role})
                                        </span>
                                        {u.email && (
                                          <span className="text-slate-500">
                                            • {u.email}
                                          </span>
                                        )}
                                        <span>
                                          • Pwd: <strong className="text-blue-700 dark:text-blue-300">{u.issuedPassword || 'Set New'}</strong>
                                        </span>
                                        <span className="text-slate-400">
                                          • {u.isOnlineNow ? 'Online Now' : u.lastOnlineAt ? `Last: ${new Date(u.lastOnlineAt).toLocaleString()}` : 'Never logged'}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td className="p-2">
                                <span className="font-bold">{sh.planName}</span>{' '}
                                <span className="text-slate-500">
                                  ({sh.isOnTrial ? `${sh.trialDaysLeft}d Trial` : sh.billingCycle})
                                </span>
                                {sh.isSuspended && (
                                  <span className="ml-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-bold text-[9px]">
                                    SUSPENDED
                                  </span>
                                )}
                              </td>
                              <td className="p-2 font-mono-num text-slate-600 dark:text-slate-300">
                                {sh.productsCount} items · {sh.usersCount} staff · {sh.salesCount} sales
                              </td>
                              <td className="p-2 text-right whitespace-nowrap space-x-1">
                                <button
                                  type="button"
                                  onClick={() => void handleAdminControlShop(sh.id, 'SWITCH_INTO_SHOP')}
                                  className="px-2 py-0.5 rounded bg-blue-600 text-white font-semibold"
                                >
                                  Open
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleAdminControlShop(sh.id, 'EXTEND_TRIAL_30D')}
                                  className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold"
                                >
                                  +30d Trial
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setGenForm((p) => ({
                                      ...p,
                                      issuedForLabel: sh.tradingName || sh.name,
                                    }));
                                    setAdminDrawerTab('GENERATE');
                                  }}
                                  className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold"
                                >
                                  Issue PIN
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCompanySecurityModal({
                                      mode: 'EDIT',
                                      shop: sh,
                                      name: sh.name,
                                      tradingName: sh.tradingName || '',
                                      phone: '',
                                      planCode: (sh.planCode as PlanCode) || 'PREMIUM',
                                      adminPassword: '',
                                      securityCode: '',
                                      codeSentHint: null,
                                      sendingCode: false,
                                      submitting: false,
                                    })
                                  }
                                  className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 font-semibold"
                                >
                                  Edit
                                </button>
                                {sh.id !== data.company.id && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleAdminControlShop(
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
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCompanySecurityModal({
                                          mode: 'DELETE',
                                          shop: sh,
                                          name: sh.name,
                                          tradingName: sh.tradingName || '',
                                          phone: '',
                                          planCode: (sh.planCode as PlanCode) || 'PREMIUM',
                                          adminPassword: '',
                                          securityCode: '',
                                          codeSentHint: null,
                                          sendingCode: false,
                                          submitting: false,
                                        })
                                      }
                                      className="px-2 py-0.5 rounded bg-rose-600 text-white font-semibold"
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
                  )
                )}

                {/* Master Control: Users, Salespeople & Passwords */}
                {adminDrawerTab === 'USERS' && (
                  <div className="space-y-3">
                    {editingPlatformUser && (
                      <form
                        onSubmit={handleSavePlatformUser}
                        className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-300 dark:border-blue-800 space-y-2"
                      >
                        <div className="flex items-center justify-between font-bold text-slate-900 dark:text-white">
                          <span>
                            Edit User: {editingPlatformUser.username} ({editingPlatformUser.companyName})
                          </span>
                          <button type="button" onClick={() => setEditingPlatformUser(null)}>
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                          <input
                            required
                            placeholder="Full Name"
                            value={userEditForm.name}
                            onChange={(e) => setUserEditForm((f) => ({ ...f, name: e.target.value }))}
                            className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                          <input
                            required
                            placeholder="Username"
                            value={userEditForm.username}
                            onChange={(e) => setUserEditForm((f) => ({ ...f, username: e.target.value }))}
                            className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num"
                          />
                          <input
                            placeholder="Sales Code (e.g. SALES1)"
                            value={userEditForm.salesCode}
                            onChange={(e) => setUserEditForm((f) => ({ ...f, salesCode: e.target.value }))}
                            className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num uppercase"
                          />
                          <input
                            placeholder="New Password (optional)"
                            value={userEditForm.password}
                            onChange={(e) => setUserEditForm((f) => ({ ...f, password: e.target.value }))}
                            className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num"
                          />
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="submit"
                            className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white font-bold"
                          >
                            Save Changes
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                      <table className="w-full text-[11px]">
                        <thead className="bg-slate-50 dark:bg-slate-800 text-left text-slate-500">
                          <tr>
                            <th className="p-2">Company</th>
                            <th className="p-2">Name &amp; Username</th>
                            <th className="p-2">Sales Code</th>
                            <th className="p-2">Last Online</th>
                            <th className="p-2">Password</th>
                            <th className="p-2 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {(data.platformUsers ?? []).map((u) => (
                            <tr key={u.id}>
                              <td className="p-2 font-semibold">{u.companyName}</td>
                              <td className="p-2">
                                <div className="font-bold text-slate-900 dark:text-white">{u.name}</div>
                                <div className="text-[10px] font-mono-num text-slate-500">
                                  @{u.username} • {u.role}
                                </div>
                              </td>
                              <td className="p-2 font-mono-num font-bold text-blue-700 dark:text-blue-300">
                                {u.salesCode || '—'}
                              </td>
                              <td className="p-2 text-[10px] font-mono-num text-slate-600 dark:text-slate-300">
                                {u.isOnlineNow ? (
                                  <span className="text-emerald-600 font-bold">● Online Now</span>
                                ) : u.lastOnlineAt ? (
                                  new Date(u.lastOnlineAt).toLocaleString()
                                ) : (
                                  'Never'
                                )}
                              </td>
                              <td className="p-2 font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                                {u.issuedPassword || 'Set via Edit →'}
                              </td>
                              <td className="p-2 text-right whitespace-nowrap space-x-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingPlatformUser(u);
                                    setUserEditForm({
                                      name: u.name,
                                      username: u.username,
                                      salesCode: u.salesCode || '',
                                      password: u.issuedPassword || '',
                                    });
                                  }}
                                  className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold inline-flex items-center gap-1"
                                >
                                  <Pencil className="h-3 w-3" /> Edit
                                </button>
                                {!u.isPlatformAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeletePlatformUser(u)}
                                    className="px-2 py-0.5 rounded bg-rose-100 text-rose-700 font-semibold"
                                  >
                                    Delete
                                  </button>
                                )}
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
        )}

        {/* Monthly / Yearly Toggle (Clean Blue Active State) */}
        <div className="grid grid-cols-2 p-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 shadow-xs text-xs font-bold">
          <button
            type="button"
            onClick={() => setBillingCycle('MONTHLY')}
            className={`py-2.5 rounded-lg transition-colors ${
              billingCycle === 'MONTHLY'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setBillingCycle('YEARLY')}
            className={`py-2.5 rounded-lg transition-colors flex items-center justify-center gap-1.5 ${
              billingCycle === 'YEARLY'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            <span>Yearly</span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] ${
                billingCycle === 'YEARLY'
                  ? 'bg-white/20 text-white'
                  : 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
              }`}
            >
              Save 2 months
            </span>
          </button>
        </div>

        {/* Collapsible Included Features Strip */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => setShowAllIncludes((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-slate-900 dark:text-white"
          >
            <span>Included on every plan (Offline · Barcodes · Backups · Helpline 0717761048)</span>
            <ChevronDown
              className={`h-4 w-4 text-blue-600 transition-transform ${showAllIncludes ? 'rotate-180' : ''}`}
            />
          </button>
          {showAllIncludes && (
            <div className="px-4 pb-4 pt-1 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <WifiOff className="h-4 w-4 text-blue-600 shrink-0" />
                <span>Working offline (Windows, Mac, iPhone, Android)</span>
              </div>
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <Barcode className="h-4 w-4 text-blue-600 shrink-0" />
                <span>Barcodes &amp; fast POS scanning</span>
              </div>
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <HardDriveDownload className="h-4 w-4 text-blue-600 shrink-0" />
                <span>Encrypted external USB backup &amp; restore</span>
              </div>
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <LifeBuoy className="h-4 w-4 text-blue-600 shrink-0" />
                <span>Help from us — 0717761048</span>
              </div>
            </div>
          )}
        </div>

        {/* Mixed-Color Responsive Plan Cards (1 col on phone, 2 cols on tablet/desktop) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          {orderedPlans.map((p) => {
            const theme = PLAN_CARD_THEME[p.code];
            const isCurrent =
              activePlan?.code === p.code &&
              (p.code === 'FREE' ||
                data?.activatedByLicense ||
                data?.isOnTrial) &&
              data?.billingCycle === billingCycle;
            const price =
              p.monthlyPriceUsd === 0
                ? 'Free'
                : billingCycle === 'YEARLY'
                  ? `US$${p.yearlyPriceUsd.toFixed(0)} / year`
                  : `US$${p.monthlyPriceUsd.toFixed(2)} / month`;
            const isExpanded = expandedPlan[p.code];

            return (
              <div
                key={p.code}
                className={`rounded-2xl border overflow-hidden transition-all bg-white dark:bg-slate-900 shadow-xs ${
                  isCurrent ? `${theme.border} ring-2 ring-blue-500/30` : theme.border
                }`}
              >
                <div className={`h-1.5 w-full bg-gradient-to-r ${theme.headerAccent}`} />
                <div className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                          {p.name}
                        </h3>
                        {p.badge && (
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${theme.badgeCls}`}>
                            {p.badge}
                          </span>
                        )}
                        {activePlan?.code === p.code && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 text-[10px] font-bold">
                            <CheckCircle2 className="h-3 w-3" />{' '}
                            {data?.isOnTrial ? 'Trial' : 'Active'}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{p.tagline}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-lg font-extrabold font-mono-num text-slate-900 dark:text-white">
                        {price}
                      </div>
                      {p.monthlyPriceUsd > 0 && (
                        <div className="text-[11px] text-slate-500 font-mono-num">
                          {billingCycle === 'YEARLY'
                            ? `($${p.monthlyPriceUsd.toFixed(2)}/mo)`
                            : `($${p.yearlyPriceUsd}/yr)`}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-4">
                    <button
                      type="button"
                      disabled={savingCode === p.code}
                      onClick={() => void handlePlanButtonClick(p.code)}
                      className={`w-full py-2.5 rounded-xl font-bold text-xs transition-all disabled:opacity-60 shadow-xs ${theme.btnCls}`}
                    >
                      {savingCode === p.code
                        ? 'Updating...'
                        : p.code === 'FREE'
                          ? isCurrent
                            ? 'Active Plan (Free)'
                            : 'Choose Free (No Code Needed)'
                          : data?.activatedByLicense && isCurrent
                            ? `Active (${p.name}) — Renew / Enter PIN`
                            : `Activate ${p.name} with 18-Digit PIN`}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setExpandedPlan((prev) => ({ ...prev, [p.code]: !prev[p.code] }))
                    }
                    className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <span>{isExpanded ? 'Hide features' : `View ${p.name} features`}</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {isExpanded && (
                    <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                      {featureRows(p).map((row) => (
                        <div key={row.label} className="py-1.5 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                            {row.included ? (
                              <Check className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                            ) : (
                              <Minus className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                            )}
                            <span className={row.included ? '' : 'text-slate-400 dark:text-slate-500'}>
                              {row.label}
                            </span>
                          </div>
                          <span
                            className={`font-mono-num shrink-0 ${
                              row.included
                                ? 'font-bold text-slate-900 dark:text-white'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {row.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Clean Blue Footer */}
        <div className="rounded-2xl bg-[#0f172a] text-white p-5 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
          <div>
            <div className="font-bold text-sm">Contact Admin for an 18-Digit Licence PIN or POP Help</div>
            <div className="text-slate-300 mt-1 flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <Phone className="h-3.5 w-3.5 text-sky-400" /> Helpline: <strong>0717761048</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 text-blue-400" />{' '}
                <strong>{SUPPORT_MAIL_DISPLAY}</strong>
              </span>
              <Link href="/terms" className="underline text-sky-300 hover:text-sky-200 font-semibold">
                Terms &amp; Conditions
              </Link>
            </div>
          </div>
          <a
            href={
              data?.support.whatsappUrl ||
              'https://wa.me/263717761048?text=Hello%20263%20Smart%20Books%20Admin'
            }
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold shrink-0"
          >
            <MessageCircle className="h-4 w-4" /> WhatsApp Admin
          </a>
        </div>
      </div>

      {/* Modal 1: Enter 18-Digit Licence PIN */}
      {licenseModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden text-xs">
            <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between font-bold text-sm">
              <span className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-sky-400" />
                {targetPaidPlan
                  ? `Activate ${targetPaidPlan} Plan (18-Digit PIN)`
                  : 'Enter 18-Digit Licence PIN'}
              </span>
              <button type="button" onClick={() => setLicenseModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleRedeemLicense} className="p-4 space-y-3">
              <p className="text-slate-600 dark:text-slate-300">
                All paid plans require an <strong>18-digit licence PIN</strong> issued by Admin
                after Proof of Payment (POP). Free Plan requires no PIN.
              </p>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold">18-Digit Licence PIN</label>
                  <span className="font-mono-num text-[11px] font-bold text-blue-600">
                    {digitsEntered} / {digitsEntered > 18 ? 24 : 18} digits
                  </span>
                </div>
                <input
                  required
                  value={licenseCodeInput}
                  onChange={(e) => setLicenseCodeInput(formatCodeInput(e.target.value))}
                  placeholder="000000-000000-000000"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono-num text-sm tracking-wider text-center font-bold"
                />
              </div>

              <div className="rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 p-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-700 dark:text-slate-300">
                  Don&apos;t have a PIN? Send POP to Admin ({data?.support.helplineDisplay ?? '0717761048'}).
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setLicenseModalOpen(false);
                    setPopModalOpen(true);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-bold text-[11px]"
                >
                  Send POP Now
                </button>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLicenseModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={redeeming || (digitsEntered !== 18 && digitsEntered !== 24)}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-50"
                >
                  {redeeming ? 'Activating...' : 'Activate Plan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Contact Admin & Submit POP */}
      {popModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden text-xs">
            <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between font-bold text-sm">
              <span>Contact Admin &amp; Send Proof of Payment (POP)</span>
              <button type="button" onClick={() => setPopModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitPop} className="p-4 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <a
                  href={`https://wa.me/263717761048?text=${encodeURIComponent(
                    `Hello Admin, here is my POP for 263 Smart Books ${popForm.planCode} (${popForm.billingCycle}) for ${data?.company.name ?? 'my shop'}.`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-1.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold"
                >
                  <MessageCircle className="h-3.5 w-3.5" /> WhatsApp 0717761048
                </a>
                <a
                  href={`mailto:${SUPPORT_MAIL_DISPLAY}?subject=${encodeURIComponent(
                    `POP for ${popForm.planCode} Plan`
                  )}`}
                  className="flex items-center justify-center gap-1.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Mail className="h-3.5 w-3.5 text-blue-600" /> Email Admin
                </a>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1">Plan</label>
                  <select
                    value={popForm.planCode}
                    onChange={(e) =>
                      setPopForm((p) => ({
                        ...p,
                        planCode: e.target.value as Exclude<PlanCode, 'FREE'>,
                      }))
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                  >
                    <option value="BASIC">Basic ($1.50/mo · $18/yr)</option>
                    <option value="BUSINESS">Business ($4.50/mo · $45/yr)</option>
                    <option value="PREMIUM">Premium ($9.50/mo · $95/yr)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Cycle</label>
                  <select
                    value={popForm.billingCycle}
                    onChange={(e) =>
                      setPopForm((p) => ({
                        ...p,
                        billingCycle: e.target.value as BillingCycle,
                      }))
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                  >
                    <option value="MONTHLY">Monthly</option>
                    <option value="YEARLY">Yearly</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1">Payment Method</label>
                  <select
                    value={popForm.paymentMethod}
                    onChange={(e) =>
                      setPopForm((p) => ({ ...p, paymentMethod: e.target.value }))
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                  >
                    <option value="ECOCASH">EcoCash</option>
                    <option value="ZIPIT">ZIPIT</option>
                    <option value="BANK_TRANSFER">Bank Transfer</option>
                    <option value="INNBUCKS">InnBucks</option>
                    <option value="ONEMONEY">OneMoney</option>
                    <option value="CASH_USD">Cash USD</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">POP Reference #</label>
                  <input
                    required
                    placeholder="e.g. MP261228.1402..."
                    value={popForm.reference}
                    onChange={(e) => setPopForm((p) => ({ ...p, reference: e.target.value }))}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">Notes / Phone Number</label>
                <input
                  placeholder="Sender phone number or extra payment details"
                  value={popForm.popNotes}
                  onChange={(e) => setPopForm((p) => ({ ...p, popNotes: e.target.value }))}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                  <Upload className="h-3.5 w-3.5 text-blue-600" />
                  {popForm.popAttachmentUrl ? 'POP Receipt Attached ✓' : 'Attach POP Screenshot (Picture)'}
                  <input type="file" accept="image/*" onChange={handlePopFileChange} className="hidden" />
                </label>
                {popForm.popAttachmentUrl && (
                  <div className="mt-2 flex items-center gap-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={popForm.popAttachmentUrl}
                      alt="POP Preview"
                      className="h-14 w-14 rounded-lg object-cover border border-slate-200"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const blob = await (await fetch(popForm.popAttachmentUrl)).blob();
                          const file = new File([blob], `POP-${popForm.reference || 'receipt'}.png`, {
                            type: blob.type || 'image/png',
                          });
                          if (navigator.canShare && navigator.canShare({ files: [file] })) {
                            await navigator.share({
                              title: `POP for ${popForm.planCode}`,
                              text: `263 Smart Books POP Ref: ${popForm.reference}`,
                              files: [file],
                            });
                            return;
                          }
                        } catch {
                          // fallback below
                        }
                        window.open(
                          `https://wa.me/263717761048?text=${encodeURIComponent(
                            `Hello Admin, POP Ref: ${popForm.reference} for ${popForm.planCode} (${popForm.billingCycle}). Attached inside 263 Smart Books.`
                          )}`,
                          '_blank'
                        );
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-bold"
                    >
                      Share POP Picture (WhatsApp / Email)
                    </button>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPopModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingPop}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-60"
                >
                  {submittingPop ? 'Submitting...' : 'Submit POP to Admin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Secured Company Edit / Delete Approval Modal (Admin Password + Email Security Code) */}
      {companySecurityModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-rose-300 dark:border-rose-800 shadow-2xl overflow-hidden text-xs">
            <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between font-bold text-sm">
              <span className="flex items-center gap-1.5">
                <Lock className="h-4 w-4 text-amber-400" />
                {companySecurityModal.mode === 'DELETE'
                  ? `Secured Delete Company — ${companySecurityModal.shop.name}`
                  : `Secured Edit Company — ${companySecurityModal.shop.name}`}
              </span>
              <button type="button" onClick={() => setCompanySecurityModal(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmSecuredCompanyAction} className="p-4 space-y-3">
              {companySecurityModal.mode === 'EDIT' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold mb-1">Company Name</label>
                    <input
                      required
                      value={companySecurityModal.name}
                      onChange={(e) =>
                        setCompanySecurityModal((m) => (m ? { ...m, name: e.target.value } : m))
                      }
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Trading Name</label>
                    <input
                      value={companySecurityModal.tradingName}
                      onChange={(e) =>
                        setCompanySecurityModal((m) =>
                          m ? { ...m, tradingName: e.target.value } : m
                        )
                      }
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </div>
              ) : (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300">
                  Permanently deletes this company and its workspace records. Both your Admin password AND an emailed 6-digit security code are required.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1">1. Admin Password *</label>
                  <input
                    type="password"
                    required
                    value={companySecurityModal.adminPassword}
                    onChange={(e) =>
                      setCompanySecurityModal((m) =>
                        m ? { ...m, adminPassword: e.target.value } : m
                      )
                    }
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">3. 6-Digit Email Code *</label>
                  <input
                    required
                    placeholder="123456"
                    value={companySecurityModal.securityCode}
                    onChange={(e) =>
                      setCompanySecurityModal((m) =>
                        m ? { ...m, securityCode: e.target.value } : m
                      )
                    }
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num font-bold"
                  />
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold">2. Request Email Approval Code</span>
                  <button
                    type="button"
                    disabled={companySecurityModal.sendingCode}
                    onClick={() => void handleRequestCompanySecurityCode()}
                    className="px-2.5 py-1 rounded bg-blue-600 text-white font-bold"
                  >
                    {companySecurityModal.sendingCode ? 'Sending...' : 'Email 6-Digit Code'}
                  </button>
                </div>
                {companySecurityModal.codeSentHint && (
                  <div className="text-[11px] font-medium text-blue-700 dark:text-blue-300">
                    {companySecurityModal.codeSentHint}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCompanySecurityModal(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={companySecurityModal.submitting}
                  className={`px-4 py-2 rounded-lg text-white font-bold disabled:opacity-60 ${
                    companySecurityModal.mode === 'DELETE' ? 'bg-rose-600' : 'bg-blue-600'
                  }`}
                >
                  {companySecurityModal.submitting
                    ? 'Verifying...'
                    : companySecurityModal.mode === 'DELETE'
                      ? 'Confirm Delete Company'
                      : 'Confirm Update Company'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}

const SUPPORT_MAIL_DISPLAY = '263smartbooks@gmail.com';
