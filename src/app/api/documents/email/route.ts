import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireModuleAuth } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { lenientEmailSchema } from '@/lib/email-verification';
import { EmailService } from '@/lib/services/email-service';

const emailDocSchema = z
  .object({
    to: lenientEmailSchema.optional(),
    toEmail: lenientEmailSchema.optional(),
    ccEmails: z.string().max(400).optional().nullable(),
    entityId: z.string().optional().nullable(),
    posSaleId: z.string().optional().nullable(),
    docNumber: z.string().min(1).max(80).optional(),
    docTypeLabel: z.string().min(2).max(60).optional(),
    docType: z.string().min(2).max(60).optional(),
    emailFormat: z.enum(['A4_PDF', 'THERMAL_RECEIPT']).optional(),
    customerName: z.string().optional().nullable(),
    currencyCode: z.string().default('USD'),
    totalAmount: z.number().optional(),
    totalFormatted: z.string().optional(),
    subject: z.string().max(240).optional().nullable(),
    summaryText: z.string().max(8000).optional(),
    pdfBase64: z.string().max(6_000_000).optional().nullable(),
    filename: z.string().max(160).optional().nullable(),
  })
  .refine((d) => Boolean(d.to || d.toEmail), {
    message: 'Enter a valid customer email address.',
  });

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('TAX_INVOICES', 'VIEW', { allowReadOnlyLookup: true });
    const docType = req.nextUrl.searchParams.get('docType') ?? undefined;
    const entityId = req.nextUrl.searchParams.get('entityId') ?? undefined;
    const logs = await EmailService.listEmailDeliveryLogs(ctx.company.id, {
      docType,
      entityId,
    });
    return NextResponse.json({ logs });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('TAX_INVOICES', 'VIEW', { allowReadOnlyLookup: true });
    const body = emailDocSchema.parse(await req.json());
    const recipient = (body.to || body.toEmail || '').trim();

    const result = await EmailService.sendDocumentEmail({
      companyId: ctx.company.id,
      toEmail: recipient,
      ccEmails: body.ccEmails ?? null,
      docType: body.docType || body.docTypeLabel || 'TAX_INVOICE',
      emailFormat: body.emailFormat ?? 'A4_PDF',
      entityId: body.entityId ?? null,
      posSaleId: body.posSaleId ?? null,
      docNumber: body.docNumber ?? null,
      customerName: body.customerName ?? null,
      currencyCode: body.currencyCode,
      totalAmount: body.totalAmount,
      totalFormatted: body.totalFormatted,
      subject: body.subject ?? null,
      summaryText: body.summaryText ?? null,
      pdfBase64: body.pdfBase64 ?? null,
      filename: body.filename ?? null,
      sentByUserId: ctx.user.id,
      sentByName: ctx.user.name,
      ipAddress: ctx.ipAddress,
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
