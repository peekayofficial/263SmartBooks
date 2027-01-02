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
  taxForeign: number;
  totalForeign: number;
  amountPaidForeign: number;
  balanceForeign: number;
  notes?: string | null;
  terms?: string | null;
  reference?: string | null;
  reason?: string | null;
  salesCode?: string | null;
  expiryDate?: string | null;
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
  invoiceTemplateJson?: {
    accentColor?: string;
    secondaryColor?: string;
    headerStyle?: string;
    documentBrandTitle?: string;
    footerNote?: string;
    bankDetailsText?: string;
    showBankDetails?: boolean;
    a4PaperSize?: 'A4' | 'A4_LANDSCAPE' | 'LETTER';
    printMarginMm?: number;
    showTaxBreakdown?: boolean;
    a4PrinterName?: string;
    printCopies?: number;
  } | null;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [236, 0, 140];
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some(Number.isNaN)) return [236, 0, 140];
  return [r, g, b];
}

async function loadImageDataUrl(src: string): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  if (src.startsWith('data:image/')) return src;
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
  const accentRgb = hexToRgb(tpl.accentColor || '#EC008C');
  const secondaryRgb = hexToRgb(tpl.secondaryColor || '#D8E4F0');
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

  // Grey top gradient-style header band
  pdf.setFillColor(220, 224, 230);
  pdf.rect(0, 0, 210, 34, 'F');
  pdf.setDrawColor(30, 41, 59);
  pdf.setLineWidth(0.6);
  pdf.line(0, 34, 210, 34);

  const logoSrc = company.logoUrl || '/printcircuit-logo.png';
  const logoDataUrl = await loadImageDataUrl(logoSrc);
  if (logoDataUrl) {
    try {
      pdf.addImage(logoDataUrl, 'PNG', 18, 7, 18, 18);
    } catch {
      // ignore unsupported image encoding
    }
  }

  pdf.setTextColor(0, 0, 0);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(20);
  pdf.text(`${brandTitle} ${docLabel}`, 112, 16, { align: 'center' });

  pdf.setFontSize(9.5);
  const addressLine = [company.address1, company.city].filter(Boolean).join(', ');
  if (addressLine) pdf.text(addressLine, 112, 23, { align: 'center' });
  const contactParts = [company.email, company.phone].filter(Boolean).join(' | ');
  if (contactParts) pdf.text(contactParts, 112, 28, { align: 'center' });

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
  const discountAmt = Math.max(0, Number((grossBeforeDisc - doc.subtotalForeign).toFixed(2)));

  const bodyRows: unknown[][] = doc.lines.map((l) => [
    l.description,
    String(l.qty),
    formatMoney(l.unitPriceForeign, doc.currencyCode),
    l.unit,
    formatMoney(l.lineSubtotalForeign, doc.currencyCode),
  ]);
  while (bodyRows.length < 4) {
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
    margin: { left: 20, right: 20 },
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

  const finalY = (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 12;

  // Terms & Conditions
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.setTextColor(0, 0, 0);
  pdf.text('Terms & Conditions', 105, finalY, { align: 'center' });
  pdf.setDrawColor(148, 163, 184);
  pdf.setLineWidth(0.5);
  pdf.line(20, finalY + 3, 190, finalY + 3);

  const termsSource =
    doc.terms ||
    doc.notes ||
    tpl.footerNote ||
    'A 50% partial payment is required upon the delivery of the billing statement.\nThis quote is valid for 30 days from the date of acceptance.';
  const bullets = termsSource
    .split(/\r?\n/)
    .map((l) => l.replace(/^[•\-*]\s*/, '').trim())
    .filter(Boolean);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  let y = finalY + 11;
  for (const b of bullets) {
    pdf.text(`•  ${b}`, 24, y, { maxWidth: 162 });
    y += 6;
  }

  // Mandatory 263 Smart Books branding footer + company site
  pdf.setFontSize(8.5);
  pdf.setFont('helvetica', 'bold');
  pdf.setTextColor(30, 58, 138);
  pdf.text('Powered by 263 Smart Books', 105, 281, { align: 'center' });
  pdf.setFont('helvetica', 'normal');
  pdf.setTextColor(30, 41, 59);
  const websiteSuffix =
    company.website && !/263smartbooks\.co\.zw/i.test(company.website)
      ? `  |  ${company.website}`
      : '';
  pdf.text(`263smartbooks.co.zw | 0717761048${websiteSuffix}`, 105, 286, { align: 'center' });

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
