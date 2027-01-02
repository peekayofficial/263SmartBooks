'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Building2,
  ClipboardList,
  Coins,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Home,
  Landmark,
  Link2,
  Receipt,
  RotateCcw,
  Scale,
  Truck,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';
import type { ModuleKey } from '@/lib/permissions';

interface BookkeepingSnapshot {
  canViewFinancials: boolean;
  kpis?: {
    outstandingReceivables: number;
    outstandingPayables: number;
    cashAndBankBalance: number;
    netProfit: number;
  };
}

interface BookkeepingItem {
  label: string;
  desc: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  show: boolean;
}

export default function BookkeepingPage() {
  const { session } = useApp();
  const [snapshot, setSnapshot] = useState<BookkeepingSnapshot | null>(null);

  const perms = session?.permissions;
  const matrix = session?.moduleMatrix;
  const isAdminOwner =
    session?.role === 'SYSTEM_ADMIN' || session?.role === 'BUSINESS_OWNER';

  const canViewMod = (mod: ModuleKey, fallback = true) => {
    if (!session) return false;
    if (isAdminOwner) return true;
    return matrix ? Boolean(matrix[mod]?.VIEW) : fallback;
  };

  useEffect(() => {
    let active = true;
    fetch('/api/dashboard?period=month', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((d) => {
        if (active && d) setSnapshot(d as BookkeepingSnapshot);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [session?.company.id]);

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';

  const sections: { id: string; title: string; subtitle: string; items: BookkeepingItem[] }[] = [
    {
      id: 'receivables',
      title: 'Sales Ledger & Receivables',
      subtitle: 'Customer invoices, quotations, credit notes, accounts & receipts',
      items: [
        {
          label: 'Sales Invoices',
          desc: 'Issue, post & print Tax Invoices',
          href: '/sales?docType=TAX_INVOICE',
          icon: FileText,
          show: canViewMod('TAX_INVOICES'),
        },
        {
          label: 'Quotations',
          desc: 'Prepare & convert customer quotes',
          href: '/sales?docType=QUOTATION',
          icon: FileCheck2,
          show: canViewMod('QUOTATIONS'),
        },
        {
          label: 'Credit Notes',
          desc: 'Customer returns & credit adjustments',
          href: '/sales?docType=CREDIT_NOTE',
          icon: RotateCcw,
          show: canViewMod('CREDIT_NOTES') || canViewMod('TAX_INVOICES'),
        },
        {
          label: 'Customer Accounts',
          desc: 'Balances, statements & credit limits',
          href: '/customers',
          icon: Users,
          show: canViewMod('CUSTOMER_ACCOUNTS'),
        },
        {
          label: 'Receipts',
          desc: 'Record customer payments & allocate',
          href: '/sales/receipts',
          icon: Receipt,
          show: canViewMod('RECEIPTS'),
        },
      ],
    },
    {
      id: 'payables',
      title: 'Purchasing, Suppliers & Expenses',
      subtitle: 'Supplier accounts, purchases, supplier payments & operating expenses',
      items: [
        {
          label: 'Supplier Accounts',
          desc: 'Creditor balances & supplier statements',
          href: '/suppliers',
          icon: Truck,
          show: canViewMod('SUPPLIER_ACCOUNTS'),
        },
        {
          label: 'Purchases',
          desc: 'Purchase orders, GRNs & supplier bills',
          href: '/purchasing',
          icon: ClipboardList,
          show: canViewMod('PURCHASES'),
        },
        {
          label: 'Payments',
          desc: 'Supplier bill settlements & remittances',
          href: '/purchasing',
          icon: Coins,
          show: canViewMod('SUPPLIER_PAYMENTS') || canViewMod('PURCHASES'),
        },
        {
          label: 'Operating Expenses',
          desc: 'Direct overhead & petty expense posting',
          href: '/expenses',
          icon: Wallet,
          show: canViewMod('JOURNALS'),
        },
      ],
    },
    {
      id: 'ledger',
      title: 'General Ledger, Banking & Payroll',
      subtitle: 'Double-entry journals, chart of accounts, cashbook & bank reconciliation',
      items: [
        {
          label: 'Journals',
          desc: 'Post manual journals & audit reversals',
          href: '/accounting?tab=journals',
          icon: BookOpen,
          show: canViewMod('JOURNALS'),
        },
        {
          label: 'General Ledger',
          desc: 'Chart of Accounts & fiscal periods',
          href: '/accounting?tab=coa',
          icon: Scale,
          show: canViewMod('GENERAL_LEDGER') || canViewMod('CHART_OF_ACCOUNTS'),
        },
        {
          label: 'Cashbook',
          desc: 'Operating cash & bank movements',
          href: '/accounting/banking',
          icon: Landmark,
          show: canViewMod('BANKING'),
        },
        {
          label: 'Bank Reconciliation',
          desc: 'Match bank statements against cashbook',
          href: '/accounting/banking',
          icon: Landmark,
          show: canViewMod('BANK_RECONCILIATION') || canViewMod('BANKING'),
        },
        {
          label: 'Fixed Assets & Budgets',
          desc: 'Asset register, depreciation & budgets',
          href: '/accounting/assets',
          icon: Building2,
          show: canViewMod('GENERAL_LEDGER'),
        },
        {
          label: 'Payroll',
          desc: 'Employees, PAYE, NSSA & payslips',
          href: '/payroll',
          icon: UserCheck,
          show: Boolean(perms?.canAccessPayroll) || canViewMod('PAYROLL', false),
        },
        {
          label: '263 POS ↔ Ledger Sync',
          desc: 'POS shift journals & integration log',
          href: '/integrations',
          icon: Link2,
          show: canViewMod('GENERAL_LEDGER') || canViewMod('POS', false),
        },
      ],
    },
    {
      id: 'reports',
      title: 'Financial Statements & Reports',
      subtitle: 'Dashboard figures, Trial Balance, Profit & Loss, Balance Sheet & VAT',
      items: [
        {
          label: 'Dashboard',
          desc: 'Business summary & live sales figures',
          href: '/',
          icon: Home,
          show: true,
        },
        {
          label: 'Trial Balance',
          desc: 'Balanced debit & credit GL totals',
          href: '/reports/financials?tab=tb',
          icon: FileSpreadsheet,
          show: Boolean(perms?.canViewFinancialReports) || canViewMod('FINANCIAL_REPORTS', false),
        },
        {
          label: 'Profit & Loss',
          desc: 'Income, COGS & net operating profit',
          href: '/reports/financials?tab=pnl',
          icon: BarChart3,
          show: Boolean(perms?.canViewFinancialReports) || canViewMod('FINANCIAL_REPORTS', false),
        },
        {
          label: 'Balance Sheet',
          desc: 'Assets, liabilities & equity position',
          href: '/reports/financials?tab=bs',
          icon: FileSpreadsheet,
          show: Boolean(perms?.canViewFinancialReports) || canViewMod('FINANCIAL_REPORTS', false),
        },
        {
          label: 'Financial Reports & VAT',
          desc: 'Full statements, Cash Flow & ZIMRA VAT',
          href: '/reports/financials?tab=vat',
          icon: FileSpreadsheet,
          show: Boolean(perms?.canViewFinancialReports) || canViewMod('FINANCIAL_REPORTS', false),
        },
        {
          label: 'Sales & Stock Reports',
          desc: 'Sales trends, margin & stock valuation',
          href: '/reports/sales',
          icon: BarChart3,
          show: Boolean(perms?.canViewFinancialReports) || canViewMod('SALES_ANALYSIS', false),
        },
      ],
    },
  ];

  const kpis = snapshot?.canViewFinancials ? snapshot.kpis : null;

  return (
    <AppShell
      title="Bookkeeping"
      subtitle="General Ledger, Receivables, Payables, Banking & Financial Reporting"
      actions={
        <div className="flex flex-wrap items-center gap-1.5 no-print">
          {canViewMod('JOURNALS') && (
            <Link
              href="/accounting?tab=journals"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs"
            >
              <BookOpen className="h-3.5 w-3.5" /> Journals
            </Link>
          )}
          {(Boolean(perms?.canViewFinancialReports) || canViewMod('FINANCIAL_REPORTS', false)) && (
            <Link
              href="/reports/financials"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-xs font-bold"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Financial Reports
            </Link>
          )}
        </div>
      }
    >
      <div className="space-y-5">
        {kpis && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'Cash & Bank Balance', val: kpis.cashAndBankBalance, href: '/accounting/banking' },
              { label: 'Accounts Receivable', val: kpis.outstandingReceivables, href: '/customers' },
              { label: 'Accounts Payable', val: kpis.outstandingPayables, href: '/suppliers' },
              { label: 'Net Profit (MTD)', val: kpis.netProfit, href: '/reports/financials?tab=pnl' },
            ].map((card) => (
              <Link
                key={card.label}
                href={card.href}
                className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 shadow-xs hover:border-blue-500 transition-colors"
              >
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {card.label}
                </div>
                <div className="text-base sm:text-lg font-extrabold font-mono-num text-blue-800 dark:text-blue-300 mt-1">
                  {formatMoney(card.val, baseCurr)}
                </div>
              </Link>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {sections.map((sec) => {
            const visibleItems = sec.items.filter((i) => i.show);
            if (visibleItems.length === 0) return null;
            return (
              <section
                key={sec.id}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden"
              >
                <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-xs font-bold tracking-wide">{sec.title}</h2>
                    <p className="text-[11px] text-blue-200">{sec.subtitle}</p>
                  </div>
                </div>
                <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={`${sec.id}-${item.label}`}
                        href={item.href}
                        className="group p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-blue-600 hover:bg-blue-50/50 dark:hover:bg-slate-800/60 transition-colors flex items-center justify-between gap-2.5"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="h-8 w-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
                            <Icon className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {item.label}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {item.desc}
                            </div>
                          </div>
                        </div>
                        <ArrowRight className="h-3.5 w-3.5 text-slate-400 group-hover:text-blue-600 shrink-0" />
                      </Link>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </AppShell>
  );
}
