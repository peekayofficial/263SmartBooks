'use client';

import React from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CheckCircle2,
  FileText,
  Mail,
  MessageCircle,
  Phone,
  Printer,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';
import { BrandLogo } from '@/components/BrandLogo';
import { SUPPORT_CONTACT } from '@/lib/plans';

const EFFECTIVE_DATE = 'December 28, 2026';

const SECTIONS = [
  {
    id: '1',
    title: '1. Acceptance of Terms & Scope',
    body: [
      'By creating an account, signing in, installing the 263 Smart Books Progressive Web App (PWA), or using any module of 263 Accounts and 263 POS (collectively, "263 Smart Books" or the "Platform"), you agree to be bound by these Terms and Conditions on behalf of yourself and the business entity whose workspace you access.',
      'If you do not agree with these Terms and Conditions, you should discontinue use of the Platform and sign out of your workspace.',
    ],
  },
  {
    id: '2',
    title: '2. Accounts, Passwords & Role-Based Security',
    body: [
      'Every authorised administrator, accountant, cashier, salesperson, storekeeper, or auditor must use a unique personal account protected by a strong password. Users must not share credentials or operate under another person’s active session.',
      'Company Administrators are solely responsible for provisioning user accounts, configuring Salesperson (Sales 1–20) restrictions, assigning role-based module permissions, setting approval limits, and revoking access for departed staff or lost/stolen devices via Security & User Management.',
      'All significant financial actions, logins, permission updates, voids, returns, and settings changes are recorded permanently in the tamper-resistant System Audit Log.',
    ],
  },
  {
    id: '3',
    title: '3. Subscription Plans, Quotas & Billing',
    body: [
      '263 Smart Books offers four subscription tiers payable either Monthly or Yearly:',
      '• Free Plan (US$0): Up to 10 active products, 1 team member, 1 shop, 200 sales/month, 3 quotes/month, 1 currency, 100 expenses/month, 50 cashbook entries/month, and 6 months of active history.',
      '• Basic Plan (US$1.50/month or US$18/year): Up to 60 active products, 1 team member, 1 shop, receipt printing, and core daily financial summaries.',
      '• Business Plan (US$4.50/month or US$45/year): Up to 550 active products, 3 team members, 1 shop, credit customer & supplier control, multi-currency, ZIMRA configuration options, and team permission controls.',
      '• Premium Plan (US$9.50/month or US$95/year): Unlimited products, unlimited team members, unlimited shops, full multi-branch & multi-fiscal-year accounting, product profitability, and priority support.',
      'Working offline, barcode scanning, encrypted backup support, and access to our direct support helpline (0717761048) are included on every plan. Upgrades or downgrades take effect immediately on the workspace; if a plan quota is reached, new records exceeding that plan limit are blocked until you upgrade.',
    ],
  },
  {
    id: '4',
    title: '4. Accounting Integrity, Immutability & Financial Years',
    body: [
      '263 Smart Books enforces strict double-entry accounting rules (Assets = Liabilities + Equity). Posted tax invoices, supplier invoices, receipts, journals, and closed POS shifts cannot be silently edited or deleted; corrections must be made using authorised Credit Notes, Returns, or Reversal Journals.',
      'Transactions cannot be posted into closed or locked financial periods. When creating a new financial-year database (such as transitioning from 2026 to 2027), historical financial-year databases remain preserved and read-accessible.',
      'While 263 Smart Books performs automated debit/credit, VAT, FIFO/weighted-average stock costing, and multi-currency calculations, your business and qualified accountant remain responsible for verifying opening balances, exchange rates (USD, ZiG, ZAR, GBP, EUR), tax codes, PAYE/NSSA statutory tables, and final statutory filings.',
    ],
  },
  {
    id: '5',
    title: '5. ZIMRA Fiscalisation & Statutory Disclaimers',
    body: [
      'The Platform supports configurable VAT rates, tax-inclusive/tax-exclusive pricing, ITF263 Tax Clearance tracking, and architecture for ZIMRA fiscalisation integrations.',
      '263 Smart Books does not claim formal ZIMRA fiscalisation device certification for a specific deployment unless formal ZIMRA approval, FDMS credentials, and accredited fiscal device integration have been completed and verified for your taxpayer BP/TIN number.',
    ],
  },
  {
    id: '6',
    title: '6. Offline Operation, Synchronisation & Backups',
    body: [
      '263 Smart Books stores cached master data and offline transactions locally using IndexedDB and a Service Worker so your shop can keep selling, quoting, and issuing receipts when internet connectivity drops.',
      'Whenever connectivity returns, queued transactions are synchronised with your central company database using unique transaction IDs and idempotency keys to prevent duplicate postings. Conflicts (such as locked periods or simultaneous price/stock changes) are flagged in the Sync Dashboard for administrator review.',
      'Even with cloud synchronisation enabled, administrators should regularly export encrypted backups to an external USB flash drive, external hard drive, or device storage via Setup -> Backup & Restore (USB) and periodically test backup verification/restoration.',
    ],
  },
  {
    id: '7',
    title: '7. Data Ownership, Privacy & Confidentiality',
    body: [
      'All company records—including customers, suppliers, invoices, inventory movements, payroll records, attachments, and logos—belong exclusively to your business. Each company workspace is strictly isolated on the server.',
      'Personal account emails, usernames, and hashed passwords (bcrypt) are used solely for authentication, session management, audit attribution, and requested support notifications.',
    ],
  },
  {
    id: '8',
    title: '8. Acceptable Use & Limitation of Liability',
    body: [
      'You agree not to attempt to bypass tenant isolation, approval workflows, role permissions, checksum verification, or server-side rate and quota checks, nor use the Platform for unlawful invoicing or fraudulent tax reporting.',
      'To the maximum extent permitted by applicable law, 263 Smart Books is provided on an "as-is" and "as-available" basis. In no event shall the Platform authors or support operators be liable for indirect, incidental, or consequential damages (including loss of profits, tax penalties arising from misconfigured user rates, or unbacked-up local device failures prior to sync).',
    ],
  },
  {
    id: '9',
    title: '9. Changes to Terms & Direct Support Contact',
    body: [
      'We may update these Terms and Conditions as new regulatory, payroll, fiscal, or platform features are introduced. Continued use of 263 Smart Books after an update constitutes acceptance of the revised Terms.',
      'For questions, billing assistance, technical support, or business onboarding, contact us directly using the official support channels below.',
    ],
  },
];

function TermsDocumentBody({ showPublicNav }: { showPublicNav?: boolean }) {
  return (
    <div className="max-w-4xl mx-auto space-y-5 pb-10">
      {showPublicNav && (
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <BrandLogo compact />
            <div>
              <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                263 Smart Books
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                263 Accounts &amp; 263 POS — Legal &amp; Platform Terms
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Printer className="h-3.5 w-3.5" /> Print
            </button>
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0f172a] hover:bg-slate-800 text-white text-xs font-bold"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Sign In
            </Link>
          </div>
        </div>
      )}

      {/* Hero Summary Card */}
      <div className="rounded-2xl bg-gradient-to-br from-[#0f172a] via-[#13283d] to-[#065f46] text-white p-6 shadow-md border border-emerald-500/30">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/10 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
              <Scale className="h-3.5 w-3.5" /> Platform Terms &amp; Conditions
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold">
              263 Smart Books Terms &amp; Conditions
            </h1>
            <p className="text-xs text-slate-200 max-w-2xl">
              Governing use of 263 Accounts, 263 POS, offline device synchronisation, multi-year
              company databases, encrypted backups, and subscription plans.
            </p>
          </div>
          <div className="text-left sm:text-right text-xs bg-black/25 rounded-xl px-3.5 py-2.5 border border-white/10">
            <div className="text-[10px] uppercase tracking-wider text-slate-300 font-semibold">
              Effective Date
            </div>
            <div className="font-bold text-white mt-0.5">{EFFECTIVE_DATE}</div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mt-4 pt-4 border-t border-white/15 text-[11px]">
          <div className="flex items-center gap-2 text-emerald-200">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>Double-entry audit &amp; company isolation</span>
          </div>
          <div className="flex items-center gap-2 text-sky-200">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>Offline sync, barcodes &amp; backups included</span>
          </div>
          <div className="flex items-center gap-2 text-amber-200">
            <FileText className="h-4 w-4 shrink-0" />
            <span>Clear USD pricing with Free tier option</span>
          </div>
        </div>
      </div>

      {/* Quick Table of Contents */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
          Quick Navigation
        </div>
        <div className="flex flex-wrap gap-1.5">
          {SECTIONS.map((sec) => (
            <a
              key={sec.id}
              href={`#terms-${sec.id}`}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
            >
              {sec.title}
            </a>
          ))}
        </div>
      </div>

      {/* Clauses */}
      <div className="space-y-3">
        {SECTIONS.map((sec) => (
          <section
            key={sec.id}
            id={`terms-${sec.id}`}
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xs space-y-2.5 scroll-mt-24"
          >
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
              {sec.title}
            </h2>
            <div className="space-y-2 text-xs sm:text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
              {sec.body.map((para, i) => (
                <p key={i}>{para}</p>
              ))}
            </div>
          </section>
        ))}
      </div>

      {/* Support Contact Card */}
      <div className="rounded-2xl bg-slate-900 text-white p-5 border border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="space-y-1">
          <div className="font-bold text-sm">Questions about these Terms &amp; Conditions?</div>
          <div className="text-slate-300 flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <Phone className="h-3.5 w-3.5 text-emerald-400" /> Helpline:{' '}
              <strong className="font-mono-num">{SUPPORT_CONTACT.helplineDisplay}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Mail className="h-3.5 w-3.5 text-sky-400" />{' '}
              <strong>{SUPPORT_CONTACT.email}</strong>
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={SUPPORT_CONTACT.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
          >
            <MessageCircle className="h-4 w-4" /> WhatsApp Support
          </a>
          <a
            href={`mailto:${SUPPORT_CONTACT.email}?subject=${encodeURIComponent(
              '263 Smart Books — Terms & Conditions Inquiry'
            )}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold"
          >
            <Mail className="h-4 w-4" /> Email Us
          </a>
        </div>
      </div>
    </div>
  );
}

export default function TermsPage() {
  const { session, loading } = useApp();

  if (!loading && session) {
    return (
      <AppShell
        title="Terms & Conditions"
        subtitle="263 Smart Books service, accounting integrity, subscription & privacy terms"
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Printer className="h-3.5 w-3.5" /> Print
            </button>
            <Link
              href="/shop"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Shop Hub
            </Link>
          </div>
        }
      >
        <TermsDocumentBody />
      </AppShell>
    );
  }

  return (
    <div className="min-h-screen bg-[#e8ecf1] dark:bg-[#0b1120] text-slate-900 dark:text-slate-100 p-4 sm:p-8">
      <TermsDocumentBody showPublicNav />
    </div>
  );
}
