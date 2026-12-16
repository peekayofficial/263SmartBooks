import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PricingMode, PurchaseDocType } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/auth';
import { createOrPostPurchaseDocument } from '@/lib/accounting/purchasing-posting';
import { toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth();
    const docType = req.nextUrl.searchParams.get('docType');
    const supplierId = req.nextUrl.searchParams.get('supplierId');

    const documents = await prisma.purchaseDocument.findMany({
      where: {
        companyId: ctx.company.id,
        ...(docType ? { docType: docType as PurchaseDocType } : {}),
        ...(supplierId ? { supplierId } : {}),
      },
      include: {
        supplier: { select: { id: true, code: true, name: true } },
        branch: { select: { id: true, code: true, name: true } },
        warehouse: { select: { id: true, code: true, name: true } },
        lines: { orderBy: { lineNumber: 'asc' } },
      },
      orderBy: [{ docDate: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });

    return NextResponse.json({
      documents: documents.map((d) => ({
        ...d,
        exchangeRate: Number(d.exchangeRate),
        subtotalForeign: Number(d.subtotalForeign),
        taxForeign: Number(d.taxForeign),
        totalForeign: Number(d.totalForeign),
        amountPaidForeign: Number(d.amountPaidForeign),
        balanceForeign: Number(d.balanceForeign),
        subtotalBase: Number(d.subtotalBase),
        taxBase: Number(d.taxBase),
        totalBase: Number(d.totalBase),
        lines: d.lines.map((l) => ({
          ...l,
          qtyOrdered: Number(l.qtyOrdered),
          qtyReceived: Number(l.qtyReceived),
          unitCostForeign: Number(l.unitCostForeign),
          discountPct: Number(l.discountPct),
          taxRate: Number(l.taxRate),
          lineSubtotalForeign: Number(l.lineSubtotalForeign),
          lineTaxForeign: Number(l.lineTaxForeign),
          lineTotalForeign: Number(l.lineTotalForeign),
        })),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const createPurchaseSchema = z.object({
  docType: z.nativeEnum(PurchaseDocType),
  docDate: z.string(),
  dueDate: z.string().optional().nullable(),
  branchId: z.string(),
  warehouseId: z.string(),
  supplierId: z.string(),
  reference: z.string().optional().nullable(),
  sourceDocumentId: z.string().optional().nullable(),
  currencyCode: z.string().default('USD'),
  overrideExchangeRate: z.number().positive().optional().nullable(),
  pricingMode: z.nativeEnum(PricingMode).default('EXCLUSIVE'),
  notes: z.string().optional().nullable(),
  postImmediately: z.boolean().default(true),
  lines: z
    .array(
      z.object({
        productId: z.string().optional().nullable(),
        itemCode: z.string(),
        description: z.string(),
        unit: z.string().default('Each'),
        qtyOrdered: z.number().positive(),
        unitCostForeign: z.number().min(0),
        discountPct: z.number().min(0).max(100).default(0),
        taxCodeId: z.string().optional().nullable(),
        taxRate: z.number().min(0).max(100).default(15),
      })
    )
    .min(1),
});

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json();

    if (raw?.action === 'CONVERT') {
      const ctx = await requireAuth('canAdjustStock');
      const source = await prisma.purchaseDocument.findFirst({
        where: { id: raw.sourceDocumentId, companyId: ctx.company.id },
        include: { lines: true },
      });
      if (!source) {
        return NextResponse.json({ error: 'Source purchase document not found.' }, { status: 404 });
      }
      const targetDocType = raw.targetDocType as PurchaseDocType;
      const doc = await prisma.$transaction((tx) =>
        createOrPostPurchaseDocument(tx, {
          companyId: ctx.company.id,
          userId: ctx.user.id,
          userName: ctx.user.name,
          docType: targetDocType,
          docDate: new Date(),
          dueDate: source.dueDate,
          branchId: source.branchId,
          warehouseId: source.warehouseId,
          supplierId: source.supplierId,
          reference: source.docNumber,
          sourceDocumentId: source.id,
          currencyCode: source.currencyCode,
          pricingMode: source.pricingMode,
          notes: source.notes,
          postImmediately: true,
          lines: source.lines.map((l) => ({
            productId: l.productId,
            itemCode: l.itemCode,
            description: l.description,
            unit: l.unit,
            qtyOrdered: toNum(l.qtyOrdered),
            unitCostForeign: toNum(l.unitCostForeign),
            discountPct: toNum(l.discountPct),
            taxCodeId: l.taxCodeId,
            taxRate: toNum(l.taxRate),
          })),
        })
      );
      return NextResponse.json({ document: doc }, { status: 201 });
    }

    const ctx = await requireAuth('canAdjustStock');
    const body = createPurchaseSchema.parse(raw);

    const doc = await prisma.$transaction((tx) =>
      createOrPostPurchaseDocument(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        userName: ctx.user.name,
        docType: body.docType,
        docDate: new Date(body.docDate),
        dueDate: body.dueDate ? new Date(body.dueDate) : null,
        branchId: body.branchId,
        warehouseId: body.warehouseId,
        supplierId: body.supplierId,
        reference: body.reference,
        sourceDocumentId: body.sourceDocumentId,
        currencyCode: body.currencyCode,
        overrideExchangeRate: body.overrideExchangeRate,
        pricingMode: body.pricingMode,
        notes: body.notes,
        postImmediately: body.postImmediately,
        lines: body.lines,
      })
    );

    return NextResponse.json({ document: doc }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
