import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireModuleAuth } from '@/lib/auth';
import { sendAppEmail } from '@/lib/mailer';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';
import { lenientEmailSchema } from '@/lib/email-verification';
import { resolveDocumentBrandTitle } from '@/lib/export-utils';

const emailDocSchema = z
  .object({
    to: lenientEmailSchema.optional(),
    toEmail: lenientEmailSchema.optional(),
    docNumber: z.string().min(2).max(60),
    docTypeLabel: z.string().min(2).max(60).optional(),
    docType: z.string().min(2).max(60).optional(),
    customerName: z.string().optional().nullable(),
    currencyCode: z.string().default('USD'),
    totalAmount: z.number().optional(),
    totalFormatted: z.string().optional(),
    summaryText: z.string().max(8000).optional(),
    pdfBase64: z.string().max(6_000_000).optional().nullable(),
    filename: z.string().max(160).optional().nullable(),
  })
  .refine((d) => Boolean(d.to || d.toEmail), {
    message: 'Enter a valid customer email address.',
  });

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('TAX_INVOICES', 'VIEW', { allowReadOnlyLookup: true });
    const body = emailDocSchema.parse(await req.json());
    const recipient = (body.to || body.toEmail || '').trim();
    const docLabel = (body.docTypeLabel || body.docType || 'DOCUMENT').replace(/_/g, ' ');
    const companyName = resolveDocumentBrandTitle({
      name: ctx.company.name,
      tradingName: ctx.company.tradingName,
      invoiceTemplateJson: ctx.company.invoiceTemplateJson ?? null,
    });
    const bodySummary =
      body.summaryText?.trim() ||
      `Dear ${body.customerName || 'Customer'},\n\nPlease find attached ${docLabel} ${body.docNumber}${
        body.totalFormatted
          ? ` for ${body.totalFormatted}`
          : typeof body.totalAmount === 'number'
            ? ` for ${body.currencyCode} ${body.totalAmount.toFixed(2)}`
            : ''
      }.\n\nIssued by ${companyName} via 263 Smart Books.`;

    const subject = `${companyName} — ${docLabel} ${body.docNumber}`;
    const result = await sendAppEmail({
      to: recipient,
      subject,
      text: bodySummary,
      companyId: ctx.company.id,
      userId: ctx.user.id,
      userName: ctx.user.name,
      action: 'EMAIL_DOCUMENT_TO_CUSTOMER',
      attachmentBase64: body.pdfBase64 ?? undefined,
      attachmentFilename: body.filename || `${body.docNumber}.pdf`,
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'TAX_INVOICES',
      action: 'EMAIL_SALES_DOCUMENT',
      entityType: 'SalesDocument',
      entityId: body.docNumber,
      reference: `${body.docNumber} -> ${recipient}`,
      details: { dispatched: result.dispatched, provider: result.provider },
    });

    const mailtoFallback = `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(
      subject
    )}&body=${encodeURIComponent(bodySummary)}`;

    return NextResponse.json({
      ok: true,
      dispatched: result.dispatched,
      provider: result.provider,
      mailtoFallback,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
