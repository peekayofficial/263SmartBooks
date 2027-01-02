'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Store,
  Users,
  Crown,
  Coins,
  PiggyBank,
  Package,
  PlusSquare,
  ShieldCheck,
  FileBadge2,
  HardDriveDownload,
  Printer,
  FileText,
  Bell,
  EyeOff,
  SunMoon,
  UserCircle2,
  LogIn,
  LogOut,
  MessageCircle,
  BookOpen,
  Lightbulb,
  HelpCircle,
  AlertOctagon,
  HeartPulse,
  Share2,
  Star,
  ChevronRight,
  ChevronDown,
  Phone,
  Mail,
  Copy,
  X,
  Scale,
  Radio,
  MousePointerClick,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp, type AppearanceMode } from '@/components/AppContext';
import { WirelessPrinterModal } from '@/components/WirelessPrinterModal';
import { resetAllGuides } from '@/components/FirstTimeGuidePointer';
import { SUPPORT_CONTACT, type PlanDefinition } from '@/lib/plans';

interface ShopHubData {
  company: {
    id: string;
    name: string;
    tradingName: string | null;
    databaseName: string | null;
    fiscalYear: number;
    phone: string | null;
    email: string | null;
    address1: string | null;
    city: string | null;
    taxNumber: string | null;
    vatNumber: string | null;
    baseCurrencyCode: string;
    zimraIntegrationMode: string;
    defaultReorderLevel: number;
    shopJoinCode: string | null;
    moneyPlanJson: {
      monthlySalesTarget?: number;
      monthlyExpenseBudget?: number;
      savingsReservePct?: number;
      taxReservePct?: number;
    } | null;
    taxClearanceJson: {
      itf263Number?: string;
      bpNumber?: string;
      expiryDate?: string;
      status?: string;
    } | null;
    zimraConfigJson: {
      deviceId?: string;
      serialNumber?: string;
      station?: string;
      mode?: string;
    } | null;
  };
  plan: PlanDefinition;
  billingCycle: string;
  usage: {
    productsCount: number;
    usersCount: number;
    shopsCount: number;
  };
}

type ActiveModal =
  | null
  | 'SHOP_DETAILS'
  | 'MONEY_PLAN'
  | 'REORDER_AT'
  | 'NEW_SHOP'
  | 'ZIMRA'
  | 'TAX_CLEARANCE'
  | 'APPEARANCE'
  | 'JOIN_CODE'
  | 'HOW_TO_USE'
  | 'HINTS'
  | 'HELP'
  | 'PROBLEM'
  | 'CHECKUP'
  | 'RATE'
  | 'SHARE_APP'
  | 'VERIFY_EMAIL';

interface AppReviewSummary {
  averageRating: number;
  totalReviews: number;
  breakdown: Record<number, number>;
  playStoreUrl: string;
  reviews: {
    id: string;
    companyName: string;
    reviewerName: string;
    rating: number;
    title: string | null;
    comment: string;
    platform: string;
    createdAt: string;
  }[];
  myReview?: {
    id: string;
    rating: number;
    title: string | null;
    comment: string;
  } | null;
}

export default function ShopHubPage() {
  const router = useRouter();
  const {
    session,
    appearanceMode,
    setAppearanceMode,
    hideFigures,
    setHideFigures,
    refreshSession,
    notify,
  } = useApp();

  const [hub, setHub] = useState<ShopHubData | null>(null);
  const [showPrinterScanner, setShowPrinterScanner] = useState(false);
  const [modal, setModal] = useState<ActiveModal>(null);
  const [busy, setBusy] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(null);

  const [shopForm, setShopForm] = useState({
    name: '',
    tradingName: '',
    phone: '',
    email: '',
    address1: '',
    city: '',
  });
  const [moneyPlan, setMoneyPlan] = useState({
    monthlySalesTarget: '5000',
    monthlyExpenseBudget: '2000',
    savingsReservePct: '10',
    taxReservePct: '15',
  });
  const [reorderAt, setReorderAt] = useState('5');
  const [newShopForm, setNewShopForm] = useState({
    shopName: '',
    city: '',
    phone: '',
    baseCurrencyCode: 'USD' as 'USD' | 'ZIG' | 'ZAR' | 'GBP' | 'EUR',
    copyProducts: true,
  });
  const [zimraForm, setZimraForm] = useState({
    zimraIntegrationMode: 'ARCHITECTURAL_READY',
    deviceId: '',
    serialNumber: '',
    station: 'Harare',
  });
  const [itfForm, setItfForm] = useState({
    itf263Number: '',
    bpNumber: '',
    expiryDate: '',
    status: 'PENDING',
  });
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [emailVerifyCode, setEmailVerifyCode] = useState('');
  const [feedbackForm, setFeedbackForm] = useState({
    subject: '',
    message: '',
    rating: 5,
  });
  const [reviewSummary, setReviewSummary] = useState<AppReviewSummary | null>(null);

  const loadReviews = useCallback(async () => {
    try {
      const res = await fetch('/api/reviews', { cache: 'no-store' });
      if (!res.ok) return;
      const d = (await res.json()) as AppReviewSummary;
      setReviewSummary(d);
    } catch {}
  }, []);

  const loadHub = useCallback(async () => {
    const res = await fetch('/api/shop', { cache: 'no-store' });
    if (!res.ok) return;
    const d = (await res.json()) as ShopHubData;
    setHub(d);
    setShopForm({
      name: d.company.name || '',
      tradingName: d.company.tradingName || '',
      phone: d.company.phone || '',
      email: d.company.email || '',
      address1: d.company.address1 || '',
      city: d.company.city || '',
    });
    setReorderAt(String(d.company.defaultReorderLevel ?? 5));
    if (d.company.moneyPlanJson) {
      setMoneyPlan({
        monthlySalesTarget: String(d.company.moneyPlanJson.monthlySalesTarget ?? 5000),
        monthlyExpenseBudget: String(d.company.moneyPlanJson.monthlyExpenseBudget ?? 2000),
        savingsReservePct: String(d.company.moneyPlanJson.savingsReservePct ?? 10),
        taxReservePct: String(d.company.moneyPlanJson.taxReservePct ?? 15),
      });
    }
    if (d.company.taxClearanceJson) {
      setItfForm({
        itf263Number: d.company.taxClearanceJson.itf263Number ?? '',
        bpNumber: d.company.taxClearanceJson.bpNumber ?? d.company.taxNumber ?? '',
        expiryDate: d.company.taxClearanceJson.expiryDate ?? '',
        status: d.company.taxClearanceJson.status ?? 'PENDING',
      });
    }
    setZimraForm({
      zimraIntegrationMode: d.company.zimraIntegrationMode || 'ARCHITECTURAL_READY',
      deviceId: d.company.zimraConfigJson?.deviceId ?? '',
      serialNumber: d.company.zimraConfigJson?.serialNumber ?? '',
      station: d.company.zimraConfigJson?.station ?? 'Harare',
    });
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) {
        void loadHub();
        void loadReviews();
      }
    });
    return () => {
      active = false;
    };
  }, [loadHub, loadReviews]);

  const printers = session?.company.invoiceTemplateJson?.printers ?? [];
  const defaultPosPrinter =
    printers.find((p) => p.role === 'POS' && p.isDefaultPos)?.name ||
    session?.company.invoiceTemplateJson?.posPrinterName ||
    'Not paired';
  const defaultA4Printer =
    printers.find((p) => p.role === 'A4' && p.isDefaultA4)?.name ||
    session?.company.invoiceTemplateJson?.a4PrinterName ||
    'Default A4';

  const saveShopDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'UPDATE_COMPANY', payload: shopForm }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Failed to save shop details', 'error');
        return;
      }
      notify('Shop details saved.');
      setModal(null);
      await loadHub();
      await refreshSession();
    } finally {
      setBusy(false);
    }
  };

  const updateShopOptions = async (payload: Record<string, unknown>, successMsg: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'UPDATE_SHOP_OPTIONS', ...payload }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Update failed', 'error');
        return;
      }
      notify(successMsg);
      setModal(null);
      await loadHub();
      await refreshSession();
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAnotherShop = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'CREATE_ANOTHER_SHOP', ...newShopForm }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Unable to create shop', 'error');
        return;
      }
      notify(`Created shop "${d.shop.name}" (Join Code: ${d.joinCode}).`);
      setModal(null);
      await refreshSession();
      await loadHub();
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'JOIN_SHOP_CODE', joinCode: joinCodeInput }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Invalid shop join code', 'error');
        return;
      }
      notify(`Joined & switched to "${d.shopName}".`);
      setModal(null);
      setJoinCodeInput('');
      await refreshSession();
      await loadHub();
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const submitFeedback = async (
    kind: 'PROBLEM_REPORT' | 'RATING' | 'BUSINESS_CHECKUP',
    subject: string,
    message: string,
    rating?: number
  ) => {
    setBusy(true);
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SUBMIT_FEEDBACK', kind, subject, message, rating }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Submission failed', 'error');
        return;
      }
      notify(
        kind === 'RATING'
          ? `Thank you for rating 263 Smart Books ${rating ?? 5}★!`
          : 'Submitted cleanly & logged for 263 Smart Books Support (0717761048).'
      );
      setModal(null);
      setFeedbackForm({ subject: '', message: '', rating: 5 });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rating: feedbackForm.rating,
          title: feedbackForm.subject.trim() || `${feedbackForm.rating}/5 Star Rating`,
          comment: feedbackForm.message.trim(),
          platform:
            typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)
              ? 'ANDROID'
              : typeof navigator !== 'undefined' && /iPhone|iPad/i.test(navigator.userAgent)
                ? 'IOS'
                : 'WEB',
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error ?? 'Failed to publish review', 'error');
        return;
      }
      notify(`Thank you for rating 263 Smart Books ${feedbackForm.rating}★!`);
      await loadReviews();
    } finally {
      setBusy(false);
    }
  };

  const handleShareApp = async () => {
    const shareUrl =
      typeof window !== 'undefined' ? window.location.origin : 'https://www.263smartbooks.co.zw';
    const text = `Check out 263 Smart Books — Offline-first Zimbabwean Accounting, Inventory & POS software by Printcircuit. Support: 0717761048 • ${shareUrl}`;
    if (typeof navigator !== 'undefined' && 'share' in navigator) {
      try {
        await navigator.share({ title: '263 Smart Books', text, url: shareUrl });
        return;
      } catch {
        // fallback to Share modal below
      }
    }
    setModal('SHARE_APP');
  };

  const appearanceLabel =
    appearanceMode === 'system' ? 'System' : appearanceMode === 'dark' ? 'Dark' : 'Light';

  return (
    <AppShell
      title="Shop"
    >
      <div className="max-w-3xl mx-auto space-y-5">
        {/* Top 4 Quick Cards matching your layout */}
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setModal('SHOP_DETAILS')}
            className="text-left rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 hover:border-blue-500 transition-colors shadow-xs"
          >
            <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 flex items-center justify-center mb-2.5">
              <Store className="h-4.5 w-4.5" />
            </div>
            <div className="text-sm font-bold text-slate-900 dark:text-white">Shop details</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {hub?.company.tradingName || hub?.company.name || 'Logo, name, contacts'}
            </div>
          </button>

          <Link
            href="/settings#branding"
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 hover:border-blue-500 transition-colors shadow-xs"
          >
            <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 flex items-center justify-center mb-2.5">
              <FileText className="h-4.5 w-4.5" />
            </div>
            <div className="text-sm font-bold text-slate-900 dark:text-white">Invoices</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">What customers see</div>
          </Link>

          <Link
            href="/users"
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 hover:border-blue-500 transition-colors shadow-xs"
          >
            <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 flex items-center justify-center mb-2.5">
              <Users className="h-4.5 w-4.5" />
            </div>
            <div className="text-sm font-bold text-slate-900 dark:text-white">Team</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Members &amp; invites ({hub?.usage.usersCount ?? 1})
            </div>
          </Link>

          <Link
            href="/plan"
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 hover:border-blue-500 transition-colors shadow-xs"
          >
            <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 flex items-center justify-center mb-2.5">
              <Crown className="h-4.5 w-4.5" />
            </div>
            <div className="text-sm font-bold text-slate-900 dark:text-white">Plan</div>
            <div className="text-xs font-semibold text-blue-700 dark:text-blue-400">
              {hub?.plan.name ?? 'Premium'} ({hub?.billingCycle ?? 'Monthly'})
            </div>
          </Link>

          <button
            type="button"
            onClick={() => setModal('SHARE_APP')}
            className="text-left rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 hover:border-blue-500 transition-colors shadow-xs"
          >
            <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 flex items-center justify-center mb-2.5">
              <Share2 className="h-4.5 w-4.5" />
            </div>
            <div className="text-sm font-bold text-slate-900 dark:text-white">Share App</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              WhatsApp, link &amp; Play Store
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              if (reviewSummary?.myReview) {
                setFeedbackForm({
                  rating: reviewSummary.myReview.rating,
                  subject: reviewSummary.myReview.title ?? '',
                  message: reviewSummary.myReview.comment ?? '',
                });
              }
              setModal('RATE');
            }}
            className="text-left rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 hover:border-blue-500 transition-colors shadow-xs"
          >
            <div className="h-9 w-9 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 flex items-center justify-center mb-2.5">
              <Star className="h-4.5 w-4.5" />
            </div>
            <div className="text-sm font-bold text-slate-900 dark:text-white">Ratings &amp; Reviews</div>
            <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">
              {reviewSummary
                ? `${reviewSummary.averageRating.toFixed(1)} ★ (${reviewSummary.totalReviews} review${reviewSummary.totalReviews === 1 ? '' : 's'})`
                : 'Rate & review app'}
            </div>
          </button>

          <Link
            href="/backup-restore"
            className="col-span-2 rounded-2xl bg-gradient-to-r from-blue-50 to-indigo-50/70 dark:from-blue-950/40 dark:to-slate-900 border border-blue-200 dark:border-blue-900 p-4 hover:border-blue-500 transition-colors shadow-xs flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-10 w-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                <HardDriveDownload className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  Backup, Import &amp; Export Data
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
                  Encrypted backups · Export CSV/Excel/JSON · Bulk import products, customers &amp; suppliers
                </div>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 text-blue-600 shrink-0" />
          </Link>
        </div>

        {/* Section: Your shop (Dropdown) */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => setOpenGroup((g) => (g === 'shop' ? null : 'shop'))}
            className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-blue-50/40 dark:hover:bg-slate-800/60"
          >
            <div className="text-sm font-bold text-slate-900 dark:text-white">Your shop</div>
            <ChevronDown
              className={`h-4 w-4 text-blue-600 shrink-0 transition-transform ${
                openGroup === 'shop' ? 'rotate-180' : ''
              }`}
            />
          </button>
          {openGroup === 'shop' && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
            <Link
              href="/currencies"
              className="flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <Coins className="h-4.5 w-4.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold">Currencies</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-500 font-semibold">
                <span>{hub?.company.baseCurrencyCode || session?.company.baseCurrencyCode || 'USD'}</span>
                <ChevronRight className="h-4 w-4" />
              </div>
            </Link>

            <button
              type="button"
              onClick={() => setModal('MONEY_PLAN')}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <PiggyBank className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-bold">Money plan</div>
                  <div className="text-[11px] text-slate-500">
                    Monthly sales target &amp; expense budget
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => setModal('REORDER_AT')}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <Package className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-bold">Reorder at</div>
                  <div className="text-[11px] text-slate-500">
                    For products without their own number
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 text-xs font-mono-num font-bold text-slate-500">
                <span>{reorderAt}</span>
                <ChevronRight className="h-4 w-4" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => setModal('NEW_SHOP')}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <PlusSquare className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-bold">Create another shop</div>
                  <div className="text-[11px] text-slate-500">Start fresh or copy your products</div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => setModal('ZIMRA')}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <ShieldCheck className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-bold">Fiscalisation (ZIMRA)</div>
                  <div className="text-[11px] text-slate-500">
                    {hub?.company.zimraConfigJson?.deviceId
                      ? `Device ID ${hub.company.zimraConfigJson.deviceId}`
                      : 'Not set up. Optional.'}
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => setModal('TAX_CLEARANCE')}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <FileBadge2 className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-bold">Tax clearance (ITF263)</div>
                  <div className="text-[11px] text-slate-500">
                    {hub?.company.taxClearanceJson?.itf263Number
                      ? `Cert #${hub.company.taxClearanceJson.itf263Number} (${hub.company.taxClearanceJson.status || 'VALID'})`
                      : 'Not added'}
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>

            <Link
              href="/backup-restore"
              className="flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <HardDriveDownload className="h-4.5 w-4.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold">Backup, Import &amp; Export Data</span>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </Link>
            </div>
          )}
        </div>

        {/* Section: This device (Dropdown) */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => setOpenGroup((g) => (g === 'device' ? null : 'device'))}
            className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-blue-50/40 dark:hover:bg-slate-800/60"
          >
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">This device</div>
              <div className="text-[11px] text-slate-500">
                Printers · Notifications · Hide figures ({hideFigures ? 'On' : 'Off'}) · Appearance ({appearanceLabel})
              </div>
            </div>
            <ChevronDown
              className={`h-4 w-4 text-blue-600 shrink-0 transition-transform ${
                openGroup === 'device' ? 'rotate-180' : ''
              }`}
            />
          </button>
          {openGroup === 'device' && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowPrinterScanner(true)}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-blue-50/40 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-600 text-white flex items-center justify-center">
                  <Radio className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-bold text-blue-700 dark:text-blue-300">
                    Scan Wireless Printers Nearby
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Bluetooth, Wi-Fi / mDNS &amp; USB printers
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-blue-600" />
            </button>

            <Link
              href="/settings#printers"
              className="flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <Printer className="h-4.5 w-4.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold">Receipt printer</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span className="truncate max-w-[140px]">{defaultPosPrinter}</span>
                <ChevronRight className="h-4 w-4" />
              </div>
            </Link>

            <Link
              href="/settings#printers"
              className="flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <FileText className="h-4.5 w-4.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold">A4 printer</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span className="truncate max-w-[140px]">{defaultA4Printer}</span>
                <ChevronRight className="h-4 w-4" />
              </div>
            </Link>

            <Link
              href="/sync"
              className="flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <Bell className="h-4.5 w-4.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold">Notifications</span>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </Link>

            <div className="flex items-center justify-between px-4 py-3">
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <EyeOff className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-bold">Hide figures</div>
                  <div className="text-[11px] text-slate-500">Blur money when someone&apos;s looking</div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={hideFigures}
                onClick={() => setHideFigures(!hideFigures)}
                className={`relative w-11 h-6 rounded-full transition-colors ${
                  hideFigures ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                    hideFigures ? 'translate-x-5.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setModal('APPEARANCE')}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <SunMoon className="h-4.5 w-4.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold">Appearance</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-500 font-semibold">
                <span>{appearanceLabel}</span>
                <ChevronRight className="h-4 w-4" />
              </div>
            </button>
            </div>
          )}
        </div>

        {/* Section: Account (Dropdown) */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => setOpenGroup((g) => (g === 'account' ? null : 'account'))}
            className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-blue-50/40 dark:hover:bg-slate-800/60"
          >
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">Account</div>
              <div className="text-[11px] text-slate-500">
                {session?.user.email || SUPPORT_CONTACT.email} · Join shop code · Sign out
              </div>
            </div>
            <ChevronDown
              className={`h-4 w-4 text-blue-600 shrink-0 transition-transform ${
                openGroup === 'account' ? 'rotate-180' : ''
              }`}
            />
          </button>
          {openGroup === 'account' && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
            <Link
              href="/users"
              className="flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <UserCircle2 className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-bold">Your account</div>
                  <div className="text-[11px] text-slate-500">
                    {session?.user.email || SUPPORT_CONTACT.email}
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </Link>

            <button
              type="button"
              onClick={() => setModal('VERIFY_EMAIL')}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <Mail className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-bold">Email Verification</div>
                  <div className="text-[11px] text-slate-500">
                    {session?.user.emailVerifiedAt
                      ? `Confirmed (${session.user.email})`
                      : `Pending confirmation for ${session?.user.email || 'your email'}`}
                  </div>
                </div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  session?.user.emailVerifiedAt
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                }`}
              >
                {session?.user.emailVerifiedAt ? 'Verified' : 'Verify'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setModal('JOIN_CODE')}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <LogIn className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-bold">Join a shop with a code</div>
                  <div className="text-[11px] text-slate-500">
                    Work in someone else&apos;s shop too (Your shop code:{' '}
                    <strong className="font-mono-num">{hub?.company.shopJoinCode || '...'}</strong>)
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={async () => {
                await fetch('/api/auth/logout', { method: 'POST' });
                await refreshSession();
                router.push('/login');
              }}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-rose-50/70 dark:hover:bg-rose-950/20 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center">
                  <LogOut className="h-4.5 w-4.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold text-rose-700 dark:text-rose-400">
                  Sign out
                </span>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>
            </div>
          )}
        </div>

        {/* Section: Help and more (Dropdown) */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => setOpenGroup((g) => (g === 'help' ? null : 'help'))}
            className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-blue-50/40 dark:hover:bg-slate-800/60"
          >
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">Help and more</div>
              <div className="text-[11px] text-slate-500">
                WhatsApp group · Guides · Helpline {SUPPORT_CONTACT.helplineDisplay} · Terms &amp; Conditions
              </div>
            </div>
            <ChevronDown
              className={`h-4 w-4 text-blue-600 shrink-0 transition-transform ${
                openGroup === 'help' ? 'rotate-180' : ''
              }`}
            />
          </button>
          {openGroup === 'help' && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
            <a
              href={SUPPORT_CONTACT.whatsappGroupUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <MessageCircle className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-bold">
                    Join 263 Smart Books (WhatsApp group)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Direct helpline: {SUPPORT_CONTACT.helplineDisplay}
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </a>

            <button
              type="button"
              onClick={() => setModal('HOW_TO_USE')}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <BookOpen className="h-4.5 w-4.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold">How to use 263 Smart Books</span>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => setModal('HINTS')}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <Lightbulb className="h-4.5 w-4.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold">Hints</span>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => setModal('HELP')}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <HelpCircle className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-bold">Help</div>
                  <div className="text-[11px] text-slate-500">
                    {SUPPORT_CONTACT.helplineDisplay} • {SUPPORT_CONTACT.email}
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => {
                setFeedbackForm({ subject: '', message: '', rating: 5 });
                setModal('PROBLEM');
              }}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <AlertOctagon className="h-4.5 w-4.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold">Report a problem</span>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => setModal('CHECKUP')}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <HeartPulse className="h-4.5 w-4.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold">Business checkup</span>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => void handleShareApp()}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <Share2 className="h-4.5 w-4.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold">Share 263 Smart Books</span>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => setModal('RATE')}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <Star className="h-4.5 w-4.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold">Rate 263 Smart Books</span>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => {
                resetAllGuides();
                notify('First-time cursor guides re-enabled on Home, Stock, Sales, and 263 POS.');
              }}
              className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <MousePointerClick className="h-4.5 w-4.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold">Replay first-time guides</span>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>

            <Link
              href="/terms"
              className="flex items-center justify-between px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60"
            >
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center">
                  <Scale className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-bold">Terms and conditions</div>
                  <div className="text-[11px] text-slate-500">
                    Usage, billing, offline sync &amp; accounting data policy
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </Link>
            </div>
          )}
        </div>
      </div>

      {/* Interactive Modals for Every Hub Row */}
      {modal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden text-xs">
            <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between font-bold text-sm">
              <span>
                {modal === 'SHOP_DETAILS' && 'Shop Details'}
                {modal === 'MONEY_PLAN' && 'Money Plan (Targets & Reserves)'}
                {modal === 'REORDER_AT' && 'Default Reorder Level'}
                {modal === 'NEW_SHOP' && 'Create Another Shop'}
                {modal === 'ZIMRA' && 'Fiscalisation (ZIMRA)'}
                {modal === 'TAX_CLEARANCE' && 'Tax Clearance (ITF263)'}
                {modal === 'APPEARANCE' && 'Appearance'}
                {modal === 'JOIN_CODE' && 'Join a Shop with a Code'}
                {modal === 'HOW_TO_USE' && 'How to use 263 Smart Books'}
                {modal === 'HINTS' && 'Productivity Hints'}
                {modal === 'HELP' && '263 Smart Books Help Line'}
                {modal === 'PROBLEM' && 'Report a Problem'}
                {modal === 'CHECKUP' && 'Business Health Checkup'}
                {modal === 'RATE' && 'Ratings & Reviews'}
                {modal === 'SHARE_APP' && 'Share 263 Smart Books'}
                {modal === 'VERIFY_EMAIL' && 'Verify Shop Email Address'}
              </span>
              <button type="button" onClick={() => setModal(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>

            {modal === 'SHOP_DETAILS' && (
              <form onSubmit={saveShopDetails} className="p-4 space-y-3">
                <div>
                  <label className="block font-semibold mb-1">Registered Business Name</label>
                  <input
                    required
                    value={shopForm.name}
                    onChange={(e) => setShopForm({ ...shopForm, name: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Shop Trading Name</label>
                  <input
                    value={shopForm.tradingName}
                    onChange={(e) => setShopForm({ ...shopForm, tradingName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold mb-1">Phone</label>
                    <input
                      value={shopForm.phone}
                      onChange={(e) => setShopForm({ ...shopForm, phone: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">City</label>
                    <input
                      value={shopForm.city}
                      onChange={(e) => setShopForm({ ...shopForm, city: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Email</label>
                  <input
                    value={shopForm.email}
                    onChange={(e) => setShopForm({ ...shopForm, email: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Physical Address</label>
                  <input
                    value={shopForm.address1}
                    onChange={(e) => setShopForm({ ...shopForm, address1: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModal(null)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-bold"
                  >
                    {busy ? 'Saving...' : 'Save Shop Details'}
                  </button>
                </div>
              </form>
            )}

            {modal === 'MONEY_PLAN' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void updateShopOptions(
                    {
                      moneyPlanJson: {
                        monthlySalesTarget: Number(moneyPlan.monthlySalesTarget || 0),
                        monthlyExpenseBudget: Number(moneyPlan.monthlyExpenseBudget || 0),
                        savingsReservePct: Number(moneyPlan.savingsReservePct || 0),
                        taxReservePct: Number(moneyPlan.taxReservePct || 0),
                      },
                    },
                    'Money plan saved.'
                  );
                }}
                className="p-4 space-y-3"
              >
                <div>
                  <label className="block font-semibold mb-1">Monthly Sales Target</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={moneyPlan.monthlySalesTarget}
                    onChange={(e) => setMoneyPlan({ ...moneyPlan, monthlySalesTarget: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Monthly Expense Budget</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={moneyPlan.monthlyExpenseBudget}
                    onChange={(e) =>
                      setMoneyPlan({ ...moneyPlan, monthlyExpenseBudget: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold mb-1">Savings Reserve %</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={moneyPlan.savingsReservePct}
                      onChange={(e) => setMoneyPlan({ ...moneyPlan, savingsReservePct: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">VAT / Tax Reserve %</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={moneyPlan.taxReservePct}
                      onChange={(e) => setMoneyPlan({ ...moneyPlan, taxReservePct: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-bold"
                  >
                    {busy ? 'Saving...' : 'Save Money Plan'}
                  </button>
                </div>
              </form>
            )}

            {modal === 'REORDER_AT' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void updateShopOptions(
                    { defaultReorderLevel: Number(reorderAt || 5) },
                    `Default low-stock alert threshold set to ${reorderAt} units.`
                  );
                }}
                className="p-4 space-y-3"
              >
                <p className="text-slate-500">
                  Fallback minimum stock quantity used for low-stock alerts on products that do not specify their own minimum level.
                </p>
                <input
                  type="number"
                  min={0}
                  max={10000}
                  value={reorderAt}
                  onChange={(e) => setReorderAt(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num font-bold"
                />
                <div className="flex justify-end">
                  <button type="submit" disabled={busy} className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-bold">
                    Save Reorder Level
                  </button>
                </div>
              </form>
            )}

            {modal === 'NEW_SHOP' && (
              <form onSubmit={handleCreateAnotherShop} className="p-4 space-y-3">
                <p className="text-slate-500">
                  Launch another isolated shop workspace. Requires Premium plan ($9.50/mo or $95/yr) when adding more than 1 shop.
                </p>
                <div>
                  <label className="block font-semibold mb-1">New Shop Name</label>
                  <input
                    required
                    value={newShopForm.shopName}
                    onChange={(e) => setNewShopForm({ ...newShopForm, shopName: e.target.value })}
                    placeholder="e.g. Bulawayo Branch"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold mb-1">City</label>
                    <input
                      value={newShopForm.city}
                      onChange={(e) => setNewShopForm({ ...newShopForm, city: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Base Currency</label>
                    <select
                      value={newShopForm.baseCurrencyCode}
                      onChange={(e) =>
                        setNewShopForm({
                          ...newShopForm,
                          baseCurrencyCode: e.target.value as 'USD' | 'ZIG' | 'ZAR' | 'GBP' | 'EUR',
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="USD">USD</option>
                      <option value="ZIG">ZiG</option>
                      <option value="ZAR">ZAR</option>
                      <option value="GBP">GBP</option>
                      <option value="EUR">EUR</option>
                    </select>
                  </div>
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newShopForm.copyProducts}
                    onChange={(e) => setNewShopForm({ ...newShopForm, copyProducts: e.target.checked })}
                  />
                  <span>Copy existing product catalog into this new shop</span>
                </label>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="submit" disabled={busy} className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-bold">
                    {busy ? 'Creating...' : 'Create Shop'}
                  </button>
                </div>
              </form>
            )}

            {modal === 'ZIMRA' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void updateShopOptions(
                    {
                      zimraIntegrationMode: zimraForm.zimraIntegrationMode,
                      zimraConfigJson: {
                        deviceId: zimraForm.deviceId,
                        serialNumber: zimraForm.serialNumber,
                        station: zimraForm.station,
                      },
                    },
                    'ZIMRA fiscalisation parameters saved.'
                  );
                }}
                className="p-4 space-y-3"
              >
                <p className="text-slate-500">
                  Configure your ZIMRA Virtual / Fiscal Device details. Architectural integration mode records tax metadata until official ZIMRA FDMS accreditation credentials are bound.
                </p>
                <div>
                  <label className="block font-semibold mb-1">Integration Mode</label>
                  <select
                    value={zimraForm.zimraIntegrationMode}
                    onChange={(e) =>
                      setZimraForm({ ...zimraForm, zimraIntegrationMode: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="ARCHITECTURAL_READY">Architectural Ready (Tax Metadata Mode)</option>
                    <option value="FDMS_TEST">ZIMRA FDMS Sandbox (Configured by User)</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold mb-1">Fiscal Device ID</label>
                    <input
                      value={zimraForm.deviceId}
                      onChange={(e) => setZimraForm({ ...zimraForm, deviceId: e.target.value })}
                      placeholder="e.g. 10492"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Serial Number</label>
                    <input
                      value={zimraForm.serialNumber}
                      onChange={(e) => setZimraForm({ ...zimraForm, serialNumber: e.target.value })}
                      placeholder="Serial #"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button type="submit" disabled={busy} className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-bold">
                    Save ZIMRA Settings
                  </button>
                </div>
              </form>
            )}

            {modal === 'TAX_CLEARANCE' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void updateShopOptions(
                    { taxClearanceJson: itfForm },
                    'ITF263 Tax Clearance record saved.'
                  );
                }}
                className="p-4 space-y-3"
              >
                <div>
                  <label className="block font-semibold mb-1">ITF263 Certificate Number</label>
                  <input
                    value={itfForm.itf263Number}
                    onChange={(e) => setItfForm({ ...itfForm, itf263Number: e.target.value })}
                    placeholder="e.g. ITF263-2026-009481"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold mb-1">BP / TIN Number</label>
                    <input
                      value={itfForm.bpNumber}
                      onChange={(e) => setItfForm({ ...itfForm, bpNumber: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Valid Until</label>
                    <input
                      type="date"
                      value={itfForm.expiryDate}
                      onChange={(e) => setItfForm({ ...itfForm, expiryDate: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Clearance Status</label>
                  <select
                    value={itfForm.status}
                    onChange={(e) => setItfForm({ ...itfForm, status: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="VALID">VALID (Cleared — No 30% Withholding)</option>
                    <option value="PENDING">PENDING</option>
                    <option value="EXPIRED">EXPIRED</option>
                  </select>
                </div>
                <div className="flex justify-end">
                  <button type="submit" disabled={busy} className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-bold">
                    Save Tax Clearance
                  </button>
                </div>
              </form>
            )}

            {modal === 'VERIFY_EMAIL' && (
              <div className="p-4 space-y-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <div className="font-bold text-slate-800 dark:text-slate-100">
                    Account Email: {session?.user.email}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {session?.user.emailVerifiedAt
                      ? `Verified on ${new Date(session.user.emailVerifiedAt).toLocaleString()}`
                      : 'Pending verification — send a verification link & 6-digit code to your inbox.'}
                  </div>
                </div>
                {!session?.user.emailVerifiedAt && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const res = await fetch('/api/auth/verify-email', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ action: 'RESEND', email: session?.user.email }),
                          });
                          const d = await res.json();
                          notify(
                            d.message || (res.ok ? 'Verification email sent.' : d.error || 'Failed to send'),
                            res.ok ? (d.dispatched ? 'success' : 'info') : 'error'
                          );
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="w-full py-2 rounded-lg border border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-200 font-bold"
                    >
                      {busy ? 'Sending...' : 'Send Verification Email Again'}
                    </button>
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setBusy(true);
                        try {
                          const res = await fetch('/api/auth/verify-email', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              action: 'VERIFY_CODE',
                              email: session?.user.email,
                              code: emailVerifyCode.trim(),
                            }),
                          });
                          const d = await res.json();
                          if (!res.ok) {
                            notify(d.error ?? 'Verification failed', 'error');
                            return;
                          }
                          await refreshSession();
                          setEmailVerifyCode('');
                          setModal(null);
                          notify('Email address verified!');
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="6-digit code"
                        value={emailVerifyCode}
                        onChange={(e) => setEmailVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num text-center tracking-widest font-bold"
                      />
                      <button
                        type="submit"
                        disabled={busy || emailVerifyCode.length < 4}
                        className="px-4 py-2 rounded-lg bg-blue-600 text-white font-bold disabled:opacity-50"
                      >
                        Verify
                      </button>
                    </form>
                  </>
                )}
              </div>
            )}

            {modal === 'APPEARANCE' && (
              <div className="p-4 space-y-2">
                {(['system', 'light', 'dark'] as AppearanceMode[]).map((modeChoice) => (
                  <button
                    key={modeChoice}
                    type="button"
                    onClick={() => {
                      setAppearanceMode(modeChoice);
                      notify(`Appearance set to ${modeChoice.toUpperCase()}.`);
                      setModal(null);
                    }}
                    className={`w-full px-4 py-2.5 rounded-xl border text-left font-bold flex items-center justify-between ${
                      appearanceMode === modeChoice
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <span>
                      {modeChoice === 'system'
                        ? 'System default'
                        : modeChoice === 'light'
                          ? 'Light mode'
                          : 'Dark mode'}
                    </span>
                    {appearanceMode === modeChoice && <span>✓ Active</span>}
                  </button>
                ))}
              </div>
            )}

            {modal === 'JOIN_CODE' && (
              <form onSubmit={handleJoinByCode} className="p-4 space-y-3">
                <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-between">
                  <div>
                    <div className="text-[11px] text-slate-500">Your current shop invite code</div>
                    <div className="text-sm font-mono-num font-bold">
                      {hub?.company.shopJoinCode}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (hub?.company.shopJoinCode) {
                        void navigator.clipboard?.writeText(hub.company.shopJoinCode);
                        notify('Shop join code copied!');
                      }
                    }}
                    className="px-2.5 py-1 rounded bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 font-semibold inline-flex items-center gap-1"
                  >
                    <Copy className="h-3 w-3" /> Copy
                  </button>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Enter another shop&apos;s code</label>
                  <input
                    required
                    value={joinCodeInput}
                    onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                    placeholder="e.g. PRIN-7K2M"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num font-bold"
                  />
                </div>
                <div className="flex justify-end">
                  <button type="submit" disabled={busy} className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-bold">
                    {busy ? 'Joining...' : 'Join Shop'}
                  </button>
                </div>
              </form>
            )}

            {modal === 'HOW_TO_USE' && (
              <div className="p-4 space-y-2.5 leading-relaxed">
                <p><strong>1. Everyday Till (263 POS):</strong> Scan barcodes or search items by code. Click <code>&lt;F3&gt; EcoCash</code> or <code>&lt;F4&gt; Card</code> once to auto-fill the charged amount; type <code>&lt;F2&gt; Cash</code> manually to compute change.</p>
                <p><strong>2. Reprint &amp; Edit:</strong> Press <code>F12</code> (or <code>Edit Document</code>) inside 263 POS to recall any Quotation, Tax Invoice, or Credit Note.</p>
                <p><strong>3. Work Offline:</strong> Install the app on Windows, Mac, iPhone, or Android. Sales made offline queue in IndexedDB and sync automatically when internet returns.</p>
                <p><strong>4. External Backups:</strong> Open <strong>Backup &amp; import</strong> to save an encrypted <code>.sb263bak.json</code> copy onto your USB flash drive or external hard drive.</p>
              </div>
            )}

            {modal === 'HINTS' && (
              <div className="p-4 space-y-2 leading-relaxed">
                <p>• Use <strong>Hide figures</strong> whenever working at a shared counter so monetary totals stay blurred until hovered.</p>
                <p>• Configure Sales 1–20 restrictions in <strong>263 POS → Till Menu → Restrict Salesman Items</strong>.</p>
                <p>• Create your 2027 annual database under <strong>Sync, Years &amp; Devices</strong> at financial year-end without altering 2026 history.</p>
              </div>
            )}

            {modal === 'HELP' && (
              <div className="p-4 space-y-3">
                <div className="p-3 rounded-xl bg-blue-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-2">
                  <div className="font-bold text-sm">263 Smart Books Support Team</div>
                  <div className="flex items-center gap-2">
                    <Phone className="h-4 w-4 text-blue-600" />
                    <span>Helpline / Call / WhatsApp: <strong>{SUPPORT_CONTACT.helplineDisplay}</strong></span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Mail className="h-4 w-4 text-blue-600" />
                    <span>Email: <strong>{SUPPORT_CONTACT.email}</strong></span>
                  </div>
                </div>
                <div className="flex gap-2">
                  <a
                    href={SUPPORT_CONTACT.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 py-2 rounded-lg bg-blue-600 text-white font-bold text-center"
                  >
                    Chat on WhatsApp
                  </a>
                  <a
                    href={`mailto:${SUPPORT_CONTACT.email}`}
                    className="flex-1 py-2 rounded-lg bg-slate-900 text-white font-bold text-center"
                  >
                    Send Email
                  </a>
                </div>
              </div>
            )}

            {modal === 'PROBLEM' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitFeedback('PROBLEM_REPORT', feedbackForm.subject, feedbackForm.message);
                }}
                className="p-4 space-y-3"
              >
                <input
                  required
                  placeholder="Short problem title..."
                  value={feedbackForm.subject}
                  onChange={(e) => setFeedbackForm({ ...feedbackForm, subject: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <textarea
                  required
                  rows={4}
                  placeholder="Describe what happened..."
                  value={feedbackForm.message}
                  onChange={(e) => setFeedbackForm({ ...feedbackForm, message: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <div className="flex justify-between items-center text-[11px] text-slate-500">
                  <span>Urgent? Call {SUPPORT_CONTACT.helplineDisplay}</span>
                  <button type="submit" disabled={busy} className="px-4 py-1.5 rounded-lg bg-rose-600 text-white font-bold">
                    Submit Problem
                  </button>
                </div>
              </form>
            )}

            {modal === 'CHECKUP' && (
              <div className="p-4 space-y-2.5">
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 flex justify-between">
                  <span>Active Plan</span>
                  <strong>{hub?.plan.name} ({hub?.usage.productsCount} products)</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 flex justify-between">
                  <span>ZIMRA Fiscalisation</span>
                  <strong>{hub?.company.zimraIntegrationMode}</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 flex justify-between">
                  <span>ITF263 Clearance</span>
                  <strong>{hub?.company.taxClearanceJson?.status || 'Not added'}</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 flex justify-between">
                  <span>Receipt &amp; A4 Printers</span>
                  <strong>{defaultPosPrinter} / {defaultA4Printer}</strong>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void submitFeedback(
                      'BUSINESS_CHECKUP',
                      'Shop Business Checkup',
                      `Plan=${hub?.plan.code}, Products=${hub?.usage.productsCount}, ZIMRA=${hub?.company.zimraIntegrationMode}`
                    )
                  }
                  className="w-full py-2 rounded-lg bg-blue-600 text-white font-bold mt-2"
                >
                  Save Checkup Snapshot &amp; Audit
                </button>
              </div>
            )}

            {modal === 'SHARE_APP' && (
              <div className="p-4 space-y-3">
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  Share <strong>263 Smart Books</strong> with fellow business owners, accountants, and cashiers.
                </p>
                <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 flex items-center justify-between gap-2">
                  <span className="font-mono-num text-[11px] truncate text-blue-900 dark:text-blue-200">
                    https://www.263smartbooks.co.zw
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText('https://www.263smartbooks.co.zw');
                      notify('App link copied to clipboard!');
                    }}
                    className="px-2.5 py-1 rounded bg-blue-600 text-white font-bold shrink-0 inline-flex items-center gap-1"
                  >
                    <Copy className="h-3 w-3" /> Copy
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(
                      'Check out 263 Smart Books — Offline Accounting, Quick Sale & 263 POS by Printcircuit: https://www.263smartbooks.co.zw'
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-center"
                  >
                    Share on WhatsApp
                  </a>
                  <a
                    href={`mailto:?subject=${encodeURIComponent('Try 263 Smart Books Accounting & POS')}&body=${encodeURIComponent(
                      'Download or open 263 Smart Books at https://www.263smartbooks.co.zw\nGoogle Play Package: zw.co.smartbooks263.twa'
                    )}`}
                    className="py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-center"
                  >
                    Share via Email
                  </a>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={reviewSummary?.playStoreUrl || 'https://play.google.com/store/apps/details?id=zw.co.smartbooks263.twa'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2 px-3 rounded-xl border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 font-bold text-center hover:bg-blue-50"
                  >
                    Google Play Listing
                  </a>
                  <a
                    href="/api/install/android"
                    className="py-2 px-3 rounded-xl border border-slate-300 dark:border-slate-700 font-bold text-center hover:bg-slate-50"
                  >
                    Download Android APK
                  </a>
                </div>
              </div>
            )}

            {modal === 'RATE' && (
              <div className="p-4 space-y-4 max-h-[78vh] overflow-y-auto">
                <div className="rounded-xl bg-blue-50/80 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 p-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xl font-extrabold text-slate-900 dark:text-white">
                      {reviewSummary ? reviewSummary.averageRating.toFixed(1) : '5.0'} ★
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {reviewSummary?.totalReviews ?? 0} verified review(s)
                    </div>
                  </div>
                  <a
                    href={reviewSummary?.playStoreUrl || 'https://play.google.com/store/apps/details?id=zw.co.smartbooks263.twa'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-bold text-[11px]"
                  >
                    Rate on Google Play
                  </a>
                </div>

                <form onSubmit={handleSubmitReview} className="space-y-2.5">
                  <div className="flex justify-center gap-2 py-1">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setFeedbackForm({ ...feedbackForm, rating: star })}
                        aria-label={`Rate ${star} stars`}
                        className={`h-9 w-9 rounded-full font-bold text-base border ${
                          feedbackForm.rating >= star
                            ? 'bg-amber-400 text-slate-950 border-amber-500'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-400 border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        ★
                      </button>
                    ))}
                  </div>
                  <input
                    placeholder="Review headline (e.g. Fast offline POS & invoices)"
                    value={feedbackForm.subject}
                    onChange={(e) => setFeedbackForm({ ...feedbackForm, subject: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <textarea
                    rows={3}
                    placeholder="Share your experience with 263 Smart Books..."
                    value={feedbackForm.message}
                    onChange={(e) => setFeedbackForm({ ...feedbackForm, message: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold"
                  >
                    {busy ? 'Publishing...' : 'Publish Rating & Review'}
                  </button>
                </form>

                {reviewSummary && reviewSummary.reviews.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="font-bold text-slate-700 dark:text-slate-200">
                      Recent Reviews ({reviewSummary.reviews.length})
                    </div>
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {reviewSummary.reviews.map((rev) => (
                        <div
                          key={rev.id}
                          className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900 dark:text-white truncate">
                              {rev.title || `${rev.rating}★ Review`}
                            </span>
                            <span className="text-amber-500 font-bold shrink-0">
                              {'★'.repeat(rev.rating)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300">
                            {rev.comment}
                          </p>
                          <div className="text-[10px] text-slate-400">
                            {rev.reviewerName} ({rev.companyName}) · {rev.platform} ·{' '}
                            {new Date(rev.createdAt).toLocaleDateString()}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <WirelessPrinterModal
        open={showPrinterScanner}
        onClose={() => setShowPrinterScanner(false)}
        defaultRole="POS"
      />
    </AppShell>
  );
}
