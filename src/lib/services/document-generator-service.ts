import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { prisma } from '@/lib/prisma';
import { toNum } from '@/lib/money';
import {
  generateSalesDocumentPdf,
  resolveDocumentBrandTitle,
  type PrintableCompany,
  type PrintableSalesDoc,
} from '@/lib/export-utils';
import { getActiveTermsSnapshotText } from '@/lib/services/terms-service';

export function buildPrintableCompanyFromDb(
  company: {
    name: string;
    tradingName?: string | null;
    address1?: string | null;
    city?: string | null;
    country?: string | null;
    phone?: string | null;
    email?: string | null;
    website?: string | null;
    vatNumber?: string | null;
    taxNumber?: string | null;
    logoUrl?: string | null;
    invoiceTemplateJson?: unknown;
  },
  termsText?: string | null
): PrintableCompany {
  return {
    name: company.name,
    tradingName: company.tradingName ?? null,
    address1: company.address1 ?? null,
    city: company.city ?? null,
    country: company.country ?? undefined,
    phone: company.phone ?? null,
    email: company.email ?? null,
    website: company.website ?? null,
    vatNumber: company.vatNumber ?? null,
    taxNumber: company.taxNumber ?? null,
    logoUrl: company.logoUrl ?? null,
    termsText: termsText ?? null,
    invoiceTemplateJson:
      (company.invoiceTemplateJson as PrintableCompany['invoiceTemplateJson']) ?? null,
  };
}

function appendBrandFooter(pdf: jsPDF, companyWebsite?: string | null) {
  pdf.setFontSize(8.5);
  pdf.setFont('helvetica', 'bold');
  pdf.setTextColor(30, 58, 138);
  pdf.text('Powered by 263 Smart Books', 105, 281, { align: 'center' });
  pdf.setFont('helvetica', 'normal');
  pdf.setTextColor(30, 41, 59);
  const websiteSuffix =
    companyWebsite && !/263smartbooks\.co\.zw/i.test(companyWebsite)
      ? `  |  ${companyWebsite}`
      : '';
  pdf.text(`263smartbooks.co.zw | 0717761048${websiteSuffix}`, 105, 286, { align: 'center' });
}

/**
 * Generates an A4 PDF Buffer + base64 Data URI for any SalesDocument or PosSale in Neon PostgreSQL,
 * dynamically applying company settings, branding, tax details, and mandatory 263 Smart Books footer.
 */
export async function generateA4DocumentBuffer(params: {
  companyId: string;
  salesDocumentId?: string;
  posSaleId?: string;
  docData?: PrintableSalesDoc;
  customFilename?: string;
}): Promise<{
  buffer: Buffer;
  base64DataUri: string;
  filename: string;
  docNumber: string;
  docType: string;
  customerName: string;
  customerEmail: string | null;
  totalFormatted: string;
}> {
  const [company, activeTermsText] = await Promise.all([
    prisma.company.findUnique({ where: { id: params.companyId } }),
    getActiveTermsSnapshotText(params.companyId),
  ]);
  if (!company) {
    throw new Error('Company not found.');
  }
  const printableCompany = buildPrintableCompanyFromDb(company, activeTermsText);

  let printableDoc: PrintableSalesDoc | null = params.docData ?? null;
  let customerEmail: string | null = null;

  if (!printableDoc && params.salesDocumentId) {
    const doc = await prisma.salesDocument.findFirst({
      where: { id: params.salesDocumentId, companyId: params.companyId },
      include: {
        customer: true,
        salesperson: { select: { name: true, salesCode: true } },
        sourceDocument: { select: { docNumber: true } },
        lines: { orderBy: { lineNumber: 'asc' } },
      },
    });
    if (!doc) throw new Error('Sales document not found.');
    customerEmail = doc.customer.email ?? null;
    printableDoc = {
      docNumber: doc.docNumber,
      docType: doc.docType,
      docDate: doc.docDate.toISOString(),
      dueDate: doc.dueDate ? doc.dueDate.toISOString() : null,
      reference: doc.reference ?? doc.sourceDocument?.docNumber ?? null,
      currencyCode: doc.currencyCode,
      pricingMode: doc.pricingMode,
      subtotalForeign: toNum(doc.subtotalForeign),
      discountForeign: toNum(doc.discountForeign),
      taxForeign: toNum(doc.taxForeign),
      totalForeign: toNum(doc.totalForeign),
      amountPaidForeign: toNum(doc.amountPaidForeign),
      balanceForeign: toNum(doc.balanceForeign),
      salesCode: doc.salesCode ?? doc.salesperson?.salesCode ?? null,
      preparedBy: doc.salesperson?.name ?? null,
      notes: doc.notes,
      terms: doc.terms || activeTermsText,
      customerSnapshotJson: (doc.customerSnapshotJson as PrintableSalesDoc['customerSnapshotJson']) ?? null,
      customer: {
        code: doc.customer.code,
        name: doc.customer.name,
        phone: doc.customer.phone,
        email: doc.customer.email,
        vatNumber: doc.customer.vatNumber,
        taxNumber: doc.customer.taxNumber,
        billingAddress: doc.customer.billingAddress,
      },
      lines: doc.lines.map((l) => ({
        itemCode: l.itemCode,
        description: l.description,
        unit: l.unit || 'Each',
        qty: toNum(l.qty),
        unitPriceForeign: toNum(l.unitPriceForeign),
        discountPct: toNum(l.discountPct),
        taxRate: toNum(l.taxRate),
        lineSubtotalForeign: toNum(l.lineSubtotalForeign),
        lineTaxForeign: toNum(l.lineTaxForeign),
        lineTotalForeign: toNum(l.lineTotalForeign),
      })),
    };
  } else if (!printableDoc && params.posSaleId) {
    const pos = await prisma.posSale.findFirst({
      where: { id: params.posSaleId, companyId: params.companyId },
      include: {
        customer: true,
        cashier: { select: { name: true, salesCode: true } },
        lines: true,
        payments: true,
      },
    });
    if (!pos) throw new Error('POS receipt not found.');
    customerEmail = pos.customer?.email ?? null;
    printableDoc = {
      docNumber: pos.receiptNumber,
      docType: pos.saleType === 'REFUND' ? 'CREDIT_NOTE' : 'TAX_INVOICE',
      docDate: pos.saleDate.toISOString(),
      currencyCode: pos.currencyCode,
      pricingMode: 'INCLUSIVE',
      subtotalForeign: toNum(pos.subtotalForeign),
      discountForeign: toNum(pos.discountForeign),
      taxForeign: toNum(pos.taxForeign),
      totalForeign: toNum(pos.totalForeign),
      amountPaidForeign: toNum(pos.totalForeign),
      balanceForeign: 0,
      tenderedForeign: toNum(pos.tenderedForeign),
      changeForeign: toNum(pos.changeForeign),
      salesCode: pos.salesmanCode ?? pos.cashier?.salesCode ?? null,
      preparedBy: pos.salesmanName ?? pos.cashier?.name ?? null,
      notes: pos.notes,
      terms: pos.termsSnapshot || activeTermsText,
      payments: pos.payments.map((p) => ({
        paymentMethod: p.paymentMethod,
        amountForeign: toNum(p.amountForeign),
      })),
      customer: {
        code: pos.customer?.code ?? 'CASH',
        name: pos.customer?.name ?? 'Cash Walk-In Customer',
        phone: pos.customer?.phone ?? null,
        email: pos.customer?.email ?? null,
        vatNumber: pos.customer?.vatNumber ?? null,
        taxNumber: pos.customer?.taxNumber ?? null,
        billingAddress: pos.customer?.billingAddress ?? null,
      },
      lines: pos.lines.map((l) => {
        const lineTotal = toNum(l.lineTotalForeign);
        const rate = toNum(l.taxRate);
        const excl = rate > 0 ? Number((lineTotal / (1 + rate / 100)).toFixed(2)) : lineTotal;
        const tax = Number((lineTotal - excl).toFixed(2));
        return {
          itemCode: l.itemCode,
          description: l.description,
          unit: 'Each',
          qty: toNum(l.qty),
          unitPriceForeign: toNum(l.unitPriceForeign),
          discountPct: toNum(l.discountPct),
          taxRate: rate,
          lineSubtotalForeign: excl,
          lineTaxForeign: tax,
          lineTotalForeign: lineTotal,
        };
      }),
    };
  }

  if (!printableDoc) {
    throw new Error('Provide salesDocumentId, posSaleId, or docData to generate PDF.');
  }

  const pdfOut = await generateSalesDocumentPdf(printableDoc, printableCompany, {
    customFilename: params.customFilename,
    returnBuffer: true,
  });
  const buffer = Buffer.isBuffer(pdfOut)
    ? pdfOut
    : Buffer.from(String(pdfOut ?? ''));
  const base64DataUri = `data:application/pdf;base64,${buffer.toString('base64')}`;
  const rawName = (params.customFilename || printableDoc.docNumber || 'document').trim();
  const filename = rawName.toLowerCase().endsWith('.pdf') ? rawName : `${rawName}.pdf`;

  return {
    buffer,
    base64DataUri,
    filename,
    docNumber: printableDoc.docNumber,
    docType: printableDoc.docType,
    customerName: printableDoc.customer.name,
    customerEmail,
    totalFormatted: `${printableDoc.currencyCode} ${Number(printableDoc.totalForeign).toFixed(2)}`,
  };
}

/**
 * Generates an A4 PDF Customer Receipt from a persisted CustomerPayment record.
 */
export async function generateReceiptPdfBuffer(params: {
  companyId: string;
  paymentId: string;
}): Promise<{
  buffer: Buffer;
  base64DataUri: string;
  filename: string;
  docNumber: string;
  customerName: string;
  customerEmail: string | null;
  totalFormatted: string;
}> {
  const [company, payment] = await Promise.all([
    prisma.company.findUnique({ where: { id: params.companyId } }),
    prisma.customerPayment.findFirst({
      where: { id: params.paymentId, companyId: params.companyId },
      include: {
        customer: true,
        allocations: {
          include: {
            salesDocument: { select: { docNumber: true, docDate: true, totalForeign: true } },
          },
        },
      },
    }),
  ]);
  if (!company) throw new Error('Company not found.');
  if (!payment) throw new Error('Receipt not found.');

  const printableCompany = buildPrintableCompanyFromDb(company);
  const brandTitle = resolveDocumentBrandTitle(printableCompany);
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });

  pdf.setFillColor(220, 224, 230);
  pdf.rect(0, 0, 210, 32, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(18);
  pdf.setTextColor(15, 23, 42);
  pdf.text(brandTitle, 18, 16);
  pdf.setFontSize(9);
  pdf.setFont('helvetica', 'normal');
  pdf.text(
    [company.address1, company.city, company.phone, company.email].filter(Boolean).join('  |  '),
    18,
    24
  );

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(16);
  pdf.text('Official Receipt', 192, 16, { align: 'right' });
  pdf.setFontSize(10);
  pdf.setFont('helvetica', 'normal');
  pdf.text(`Receipt #: ${payment.receiptNumber}`, 192, 22, { align: 'right' });
  pdf.text(`Date: ${payment.paymentDate.toISOString().slice(0, 10)}`, 192, 27, { align: 'right' });

  pdf.setFontSize(10);
  pdf.setFont('helvetica', 'bold');
  pdf.text(`Received From: ${payment.customer.name}`, 18, 44);
  pdf.setFont('helvetica', 'normal');
  pdf.text(`Account: ${payment.customer.code}  |  Method: ${payment.paymentMethod}`, 18, 50);
  if (payment.reference) {
    pdf.text(`Reference: ${payment.reference}`, 18, 56);
  }

  autoTable(pdf, {
    startY: 64,
    head: [['Invoice Ref', 'Invoice Date', 'Allocated Amount']],
    body:
      payment.allocations.length > 0
        ? payment.allocations.map((a) => [
            a.salesDocument.docNumber,
            a.salesDocument.docDate.toISOString().slice(0, 10),
            `${payment.currencyCode} ${toNum(a.amountForeign).toFixed(2)}`,
          ])
        : [['Unallocated / On Account', payment.paymentDate.toISOString().slice(0, 10), `${payment.currencyCode} ${toNum(payment.amountForeign).toFixed(2)}`]],
    styles: { fontSize: 9 },
    headStyles: { fillColor: [30, 58, 138], textColor: 255 },
  });

  const afterY = (pdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 100;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.text(
    `Total Received: ${payment.currencyCode} ${toNum(payment.amountForeign).toFixed(2)}`,
    192,
    afterY + 14,
    { align: 'right' }
  );

  appendBrandFooter(pdf, company.website);
  const buffer = Buffer.from(pdf.output('arraybuffer'));
  return {
    buffer,
    base64DataUri: `data:application/pdf;base64,${buffer.toString('base64')}`,
    filename: `${payment.receiptNumber}.pdf`,
    docNumber: payment.receiptNumber,
    customerName: payment.customer.name,
    customerEmail: payment.customer.email ?? null,
    totalFormatted: `${payment.currencyCode} ${toNum(payment.amountForeign).toFixed(2)}`,
  };
}

/**
 * Generates an A4 PDF Customer Statement listing invoices, credit notes, and receipts with running balance.
 */
export async function generateCustomerStatementBuffer(params: {
  companyId: string;
  customerId: string;
  fromDate?: Date;
  toDate?: Date;
}): Promise<{
  buffer: Buffer;
  base64DataUri: string;
  filename: string;
  docNumber: string;
  customerName: string;
  customerEmail: string | null;
  closingBalance: number;
  totalFormatted: string;
}> {
  const [company, customer, docs, payments] = await Promise.all([
    prisma.company.findUnique({ where: { id: params.companyId } }),
    prisma.customer.findFirst({
      where: { id: params.customerId, companyId: params.companyId },
    }),
    prisma.salesDocument.findMany({
      where: {
        companyId: params.companyId,
        customerId: params.customerId,
        docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE', 'SALES_RETURN'] },
        status: { notIn: ['DRAFT', 'CANCELLED'] },
        ...(params.fromDate || params.toDate
          ? {
              docDate: {
                ...(params.fromDate ? { gte: params.fromDate } : {}),
                ...(params.toDate ? { lte: params.toDate } : {}),
              },
            }
          : {}),
      },
      orderBy: [{ docDate: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.customerPayment.findMany({
      where: {
        companyId: params.companyId,
        customerId: params.customerId,
        ...(params.fromDate || params.toDate
          ? {
              paymentDate: {
                ...(params.fromDate ? { gte: params.fromDate } : {}),
                ...(params.toDate ? { lte: params.toDate } : {}),
              },
            }
          : {}),
      },
      orderBy: { paymentDate: 'asc' },
    }),
  ]);

  if (!company) throw new Error('Company not found.');
  if (!customer) throw new Error('Customer not found.');

  const rows: Array<{
    date: string;
    ref: string;
    description: string;
    debit: number;
    credit: number;
  }> = [
    ...docs.map((d) => {
      const isCredit = d.docType === 'CREDIT_NOTE' || d.docType === 'SALES_RETURN';
      const amt = toNum(d.totalBase);
      return {
        date: d.docDate.toISOString().slice(0, 10),
        ref: d.docNumber,
        description: isCredit ? `Credit Note ${d.docNumber}` : `Tax Invoice ${d.docNumber}`,
        debit: isCredit ? 0 : amt,
        credit: isCredit ? amt : 0,
      };
    }),
    ...payments.map((p) => ({
      date: p.paymentDate.toISOString().slice(0, 10),
      ref: p.receiptNumber,
      description: `Receipt (${p.paymentMethod})`,
      debit: 0,
      credit: toNum(p.amountBase),
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  let running = 0;
  const tableRows = rows.map((r) => {
    running = Number((running + r.debit - r.credit).toFixed(2));
    return [
      r.date,
      r.ref,
      r.description,
      r.debit > 0 ? r.debit.toFixed(2) : '-',
      r.credit > 0 ? r.credit.toFixed(2) : '-',
      running.toFixed(2),
    ];
  });

  const printableCompany = buildPrintableCompanyFromDb(company);
  const brandTitle = resolveDocumentBrandTitle(printableCompany);
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });

  pdf.setFillColor(220, 224, 230);
  pdf.rect(0, 0, 210, 32, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(17);
  pdf.setTextColor(15, 23, 42);
  pdf.text(brandTitle, 18, 16);
  pdf.setFontSize(9);
  pdf.setFont('helvetica', 'normal');
  pdf.text(
    [company.address1, company.city, company.phone, company.email].filter(Boolean).join('  |  '),
    18,
    24
  );

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(15);
  pdf.text('Customer Statement', 192, 16, { align: 'right' });
  pdf.setFontSize(9);
  pdf.setFont('helvetica', 'normal');
  pdf.text(`Statement Date: ${new Date().toISOString().slice(0, 10)}`, 192, 23, { align: 'right' });

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.text(`Account: ${customer.code} — ${customer.name}`, 18, 42);
  pdf.setFont('helvetica', 'normal');
  if (customer.billingAddress) pdf.text(customer.billingAddress, 18, 48);

  autoTable(pdf, {
    startY: 56,
    head: [['Date', 'Reference', 'Description', 'Debit', 'Credit', 'Balance']],
    body: tableRows.length > 0 ? tableRows : [['-', '-', 'No transactions in period', '0.00', '0.00', '0.00']],
    styles: { fontSize: 8.5 },
    headStyles: { fillColor: [30, 58, 138], textColor: 255 },
  });

  const finalY = (pdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 110;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11.5);
  pdf.text(
    `Closing Balance (${company.baseCurrencyCode}): ${running.toFixed(2)}`,
    192,
    finalY + 12,
    { align: 'right' }
  );

  appendBrandFooter(pdf, company.website);
  const buffer = Buffer.from(pdf.output('arraybuffer'));
  const stmtRef = `STMT-${customer.code}-${new Date().toISOString().slice(0, 10)}`;
  return {
    buffer,
    base64DataUri: `data:application/pdf;base64,${buffer.toString('base64')}`,
    filename: `${stmtRef}.pdf`,
    docNumber: stmtRef,
    customerName: customer.name,
    customerEmail: customer.email ?? null,
    closingBalance: running,
    totalFormatted: `${company.baseCurrencyCode} ${running.toFixed(2)}`,
  };
}

/**
 * Formats an 80mm or 58mm thermal POS receipt (plain text / ESC-POS layout) with
 * dynamic company branding, payment summary, active/snapshotted Terms & Conditions,
 * and mandatory 263 Smart Books footer.
 */
export function formatThermalPosReceipt(
  doc: PrintableSalesDoc,
  company: PrintableCompany,
  paperWidth: '80mm' | '58mm' = '80mm'
): string {
  const title = resolveDocumentBrandTitle(company);
  const cols = paperWidth === '58mm' ? 32 : 44;
  const descWidth = paperWidth === '58mm' ? 14 : 22;
  const lineSep = '-'.repeat(cols);
  const paymentSummary =
    doc.payments && doc.payments.length > 0
      ? doc.payments.map((p) => `${p.paymentMethod}: ${doc.currencyCode} ${p.amountForeign.toFixed(2)}`)
      : doc.amountPaidForeign > 0
        ? [`PAID    : ${doc.currencyCode} ${doc.amountPaidForeign.toFixed(2)}`]
        : [];
  const termsRaw = doc.terms || company.termsText || company.invoiceTemplateJson?.footerNote || '';
  const termsLines = termsRaw
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter(Boolean);

  const lines: string[] = [
    title.toUpperCase(),
    ...(company.address1 ? [[company.address1, company.city].filter(Boolean).join(', ')] : []),
    ...(company.phone ? [`Tel: ${company.phone}`] : []),
    ...(company.email ? [`Email: ${company.email}`] : []),
    ...(company.vatNumber ? [`VAT: ${company.vatNumber}`] : []),
    ...(company.taxNumber ? [`TIN: ${company.taxNumber}`] : []),
    lineSep,
    `${doc.docType.replace(/_/g, ' ')}: ${doc.docNumber}`,
    `Date: ${new Date(doc.docDate).toLocaleString()}`,
    `Customer: ${doc.customer.name}`,
    ...(doc.preparedBy || doc.salesCode
      ? [`Cashier / Rep: ${[doc.preparedBy, doc.salesCode].filter(Boolean).join(' / ')}`]
      : []),
    lineSep,
    ...doc.lines.map(
      (l) =>
        `${l.description.slice(0, descWidth).padEnd(descWidth)} ${String(l.qty).padStart(3)} x ${l.unitPriceForeign.toFixed(2)} = ${l.lineTotalForeign.toFixed(2)}`
    ),
    lineSep,
    `SUBTOTAL: ${doc.currencyCode} ${doc.subtotalForeign.toFixed(2)}`,
    ...(Number(doc.discountForeign ?? 0) > 0
      ? [`DISCOUNT: ${doc.currencyCode} ${Number(doc.discountForeign).toFixed(2)}`]
      : []),
    ...(doc.taxForeign > 0 ? [`VAT TAX : ${doc.currencyCode} ${doc.taxForeign.toFixed(2)}`] : []),
    `TOTAL   : ${doc.currencyCode} ${doc.totalForeign.toFixed(2)}`,
    ...(paymentSummary.length > 0 ? [lineSep, ...paymentSummary] : []),
    ...(Number(doc.tenderedForeign ?? 0) > 0
      ? [`TENDERED: ${doc.currencyCode} ${Number(doc.tenderedForeign).toFixed(2)}`]
      : []),
    ...(Number(doc.changeForeign ?? 0) > 0
      ? [`CHANGE  : ${doc.currencyCode} ${Number(doc.changeForeign).toFixed(2)}`]
      : []),
    ...(termsLines.length > 0 ? [lineSep, 'TERMS & CONDITIONS:', ...termsLines] : []),
    lineSep,
    'Powered by 263 Smart Books',
    '263smartbooks.co.zw | 0717761048',
  ];
  return lines.join('\n');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates clean, printer-ready thermal HTML (for 58mm or 80mm browser print / preview).
 */
export function formatThermalReceiptHtml(
  doc: PrintableSalesDoc,
  company: PrintableCompany,
  paperWidth: '80mm' | '58mm' = '80mm'
): string {
  const brandTitle = resolveDocumentBrandTitle(company);
  const logoSrc = company.logoUrl || '/smartbooks-logo.png';
  const showLogo = company.invoiceTemplateJson?.showLogoOnReceipt !== false;
  const widthCss = paperWidth === '58mm' ? '58mm' : '80mm';
  const fontSizePx = paperWidth === '58mm' ? '10px' : '11px';
  const termsRaw = doc.terms || company.termsText || company.invoiceTemplateJson?.footerNote || '';
  const termsLines = termsRaw
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter(Boolean);

  const itemsRows = doc.lines
    .map(
      (l) => `
      <tr>
        <td style="padding:2px 0;vertical-align:top;">
          <div>${escapeHtml(l.description)}</div>
          <div style="font-size:9px;color:#475569;">${l.qty} x ${doc.currencyCode} ${l.unitPriceForeign.toFixed(2)}</div>
        </td>
        <td style="padding:2px 0;text-align:right;vertical-align:top;white-space:nowrap;">${doc.currencyCode} ${l.lineTotalForeign.toFixed(2)}</td>
      </tr>`
    )
    .join('');

  const paymentsHtml =
    doc.payments && doc.payments.length > 0
      ? doc.payments
          .map(
            (p) =>
              `<div style="display:flex;justify-content:space-between;"><span>${escapeHtml(p.paymentMethod)}</span><span>${doc.currencyCode} ${p.amountForeign.toFixed(2)}</span></div>`
          )
          .join('')
      : '';

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(doc.docNumber)}</title>
<style>
  @page { size: ${widthCss} auto; margin: 2mm; }
  body { font-family: 'Courier New', Courier, monospace; font-size: ${fontSizePx}; width: ${widthCss}; margin: 0 auto; color: #0f172a; padding: 6px; }
  .center { text-align: center; }
  .sep { border-top: 1px dashed #334155; margin: 6px 0; }
  table { width: 100%; border-collapse: collapse; font-size: ${fontSizePx}; }
  @media print { body { width: ${widthCss}; padding: 0; } }
</style>
</head>
<body>
  <div class="center">
    ${showLogo ? `<img src="${escapeHtml(logoSrc)}" alt="Logo" style="max-height:38px;max-width:110px;object-fit:contain;margin-bottom:4px;" />` : ''}
    <div style="font-weight:bold;font-size:13px;">${escapeHtml(brandTitle.toUpperCase())}</div>
    ${company.address1 ? `<div>${escapeHtml([company.address1, company.city].filter(Boolean).join(', '))}</div>` : ''}
    ${company.phone ? `<div>Tel: ${escapeHtml(company.phone)}</div>` : ''}
    ${company.email ? `<div>${escapeHtml(company.email)}</div>` : ''}
    ${company.vatNumber || company.taxNumber ? `<div>${[company.vatNumber ? `VAT: ${company.vatNumber}` : '', company.taxNumber ? `TIN: ${company.taxNumber}` : ''].filter(Boolean).map(escapeHtml).join(' | ')}</div>` : ''}
  </div>
  <div class="sep"></div>
  <div><strong>${escapeHtml(doc.docType.replace(/_/g, ' '))}:</strong> ${escapeHtml(doc.docNumber)}</div>
  <div>Date: ${escapeHtml(new Date(doc.docDate).toLocaleString())}</div>
  <div>Customer: ${escapeHtml(doc.customer.name)}</div>
  ${doc.preparedBy || doc.salesCode ? `<div>Cashier/Rep: ${escapeHtml([doc.preparedBy, doc.salesCode].filter(Boolean).join(' / '))}</div>` : ''}
  <div class="sep"></div>
  <table>
    <thead>
      <tr style="border-bottom:1px solid #cbd5e1;">
        <th style="text-align:left;">Item</th>
        <th style="text-align:right;">Total</th>
      </tr>
    </thead>
    <tbody>${itemsRows}</tbody>
  </table>
  <div class="sep"></div>
  <div style="display:flex;justify-content:space-between;"><span>Subtotal</span><span>${doc.currencyCode} ${doc.subtotalForeign.toFixed(2)}</span></div>
  ${Number(doc.discountForeign ?? 0) > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Discount</span><span>${doc.currencyCode} ${Number(doc.discountForeign).toFixed(2)}</span></div>` : ''}
  ${doc.taxForeign > 0 ? `<div style="display:flex;justify-content:space-between;"><span>VAT Tax</span><span>${doc.currencyCode} ${doc.taxForeign.toFixed(2)}</span></div>` : ''}
  <div style="display:flex;justify-content:space-between;font-weight:bold;font-size:12px;margin-top:2px;"><span>TOTAL</span><span>${doc.currencyCode} ${doc.totalForeign.toFixed(2)}</span></div>
  ${paymentsHtml ? `<div class="sep"></div>${paymentsHtml}` : ''}
  ${Number(doc.tenderedForeign ?? 0) > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Tendered</span><span>${doc.currencyCode} ${Number(doc.tenderedForeign).toFixed(2)}</span></div>` : ''}
  ${Number(doc.changeForeign ?? 0) > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Change</span><span>${doc.currencyCode} ${Number(doc.changeForeign).toFixed(2)}</span></div>` : ''}
  ${termsLines.length > 0 ? `<div class="sep"></div><div style="font-weight:bold;font-size:9.5px;">Terms &amp; Conditions</div>${termsLines.map((t) => `<div style="font-size:9px;margin-top:2px;">${escapeHtml(t)}</div>`).join('')}` : ''}
  <div class="sep"></div>
  <div class="center" style="font-size:9.5px;">
    <div style="font-weight:bold;color:#1e40af;">Powered by 263 Smart Books</div>
    <div>263smartbooks.co.zw | 0717761048</div>
  </div>
</body>
</html>`;
}

/**
 * Persists an immutable generation/print/PDF/email event for audit & reprint history
 * without ever modifying financial balances, stock ledger, or creating duplicate sales.
 */
export async function recordDocumentGenerationLog(params: {
  companyId: string;
  docNumber: string;
  docType: string;
  format: 'THERMAL_80MM' | 'THERMAL_58MM' | 'A4_PRINT' | 'A4_PDF' | 'PREVIEW' | 'EMAIL_PDF' | 'EMAIL_THERMAL';
  transactionId?: string | null;
  posSaleId?: string | null;
  salesDocumentId?: string | null;
  customerId?: string | null;
  generatedByUserId?: string | null;
  generatedByName?: string | null;
  isReprint?: boolean;
}) {
  const priorCount = await prisma.documentGenerationLog.count({
    where: {
      companyId: params.companyId,
      docNumber: params.docNumber,
    },
  });
  return prisma.documentGenerationLog.create({
    data: {
      companyId: params.companyId,
      transactionType: params.posSaleId ? 'POS_SALE' : 'SALES_DOCUMENT',
      docNumber: params.docNumber,
      docType: params.docType,
      format: params.format,
      transactionId: params.transactionId ?? params.posSaleId ?? params.salesDocumentId ?? params.docNumber,
      posSaleId: params.posSaleId ?? null,
      salesDocumentId: params.salesDocumentId ?? null,
      customerId: params.customerId ?? null,
      generatedByUserId: params.generatedByUserId ?? null,
      generatedByName: params.generatedByName ?? null,
      isReprint: params.isReprint ?? priorCount > 0,
    },
  });
}

export const DocumentGeneratorService = {
  buildPrintableCompanyFromDb,
  generateA4DocumentBuffer,
  generateReceiptPdfBuffer,
  generateCustomerStatementBuffer,
  formatThermalPosReceipt,
  formatThermalReceiptHtml,
  recordDocumentGenerationLog,
};
