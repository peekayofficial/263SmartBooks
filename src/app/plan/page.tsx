'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Check,
  Minus,
  ChevronDown,
  Crown,
  Phone,
  Mail,
  MessageCircle,
  WifiOff,
  Barcode,
  HardDriveDownload,
  LifeBuoy,
  CheckCircle2,
  ArrowLeft,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import type { BillingCycle, PlanCode, PlanDefinition } from '@/lib/plans';

interface PlanApiResponse {
  company: {
    id: string;
    name: string;
    tradingName: string | null;
    planCode: string;
    planBillingCycle: string;
  };
  plan: PlanDefinition;
  billingCycle: BillingCycle;
  trialDaysLeft: number;
  trialEndsAt: string | null;
  usage: {
    productsCount: number;
    usersCount: number;
    shopsCount: number;
  };
  catalog: PlanDefinition[];
  support: {
    helplineDisplay: string;
    whatsappUrl: string;
    email: string;
  };
}

export default function PlanPage() {
  const { notify, refreshSession } = useApp();
  const [data, setData] = useState<PlanApiResponse | null>(null);
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('MONTHLY');
  const [expandedPlan, setExpandedPlan] = useState<Record<PlanCode, boolean>>({
    FREE: true,
    BASIC: false,
    BUSINESS: false,
    PREMIUM: false,
  });
  const [savingCode, setSavingCode] = useState<PlanCode | null>(null);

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

  const handleChoosePlan = async (planCode: PlanCode) => {
    setSavingCode(planCode);
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'CHANGE_PLAN', planCode, billingCycle }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify(json.error ?? 'Failed to switch plan', 'error');
        return;
      }
      notify(`Active subscription updated to ${json.plan.name} (${billingCycle}).`);
      await loadPlan();
      await refreshSession();
    } finally {
      setSavingCode(null);
    }
  };

  // Order cards Premium -> Business -> Basic -> Free just like your reference
  const orderedPlans = [...(data?.catalog ?? [])].sort((a, b) => {
    const rank: Record<PlanCode, number> = { PREMIUM: 1, BUSINESS: 2, BASIC: 3, FREE: 4 };
    return (rank[a.code] ?? 9) - (rank[b.code] ?? 9);
  });

  const activePlan = data?.plan;

  const featureRows = (p: PlanDefinition): { label: string; value: string; included: boolean }[] => [
    { label: 'Products', value: p.limits.products === null ? 'Unlimited' : String(p.limits.products), included: true },
    { label: 'People, you included', value: p.limits.people === null ? 'Unlimited' : String(p.limits.people), included: true },
    {
      label: 'Shops',
      value: p.limits.shops === null ? 'Unlimited shops' : `${p.limits.shops} shop`,
      included: true,
    },
    {
      label: 'Sales a month',
      value: p.limits.salesPerMonth === null ? 'Unlimited' : String(p.limits.salesPerMonth),
      included: true,
    },
    {
      label: 'Quotes a month',
      value: p.limits.quotesPerMonth === null ? 'Unlimited' : String(p.limits.quotesPerMonth),
      included: true,
    },
    {
      label: 'Currencies at once',
      value: p.limits.currenciesAtOnce === null ? 'Unlimited' : String(p.limits.currenciesAtOnce),
      included: true,
    },
    {
      label: 'Expenses a month',
      value: p.limits.expensesPerMonth === null ? 'Unlimited' : String(p.limits.expensesPerMonth),
      included: true,
    },
    {
      label: 'Cash book entries a month',
      value:
        p.limits.cashbookEntriesPerMonth === null
          ? 'Unlimited'
          : String(p.limits.cashbookEntriesPerMonth),
      included: true,
    },
    { label: 'Records kept for', value: p.limits.recordsKeptLabel, included: true },
    {
      label: 'Receipt printing',
      value: p.features.receiptPrinting ? 'Included' : 'Not included',
      included: p.features.receiptPrinting,
    },
    {
      label: 'Your logo on quotes and invoices',
      value: p.features.logoOnQuotesAndInvoices ? 'Included' : 'Not included',
      included: p.features.logoOnQuotesAndInvoices,
    },
    {
      label: 'Invoices, and who has paid',
      value: p.features.invoicesAndWhoHasPaid ? 'Included' : 'Not included',
      included: p.features.invoicesAndWhoHasPaid,
    },
    {
      label: 'Receipt photos on expenses',
      value: p.features.receiptPhotosOnExpenses ? 'Included' : 'Not included',
      included: p.features.receiptPhotosOnExpenses,
    },
    {
      label: 'Bills recorded for you',
      value: p.features.billsRecordedForYou ? 'Included' : 'Not included',
      included: p.features.billsRecordedForYou,
    },
    {
      label: 'Spending alerts',
      value: p.features.spendingAlerts ? 'Included' : 'Not included',
      included: p.features.spendingAlerts,
    },
    {
      label: 'Month statement',
      value: p.features.monthStatement ? 'Included' : 'Not included',
      included: p.features.monthStatement,
    },
    {
      label: 'Add products from a spreadsheet',
      value: p.features.spreadsheetImport ? 'Included' : 'Not included',
      included: p.features.spreadsheetImport,
    },
    {
      label: 'Customers who buy on credit',
      value: p.features.creditCustomers ? 'Included' : 'Not included',
      included: p.features.creditCustomers,
    },
    {
      label: 'ZIMRA fiscalisation',
      value: p.features.zimraFiscalisation ? 'Included' : 'Not included',
      included: p.features.zimraFiscalisation,
    },
    {
      label: 'What you owe suppliers',
      value: p.features.suppliersAndOrders ? 'Included' : 'Not included',
      included: p.features.suppliersAndOrders,
    },
    {
      label: 'Orders to suppliers',
      value: p.features.suppliersAndOrders ? 'Included' : 'Not included',
      included: p.features.suppliersAndOrders,
    },
    {
      label: 'Sales by staff, till count and attendance',
      value: p.features.staffSalesTillAndAttendance ? 'Included' : 'Not included',
      included: p.features.staffSalesTillAndAttendance,
    },
    {
      label: 'Extra cash books, transfers and loans',
      value: p.features.extraCashBooksAndLoans ? 'Included' : 'Not included',
      included: p.features.extraCashBooksAndLoans,
    },
    { label: 'Reports for', value: p.features.reportsScope, included: true },
    {
      label: 'Sales and profit',
      value: p.features.salesAndProfitReport ? 'Included' : 'Not included',
      included: p.features.salesAndProfitReport,
    },
    {
      label: 'Stock value report',
      value: p.features.stockValueReport ? 'Included' : 'Not included',
      included: p.features.stockValueReport,
    },
    {
      label: 'Top sellers and stock not selling',
      value: p.features.topSellersAndSlowMoving ? 'Included' : 'Not included',
      included: p.features.topSellersAndSlowMoving,
    },
    {
      label: 'Profit by product',
      value: p.features.profitByProduct ? 'Included' : 'Not included',
      included: p.features.profitByProduct,
    },
    {
      label: 'Files for your accountant',
      value: p.features.filesForAccountant ? 'Included' : 'Not included',
      included: p.features.filesForAccountant,
    },
  ];

  return (
    <AppShell
      title="Plan & Subscription"
      subtitle="Free ($0), Basic ($1.50/mo · $18/yr), Business ($4.50/mo · $45/yr), and Premium ($9.50/mo · $95/yr)"
      actions={
        <Link
          href="/shop"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Shop Hub
        </Link>
      }
    >
      <div className="max-w-3xl mx-auto space-y-5">
        {/* Active Plan Banner */}
        <div className="rounded-2xl bg-gradient-to-br from-[#064e3b] via-[#065f46] to-[#0f172a] text-white p-5 shadow-lg border border-emerald-700/60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-emerald-200 uppercase tracking-wider">
              Your plan
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[11px] font-bold">
              {data?.trialDaysLeft
                ? `${data.trialDaysLeft} days left on trial`
                : `Active • ${data?.billingCycle ?? 'MONTHLY'}`}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-2.5">
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight flex items-center gap-2">
              <Crown className="h-6 w-6 text-amber-300" />
              {activePlan?.name ?? 'Premium'}
            </h2>
            <span className="text-xs text-emerald-100">
              {data?.company.tradingName || data?.company.name}
            </span>
          </div>
          <p className="text-xs text-emerald-100 mt-1.5">{activePlan?.tagline}</p>
          {data && (
            <div className="mt-3 pt-3 border-t border-emerald-500/30 flex flex-wrap gap-4 text-[11px] text-emerald-100 font-mono-num">
              <span>
                Products: <strong>{data.usage.productsCount}</strong> /{' '}
                {activePlan?.limits.products ?? 'Unlimited'}
              </span>
              <span>
                Team: <strong>{data.usage.usersCount}</strong> /{' '}
                {activePlan?.limits.people ?? 'Unlimited'}
              </span>
              <span>
                Shops: <strong>{data.usage.shopsCount}</strong> /{' '}
                {activePlan?.limits.shops ?? 'Unlimited'}
              </span>
            </div>
          )}
        </div>

        {/* Monthly / Yearly Toggle */}
        <div className="grid grid-cols-2 p-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 shadow-xs text-xs font-bold">
          <button
            type="button"
            onClick={() => setBillingCycle('MONTHLY')}
            className={`py-2.5 rounded-lg transition-colors ${
              billingCycle === 'MONTHLY'
                ? 'bg-[#0f172a] text-white dark:bg-emerald-700'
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
                ? 'bg-[#0f172a] text-white dark:bg-emerald-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            <span>Yearly</span>
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 text-[10px]">
              Save 2 months
            </span>
          </button>
        </div>

        {/* Included On Every Plan Strip */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
          <div className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wide">
            Included on every plan (Free, Basic, Business &amp; Premium)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
              <WifiOff className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>Working offline (Windows, Mac, iPhone, Android)</span>
            </div>
            <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
              <Barcode className="h-4 w-4 text-blue-600 shrink-0" />
              <span>Barcodes &amp; fast POS scanning</span>
            </div>
            <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
              <HardDriveDownload className="h-4 w-4 text-amber-600 shrink-0" />
              <span>Encrypted external USB backup &amp; restore</span>
            </div>
            <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
              <LifeBuoy className="h-4 w-4 text-indigo-600 shrink-0" />
              <span>Help from us — 0717761048</span>
            </div>
          </div>
        </div>

        {/* Plan Cards */}
        <div className="space-y-4">
          {orderedPlans.map((p) => {
            const isCurrent = activePlan?.code === p.code && data?.billingCycle === billingCycle;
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
                className={`rounded-2xl border p-5 transition-all bg-white dark:bg-slate-900 ${
                  p.code === 'BUSINESS'
                    ? 'border-amber-400/70 dark:border-amber-500/40 shadow-md'
                    : isCurrent
                      ? 'border-emerald-500 ring-1 ring-emerald-500/30 shadow-md'
                      : 'border-slate-200 dark:border-slate-800 shadow-xs'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                        {p.name}
                      </h3>
                      {p.badge && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-[10px] font-bold">
                          {p.badge}
                        </span>
                      )}
                      {isCurrent && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 text-[10px] font-bold">
                          <CheckCircle2 className="h-3 w-3" /> Current Plan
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
                          ? `($${p.monthlyPriceUsd.toFixed(2)}/mo billed monthly)`
                          : `($${p.yearlyPriceUsd}/year billed yearly)`}
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-4">
                  <button
                    type="button"
                    disabled={isCurrent || savingCode === p.code}
                    onClick={() => void handleChoosePlan(p.code)}
                    className={`w-full py-2.5 rounded-xl font-bold text-xs transition-colors disabled:opacity-60 ${
                      p.code === 'BUSINESS'
                        ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                        : p.code === 'PREMIUM'
                          ? 'bg-[#065f46] hover:bg-[#047857] text-white'
                          : isCurrent
                            ? 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            : 'bg-[#0f172a] hover:bg-slate-800 text-white'
                    }`}
                  >
                    {savingCode === p.code
                      ? 'Updating Plan...'
                      : isCurrent
                        ? `Active Plan (${p.name})`
                        : `Choose ${p.name}`}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setExpandedPlan((prev) => ({ ...prev, [p.code]: !prev[p.code] }))
                  }
                  className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  <span>{isExpanded ? 'Show less' : `Everything in ${p.name}`}</span>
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
                            <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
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
            );
          })}
        </div>

        {/* Direct Help Line Footer */}
        <div className="rounded-2xl bg-slate-900 text-white p-5 border border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div>
            <div className="font-bold text-sm">Need help upgrading or paying with EcoCash / ZIPIT / USD?</div>
            <div className="text-slate-300 mt-1 flex flex-wrap gap-4">
              <span className="inline-flex items-center gap-1.5">
                <Phone className="h-3.5 w-3.5 text-emerald-400" /> Helpline: <strong>0717761048</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 text-sky-400" />{' '}
                <strong>percivalkufamusarira1@gmail.com</strong>
              </span>
              <Link
                href="/terms"
                className="underline text-emerald-300 hover:text-emerald-200 font-semibold"
              >
                Terms &amp; Conditions
              </Link>
            </div>
          </div>
          <a
            href={
              data?.support.whatsappUrl ||
              'https://wa.me/263717761048?text=Hello%20263%20Smart%20Books%20Support'
            }
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
          >
            <MessageCircle className="h-4 w-4" /> WhatsApp Support
          </a>
        </div>
      </div>
    </AppShell>
  );
}
