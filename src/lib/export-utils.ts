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
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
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
  address1?: string | null;
  city?: string | null;
  country?: string;
  phone?: string | null;
  email?: string | null;
  taxNumber?: string | null;
  vatNumber?: string | null;
  invoiceTemplateJson?: {
    accentColor?: string;
    footerNote?: string;
    bankDetailsText?: string;
    showBankDetails?: boolean;
  } | null;
}

export function generateSalesDocumentPdf(doc: PrintableSalesDoc, company: PrintableCompany) {
  const pdf = new jsPDF();
  const tpl = company.invoiceTemplateJson ?? {};

  // Header band
  pdf.setFillColor(15, 23, 42);
  pdf.rect(0, 0, 210, 32, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFontSize(16);
  pdf.text(company.name, 14, 14);
  pdf.setFontSize(9);
  pdf.text(
    [company.address1, company.city, company.country].filter(Boolean).join(', '),
    14,
    20
  );
  pdf.text(
    `TIN: ${company.taxNumber ?? '-'}  |  VAT: ${company.vatNumber ?? '-'}  |  Tel: ${company.phone ?? '-'}`,
    14,
    26
  );

  // Document Title
  const titleMap: Record<string, string> = {
    TAX_INVOICE: 'TAX INVOICE',
    QUOTATION: 'QUOTATION',
    PROFORMA: 'PROFORMA INVOICE',
    SALES_ORDER: 'SALES ORDER',
    CREDIT_NOTE: 'TAX CREDIT NOTE',
    DELIVERY_NOTE: 'DELIVERY NOTE',
  };
  pdf.setTextColor(15, 23, 42);
  pdf.setFontSize(15);
  pdf.text(titleMap[doc.docType] ?? doc.docType, 14, 44);

  pdf.setFontSize(9);
  pdf.setTextColor(71, 85, 105);
  pdf.text(`Document #: ${doc.docNumber}`, 140, 40);
  pdf.text(`Date: ${new Date(doc.docDate).toLocaleDateString()}`, 140, 45);
  if (doc.dueDate) pdf.text(`Due Date: ${new Date(doc.dueDate).toLocaleDateString()}`, 140, 50);
  pdf.text(`Currency: ${doc.currencyCode} (${doc.pricingMode})`, 140, 55);

  // Bill To
  pdf.setTextColor(15, 23, 42);
  pdf.setFontSize(9.5);
  pdf.text('BILL TO:', 14, 54);
  pdf.setFontSize(10);
  pdf.text(`${doc.customer.name} (${doc.customer.code})`, 14, 60);
  pdf.setFontSize(8.5);
  pdf.setTextColor(71, 85, 105);
  if (doc.customer.billingAddress) pdf.text(doc.customer.billingAddress, 14, 65);
  pdf.text(
    `Customer TIN: ${doc.customer.taxNumber ?? '-'}  |  VAT: ${doc.customer.vatNumber ?? '-'}`,
    14,
    70
  );

  autoTable(pdf, {
    startY: 78,
    head: [['Code', 'Description', 'Qty', 'Unit Price', 'Disc %', 'VAT %', 'Line Total']],
    body: doc.lines.map((l) => [
      l.itemCode,
      l.description,
      `${l.qty} ${l.unit}`,
      formatMoney(l.unitPriceForeign, doc.currencyCode),
      `${l.discountPct}%`,
      `${l.taxRate}%`,
      formatMoney(l.lineTotalForeign, doc.currencyCode),
    ]),
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 8.5 },
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    columnStyles: {
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
  });

  const finalY = (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

  pdf.setFontSize(9.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`Subtotal (Excl): ${formatMoney(doc.subtotalForeign, doc.currencyCode)}`, 135, finalY);
  pdf.text(`VAT Amount: ${formatMoney(doc.taxForeign, doc.currencyCode)}`, 135, finalY + 6);
  pdf.setFontSize(11);
  pdf.text(`Total: ${formatMoney(doc.totalForeign, doc.currencyCode)}`, 135, finalY + 13);
  if (doc.docType === 'TAX_INVOICE') {
    pdf.setFontSize(9);
    pdf.text(`Paid: ${formatMoney(doc.amountPaidForeign, doc.currencyCode)}`, 135, finalY + 20);
    pdf.text(`Balance Due: ${formatMoney(doc.balanceForeign, doc.currencyCode)}`, 135, finalY + 26);
  }

  if (tpl.showBankDetails && tpl.bankDetailsText) {
    pdf.setFontSize(8.5);
    pdf.setTextColor(71, 85, 105);
    pdf.text('Banking Details:', 14, finalY);
    pdf.text(tpl.bankDetailsText, 14, finalY + 5);
  }
  if (doc.notes || tpl.footerNote) {
    pdf.setFontSize(8);
    pdf.setTextColor(100, 116, 139);
    pdf.text(doc.notes ?? tpl.footerNote ?? '', 14, finalY + 22, { maxWidth: 115 });
  }

  pdf.save(`${doc.docNumber}.pdf`);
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
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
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
