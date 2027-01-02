'use client';

import React from 'react';
import { formatMoney } from '@/lib/money';
import {
  resolveDocumentBrandTitle,
  type PrintableCompany,
  type PrintableSalesDoc,
} from '@/lib/export-utils';

const DOC_TITLE_MAP: Record<string, string> = {
  QUOTATION: 'Quotation',
  PROFORMA: 'Proforma Invoice',
  SALES_ORDER: 'Sales Order',
  TAX_INVOICE: 'Tax Invoice',
  CREDIT_NOTE: 'Credit Note',
  DELIVERY_NOTE: 'Delivery Note',
};

export function A4DocumentPrintout({
  doc,
  company,
  preparedBy,
}: {
  doc: PrintableSalesDoc;
  company: PrintableCompany;
  preparedBy?: string;
}) {
  const tpl = company.invoiceTemplateJson ?? {};
  const accentColor = tpl.accentColor || '#1E40AF';
  const secondaryColor = tpl.secondaryColor || '#DBEAFE';
  const pageSizeCss =
    tpl.a4PaperSize === 'A4_LANDSCAPE'
      ? 'A4 landscape'
      : tpl.a4PaperSize === 'LETTER'
        ? 'letter portrait'
        : 'A4 portrait';
  const pageMarginMm = Math.max(2, Math.min(18, Number(tpl.printMarginMm ?? 10)));
  const logoSrc = company.logoUrl || '/smartbooks-logo.png';
  const brandTitle = resolveDocumentBrandTitle(company);
  const docLabel = DOC_TITLE_MAP[doc.docType] ?? doc.docType.replace(/_/g, ' ');

  const contactParts = [company.email, company.phone].filter(Boolean).join(' | ');
  const addressLine = [company.address1, company.city].filter(Boolean).join(', ');

  // Compute discount amount if overall discount or line discounts exist
  const grossExclBeforeDiscount = doc.lines.reduce((sum, l) => {
    const netFactor = 1 - (l.discountPct || 0) / 100;
    const rawUnit = netFactor > 0 ? l.lineSubtotalForeign / netFactor : l.lineSubtotalForeign;
    return sum + rawUnit;
  }, 0);
  const computedDiscount = Math.max(0, Number((grossExclBeforeDiscount - doc.subtotalForeign).toFixed(2)));
  const discountAmount = Math.max(computedDiscount, Number(doc.discountForeign ?? 0));

  const termsSource = doc.terms || company.termsText || tpl.footerNote || '';
  const termBullets = termsSource
    .split(/\r?\n/)
    .map((line) => line.replace(/^[•\-*]\s*/, '').trim())
    .filter(Boolean);

  const emptyFillerCount = Math.max(0, 3 - doc.lines.length);

  return (
    <div className="a4-print-sheet bg-white text-slate-900 w-full max-w-[794px] min-h-[1040px] mx-auto shadow-md border border-slate-200 flex flex-col justify-between">
      <style>{`@media print { @page { size: ${pageSizeCss}; margin: ${pageMarginMm}mm; } }`}</style>
      <div>
        {/* Top Gradient Banner matching Print Circuit A4 Template */}
        <div
          className="px-8 py-5 border-b-2 border-slate-800 flex items-center gap-5"
          style={{
            background: 'linear-gradient(180deg, #e5e7eb 0%, #cfd4dc 100%)',
          }}
        >
          <div className="w-16 h-16 shrink-0 flex items-center justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={logoSrc}
              alt={`${brandTitle} logo`}
              className="max-w-full max-h-full object-contain"
            />
          </div>
          <div className="flex-1 text-center pr-16">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-black">
              {brandTitle} {docLabel}
            </h1>
            {addressLine && (
              <div className="text-xs font-semibold text-slate-900 mt-1">{addressLine}</div>
            )}
            {contactParts && (
              <div className="text-xs font-semibold text-slate-900">{contactParts}</div>
            )}
            {(company.taxNumber || company.vatNumber) && doc.docType === 'TAX_INVOICE' && (
              <div className="text-[11px] text-slate-700 mt-0.5">
                TIN: {company.taxNumber ?? '-'} | VAT: {company.vatNumber ?? '-'}
              </div>
            )}
          </div>
        </div>

        {/* Metadata Block */}
        <div className="px-10 pt-7 pb-5 grid grid-cols-1 sm:grid-cols-2 gap-y-2 gap-x-8 text-xs">
          <div className="space-y-1.5">
            <div>
              <span className="font-bold text-black">Customer Account: </span>
              <span className="font-mono-num text-slate-800">
                {doc.customerSnapshotJson?.accountCode || doc.customer.code}
              </span>
            </div>
            <div>
              <span className="font-bold text-black">Client Name: </span>
              <span className="text-slate-800">
                {doc.customerSnapshotJson?.name || doc.customer.name}
              </span>
            </div>
            {(doc.customerSnapshotJson?.address || doc.customer.billingAddress) && (
              <div>
                <span className="font-bold text-black">Address: </span>
                <span className="text-slate-800">
                  {doc.customerSnapshotJson?.address || doc.customer.billingAddress}
                </span>
              </div>
            )}
            {(doc.customerSnapshotJson?.phone || doc.customer.phone || doc.customer.email) && (
              <div>
                <span className="font-bold text-black">Phone / Email: </span>
                <span className="text-slate-800">
                  {[doc.customerSnapshotJson?.phone || doc.customer.phone, doc.customer.email]
                    .filter(Boolean)
                    .join(' | ')}
                </span>
              </div>
            )}
            {(doc.customerSnapshotJson?.vatNumber ||
              doc.customer.vatNumber ||
              doc.customerSnapshotJson?.taxNumber ||
              doc.customer.taxNumber) && (
              <div>
                <span className="font-bold text-black">VAT / TIN No.: </span>
                <span className="font-mono-num text-slate-800">
                  {[
                    doc.customerSnapshotJson?.vatNumber || doc.customer.vatNumber
                      ? `VAT ${doc.customerSnapshotJson?.vatNumber || doc.customer.vatNumber}`
                      : '',
                    doc.customerSnapshotJson?.taxNumber || doc.customer.taxNumber
                      ? `TIN ${doc.customerSnapshotJson?.taxNumber || doc.customer.taxNumber}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' | ')}
                </span>
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <div>
              <span className="font-bold text-black">{docLabel} Number: </span>
              <span className="font-mono-num font-semibold text-slate-900">{doc.docNumber}</span>
            </div>
            <div>
              <span className="font-bold text-black">Date Prepared: </span>
              <span className="text-slate-800">
                {new Date(doc.docDate).toLocaleDateString('en-US', {
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                })}
              </span>
            </div>
            <div>
              <span className="font-bold text-black">Prepared / Sales Rep: </span>
              <span className="text-slate-800">
                {doc.customerSnapshotJson?.salesRep || doc.salesCode || preparedBy || brandTitle}
              </span>
            </div>
            {doc.reference && (
              <div>
                <span className="font-bold text-black">Reference No.: </span>
                <span className="font-mono-num text-slate-800">{doc.reference}</span>
              </div>
            )}
            {(doc.customerSnapshotJson?.validThrough || doc.expiryDate || doc.dueDate) && (
              <div>
                <span className="font-bold text-black">Valid Through: </span>
                <span className="font-mono-num text-slate-800">
                  {doc.customerSnapshotJson?.validThrough ||
                    new Date((doc.expiryDate || doc.dueDate) as string).toISOString().slice(0, 10)}
                </span>
              </div>
            )}
            {(doc.customerSnapshotJson?.reason || doc.reason) && (
              <div>
                <span className="font-bold text-black">Reason / Note: </span>
                <span className="text-slate-800">
                  {doc.customerSnapshotJson?.reason || doc.reason}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Pricing Table */}
        <div className="px-10 pb-6">
          <table className="w-full border-collapse border border-black text-xs">
            <thead>
              <tr>
                <th
                  colSpan={5}
                  className="py-2 px-3 text-center text-base font-bold text-white border border-black"
                  style={{ backgroundColor: accentColor }}
                >
                  Pricing
                </th>
              </tr>
              <tr style={{ backgroundColor: secondaryColor }} className="text-black font-bold">
                <th className="py-1.5 px-3 border border-black text-center w-[46%]">Name</th>
                <th className="py-1.5 px-2 border border-black text-center w-[12%]">Quantity</th>
                <th className="py-1.5 px-2 border border-black text-center w-[15%]">Price</th>
                <th className="py-1.5 px-2 border border-black text-center w-[11%]">Unit</th>
                <th className="py-1.5 px-2 border border-black text-center w-[16%]">Total</th>
              </tr>
            </thead>
            <tbody>
              {doc.lines.map((l, idx) => (
                <tr key={idx} className="align-top">
                  <td className="py-2.5 px-3 border border-black text-slate-900 whitespace-pre-line">
                    <div className="font-medium">{l.description}</div>
                    {l.itemCode && (
                      <div className="text-[10px] text-slate-500 font-mono-num mt-0.5">
                        Code: {l.itemCode}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-2 border border-black text-center font-mono-num">
                    {l.qty}
                  </td>
                  <td className="py-2.5 px-2 border border-black text-center font-mono-num">
                    {formatMoney(l.unitPriceForeign, doc.currencyCode)}
                  </td>
                  <td className="py-2.5 px-2 border border-black text-center">{l.unit}</td>
                  <td className="py-2.5 px-2 border border-black text-center font-mono-num">
                    {formatMoney(l.lineSubtotalForeign, doc.currencyCode)}
                  </td>
                </tr>
              ))}
              {Array.from({ length: emptyFillerCount }).map((_, idx) => (
                <tr key={`empty-${idx}`} className="h-7">
                  <td className="border border-black">&nbsp;</td>
                  <td className="border border-black">&nbsp;</td>
                  <td className="border border-black">&nbsp;</td>
                  <td className="border border-black">&nbsp;</td>
                  <td className="border border-black">&nbsp;</td>
                </tr>
              ))}
              <tr style={{ backgroundColor: secondaryColor }} className="font-bold text-black">
                <td colSpan={4} className="py-1.5 px-3 border border-black text-left">
                  Sub Total
                </td>
                <td className="py-1.5 px-2 border border-black text-center font-mono-num">
                  {formatMoney(doc.subtotalForeign, doc.currencyCode)}
                </td>
              </tr>
              <tr>
                <td colSpan={4} className="py-1.5 px-3 border border-black font-bold text-black">
                  Sales Tax
                </td>
                <td className="py-1.5 px-2 border border-black text-center font-mono-num">
                  {doc.taxForeign > 0 ? formatMoney(doc.taxForeign, doc.currencyCode) : ''}
                </td>
              </tr>
              <tr>
                <td colSpan={4} className="py-1.5 px-3 border border-black font-bold text-black">
                  Discount
                </td>
                <td className="py-1.5 px-2 border border-black text-center font-mono-num">
                  {discountAmount > 0 ? formatMoney(discountAmount, doc.currencyCode) : ''}
                </td>
              </tr>
              <tr style={{ backgroundColor: accentColor }} className="font-bold text-white">
                <td colSpan={4} className="py-2 px-3 border border-black text-left">
                  Grand Total
                </td>
                <td className="py-2 px-2 border border-black text-center font-mono-num">
                  {formatMoney(doc.totalForeign, doc.currencyCode)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Payment Summary & Terms & Conditions */}
        <div className="px-10 pt-3 pb-8 space-y-4">
          {((doc.payments && doc.payments.length > 0) || doc.amountPaidForeign > 0) && (
            <div className="p-3 rounded border border-blue-200 bg-blue-50/50 text-xs text-slate-800 space-y-1">
              <div className="font-bold text-blue-900">Payment Information</div>
              {doc.payments && doc.payments.length > 0 && (
                <div>
                  Methods:{' '}
                  {doc.payments
                    .map((p) => `${p.paymentMethod.replace(/_/g, ' ')}: ${formatMoney(p.amountForeign, doc.currencyCode)}`)
                    .join(' | ')}
                </div>
              )}
              <div>
                Paid: <span className="font-mono-num font-semibold">{formatMoney(doc.amountPaidForeign, doc.currencyCode)}</span>
                {' '}|{' '}
                Balance Due: <span className="font-mono-num font-semibold">{formatMoney(doc.balanceForeign, doc.currencyCode)}</span>
              </div>
            </div>
          )}

          {termBullets.length > 0 && (
            <div>
              <h2
                className="text-sm font-bold text-center py-1.5 border-b-2"
                style={{
                  backgroundColor: secondaryColor,
                  color: accentColor,
                  borderColor: accentColor,
                }}
              >
                Terms &amp; Conditions
              </h2>
              <div className="mt-3 space-y-1.5 text-xs text-slate-900">
                {termBullets.map((line, idx) => (
                  <div key={idx} className="leading-relaxed">
                    {/^\d+\.\s/.test(line) ? line : `${idx + 1}. ${line}`}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tpl.showBankDetails && tpl.bankDetailsText && (
            <div className="p-2.5 rounded bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
              <span className="font-bold">Banking Details: </span>
              {tpl.bankDetailsText}
            </div>
          )}
        </div>
      </div>

      {/* Footer Branding */}
      <div className="px-10 py-4 border-t border-slate-200 text-center text-[11px] text-slate-700">
        <div className="font-bold text-blue-800">Powered by 263 Smart Books</div>
        <div>
          263smartbooks.co.zw | 0717761048
          {company.website && !/263smartbooks\.co\.zw/i.test(company.website) ? ` | ${company.website}` : ''}
        </div>
      </div>
    </div>
  );
}
