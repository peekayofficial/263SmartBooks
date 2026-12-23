import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PaymentMethod, PricingMode, SalesDocType } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/auth';
import { createOrPostSalesDocument } from '@/lib/accounting/sales-posting';
import { peekNextDocumentNumbers } from '@/lib/sequence';
import { toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth();
    const docType = req.nextUrl.searchParams.get('docType');
    const customerId = req.nextUrl.searchParams.get('customerId');
    const includePos =
      !docType || docType === 'TAX_INVOICE' || docType === 'CREDIT_NOTE';

    const [documents, posSales, nextNumbers] = await Promise.all([
      prisma.salesDocument.findMany({
        where: {
          companyId: ctx.company.id,
          ...(docType ? { docType: docType as SalesDocType } : {}),
          ...(customerId ? { customerId } : {}),
        },
        include: {
          customer: { select: { id: true, code: true, name: true, email: true, phone: true, taxNumber: true, vatNumber: true, billingAddress: true } },
          branch: { select: { id: true, code: true, name: true } },
          warehouse: { select: { id: true, code: true, name: true } },
          salesperson: { select: { id: true, name: true, salesCode: true } },
          sourceDocument: { select: { id: true, docNumber: true, docType: true } },
          lines: {
            include: {
              product: { select: { id: true, code: true, name: true } },
            },
            orderBy: { lineNumber: 'asc' },
          },
        },
        orderBy: [{ docDate: 'desc' }, { createdAt: 'desc' }],
        take: 200,
      }),
      includePos
        ? prisma.posSale.findMany({
            where: {
              companyId: ctx.company.id,
              ...(docType === 'TAX_INVOICE' ? { saleType: 'SALE' } : {}),
              ...(docType === 'CREDIT_NOTE' ? { saleType: 'REFUND' } : {}),
              ...(customerId ? { customerId } : {}),
            },
            include: {
              customer: { select: { id: true, code: true, name: true, email: true, phone: true, taxNumber: true, vatNumber: true, billingAddress: true } },
              branch: { select: { id: true, code: true, name: true } },
              warehouse: { select: { id: true, code: true, name: true } },
              cashier: { select: { id: true, name: true, salesCode: true } },
              lines: true,
              payments: true,
            },
            orderBy: { saleDate: 'desc' },
            take: 150,
          })
        : Promise.resolve([]),
      peekNextDocumentNumbers(ctx.company.id, [
        'QUOTATION',
        'PROFORMA',
        'SALES_ORDER',
        'TAX_INVOICE',
        'CREDIT_NOTE',
        'DELIVERY_NOTE',
      ]),
    ]);

    const mappedDocs = documents.map((d) => ({
      ...d,
      sourceModule: '263 Accounts' as const,
      exchangeRate: Number(d.exchangeRate),
      overallDiscountPct: Number(d.overallDiscountPct),
      subtotalForeign: Number(d.subtotalForeign),
      discountForeign: Number(d.discountForeign),
      taxForeign: Number(d.taxForeign),
      totalForeign: Number(d.totalForeign),
      amountPaidForeign: Number(d.amountPaidForeign),
      balanceForeign: Number(d.balanceForeign),
      subtotalBase: Number(d.subtotalBase),
      taxBase: Number(d.taxBase),
      totalBase: Number(d.totalBase),
      cogsBase: Number(d.cogsBase),
      lines: d.lines.map((l) => ({
        ...l,
        qty: Number(l.qty),
        originalQty: Number(l.originalQty),
        unitPriceForeign: Number(l.unitPriceForeign),
        discountPct: Number(l.discountPct),
        taxRate: Number(l.taxRate),
        lineSubtotalForeign: Number(l.lineSubtotalForeign),
        lineTaxForeign: Number(l.lineTaxForeign),
        lineTotalForeign: Number(l.lineTotalForeign),
        costPriceBase: Number(l.costPriceBase),
        lineCogsBase: Number(l.lineCogsBase),
      })),
    }));

    const mappedPos = posSales.map((p) => {
      const mappedType = p.saleType === 'REFUND' ? 'CREDIT_NOTE' : 'TAX_INVOICE';
      const isCreditSale = p.payments.some((pay) => pay.paymentMethod === 'CREDIT_ACCOUNT');
      const totalF = Number(p.totalForeign);
      return {
        id: `pos-${p.id}`,
        docNumber: p.receiptNumber,
        docType: mappedType,
        status: p.saleType === 'REFUND' ? 'POSTED' : isCreditSale ? 'POSTED' : 'PAID',
        docDate: p.saleDate,
        dueDate: null,
        currencyCode: p.currencyCode,
        exchangeRate: Number(p.exchangeRate),
        pricingMode: 'INCLUSIVE' as const,
        overallDiscountPct: 0,
        subtotalForeign: Number(p.subtotalForeign),
        discountForeign: Number(p.discountForeign),
        taxForeign: Number(p.taxForeign),
        totalForeign: totalF,
        amountPaidForeign: isCreditSale ? 0 : totalF,
        balanceForeign: isCreditSale ? totalF : 0,
        subtotalBase: Number(p.totalBase) - Number(p.taxForeign) * Number(p.exchangeRate),
        taxBase: Number(p.taxForeign) * Number(p.exchangeRate),
        totalBase: Number(p.totalBase),
        cogsBase: Number(p.cogsBase),
        notes: p.notes,
        terms: null,
        reference: p.payments.map((pay) => pay.paymentMethod).join(' + ') || 'POS',
        salesCode: p.salesmanCode ?? p.cashier?.salesCode ?? null,
        sourceModule: '263 POS' as const,
        customer: p.customer ?? {
          id: 'walkin',
          code: 'CASHUS',
          name: 'Walk-In POS Customer',
          email: null,
          phone: null,
          taxNumber: null,
          vatNumber: null,
          billingAddress: null,
        },
        branch: p.branch,
        warehouse: p.warehouse,
        salesperson: p.cashier,
        sourceDocument: null,
        customerSnapshotJson: p.salesmanName
          ? { salesRep: `${p.salesmanCode ?? ''} ${p.salesmanName}`.trim() }
          : null,
        lines: p.lines.map((l, idx) => {
          const lineTotal = Number(l.lineTotalForeign);
          const rate = Number(l.taxRate);
          const excl = rate > 0 ? Number((lineTotal / (1 + rate / 100)).toFixed(2)) : lineTotal;
          const taxAmt = Number((lineTotal - excl).toFixed(2));
          return {
            id: l.id,
            lineNumber: idx + 1,
            productId: l.productId,
            itemCode: l.itemCode,
            description: l.description,
            unit: 'Each',
            qty: Number(l.qty),
            originalQty: Number(l.qty),
            unitPriceForeign: Number(l.unitPriceForeign),
            discountPct: Number(l.discountPct),
            taxRate: rate,
            lineSubtotalForeign: excl,
            lineTaxForeign: taxAmt,
            lineTotalForeign: lineTotal,
            costPriceBase: 0,
            lineCogsBase: Number(l.costBase),
          };
        }),
      };
    });

    const unified = [...mappedDocs, ...mappedPos].sort(
      (a, b) => new Date(b.docDate).getTime() - new Date(a.docDate).getTime()
    );

    return NextResponse.json({
      nextNumbers,
      documents: unified,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const createSalesSchema = z.object({
  docType: z.nativeEnum(SalesDocType),
  docDate: z.string(),
  dueDate: z.string().optional().nullable(),
  expiryDate: z.string().optional().nullable(),
  branchId: z.string(),
  warehouseId: z.string(),
  customerId: z.string(),
  salesCode: z.string().optional().nullable(),
  reference: z.string().optional().nullable(),
  sourceDocumentId: z.string().optional().nullable(),
  reason: z.string().optional().nullable(),
  currencyCode: z.string().default('USD'),
  overrideExchangeRate: z.number().positive().optional().nullable(),
  pricingMode: z.nativeEnum(PricingMode).default('EXCLUSIVE'),
  overallDiscountPct: z.number().min(0).max(100).default(0),
  restockItems: z.boolean().default(true),
  notes: z.string().optional().nullable(),
  terms: z.string().optional().nullable(),
  customerSnapshotJson: z
    .object({
      accountCode: z.string().optional().nullable(),
      name: z.string().optional().nullable(),
      address: z.string().optional().nullable(),
      phone: z.string().optional().nullable(),
      vatNumber: z.string().optional().nullable(),
      taxNumber: z.string().optional().nullable(),
      pageNumber: z.string().optional().nullable(),
      salesRep: z.string().optional().nullable(),
      validThrough: z.string().optional().nullable(),
      reason: z.string().optional().nullable(),
    })
    .optional()
    .nullable(),
  postImmediately: z.boolean().default(true),
  lines: z
    .array(
      z.object({
        productId: z.string().optional().nullable(),
        itemCode: z.string(),
        description: z.string(),
        unit: z.string().default('Each'),
        qty: z.number().positive(),
        unitPriceForeign: z.number().min(0),
        discountPct: z.number().min(0).max(100).default(0),
        taxCodeId: z.string().optional().nullable(),
        taxRate: z.number().min(0).max(100).default(15),
        warehouseId: z.string().optional().nullable(),
      })
    )
    .min(1),
  immediatePayment: z
    .object({
      paymentMethod: z.nativeEnum(PaymentMethod),
      bankAccountId: z.string().optional().nullable(),
      amountForeign: z.number().positive(),
      reference: z.string().optional(),
    })
    .optional()
    .nullable(),
});

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json();

    // Support quick conversion: { action: 'CONVERT', sourceDocumentId, targetDocType }
    if (raw?.action === 'CONVERT') {
      const targetType = raw.targetDocType as SalesDocType;
      const ctx = await requireAuth(
        targetType === 'CREDIT_NOTE' ? 'canProcessCreditNotes' : 'canCreateInvoice'
      );
      const source = await prisma.salesDocument.findFirst({
        where: { id: raw.sourceDocumentId, companyId: ctx.company.id },
        include: { lines: true },
      });
      if (!source) {
        return NextResponse.json({ error: 'Source document not found.' }, { status: 404 });
      }
      const doc = await prisma.$transaction((tx) =>
        createOrPostSalesDocument(tx, {
          companyId: ctx.company.id,
          userId: ctx.user.id,
          userName: ctx.user.name,
          docType: targetType,
          docDate: new Date(),
          dueDate: source.dueDate,
          branchId: source.branchId,
          warehouseId: source.warehouseId,
          customerId: source.customerId,
          salespersonId: source.salespersonId ?? ctx.user.id,
          salesCode: source.salesCode,
          reference: source.docNumber,
          sourceDocumentId: source.id,
          reason: raw.reason ?? null,
          currencyCode: source.currencyCode,
          pricingMode: source.pricingMode,
          overallDiscountPct: toNum(source.overallDiscountPct),
          restockItems: raw.restockItems ?? true,
          notes: source.notes,
          terms: source.terms,
          postImmediately: targetType === 'TAX_INVOICE' || targetType === 'CREDIT_NOTE',
          allowNegativeStockOverride: ctx.permissions.canAllowNegativeStock,
          lines: source.lines.map((l) => ({
            productId: l.productId,
            itemCode: l.itemCode,
            description: l.description,
            unit: l.unit,
            qty: toNum(l.qty),
            unitPriceForeign: toNum(l.unitPriceForeign),
            discountPct: toNum(l.discountPct),
            taxCodeId: l.taxCodeId,
            taxRate: toNum(l.taxRate),
            warehouseId: l.warehouseId,
          })),
        })
      );
      return NextResponse.json({ document: doc }, { status: 201 });
    }

    const body = createSalesSchema.parse(raw);
    const ctx = await requireAuth(
      body.docType === 'CREDIT_NOTE' ? 'canProcessCreditNotes' : 'canCreateInvoice'
    );

    if (body.overrideExchangeRate && !ctx.permissions.canChangeExchangeRates) {
      return NextResponse.json(
        { error: 'Permission denied: cannot override exchange rates.' },
        { status: 403 }
      );
    }

    if (body.salesCode) {
      const comp = await prisma.company.findUnique({
        where: { id: ctx.company.id },
        select: { salesmanSettingsJson: true },
      });
      const cfg = (comp?.salesmanSettingsJson as Record<string, { restrictedProductIds?: string[] }> | null)?.[
        body.salesCode
      ];
      const restricted = new Set(cfg?.restrictedProductIds ?? []);
      if (restricted.size > 0) {
        const blocked = body.lines.find((l) => l.productId && restricted.has(l.productId));
        if (blocked) {
          return NextResponse.json(
            { error: `Item ${blocked.itemCode} is restricted for ${body.salesCode}.` },
            { status: 403 }
          );
        }
      }
    }

    const doc = await prisma.$transaction((tx) =>
      createOrPostSalesDocument(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        userName: ctx.user.name,
        docType: body.docType,
        docDate: new Date(body.docDate),
        dueDate: body.dueDate ? new Date(body.dueDate) : null,
        expiryDate: body.expiryDate ? new Date(body.expiryDate) : null,
        branchId: body.branchId,
        warehouseId: body.warehouseId,
        customerId: body.customerId,
        salespersonId: ctx.user.id,
        salesCode: body.salesCode ?? ctx.user.salesCode,
        reference: body.reference,
        sourceDocumentId: body.sourceDocumentId,
        reason: body.reason,
        currencyCode: body.currencyCode,
        overrideExchangeRate: body.overrideExchangeRate,
        pricingMode: body.pricingMode,
        overallDiscountPct: body.overallDiscountPct,
        restockItems: body.restockItems,
        notes: body.notes,
        terms: body.terms,
        customerSnapshotJson: body.customerSnapshotJson ?? null,
        postImmediately: body.postImmediately,
        allowNegativeStockOverride: ctx.permissions.canAllowNegativeStock,
        lines: body.lines,
        immediatePayment: body.immediatePayment,
      })
    );

    return NextResponse.json({ document: doc }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
