import { prisma } from '@/lib/prisma';
import { sendAppEmail } from '@/lib/mailer';
import { recordAudit } from '@/lib/audit';
import { lenientEmailSchema } from '@/lib/email-verification';
import { resolveDocumentBrandTitle } from '@/lib/export-utils';
import {
  buildPrintableCompanyFromDb,
  formatThermalPosReceipt,
  formatThermalReceiptHtml,
  generateA4DocumentBuffer,
  generateCustomerStatementBuffer,
  generateReceiptPdfBuffer,
  recordDocumentGenerationLog,
} from './document-generator-service';
import { getActiveTermsSnapshotText } from './terms-service';
import { toNum } from '@/lib/money';

export type EmailDocCategory =
  | 'QUOTATION'
  | 'TAX_INVOICE'
  | 'CREDIT_NOTE'
  | 'SALES_RETURN'
  | 'RECEIPT'
  | 'CUSTOMER_STATEMENT';

export interface SendDocumentEmailInput {
  companyId: string;
  toEmail: string;
  ccEmails?: string | null;
  docType: EmailDocCategory | string;
  emailFormat?: 'A4_PDF' | 'THERMAL_RECEIPT';
  entityId?: string | null;
  posSaleId?: string | null;
  docNumber?: string | null;
  customerName?: string | null;
  currencyCode?: string;
  totalAmount?: number;
  totalFormatted?: string;
  subject?: string | null;
  summaryText?: string | null;
  pdfBase64?: string | null;
  filename?: string | null;
  sentByUserId?: string | null;
  sentByName?: string | null;
  ipAddress?: string | null;
}

function sanitizeEmailErrorMessage(raw: unknown): string {
  const text = raw instanceof Error ? raw.message : String(raw || 'Email dispatch failed');
  // Never expose passwords, tokens, or SMTP secrets in logs or API responses
  return text.replace(/(pass(word)?|secret|token|api[_-]?key)=[^&\s]+/gi, '$1=[REDACTED]');
}

/**
 * Reusable server-side EmailService:
 * - Dynamically retrieves company branding & sender info from Neon PostgreSQL.
 * - Uses securely stored server credentials via mailer.ts (never exposes SMTP passwords to frontend).
 * - Automatically generates & attaches the matching PDF when pdfBase64 is omitted.
 * - Records every delivery attempt and status in EmailDeliveryLog + AuditLog.
 */
export async function sendDocumentEmail(input: SendDocumentEmailInput) {
  const recipient = lenientEmailSchema.parse(input.toEmail.trim());
  const company = await prisma.company.findUnique({
    where: { id: input.companyId },
    select: {
      id: true,
      name: true,
      tradingName: true,
      email: true,
      phone: true,
      baseCurrencyCode: true,
      invoiceTemplateJson: true,
    },
  });
  if (!company) {
    throw new Error('Company not found.');
  }

  const companyBrand = resolveDocumentBrandTitle({
    name: company.name,
    tradingName: company.tradingName,
    invoiceTemplateJson:
      (company.invoiceTemplateJson as Record<string, unknown> | null) ?? null,
  });

  const emailFormat = input.emailFormat === 'THERMAL_RECEIPT' ? 'THERMAL_RECEIPT' : 'A4_PDF';
  let pdfBase64 = input.pdfBase64 ?? null;
  let attachmentFilename = input.filename?.trim() || null;
  let resolvedDocNumber = input.docNumber?.trim() || '';
  let resolvedCustomerName = input.customerName?.trim() || 'Customer';
  let resolvedTotalFormatted = input.totalFormatted || '';
  let thermalTextBody: string | null = null;
  let thermalHtmlBody: string | null = null;
  let resolvedCustomerId: string | null = null;

  if (emailFormat === 'THERMAL_RECEIPT' && input.posSaleId) {
    const [fullCompany, pos, activeTerms] = await Promise.all([
      prisma.company.findUnique({ where: { id: company.id } }),
      prisma.posSale.findFirst({
        where: { id: input.posSaleId, companyId: company.id },
        include: { customer: true, cashier: true, lines: true, payments: true },
      }),
      getActiveTermsSnapshotText(company.id),
    ]);
    if (fullCompany && pos) {
      resolvedDocNumber = resolvedDocNumber || pos.receiptNumber;
      resolvedCustomerName = pos.customer?.name ?? 'Cash Walk-In Customer';
      resolvedCustomerId = pos.customerId ?? null;
      resolvedTotalFormatted =
        resolvedTotalFormatted || `${pos.currencyCode} ${toNum(pos.totalForeign).toFixed(2)}`;
      const printableComp = buildPrintableCompanyFromDb(fullCompany, activeTerms);
      const printableDoc = {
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
        terms: pos.termsSnapshot || activeTerms,
        payments: pos.payments.map((p) => ({
          paymentMethod: p.paymentMethod,
          amountForeign: toNum(p.amountForeign),
        })),
        customer: {
          code: pos.customer?.code ?? 'CASH',
          name: resolvedCustomerName,
          phone: pos.customer?.phone ?? null,
          email: pos.customer?.email ?? null,
        },
        lines: pos.lines.map((l) => {
          const lineTotal = toNum(l.lineTotalForeign);
          const rate = toNum(l.taxRate);
          const excl = rate > 0 ? Number((lineTotal / (1 + rate / 100)).toFixed(2)) : lineTotal;
          return {
            itemCode: l.itemCode,
            description: l.description,
            unit: 'Each',
            qty: toNum(l.qty),
            unitPriceForeign: toNum(l.unitPriceForeign),
            discountPct: toNum(l.discountPct),
            taxRate: rate,
            lineSubtotalForeign: excl,
            lineTaxForeign: Number((lineTotal - excl).toFixed(2)),
            lineTotalForeign: lineTotal,
          };
        }),
      };
      const paperSize =
        printableComp.invoiceTemplateJson?.posPaperSize === '58mm' ? '58mm' : '80mm';
      thermalTextBody = formatThermalPosReceipt(printableDoc, printableComp, paperSize);
      thermalHtmlBody = formatThermalReceiptHtml(printableDoc, printableComp, paperSize);
      if (!pdfBase64) {
        const htmlB64 = Buffer.from(thermalHtmlBody, 'utf8').toString('base64');
        pdfBase64 = `data:text/html;base64,${htmlB64}`;
        attachmentFilename = attachmentFilename || `${pos.receiptNumber}-receipt.html`;
      }
    }
  } else if (!pdfBase64 && (input.entityId || input.posSaleId)) {
    const upperType = input.docType.toUpperCase();
    if (upperType === 'CUSTOMER_STATEMENT' && input.entityId) {
      const stmt = await generateCustomerStatementBuffer({
        companyId: company.id,
        customerId: input.entityId,
      });
      pdfBase64 = stmt.base64DataUri;
      attachmentFilename = attachmentFilename || stmt.filename;
      resolvedDocNumber = resolvedDocNumber || stmt.docNumber;
      resolvedCustomerName = stmt.customerName;
      resolvedTotalFormatted = resolvedTotalFormatted || stmt.totalFormatted;
      resolvedCustomerId = input.entityId;
    } else if (upperType === 'RECEIPT' && input.entityId) {
      const rct = await generateReceiptPdfBuffer({
        companyId: company.id,
        paymentId: input.entityId,
      });
      pdfBase64 = rct.base64DataUri;
      attachmentFilename = attachmentFilename || rct.filename;
      resolvedDocNumber = resolvedDocNumber || rct.docNumber;
      resolvedCustomerName = rct.customerName;
      resolvedTotalFormatted = resolvedTotalFormatted || rct.totalFormatted;
    } else {
      const docPdf = await generateA4DocumentBuffer({
        companyId: company.id,
        salesDocumentId: input.posSaleId ? undefined : input.entityId ?? undefined,
        posSaleId: input.posSaleId ?? undefined,
        customFilename: attachmentFilename ?? undefined,
      });
      pdfBase64 = docPdf.base64DataUri;
      attachmentFilename = attachmentFilename || docPdf.filename;
      resolvedDocNumber = resolvedDocNumber || docPdf.docNumber;
      resolvedCustomerName = docPdf.customerName;
      resolvedTotalFormatted = resolvedTotalFormatted || docPdf.totalFormatted;
    }
  }

  if (!resolvedDocNumber) {
    resolvedDocNumber = input.docType.toUpperCase();
  }
  if (!attachmentFilename) {
    attachmentFilename =
      emailFormat === 'THERMAL_RECEIPT'
        ? `${resolvedDocNumber}-receipt.html`
        : `${resolvedDocNumber}.pdf`;
  }
  if (
    emailFormat === 'A4_PDF' &&
    !attachmentFilename.toLowerCase().endsWith('.pdf')
  ) {
    attachmentFilename = `${attachmentFilename}.pdf`;
  }

  const docLabel = input.docType.replace(/_/g, ' ');
  const totalPhrase =
    resolvedTotalFormatted ||
    (typeof input.totalAmount === 'number'
      ? `${input.currencyCode || company.baseCurrencyCode} ${input.totalAmount.toFixed(2)}`
      : '');

  const subject =
    input.subject?.trim() || `${companyBrand} — ${docLabel} ${resolvedDocNumber}`;
  const bodySummary =
    thermalTextBody ||
    input.summaryText?.trim() ||
    `Dear ${resolvedCustomerName},\n\nPlease find attached ${docLabel} ${resolvedDocNumber}${
      totalPhrase ? ` (${totalPhrase})` : ''
    }.\n\nIssued by ${companyBrand}${company.phone ? ` | ${company.phone}` : ''}${
      company.email ? ` | ${company.email}` : ''
    }\nPowered by 263 Smart Books (263smartbooks.co.zw | 0717761048).`;

  const rawBase64Part = pdfBase64?.includes(',') ? pdfBase64.split(',')[1] || '' : pdfBase64 || '';
  const attachmentSizeBytes = rawBase64Part
    ? Math.floor((rawBase64Part.length * 3) / 4)
    : null;

  let dispatched = false;
  let provider = 'LOG_ONLY';
  let errorMessage: string | null = null;
  let deliveryStatus: 'SENT' | 'FAILED' | 'LOG_ONLY' = 'LOG_ONLY';

  try {
    const result = await sendAppEmail({
      to: recipient,
      subject,
      text: bodySummary,
      html: thermalHtmlBody ?? undefined,
      companyId: company.id,
      userId: input.sentByUserId ?? undefined,
      userName: input.sentByName ?? undefined,
      action: `EMAIL_${input.docType.toUpperCase()}`,
      attachmentBase64: pdfBase64 ?? undefined,
      attachmentFilename,
    });
    dispatched = result.dispatched;
    provider = result.provider;
    deliveryStatus = result.dispatched ? 'SENT' : 'LOG_ONLY';
  } catch (err) {
    errorMessage = sanitizeEmailErrorMessage(err);
    deliveryStatus = 'FAILED';
  }

  await recordDocumentGenerationLog({
    companyId: company.id,
    docNumber: resolvedDocNumber,
    docType: input.docType.toUpperCase(),
    format: emailFormat === 'THERMAL_RECEIPT' ? 'EMAIL_THERMAL' : 'EMAIL_PDF',
    transactionId: input.posSaleId ?? input.entityId ?? null,
    posSaleId: input.posSaleId ?? null,
    salesDocumentId: input.posSaleId ? null : input.entityId ?? null,
    customerId: resolvedCustomerId,
    generatedByUserId: input.sentByUserId ?? null,
    generatedByName: input.sentByName ?? null,
  });

  const logEntry = await prisma.emailDeliveryLog.create({
    data: {
      companyId: company.id,
      docType: input.docType.toUpperCase(),
      entityId: input.entityId ?? input.posSaleId ?? null,
      docNumber: resolvedDocNumber,
      recipientEmail: recipient,
      ccEmails: input.ccEmails ?? null,
      subject,
      status: deliveryStatus,
      provider,
      attachmentFilename: pdfBase64 ? attachmentFilename : null,
      attachmentSizeBytes,
      errorMessage,
      sentByUserId: input.sentByUserId ?? null,
      sentByName: input.sentByName ?? null,
      sentAt: deliveryStatus === 'SENT' ? new Date() : null,
    },
  });

  await recordAudit({
    companyId: company.id,
    userId: input.sentByUserId ?? undefined,
    userName: input.sentByName ?? 'System',
    ipAddress: input.ipAddress ?? undefined,
    module: 'TAX_INVOICES',
    action: `EMAIL_${input.docType.toUpperCase()}`,
    entityType: 'EmailDeliveryLog',
    entityId: logEntry.id,
    reference: `${resolvedDocNumber} -> ${recipient}`,
    details: {
      status: deliveryStatus,
      provider,
      attachmentFilename: logEntry.attachmentFilename,
      attachmentSizeBytes,
    },
  });

  const mailtoFallback = `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(
    subject
  )}&body=${encodeURIComponent(bodySummary)}`;

  return {
    logId: logEntry.id,
    ok: deliveryStatus !== 'FAILED',
    delivered: dispatched,
    dispatched,
    status: deliveryStatus,
    provider,
    docNumber: resolvedDocNumber,
    filename: logEntry.attachmentFilename,
    attachmentSizeBytes,
    errorMessage,
    mailtoFallback,
  };
}

/**
 * Returns non-sensitive email delivery history for the company.
 */
export async function listEmailDeliveryLogs(
  companyId: string,
  filters?: { docType?: string; entityId?: string; limit?: number }
) {
  return prisma.emailDeliveryLog.findMany({
    where: {
      companyId,
      ...(filters?.docType ? { docType: filters.docType.toUpperCase() } : {}),
      ...(filters?.entityId ? { entityId: filters.entityId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: Math.min(200, Math.max(10, filters?.limit ?? 50)),
  });
}

export const EmailService = {
  sendDocumentEmail,
  listEmailDeliveryLogs,
};
