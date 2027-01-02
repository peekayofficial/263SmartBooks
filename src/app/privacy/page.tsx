import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Privacy Policy — 263 Smart Books',
  description:
    'Privacy Policy, Data Safety, and Account Deletion Policy for 263 Smart Books published by Printcircuit.',
};

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-[#f4f7fb] text-slate-900">
      <header className="bg-gradient-to-r from-[#0b1736] via-[#122b66] to-[#1d4ed8] text-white px-4 sm:px-8 py-5 shadow-md">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              263 Smart Books — Privacy Policy
            </h1>
            <p className="text-xs sm:text-sm text-blue-100 mt-0.5">
              Developer: Printcircuit · Contact: percivalkufamusarira1@gmail.com · Helpline: +263 71 776 1048
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-bold">
            <Link
              href="/login"
              className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white"
            >
              Open App
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-4 sm:p-8 space-y-5">
        <section className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-2.5 text-sm leading-relaxed">
          <div className="text-xs font-bold uppercase tracking-wider text-blue-700">
            Effective Date: January 2, 2027
          </div>
          <p>
            <strong>263 Smart Books</strong> (Android package <code>zw.co.smartbooks263.twa</code> and web
            application at <code>https://www.263smartbooks.co.zw</code>) is developed and operated by{' '}
            <strong>Printcircuit</strong>. This Privacy Policy explains how business, accounting, POS,
            and user account data are collected, processed, protected, exported, and deleted.
          </p>
        </section>

        <section className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-3 text-sm leading-relaxed">
          <h2 className="text-base font-extrabold text-slate-900">1. Information We Collect</h2>
          <ul className="list-disc pl-5 space-y-1.5 text-slate-700">
            <li>
              <strong>Account &amp; Authentication Information:</strong> Company name, trading name,
              owner or staff full name, username, work email address, telephone number, and securely
              hashed credentials used for sign-in and email verification.
            </li>
            <li>
              <strong>Business &amp; Accounting Records:</strong> Products, pricing, inventory stock
              movements, customer and supplier profiles, quotations, tax invoices, credit notes,
              POS receipts, journals, bank reconciliations, payroll records, and tax settings created
              by authorised users in your workspace.
            </li>
            <li>
              <strong>Offline Sync &amp; Device Identifiers:</strong> Browser-local IndexedDB storage
              and device registration identifiers (<code>deviceUid</code>) so transactions created
              offline sync reliably when connectivity returns without duplicating financial entries.
            </li>
            <li>
              <strong>Optional Hardware Permissions:</strong> Camera (only if scanning barcodes) and
              Bluetooth / local network access (only when scanning or printing to thermal/A4 printers).
            </li>
          </ul>
        </section>

        <section className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-3 text-sm leading-relaxed">
          <h2 className="text-base font-extrabold text-slate-900">2. How Information Is Used &amp; Secured</h2>
          <ul className="list-disc pl-5 space-y-1.5 text-slate-700">
            <li>We process data strictly to deliver accounting, Quick Sale, 263 POS, invoicing, PDF generation, backup, import/export, and multi-device synchronisation for your company.</li>
            <li>Every record is isolated by <code>companyId</code> inside PostgreSQL hosted with TLS encryption in transit.</li>
            <li>Passwords are never stored or shown in plain text; backups use AES-256-GCM encryption and SHA-256 integrity checks.</li>
            <li>We do not sell personal or financial data to third parties or display third-party advertising.</li>
          </ul>
        </section>

        <section id="delete-account" className="bg-white rounded-2xl border border-blue-200 p-5 sm:p-6 shadow-xs space-y-3 text-sm leading-relaxed">
          <h2 className="text-base font-extrabold text-blue-900">3. Data Export, Retention &amp; Account Deletion</h2>
          <p className="text-slate-700">
            Administrators can export products, customers, suppliers, invoices, POS sales, or full
            encrypted backups anytime under <strong>Shop → Backup, Import &amp; Export</strong>.
          </p>
          <p className="text-slate-700">
            To request permanent deletion of your user account or company workspace, use the{' '}
            <strong>Delete Company</strong> security control in Settings or email{' '}
            <a href="mailto:percivalkufamusarira1@gmail.com" className="text-blue-700 font-bold underline">
              percivalkufamusarira1@gmail.com
            </a>{' '}
            (or{' '}
            <a href="mailto:263smartbooks@gmail.com" className="text-blue-700 font-bold underline">
              263smartbooks@gmail.com
            </a>
            ) from your registered email address. Verified deletion requests are processed within 14 days.
          </p>
        </section>

        <section className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-2 text-sm">
          <h2 className="text-base font-extrabold text-slate-900">4. Developer Contact (Printcircuit)</h2>
          <p className="text-slate-700">
            <strong>Developer Name:</strong> Printcircuit<br />
            <strong>Developer Email:</strong> percivalkufamusarira1@gmail.com<br />
            <strong>Support Email:</strong> 263smartbooks@gmail.com<br />
            <strong>Phone / WhatsApp:</strong> +263 71 776 1048<br />
            <strong>Website:</strong> https://www.263smartbooks.co.zw
          </p>
        </section>
      </main>
    </div>
  );
}
