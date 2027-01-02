import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatMoney } from './money';

export interface ExportColumn {
  key: string;
  label: string;
  align?: 'left' | 'right';
}

export function exportToCsv(
  filename: string,
  columns: ExportColumn[],
  rows: Record<string, string | number>[]
) {
  const escape = (val: string | number | undefined) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const header = columns.map((c) => escape(c.label)).join(',');
  const lines = rows.map((r) => columns.map((c) => escape(r[c.key])).join(','));
  const csv = [header, ...lines].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportToExcel(
  filename: string,
  sheetName: string,
  columns: ExportColumn[],
  rows: Record<string, string | number>[]
) {
  const data = rows.map((r) => {
    const obj: Record<string, string | number> = {};
    for (const c of columns) {
      obj[c.label] = r[c.key] ?? '';
    }
    return obj;
  });
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

export function exportTableToPdf(
  title: string,
  subtitle: string,
  columns: ExportColumn[],
  rows: Record<string, string | number>[],
  companyName: string
) {
  const pdf = new jsPDF({ orientation: columns.length > 6 ? 'landscape' : 'portrait' });
  pdf.setFontSize(14);
  pdf.setTextColor(15, 23, 42);
  pdf.text(companyName, 14, 15);
  pdf.setFontSize(11);
  pdf.text(title, 14, 22);
  pdf.setFontSize(9);
  pdf.setTextColor(100, 116, 139);
  pdf.text(subtitle, 14, 28);

  autoTable(pdf, {
    startY: 33,
    head: [columns.map((c) => c.label)],
    body: rows.map((r) => columns.map((c) => String(r[c.key] ?? ''))),
    styles: { fontSize: 8, cellPadding: 2.5 },
    headStyles: { fillColor: [236, 0, 140], textColor: 255 },
    columnStyles: Object.fromEntries(
      columns.map((c, idx) => [idx, { halign: c.align === 'right' ? 'right' : 'left' }])
    ),
  });

  pdf.save(`${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`);
}

export interface PrintableSalesDoc {
  docNumber: string;
  docType: string;
  docDate: string;
  dueDate?: string | null;
  currencyCode: string;
  pricingMode: string;
  subtotalForeign: number;
  discountForeign?: number;
  taxForeign: number;
  totalForeign: number;
  amountPaidForeign: number;
  balanceForeign: number;
  tenderedForeign?: number;
  changeForeign?: number;
  notes?: string | null;
  terms?: string | null;
  reference?: string | null;
  reason?: string | null;
  salesCode?: string | null;
  preparedBy?: string | null;
  expiryDate?: string | null;
  payments?: {
    paymentMethod: string;
    amountForeign: number;
  }[];
  customerSnapshotJson?: {
    accountCode?: string | null;
    name?: string | null;
    address?: string | null;
    phone?: string | null;
    vatNumber?: string | null;
    taxNumber?: string | null;
    pageNumber?: string | null;
    salesRep?: string | null;
    validThrough?: string | null;
    reason?: string | null;
  } | null;
  customer: {
    name: string;
    code: string;
    billingAddress?: string | null;
    taxNumber?: string | null;
    vatNumber?: string | null;
    phone?: string | null;
    email?: string | null;
  };
  lines: {
    itemCode: string;
    description: string;
    unit: string;
    qty: number;
    unitPriceForeign: number;
    discountPct: number;
    taxRate: number;
    lineSubtotalForeign: number;
    lineTaxForeign: number;
    lineTotalForeign: number;
  }[];
}

export interface PrintableCompany {
  name: string;
  tradingName?: string | null;
  address1?: string | null;
  city?: string | null;
  country?: string;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  logoUrl?: string | null;
  taxNumber?: string | null;
  vatNumber?: string | null;
  termsText?: string | null;
  invoiceTemplateJson?: {
    accentColor?: string;
    secondaryColor?: string;
    headerStyle?: string;
    documentBrandTitle?: string;
    footerNote?: string;
    bankDetailsText?: string;
    showBankDetails?: boolean;
    posPaperSize?: '80mm' | '58mm' | 'A4';
    a4PaperSize?: 'A4' | 'A4_LANDSCAPE' | 'LETTER';
    printMarginMm?: number;
    showLogoOnReceipt?: boolean;
    showTaxBreakdown?: boolean;
    a4PrinterName?: string;
    printCopies?: number;
  } | null;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [30, 64, 175];
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some(Number.isNaN)) return [30, 64, 175];
  return [r, g, b];
}

async function loadImageDataUrl(src: string): Promise<string | null> {
  if (!src) return null;
  if (src.startsWith('data:image/')) return src;
  if (typeof window === 'undefined') {
    if (src.startsWith('/')) {
      try {
        const fs = await import('node:fs/promises');
        const path = await import('node:path');
        const safeRel = src.replace(/^\/+/, '').replace(/\.\./g, '');
        const absPath = path.join(process.cwd(), 'public', safeRel);
        const bytes = await fs.readFile(absPath);
        const ext = path.extname(absPath).toLowerCase();
        const mime =
          ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : ext === '.webp'
              ? 'image/webp'
              : 'image/png';
        return `data:${mime};base64,${bytes.toString('base64')}`;
      } catch {
        return null;
      }
    }
    return null;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 120;
        canvas.height = img.naturalHeight || 120;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function resolveDocumentBrandTitle(company: PrintableCompany): string {
  const tpl = company.invoiceTemplateJson;
  if (tpl?.documentBrandTitle?.trim()) return tpl.documentBrandTitle.trim();
  const raw = (company.tradingName || company.name || '').trim();
  const lower = raw.toLowerCase();
  if (
    lower === '263 smartbooks' ||
    lower === '263smartbooks' ||
    lower === '263 smart books' ||
    lower === 'print circuit'
  ) {
    return 'Print Circuit';
  }
  return raw || 'Print Circuit';
}

export async function generateSalesDocumentPdf(
  doc: PrintableSalesDoc,
  company: PrintableCompany,
  options?: { customFilename?: string; returnDataUri?: boolean; returnBuffer?: boolean }
): Promise<string | Buffer | void> {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const tpl = company.invoiceTemplateJson ?? {};
  const accentRgb = hexToRgb(tpl.accentColor || '#1E40AF');
  const secondaryRgb = hexToRgb(tpl.secondaryColor || '#DBEAFE');
  const brandTitle = resolveDocumentBrandTitle(company);
  const titleMap: Record<string, string> = {
    TAX_INVOICE: 'Tax Invoice',
    QUOTATION: 'Quotation',
    PROFORMA: 'Proforma Invoice',
    SALES_ORDER: 'Sales Order',
    CREDIT_NOTE: 'Credit Note',
    SALES_RETURN: 'Sales Return',
    DELIVERY_NOTE: 'Delivery Note',
  };
  const docLabel = titleMap[doc.docType] ?? doc.docType;

  // Top blue-tinted letterhead header band
  pdf.setFillColor(239, 246, 255);
  pdf.rect(0, 0, 210, 35, 'F');
  pdf.setDrawColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  pdf.setLineWidth(0.9);
  pdf.line(0, 35, 210, 35);

  const logoSrc = company.logoUrl || '/smartbooks-logo.png';
  const logoDataUrl = await loadImageDataUrl(logoSrc);
  if (logoDataUrl) {
    try {
      const imgFormat = logoDataUrl.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG';
      pdf.addImage(logoDataUrl, imgFormat, 18, 7, 19, 19);
    } catch {
      // ignore unsupported image encoding
    }
  }

  pdf.setTextColor(15, 23, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(19);
  pdf.text(`${brandTitle} ${docLabel}`, 114, 14, { align: 'center' });

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  const addressLine = [company.address1, company.city, company.country].filter(Boolean).join(', ');
  if (addressLine) pdf.text(addressLine, 114, 21, { align: 'center' });
  const contactParts = [company.email, company.phone].filter(Boolean).join(' | ');
  if (contactParts) pdf.text(contactParts, 114, 26, { align: 'center' });
  const regTaxLine = [
    company.taxNumber ? `TIN: ${company.taxNumber}` : '',
    company.vatNumber ? `VAT: ${company.vatNumber}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
  if (regTaxLine) pdf.text(regTaxLine, 114, 31, { align: 'center' });

  // Metadata 2-column block
  const snap = doc.customerSnapshotJson ?? {};
  const clientName = snap.name || doc.customer.name;
  const clientAddress = snap.address || doc.customer.billingAddress || '';
  const clientPhone = snap.phone || doc.customer.phone || '';
  const clientVat = snap.vatNumber || doc.customer.vatNumber || '';
  const clientTin = snap.taxNumber || doc.customer.taxNumber || '';

  pdf.setFontSize(9.5);
  pdf.setFont('helvetica', 'bold');
  pdf.text('Client Name:', 20, 46);
  pdf.text('Address / Phone:', 20, 52);
  pdf.text('Client VAT / TIN:', 20, 58);
  pdf.text(`${docLabel} Number:`, 115, 46);
  pdf.text('Date Prepared:', 115, 52);
  pdf.text('Prepared / Rep:', 115, 58);

  pdf.setFont('helvetica', 'normal');
  pdf.text(`${clientName}${snap.accountCode ? ` (${snap.accountCode})` : ''}`, 48, 46);
  pdf.text([clientAddress, clientPhone].filter(Boolean).join(' | ') || doc.customer.email || '-', 48, 52);
  pdf.text([clientVat ? `VAT: ${clientVat}` : '', clientTin ? `TIN: ${clientTin}` : ''].filter(Boolean).join(' | ') || '-', 48, 58);
  pdf.text(doc.docNumber, 148, 46);
  pdf.text(
    new Date(doc.docDate).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }),
    144,
    52
  );
  pdf.text(snap.salesRep || doc.salesCode || brandTitle, 144, 58);

  // Discount calculation
  const grossBeforeDisc = doc.lines.reduce((sum, l) => {
    const f = 1 - (l.discountPct || 0) / 100;
    return sum + (f > 0 ? l.lineSubtotalForeign / f : l.lineSubtotalForeign);
  }, 0);
  const computedDisc = Math.max(0, Number((grossBeforeDisc - doc.subtotalForeign).toFixed(2)));
  const discountAmt = Math.max(computedDisc, Number(doc.discountForeign ?? 0));

  const bodyRows: unknown[][] = doc.lines.map((l) => [
    l.description,
    String(l.qty),
    formatMoney(l.unitPriceForeign, doc.currencyCode),
    l.unit || 'Each',
    formatMoney(l.lineSubtotalForeign, doc.currencyCode),
  ]);
  while (bodyRows.length < 3) {
    bodyRows.push([' ', ' ', ' ', ' ', ' ']);
  }

  bodyRows.push([
    { content: 'Sub Total', colSpan: 4, styles: { fillColor: secondaryRgb, fontStyle: 'bold', textColor: [0, 0, 0] } },
    { content: formatMoney(doc.subtotalForeign, doc.currencyCode), styles: { fillColor: secondaryRgb, fontStyle: 'bold', halign: 'center', textColor: [0, 0, 0] } },
  ]);
  bodyRows.push([
    { content: 'Sales Tax', colSpan: 4, styles: { fontStyle: 'bold', textColor: [0, 0, 0] } },
    { content: doc.taxForeign > 0 ? formatMoney(doc.taxForeign, doc.currencyCode) : '', styles: { halign: 'center' } },
  ]);
  bodyRows.push([
    { content: 'Discount', colSpan: 4, styles: { fontStyle: 'bold', textColor: [0, 0, 0] } },
    { content: discountAmt > 0 ? formatMoney(discountAmt, doc.currencyCode) : '', styles: { halign: 'center' } },
  ]);
  bodyRows.push([
    { content: 'Grand Total', colSpan: 4, styles: { fillColor: accentRgb, fontStyle: 'bold', textColor: [255, 255, 255] } },
    { content: formatMoney(doc.totalForeign, doc.currencyCode), styles: { fillColor: accentRgb, fontStyle: 'bold', halign: 'center', textColor: [255, 255, 255] } },
  ]);

  autoTable(pdf, {
    startY: 70,
    margin: { top: 20, bottom: 28, left: 20, right: 20 },
    rowPageBreak: 'avoid',
    head: [
      [
        {
          content: 'Pricing',
          colSpan: 5,
          styles: {
            fillColor: accentRgb,
            textColor: [255, 255, 255],
            halign: 'center',
            fontSize: 12,
            fontStyle: 'bold',
          },
        },
      ],
      [
        { content: 'Name', styles: { fillColor: secondaryRgb, textColor: [0, 0, 0], halign: 'center' } },
        { content: 'Quantity', styles: { fillColor: secondaryRgb, textColor: [0, 0, 0], halign: 'center' } },
        { content: 'Price', styles: { fillColor: secondaryRgb, textColor: [0, 0, 0], halign: 'center' } },
        { content: 'Unit', styles: { fillColor: secondaryRgb, textColor: [0, 0, 0], halign: 'center' } },
        { content: 'Total', styles: { fillColor: secondaryRgb, textColor: [0, 0, 0], halign: 'center' } },
      ],
    ],
    body: bodyRows as never,
    theme: 'grid',
    styles: {
      fontSize: 9,
      cellPadding: 2.8,
      lineColor: [0, 0, 0],
      lineWidth: 0.25,
      textColor: [15, 23, 42],
    },
    columnStyles: {
      0: { cellWidth: 78 },
      1: { cellWidth: 20, halign: 'center' },
      2: { cellWidth: 26, halign: 'center' },
      3: { cellWidth: 18, halign: 'center' },
      4: { cellWidth: 28, halign: 'center' },
    },
  });

  let y = ((pdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 150) + 10;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > 266) {
      pdf.addPage();
      y = 22;
    }
  };

  // Payment Information section (when payments recorded)
  const hasPayments =
    (doc.payments && doc.payments.length > 0) || doc.amountPaidForeign > 0;
  if (hasPayments) {
    ensureSpace(22);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10.5);
    pdf.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
    pdf.text('Payment Information', 20, y);
    y += 5;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.setTextColor(30, 41, 59);
    if (doc.payments && doc.payments.length > 0) {
      const payDesc = doc.payments
        .map((p) => `${p.paymentMethod.replace(/_/g, ' ')}: ${formatMoney(p.amountForeign, doc.currencyCode)}`)
        .join('  |  ');
      const wrappedPay = pdf.splitTextToSize(`Methods: ${payDesc}`, 170) as string[];
      pdf.text(wrappedPay, 20, y);
      y += wrappedPay.length * 4.8;
    }
    pdf.text(
      `Paid: ${formatMoney(doc.amountPaidForeign, doc.currencyCode)}   |   Balance Due: ${formatMoney(doc.balanceForeign, doc.currencyCode)}`,
      20,
      y
    );
    y += 8;
  }

  // Terms & Conditions (263 Smart Books Blue Corporate Theme)
  const termsSource =
    doc.terms ||
    company.termsText ||
    tpl.footerNote ||
    '';
  const bullets = termsSource
    .split(/\r?\n/)
    .map((l) => l.replace(/^[•\-*]\s*/, '').trim())
    .filter(Boolean);

  if (bullets.length > 0) {
    ensureSpace(24);
    pdf.setFillColor(secondaryRgb[0], secondaryRgb[1], secondaryRgb[2]);
    pdf.rect(20, y - 4, 170, 7.5, 'F');
    pdf.setDrawColor(accentRgb[0], accentRgb[1], accentRgb[2]);
    pdf.setLineWidth(0.5);
    pdf.line(20, y + 3.5, 190, y + 3.5);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
    pdf.text('Terms & Conditions', 105, y + 1, { align: 'center' });
    y += 10;

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.setTextColor(15, 23, 42);
    for (let idx = 0; idx < bullets.length; idx++) {
      const rawLine = bullets[idx];
      const formattedLine = /^\d+\.\s/.test(rawLine) ? rawLine : `${idx + 1}. ${rawLine}`;
      const wrapped = pdf.splitTextToSize(formattedLine, 166) as string[];
      ensureSpace(wrapped.length * 5 + 3);
      pdf.text(wrapped, 22, y);
      y += wrapped.length * 5 + 2;
    }
  }

  if (tpl.showBankDetails && tpl.bankDetailsText) {
    const bankLines = pdf.splitTextToSize(`Banking Details: ${tpl.bankDetailsText}`, 166) as string[];
    ensureSpace(bankLines.length * 5 + 8);
    y += 2;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(30, 41, 59);
    pdf.text(bankLines, 22, y);
  }

  // Mandatory 263 Smart Books branding footer rendered consistently across ALL pages
  const totalPages = pdf.getNumberOfPages();
  const websiteSuffix =
    company.website && !/263smartbooks\.co\.zw/i.test(company.website)
      ? `  |  ${company.website}`
      : '';
  for (let p = 1; p <= totalPages; p++) {
    pdf.setPage(p);
    pdf.setDrawColor(203, 213, 225);
    pdf.setLineWidth(0.3);
    pdf.line(20, 275, 190, 275);
    pdf.setFontSize(8.5);
    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(30, 64, 175);
    pdf.text('Powered by 263 Smart Books', 105, 281, { align: 'center' });
    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(30, 41, 59);
    pdf.text(
      `263smartbooks.co.zw | 0717761048${websiteSuffix}${totalPages > 1 ? `  |  Page ${p} of ${totalPages}` : ''}`,
      105,
      286,
      { align: 'center' }
    );
  }

  if (options?.returnBuffer) {
    return Buffer.from(pdf.output('arraybuffer'));
  }
  if (options?.returnDataUri) {
    return pdf.output('datauristring');
  }
  const rawName = (options?.customFilename || doc.docNumber || 'document').trim();
  const safeFile = rawName.toLowerCase().endsWith('.pdf') ? rawName : `${rawName}.pdf`;
  pdf.save(safeFile);
}

export function generatePayslipPdf(
  slip: {
    basicSalary: number;
    allowances: number;
    bonus: number;
    overtime: number;
    commission: number;
    grossPay: number;
    taxableIncome: number;
    paye: number;
    aidsLevy: number;
    nssaEmployee: number;
    nssaEmployer: number;
    loanDeduction: number;
    otherDeduction: number;
    totalDeductions: number;
    netPay: number;
    employee: {
      employeeNumber: string;
      firstName: string;
      lastName: string;
      department: string;
      jobTitle: string;
      nssaNumber?: string | null;
      tin?: string | null;
    };
  },
  run: { runNumber: string; periodStart: string; periodEnd: string; payDate: string },
  company: PrintableCompany
) {
  const pdf = new jsPDF();
  const accentRgb = hexToRgb(company.invoiceTemplateJson?.accentColor || '#EC008C');
  pdf.setFillColor(15, 23, 42);
  pdf.rect(0, 0, 210, 26, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFontSize(14);
  pdf.text(company.name, 14, 12);
  pdf.setFontSize(9);
  pdf.text(`EMPLOYEE PAYSLIP — ${run.runNumber}`, 14, 20);

  pdf.setTextColor(15, 23, 42);
  pdf.setFontSize(10);
  pdf.text(
    `${slip.employee.firstName} ${slip.employee.lastName} (${slip.employee.employeeNumber})`,
    14,
    38
  );
  pdf.setFontSize(8.5);
  pdf.setTextColor(71, 85, 105);
  pdf.text(`Department: ${slip.employee.department} | Role: ${slip.employee.jobTitle}`, 14, 44);
  pdf.text(
    `Period: ${new Date(run.periodStart).toLocaleDateString()} - ${new Date(run.periodEnd).toLocaleDateString()} | Pay Date: ${new Date(run.payDate).toLocaleDateString()}`,
    14,
    50
  );

  autoTable(pdf, {
    startY: 58,
    head: [['Earnings', 'Amount', 'Deductions', 'Amount']],
    body: [
      ['Basic Salary', formatMoney(slip.basicSalary), 'PAYE (ZIMRA)', formatMoney(slip.paye)],
      ['Allowances', formatMoney(slip.allowances), 'AIDS Levy (3%)', formatMoney(slip.aidsLevy)],
      ['Bonus / Overtime', formatMoney(slip.bonus + slip.overtime), 'NSSA Employee (4.5%)', formatMoney(slip.nssaEmployee)],
      ['Commission', formatMoney(slip.commission), 'Loans / Other', formatMoney(slip.loanDeduction + slip.otherDeduction)],
      ['GROSS PAY', formatMoney(slip.grossPay), 'TOTAL DEDUCTIONS', formatMoney(slip.totalDeductions)],
    ],
    headStyles: { fillColor: accentRgb, textColor: 255 },
    columnStyles: { 1: { halign: 'right' }, 3: { halign: 'right' } },
  });

  const finalY = (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
  pdf.setFontSize(12);
  pdf.setTextColor(5, 150, 105);
  pdf.text(`NET PAY: ${formatMoney(slip.netPay)}`, 14, finalY);
  pdf.setFontSize(8.5);
  pdf.setTextColor(100, 116, 139);
  pdf.text(`Employer NSSA Contribution: ${formatMoney(slip.nssaEmployer)} | Taxable Income: ${formatMoney(slip.taxableIncome)}`, 14, finalY + 7);

  pdf.save(`payslip-${slip.employee.employeeNumber}-${run.runNumber}.pdf`);
}
