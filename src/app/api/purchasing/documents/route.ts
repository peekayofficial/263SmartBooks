import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PricingMode, PurchaseDocType } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { assertBranchAccess, requireModuleAuth } from '@/lib/auth';
import { checkRequiresApproval } from '@/lib/security';
import { createOrPostPurchaseDocument } from '@/lib/accounting/purchasing-posting';
import { recordAudit } from '@/lib/audit';
import { toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('PURCHASES', 'VIEW');
    const docType = req.nextUrl.searchParams.get('docType');
    const supplierId = req.nextUrl.searchParams.get('supplierId');
    const branchScope =
      ctx.branchAccessMode === 'RESTRICTED' &&
      ctx.role !== 'SYSTEM_ADMIN' &&
      ctx.role !== 'BUSINESS_OWNER'
        ? { branchId: { in: ctx.allowedBranchIds } }
        : {};

    const documents = await prisma.purchaseDocument.findMany({
      where: {
        companyId: ctx.company.id,
        ...branchScope,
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
      const targetDocType = raw.targetDocType as PurchaseDocType;
      const ctx = await requireModuleAuth(
        targetDocType === 'SUPPLIER_INVOICE' ? 'SUPPLIER_INVOICES' : 'PURCHASES',
        'CREATE'
      );
      const source = await prisma.purchaseDocument.findFirst({
        where: { id: raw.sourceDocumentId, companyId: ctx.company.id },
        include: { lines: true },
      });
      if (!source) {
        return NextResponse.json({ error: 'Source purchase document not found.' }, { status: 404 });
      }
      await assertBranchAccess(ctx, source.branchId);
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

    const body = createPurchaseSchema.parse(raw);
    const ctx = await requireModuleAuth(
      body.docType === 'SUPPLIER_INVOICE' || body.docType === 'SUPPLIER_CREDIT_NOTE'
        ? 'SUPPLIER_INVOICES'
        : 'PURCHASES',
      body.postImmediately ? 'POST' : 'CREATE'
    );
    await assertBranchAccess(ctx, body.branchId);

    const estTotal = body.lines.reduce((s, l) => s + l.qtyOrdered * l.unitCostForeign, 0);
    if (body.docType === 'PURCHASE_ORDER') {
      const poApproval = await checkRequiresApproval({
        companyId: ctx.company.id,
        actionType: 'PURCHASE_ORDER',
        amountBase: estTotal,
        userRole: ctx.role,
      });
      if (poApproval.required) {
        const approval = await prisma.approvalRequest.create({
          data: {
            companyId: ctx.company.id,
            module: 'PURCHASES',
            actionType: 'PURCHASE_ORDER',
            entityType: 'PurchaseDocument',
            reference: body.reference ?? 'PURCHASE_ORDER',
            branchId: body.branchId,
            amountBase: estTotal,
            summary: `Purchase Order (${body.currencyCode} ${estTotal.toFixed(2)}) awaiting approval`,
            payloadJson: { ...body, userName: ctx.user.name } as object,
            requestedById: ctx.user.id,
            requestedByName: ctx.user.name,
          },
        });
        return NextResponse.json({ pendingApproval: true, approvalRequest: approval }, { status: 202 });
      }
    }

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

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('SUPPLIER_INVOICES', 'EDIT');
    const body = (await req.json()) as { id?: string; notes?: string };
    if (!body.id) return NextResponse.json({ error: 'Document ID required.' }, { status: 400 });
    const existing = await prisma.purchaseDocument.findFirst({
      where: { id: body.id, companyId: ctx.company.id },
    });
    if (!existing) return NextResponse.json({ error: 'Purchase document not found.' }, { status: 404 });
    if (['POSTED', 'PARTIALLY_PAID', 'PAID', 'RECEIVED'].includes(existing.status)) {
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'SUPPLIER_INVOICES',
        action: 'SECURITY_POSTED_PURCHASE_EDIT_BLOCKED',
        entityType: 'PurchaseDocument',
        entityId: existing.id,
        reference: existing.docNumber,
      });
      return NextResponse.json(
        { error: 'Posted purchase documents cannot be edited directly. Issue a Supplier Credit Note instead.' },
        { status: 403 }
      );
    }
    const updated = await prisma.purchaseDocument.update({
      where: { id: existing.id },
      data: { notes: body.notes ?? existing.notes },
    });
    return NextResponse.json({ document: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('SUPPLIER_INVOICES', 'DELETE');
    const id = req.nextUrl.searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'Document ID required.' }, { status: 400 });
    const existing = await prisma.purchaseDocument.findFirst({
      where: { id, companyId: ctx.company.id },
    });
    if (!existing) return NextResponse.json({ error: 'Purchase document not found.' }, { status: 404 });
    if (['POSTED', 'PARTIALLY_PAID', 'PAID', 'RECEIVED'].includes(existing.status)) {
      return NextResponse.json(
        { error: 'Posted purchase documents cannot be deleted.' },
        { status: 403 }
      );
    }
    await prisma.purchaseDocument.update({ where: { id: existing.id }, data: { status: 'CANCELLED' } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
