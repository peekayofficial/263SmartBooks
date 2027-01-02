import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PaymentMethod, PricingMode, Prisma, SalesDocType } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { assertBranchAccess, hasModulePermission, requireModuleAuth } from '@/lib/auth';
import { checkRequiresApproval, createNotification, notifyDailySalesUpdate } from '@/lib/security';
import { createOrPostSalesDocument } from '@/lib/accounting/sales-posting';
import { convertForeignToBase, resolveExchangeRate } from '@/lib/accounting/currency';
import { peekNextDocumentNumbers } from '@/lib/sequence';
import { recordAudit } from '@/lib/audit';
import { calculateDocumentLine, round2, round4, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('TAX_INVOICES', 'VIEW', { allowReadOnlyLookup: true });
    const allowedToView =
      hasModulePermission(ctx, 'TAX_INVOICES', 'VIEW') ||
      hasModulePermission(ctx, 'QUOTATIONS', 'VIEW') ||
      hasModulePermission(ctx, 'SALES_ORDERS', 'VIEW') ||
      hasModulePermission(ctx, 'CREDIT_NOTES', 'VIEW') ||
      hasModulePermission(ctx, 'RECEIPTS', 'VIEW') ||
      hasModulePermission(ctx, 'POS', 'VIEW');
    if (!allowedToView) {
      return NextResponse.json(
        { error: 'Access denied: sales documents are not permitted for your role.' },
        { status: 403 }
      );
    }

    const docType = req.nextUrl.searchParams.get('docType');
    const customerId = req.nextUrl.searchParams.get('customerId');
    const includePos =
      !docType || docType === 'TAX_INVOICE' || docType === 'CREDIT_NOTE';
    const branchScope =
      ctx.branchAccessMode === 'RESTRICTED' &&
      ctx.role !== 'SYSTEM_ADMIN' &&
      ctx.role !== 'BUSINESS_OWNER'
        ? { branchId: { in: ctx.allowedBranchIds } }
        : {};

    const [documents, posSales, nextNumbers] = await Promise.all([
      prisma.salesDocument.findMany({
        where: {
          companyId: ctx.company.id,
          ...branchScope,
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
              ...branchScope,
              status: { not: 'VOIDED' },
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
        terms: p.termsSnapshot ?? null,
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
  clientTxId: z.string().optional().nullable(),
  reservedDocNumber: z.string().optional().nullable(),
  sourceDocumentId: z.string().optional().nullable(),
  reason: z.string().optional().nullable(),
  currencyCode: z.string().default('USD'),
  overrideExchangeRate: z.number().positive().optional().nullable(),
  pricingMode: z.nativeEnum(PricingMode).default('EXCLUSIVE'),
  overallDiscountPct: z.number().min(0).max(100).default(0),
  restockItems: z.boolean().default(true),
  goodsReceivedApproved: z.boolean().optional(),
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
        sourceLineId: z.string().optional().nullable(),
        itemCode: z.string(),
        description: z.string(),
        unit: z.string().default('Each'),
        qty: z.number().positive(),
        unitPriceForeign: z.number().min(0),
        discountPct: z.number().min(0).max(100).default(0),
        taxCodeId: z.string().optional().nullable(),
        taxRate: z.number().min(0).max(100).default(0),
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

    // Support full and partial conversion: { action: 'CONVERT', sourceDocumentId, targetDocType, selectedLines? }
    if (raw?.action === 'CONVERT') {
      const targetType = raw.targetDocType as SalesDocType;
      const modMap: Record<SalesDocType, 'QUOTATIONS' | 'SALES_ORDERS' | 'TAX_INVOICES' | 'CREDIT_NOTES'> = {
        QUOTATION: 'QUOTATIONS',
        PROFORMA: 'QUOTATIONS',
        SALES_ORDER: 'SALES_ORDERS',
        DELIVERY_NOTE: 'SALES_ORDERS',
        TAX_INVOICE: 'TAX_INVOICES',
        CREDIT_NOTE: 'CREDIT_NOTES',
        SALES_RETURN: 'CREDIT_NOTES',
      };
      const ctx = await requireModuleAuth(modMap[targetType] ?? 'TAX_INVOICES', 'CREATE');
      const source = await prisma.salesDocument.findFirst({
        where: { id: raw.sourceDocumentId, companyId: ctx.company.id },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
      });
      if (!source) {
        return NextResponse.json({ error: 'Source document not found.' }, { status: 404 });
      }
      await assertBranchAccess(ctx, source.branchId);

      const requestedLines = Array.isArray(raw.selectedLines)
        ? (raw.selectedLines as Array<{
            sourceLineId?: string;
            productId?: string | null;
            itemCode?: string;
            qty: number;
          }>)
        : null;

      const isCreditTarget = targetType === 'CREDIT_NOTE' || targetType === 'SALES_RETURN';
      const linesToConvert = requestedLines
        ? requestedLines.map((rl) => {
            const match = source.lines.find(
              (sl) =>
                (rl.sourceLineId && sl.id === rl.sourceLineId) ||
                (rl.productId && sl.productId === rl.productId) ||
                (rl.itemCode && sl.itemCode === rl.itemCode)
            );
            if (!match) {
              throw new Error(`Line item not found on source document ${source.docNumber}.`);
            }
            return {
              productId: match.productId,
              sourceLineId: !isCreditTarget ? match.id : null,
              itemCode: match.itemCode,
              description: match.description,
              unit: match.unit,
              qty: Number(rl.qty),
              unitPriceForeign: toNum(match.unitPriceForeign),
              discountPct: toNum(match.discountPct),
              taxCodeId: match.taxCodeId,
              taxRate: toNum(match.taxRate),
              warehouseId: match.warehouseId,
            };
          })
        : source.lines
            .map((l) => {
              const rem = isCreditTarget
                ? toNum(l.qty)
                : round4(Math.max(0, toNum(l.qty) - toNum(l.invoicedQty)));
              return {
                productId: l.productId,
                sourceLineId: !isCreditTarget ? l.id : null,
                itemCode: l.itemCode,
                description: l.description,
                unit: l.unit,
                qty: rem,
                unitPriceForeign: toNum(l.unitPriceForeign),
                discountPct: toNum(l.discountPct),
                taxCodeId: l.taxCodeId,
                taxRate: toNum(l.taxRate),
                warehouseId: l.warehouseId,
              };
            })
            .filter((l) => l.qty > 0.0001);

      if (linesToConvert.length === 0) {
        return NextResponse.json(
          { error: `Document ${source.docNumber} has already been fully converted.` },
          { status: 400 }
        );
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
          restockItems: raw.goodsReceivedApproved ?? raw.restockItems ?? true,
          goodsReceivedApproved: raw.goodsReceivedApproved ?? raw.restockItems ?? true,
          notes: source.notes,
          terms: source.terms,
          postImmediately: targetType === 'TAX_INVOICE' || isCreditTarget,
          allowNegativeStockOverride: ctx.permissions.canAllowNegativeStock,
          lines: linesToConvert,
        })
      );
      return NextResponse.json({ document: doc }, { status: 201 });
    }

    const body = createSalesSchema.parse(raw);
    const modKey =
      body.docType === 'QUOTATION' || body.docType === 'PROFORMA'
        ? 'QUOTATIONS'
        : body.docType === 'SALES_ORDER' || body.docType === 'DELIVERY_NOTE'
        ? 'SALES_ORDERS'
        : body.docType === 'CREDIT_NOTE'
        ? 'CREDIT_NOTES'
        : 'TAX_INVOICES';
    const ctx = await requireModuleAuth(modKey, body.postImmediately ? 'POST' : 'CREATE');
    await assertBranchAccess(ctx, body.branchId);

    if (body.overrideExchangeRate && !ctx.permissions.canChangeExchangeRates) {
      return NextResponse.json(
        { error: 'Permission denied: cannot override exchange rates.' },
        { status: 403 }
      );
    }

    const isAdminOrOwner =
      ctx.role === 'SYSTEM_ADMIN' || ctx.role === 'BUSINESS_OWNER' || ctx.isPlatformAdmin;
    const maxDiscountPct = Math.max(
      body.overallDiscountPct,
      ...body.lines.map((l) => l.discountPct)
    );
    if (maxDiscountPct > 0 && !isAdminOrOwner) {
      return NextResponse.json(
        { error: 'Only Admin accounts can apply discounts.' },
        { status: 403 }
      );
    }

    if (!isAdminOrOwner) {
      const rateInfo = await resolveExchangeRate(
        ctx.company.id,
        body.currencyCode,
        new Date(body.docDate),
        body.overrideExchangeRate ?? null
      );
      const productIds = body.lines.map((l) => l.productId).filter(Boolean) as string[];
      if (productIds.length > 0) {
        const dbProds = await prisma.product.findMany({
          where: { id: { in: productIds }, companyId: ctx.company.id },
        });
        const prodMap = new Map(dbProds.map((p) => [p.id, p]));
        for (const l of body.lines) {
          if (!l.productId) continue;
          const p = prodMap.get(l.productId);
          if (!p) continue;
          const allowed = [
            round2(toNum(p.sellingPrice) * rateInfo.unitsPerBase),
            round2(toNum(p.retailPrice) * rateInfo.unitsPerBase),
            round2(toNum(p.wholesalePrice) * rateInfo.unitsPerBase),
          ];
          if (!allowed.some((v) => Math.abs(v - l.unitPriceForeign) <= 0.05)) {
            return NextResponse.json(
              { error: `Only Admin accounts can change the price of ${l.itemCode}.` },
              { status: 403 }
            );
          }
        }
      }
    }

    const estForeign = body.lines.reduce((s, l) => s + l.qty * l.unitPriceForeign, 0);
    if (body.docType === 'CREDIT_NOTE' && body.postImmediately) {
      const creditCheck = await checkRequiresApproval({
        companyId: ctx.company.id,
        actionType: 'CREDIT_NOTE',
        amountBase: estForeign,
        userRole: ctx.role,
      });
      if (creditCheck.required) {
        const approval = await prisma.approvalRequest.create({
          data: {
            companyId: ctx.company.id,
            module: 'CREDIT_NOTES',
            actionType: 'CREDIT_NOTE',
            entityType: 'SalesDocument',
            reference: body.reference ?? 'CREDIT_NOTE',
            branchId: body.branchId,
            amountBase: estForeign,
            summary: `Credit Note (${body.currencyCode} ${estForeign.toFixed(2)}) awaiting approval`,
            payloadJson: {
              ...body,
              userName: ctx.user.name,
              salespersonId: ctx.user.id,
              salesCode: body.salesCode ?? ctx.user.salesCode,
            } as object,
            requestedById: ctx.user.id,
            requestedByName: ctx.user.name,
          },
        });
        await createNotification({
          companyId: ctx.company.id,
          branchId: body.branchId,
          category: 'UNAPPROVED_TX',
          severity: 'WARN',
          title: 'Credit Note Pending Approval',
          message: `${ctx.user.name} submitted Credit Note (${body.currencyCode} ${estForeign.toFixed(2)}) for approval.`,
          entityType: 'ApprovalRequest',
          entityId: approval.id,
        });
        return NextResponse.json({ pendingApproval: true, approvalRequest: approval }, { status: 202 });
      }
    }

    if (body.docType === 'TAX_INVOICE' && body.postImmediately && maxDiscountPct > 0) {
      const discCheck = await checkRequiresApproval({
        companyId: ctx.company.id,
        actionType: 'EXCESS_DISCOUNT',
        discountPct: maxDiscountPct,
        amountBase: estForeign,
        userRole: ctx.role,
      });
      if (discCheck.required) {
        const approval = await prisma.approvalRequest.create({
          data: {
            companyId: ctx.company.id,
            module: 'TAX_INVOICES',
            actionType: 'EXCESS_DISCOUNT',
            entityType: 'SalesDocument',
            reference: body.reference ?? 'EXCESS_DISCOUNT',
            branchId: body.branchId,
            amountBase: estForeign,
            summary: `Tax Invoice with ${maxDiscountPct}% discount (${body.currencyCode} ${estForeign.toFixed(2)}) awaiting approval`,
            payloadJson: {
              ...body,
              userName: ctx.user.name,
              salespersonId: ctx.user.id,
              salesCode: body.salesCode ?? ctx.user.salesCode,
            } as object,
            requestedById: ctx.user.id,
            requestedByName: ctx.user.name,
          },
        });
        return NextResponse.json({ pendingApproval: true, approvalRequest: approval }, { status: 202 });
      }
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
        clientTxId: body.clientTxId ?? null,
        reservedDocNumber: body.reservedDocNumber ?? null,
        sourceDocumentId: body.sourceDocumentId,
        reason: body.reason,
        currencyCode: body.currencyCode,
        overrideExchangeRate: body.overrideExchangeRate,
        pricingMode: body.pricingMode,
        overallDiscountPct: body.overallDiscountPct,
        restockItems: body.restockItems,
        goodsReceivedApproved: body.goodsReceivedApproved,
        notes: body.notes,
        terms: body.terms,
        customerSnapshotJson: body.customerSnapshotJson ?? null,
        postImmediately: body.postImmediately,
        allowNegativeStockOverride: ctx.permissions.canAllowNegativeStock,
        lines: body.lines,
        immediatePayment: body.immediatePayment,
      })
    );

    if (
      body.postImmediately &&
      (doc.docType === 'TAX_INVOICE' || doc.docType === 'CREDIT_NOTE' || doc.docType === 'SALES_RETURN')
    ) {
      await notifyDailySalesUpdate(ctx.company.id, ctx.company.baseCurrencyCode);
    }

    return NextResponse.json({ document: doc }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      id?: string;
      notes?: string;
      status?: string;
      action?: string;
      docDate?: string;
      dueDate?: string | null;
      expiryDate?: string | null;
      customerId?: string;
      salesCode?: string | null;
      reference?: string | null;
      reason?: string | null;
      currencyCode?: string;
      pricingMode?: PricingMode;
      overallDiscountPct?: number;
      customerSnapshotJson?: Record<string, string | null> | null;
      lines?: {
        productId?: string | null;
        itemCode: string;
        description: string;
        unit?: string;
        qty: number;
        unitPriceForeign: number;
        discountPct?: number;
        taxCodeId?: string | null;
        taxRate?: number;
      }[];
    };
    if (!body.id) {
      return NextResponse.json({ error: 'Document ID required.' }, { status: 400 });
    }
    const rawCtx = await requireModuleAuth('TAX_INVOICES', 'EDIT', { allowReadOnlyLookup: true });
    if (
      !hasModulePermission(rawCtx, 'TAX_INVOICES', 'EDIT') &&
      !hasModulePermission(rawCtx, 'QUOTATIONS', 'EDIT') &&
      !hasModulePermission(rawCtx, 'POS', 'CREATE')
    ) {
      return NextResponse.json({ error: 'Permission denied: cannot edit sales documents.' }, { status: 403 });
    }
    const ctx = rawCtx;

    const existing = await prisma.salesDocument.findFirst({
      where: { id: body.id, companyId: ctx.company.id },
      include: { lines: true },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Sales document not found.' }, { status: 404 });
    }
    if (['POSTED', 'PARTIALLY_PAID', 'PAID'].includes(existing.status)) {
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'TAX_INVOICES',
        action: 'SECURITY_POSTED_DOC_EDIT_BLOCKED',
        entityType: 'SalesDocument',
        entityId: existing.id,
        reference: existing.docNumber,
      });
      return NextResponse.json(
        {
          error:
            'Posted financial documents cannot be modified directly. Issue a Credit Note or Reversal Journal instead.',
        },
        { status: 403 }
      );
    }

    if (body.lines && Array.isArray(body.lines) && body.lines.length > 0) {
      const nextDate = body.docDate ? new Date(body.docDate) : existing.docDate;
      const nextCurrency = body.currencyCode || existing.currencyCode;
      const nextPricingMode = body.pricingMode || existing.pricingMode;
      const overallDisc = Number(body.overallDiscountPct ?? existing.overallDiscountPct);
      const rateInfo = await resolveExchangeRate(ctx.company.id, nextCurrency, nextDate);

      let subtotalForeign = 0;
      let taxForeign = 0;
      let totalForeign = 0;

      const computedLines = body.lines.map((line, index) => {
        const effectiveTax = ctx.company.vatEnabled ? Number(line.taxRate ?? 0) : 0;
        const calc = calculateDocumentLine({
          qty: Number(line.qty),
          unitPrice: Number(line.unitPriceForeign),
          discountPct: Number(line.discountPct ?? 0),
          taxRate: effectiveTax,
          pricingMode: nextPricingMode,
          overallDiscountPct: overallDisc,
        });
        subtotalForeign = round2(subtotalForeign + calc.lineSubtotalExcl);
        taxForeign = round2(taxForeign + calc.lineTax);
        totalForeign = round2(totalForeign + calc.lineTotalIncl);

        return {
          lineNumber: index + 1,
          productId: line.productId ?? null,
          warehouseId: existing.warehouseId,
          itemCode: line.itemCode,
          description: line.description,
          unit: line.unit || 'Each',
          qty: line.qty,
          originalQty: line.qty,
          unitPriceForeign: line.unitPriceForeign,
          discountPct: line.discountPct ?? 0,
          taxCodeId: line.taxCodeId ?? null,
          taxRate: effectiveTax,
          lineSubtotalForeign: calc.lineSubtotalExcl,
          lineTaxForeign: calc.lineTax,
          lineTotalForeign: calc.lineTotalIncl,
          costPriceBase: 0,
          lineCogsBase: 0,
        };
      });

      const updated = await prisma.$transaction(async (tx) => {
        await tx.salesDocumentLine.deleteMany({ where: { salesDocumentId: existing.id } });
        return tx.salesDocument.update({
          where: { id: existing.id },
          data: {
            docDate: nextDate,
            dueDate: body.dueDate !== undefined ? (body.dueDate ? new Date(body.dueDate) : null) : existing.dueDate,
            expiryDate:
              body.expiryDate !== undefined
                ? body.expiryDate
                  ? new Date(body.expiryDate)
                  : null
                : existing.expiryDate,
            customerId: body.customerId ?? existing.customerId,
            salesCode: body.salesCode !== undefined ? body.salesCode : existing.salesCode,
            reference: body.reference !== undefined ? body.reference : existing.reference,
            reason: body.reason !== undefined ? body.reason : existing.reason,
            notes: body.notes !== undefined ? body.notes : existing.notes,
            currencyCode: nextCurrency,
            exchangeRate: rateInfo.rateToBase,
            pricingMode: nextPricingMode,
            overallDiscountPct: overallDisc,
            subtotalForeign,
            taxForeign,
            totalForeign,
            subtotalBase: convertForeignToBase(subtotalForeign, rateInfo.rateToBase),
            taxBase: convertForeignToBase(taxForeign, rateInfo.rateToBase),
            totalBase: convertForeignToBase(totalForeign, rateInfo.rateToBase),
            customerSnapshotJson:
              body.customerSnapshotJson !== undefined
                ? body.customerSnapshotJson
                  ? (body.customerSnapshotJson as Prisma.InputJsonValue)
                  : Prisma.JsonNull
                : undefined,
            lines: { create: computedLines },
          },
          include: { customer: true, lines: { orderBy: { lineNumber: 'asc' } }, branch: true, warehouse: true },
        });
      });

      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: existing.docType === 'QUOTATION' ? 'QUOTATIONS' : 'POS',
        action: 'UPDATE_DRAFT_DOCUMENT',
        entityType: 'SalesDocument',
        entityId: updated.id,
        reference: updated.docNumber,
        details: { totalForeign, lineCount: computedLines.length },
      });

      return NextResponse.json({
        document: {
          ...updated,
          exchangeRate: Number(updated.exchangeRate),
          overallDiscountPct: Number(updated.overallDiscountPct),
          subtotalForeign: Number(updated.subtotalForeign),
          discountForeign: Number(updated.discountForeign),
          taxForeign: Number(updated.taxForeign),
          totalForeign: Number(updated.totalForeign),
          amountPaidForeign: Number(updated.amountPaidForeign),
          balanceForeign: Number(updated.balanceForeign),
          subtotalBase: Number(updated.subtotalBase),
          taxBase: Number(updated.taxBase),
          totalBase: Number(updated.totalBase),
          cogsBase: Number(updated.cogsBase),
          lines: updated.lines.map((l) => ({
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
        },
      });
    }

    const updated = await prisma.salesDocument.update({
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
    const ctx = await requireModuleAuth('TAX_INVOICES', 'DELETE');
    const id = req.nextUrl.searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'Document ID required.' }, { status: 400 });
    }
    const existing = await prisma.salesDocument.findFirst({
      where: { id, companyId: ctx.company.id },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Sales document not found.' }, { status: 404 });
    }
    if (['POSTED', 'PARTIALLY_PAID', 'PAID'].includes(existing.status)) {
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'TAX_INVOICES',
        action: 'SECURITY_POSTED_DOC_DELETE_BLOCKED',
        entityType: 'SalesDocument',
        entityId: existing.id,
        reference: existing.docNumber,
      });
      return NextResponse.json(
        { error: 'Posted financial documents cannot be deleted. Issue a Credit Note or Reversal.' },
        { status: 403 }
      );
    }
    await prisma.salesDocument.update({ where: { id: existing.id }, data: { status: 'CANCELLED' } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
