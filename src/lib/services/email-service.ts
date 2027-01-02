import { prisma } from '@/lib/prisma';
import { sendAppEmail } from '@/lib/mailer';
import { recordAudit } from '@/lib/audit';
import { lenientEmailSchema } from '@/lib/email-verification';
import { resolveDocumentBrandTitle } from '@/lib/export-utils';
import {
  generateA4DocumentBuffer,
  generateCustomerStatementBuffer,
  generateReceiptPdfBuffer,
} from './document-generator-service';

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

  let pdfBase64 = input.pdfBase64 ?? null;
  let attachmentFilename = input.filename?.trim() || null;
  let resolvedDocNumber = input.docNumber?.trim() || '';
  let resolvedCustomerName = input.customerName?.trim() || 'Customer';
  let resolvedTotalFormatted = input.totalFormatted || '';

  if (!pdfBase64 && (input.entityId || input.posSaleId)) {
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
    attachmentFilename = `${resolvedDocNumber}.pdf`;
  }
  if (!attachmentFilename.toLowerCase().endsWith('.pdf')) {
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
