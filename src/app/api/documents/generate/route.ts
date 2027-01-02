import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { toNum } from '@/lib/money';
import type { PrintableCompany, PrintableSalesDoc } from '@/lib/export-utils';
import { getActiveTermsSnapshotText } from '@/lib/services/terms-service';
import {
  buildPrintableCompanyFromDb,
  formatThermalPosReceipt,
  formatThermalReceiptHtml,
  generateA4DocumentBuffer,
  recordDocumentGenerationLog,
} from '@/lib/services/document-generator-service';

const FORMAT_VALUES = [
  'THERMAL_80MM',
  'THERMAL_58MM',
  'A4_PRINT',
  'A4_PDF',
  'PREVIEW',
] as const;

type GenerateFormat = (typeof FORMAT_VALUES)[number];

async function resolveDocAndCompany(params: {
  companyId: string;
  posSaleId?: string | null;
  salesDocumentId?: string | null;
  docData?: PrintableSalesDoc | null;
}): Promise<{
  printableDoc: PrintableSalesDoc;
  printableCompany: PrintableCompany;
  customerId: string | null;
  customerEmail: string | null;
}> {
  const [company, activeTermsText] = await Promise.all([
    prisma.company.findUnique({ where: { id: params.companyId } }),
    getActiveTermsSnapshotText(params.companyId),
  ]);
  if (!company) {
    throw new Error('Company not found.');
  }
  const printableCompany = buildPrintableCompanyFromDb(company, activeTermsText);

  if (params.posSaleId) {
    const pos = await prisma.posSale.findFirst({
      where: { id: params.posSaleId, companyId: params.companyId },
      include: {
        customer: true,
        cashier: { select: { name: true, salesCode: true } },
        lines: true,
        payments: true,
      },
    });
    if (!pos) throw new Error('POS transaction not found.');
    const printableDoc: PrintableSalesDoc = {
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
    return {
      printableDoc,
      printableCompany,
      customerId: pos.customerId ?? null,
      customerEmail: pos.customer?.email ?? null,
    };
  }

  if (params.salesDocumentId) {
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
    const printableDoc: PrintableSalesDoc = {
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
    return {
      printableDoc,
      printableCompany,
      customerId: doc.customerId,
      customerEmail: doc.customer.email ?? null,
    };
  }

  if (params.docData) {
    return {
      printableDoc: {
        ...params.docData,
        terms: params.docData.terms || activeTermsText,
      },
      printableCompany,
      customerId: null,
      customerEmail: params.docData.customer?.email ?? null,
    };
  }

  throw new Error('Provide posSaleId, salesDocumentId, or docData.');
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('POS', 'VIEW', { allowReadOnlyLookup: true });
    const sp = req.nextUrl.searchParams;
    const formatParam = (sp.get('format') || 'A4_PDF').toUpperCase();
    const format: GenerateFormat = (FORMAT_VALUES as readonly string[]).includes(formatParam)
      ? (formatParam as GenerateFormat)
      : 'A4_PDF';
    const posSaleId = sp.get('posSaleId');
    const salesDocumentId = sp.get('salesDocumentId');
    const customFilename = sp.get('filename') || undefined;
    const isReprint = sp.get('isReprint') === '1' || sp.get('isReprint') === 'true';
    const download = sp.get('download') === '1' || sp.get('download') === 'true';

    const resolved = await resolveDocAndCompany({
      companyId: ctx.company.id,
      posSaleId,
      salesDocumentId,
    });

    const logEntry = await recordDocumentGenerationLog({
      companyId: ctx.company.id,
      docNumber: resolved.printableDoc.docNumber,
      docType: resolved.printableDoc.docType,
      format,
      transactionId: posSaleId ?? salesDocumentId ?? null,
      posSaleId,
      salesDocumentId,
      customerId: resolved.customerId,
      generatedByUserId: ctx.user.id,
      generatedByName: ctx.user.name,
      isReprint,
    });

    if (format === 'A4_PDF' || download) {
      const pdfRes = await generateA4DocumentBuffer({
        companyId: ctx.company.id,
        posSaleId: posSaleId ?? undefined,
        salesDocumentId: salesDocumentId ?? undefined,
        docData: resolved.printableDoc,
        customFilename,
      });

      if (download || sp.get('responseType') !== 'json') {
        return new NextResponse(new Uint8Array(pdfRes.buffer), {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="${pdfRes.filename}"`,
            'Cache-Control': 'no-store',
          },
        });
      }

      return NextResponse.json({
        ok: true,
        logId: logEntry.id,
        format,
        ...pdfRes,
        buffer: undefined,
      });
    }

    const paperWidth = format === 'THERMAL_58MM' ? '58mm' : '80mm';
    const thermalText = formatThermalPosReceipt(
      resolved.printableDoc,
      resolved.printableCompany,
      paperWidth
    );
    const thermalHtml = formatThermalReceiptHtml(
      resolved.printableDoc,
      resolved.printableCompany,
      paperWidth
    );

    return NextResponse.json({
      ok: true,
      logId: logEntry.id,
      format,
      docNumber: resolved.printableDoc.docNumber,
      docType: resolved.printableDoc.docType,
      customerEmail: resolved.customerEmail,
      printableDoc: resolved.printableDoc,
      printableCompany: resolved.printableCompany,
      thermalText,
      thermalHtml,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const generatePostSchema = z.object({
  posSaleId: z.string().optional().nullable(),
  salesDocumentId: z.string().optional().nullable(),
  docData: z.record(z.string(), z.unknown()).optional().nullable(),
  format: z.enum(FORMAT_VALUES).default('A4_PDF'),
  customFilename: z.string().max(160).optional().nullable(),
  isReprint: z.boolean().optional(),
  returnPdf: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('POS', 'VIEW', { allowReadOnlyLookup: true });
    const body = generatePostSchema.parse(await req.json());

    const resolved = await resolveDocAndCompany({
      companyId: ctx.company.id,
      posSaleId: body.posSaleId ?? null,
      salesDocumentId: body.salesDocumentId ?? null,
      docData: (body.docData as PrintableSalesDoc | null) ?? null,
    });

    const logEntry = await recordDocumentGenerationLog({
      companyId: ctx.company.id,
      docNumber: resolved.printableDoc.docNumber,
      docType: resolved.printableDoc.docType,
      format: body.format,
      transactionId: body.posSaleId ?? body.salesDocumentId ?? null,
      posSaleId: body.posSaleId ?? null,
      salesDocumentId: body.salesDocumentId ?? null,
      customerId: resolved.customerId,
      generatedByUserId: ctx.user.id,
      generatedByName: ctx.user.name,
      isReprint: body.isReprint,
    });

    const needsPdf = body.format === 'A4_PDF' || body.returnPdf;
    const pdfRes = needsPdf
      ? await generateA4DocumentBuffer({
          companyId: ctx.company.id,
          posSaleId: body.posSaleId ?? undefined,
          salesDocumentId: body.salesDocumentId ?? undefined,
          docData: resolved.printableDoc,
          customFilename: body.customFilename ?? undefined,
        })
      : null;

    const paperWidth = body.format === 'THERMAL_58MM' ? '58mm' : '80mm';
    const thermalText = formatThermalPosReceipt(
      resolved.printableDoc,
      resolved.printableCompany,
      paperWidth
    );
    const thermalHtml = formatThermalReceiptHtml(
      resolved.printableDoc,
      resolved.printableCompany,
      paperWidth
    );

    return NextResponse.json({
      ok: true,
      logId: logEntry.id,
      format: body.format,
      docNumber: resolved.printableDoc.docNumber,
      docType: resolved.printableDoc.docType,
      customerEmail: resolved.customerEmail,
      filename: pdfRes?.filename ?? `${resolved.printableDoc.docNumber}.pdf`,
      base64DataUri: pdfRes?.base64DataUri ?? null,
      printableDoc: resolved.printableDoc,
      printableCompany: resolved.printableCompany,
      thermalText,
      thermalHtml,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
