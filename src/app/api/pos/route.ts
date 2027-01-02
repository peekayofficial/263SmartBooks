import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PaymentMethod } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { assertBranchAccess, hasModulePermission, requireModuleAuth } from '@/lib/auth';
import { nextDocumentNumber, peekNextDocumentNumbers } from '@/lib/sequence';
import { convertForeignToBase, resolveExchangeRate } from '@/lib/accounting/currency';
import { receiveStock } from '@/lib/accounting/inventory';
import { getSystemAccount, postJournalEntry, reverseJournalEntry } from '@/lib/accounting/ledger';
import {
  classifyPaymentMethod,
  executePosSaleWithIntegration,
  getRestrictedProductSet,
  posSalePayloadSchema,
  recordSyncedPosLifecycleEvent,
  resolvePosSettlementAccounts,
} from '@/lib/accounting/pos-integration';
import { createNotification } from '@/lib/security';
import { recordAudit } from '@/lib/audit';
import { calculateDocumentLine, round2, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';
import { getActiveTermsSnapshotText } from '@/lib/services/terms-service';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('POS', 'VIEW');
    const branchScope =
      ctx.branchAccessMode === 'RESTRICTED' &&
      ctx.role !== 'SYSTEM_ADMIN' &&
      ctx.role !== 'BUSINESS_OWNER'
        ? { branchId: { in: ctx.allowedBranchIds } }
        : {};

    const [shifts, sales, company, nextNumbers, openQuotes, allSalesDocs] = await Promise.all([
      prisma.posShift.findMany({
        where: { companyId: ctx.company.id, ...branchScope },
        include: {
          branch: { select: { id: true, code: true, name: true } },
          warehouse: { select: { id: true, code: true, name: true } },
          cashier: { select: { id: true, name: true } },
        },
        orderBy: { openedAt: 'desc' },
        take: 30,
      }),
      prisma.posSale.findMany({
        where: { companyId: ctx.company.id, ...branchScope },
        include: {
          customer: {
            select: {
              id: true,
              code: true,
              name: true,
              phone: true,
              email: true,
              taxNumber: true,
              vatNumber: true,
              billingAddress: true,
            },
          },
          branch: { select: { id: true, code: true, name: true } },
          warehouse: { select: { id: true, code: true, name: true } },
          cashier: { select: { id: true, name: true } },
          lines: true,
          payments: true,
        },
        orderBy: { saleDate: 'desc' },
        take: 100,
      }),
      prisma.company.findUnique({
        where: { id: ctx.company.id },
        select: { salesmanSettingsJson: true },
      }),
      peekNextDocumentNumbers(ctx.company.id, ['QUOTATION', 'TAX_INVOICE', 'CREDIT_NOTE']),
      prisma.salesDocument.findMany({
        where: {
          companyId: ctx.company.id,
          docType: { in: ['QUOTATION', 'SALES_ORDER', 'PROFORMA'] },
          status: { in: ['DRAFT', 'SENT', 'ACCEPTED'] },
        },
        include: {
          customer: {
            select: {
              id: true,
              code: true,
              name: true,
              phone: true,
              taxNumber: true,
              vatNumber: true,
              billingAddress: true,
            },
          },
          lines: {
            include: { product: { select: { id: true, code: true, name: true } } },
            orderBy: { lineNumber: 'asc' },
          },
        },
        orderBy: { docDate: 'desc' },
        take: 40,
      }),
      prisma.salesDocument.findMany({
        where: {
          companyId: ctx.company.id,
          ...branchScope,
          docType: { in: ['QUOTATION', 'PROFORMA', 'SALES_ORDER', 'TAX_INVOICE', 'CREDIT_NOTE'] },
          status: { not: 'CANCELLED' },
        },
        include: {
          customer: {
            select: {
              id: true,
              code: true,
              name: true,
              phone: true,
              email: true,
              taxNumber: true,
              vatNumber: true,
              billingAddress: true,
            },
          },
          lines: {
            include: { product: { select: { id: true, code: true, name: true } } },
            orderBy: { lineNumber: 'asc' },
          },
        },
        orderBy: { docDate: 'desc' },
        take: 100,
      }),
    ]);

    return NextResponse.json({
      nextNumbers,
      openQuotes: openQuotes.map((q) => ({
        id: q.id,
        docNumber: q.docNumber,
        docType: q.docType,
        docDate: q.docDate,
        currencyCode: q.currencyCode,
        overallDiscountPct: Number(q.overallDiscountPct),
        totalForeign: Number(q.totalForeign),
        reference: q.reference,
        salesCode: q.salesCode,
        customerId: q.customerId,
        customer: q.customer,
        customerSnapshotJson: q.customerSnapshotJson,
        lines: q.lines.map((l) => ({
          productId: l.productId,
          itemCode: l.itemCode,
          description: l.description,
          qty: Number(l.qty),
          unitPriceForeign: Number(l.unitPriceForeign),
          discountPct: Number(l.discountPct),
          taxRate: Number(l.taxRate),
        })),
      })),
      posDocuments: allSalesDocs.map((d) => ({
        id: d.id,
        docNumber: d.docNumber,
        docType: d.docType,
        status: d.status,
        docDate: d.docDate,
        dueDate: d.dueDate,
        currencyCode: d.currencyCode,
        pricingMode: d.pricingMode,
        overallDiscountPct: Number(d.overallDiscountPct),
        subtotalForeign: Number(d.subtotalForeign),
        discountForeign: Number(d.discountForeign),
        taxForeign: Number(d.taxForeign),
        totalForeign: Number(d.totalForeign),
        amountPaidForeign: Number(d.amountPaidForeign),
        balanceForeign: Number(d.balanceForeign),
        reference: d.reference,
        reason: d.reason,
        terms: d.terms,
        notes: d.notes,
        salesCode: d.salesCode,
        customerId: d.customerId,
        customer: d.customer,
        customerSnapshotJson: d.customerSnapshotJson,
        lines: d.lines.map((l) => ({
          productId: l.productId,
          itemCode: l.itemCode,
          description: l.description,
          unit: l.unit,
          qty: Number(l.qty),
          originalQty: Number(l.originalQty),
          unitPriceForeign: Number(l.unitPriceForeign),
          discountPct: Number(l.discountPct),
          taxRate: Number(l.taxRate),
          lineSubtotalForeign: Number(l.lineSubtotalForeign),
          lineTaxForeign: Number(l.lineTaxForeign),
          lineTotalForeign: Number(l.lineTotalForeign),
        })),
      })),
      salesmanSettings: (company?.salesmanSettingsJson as Record<string, unknown> | null) ?? {},
      shifts: shifts.map((s) => ({
        ...s,
        openingFloatBase: Number(s.openingFloatBase),
        expectedCashBase: Number(s.expectedCashBase),
        countedCashBase: s.countedCashBase !== null ? Number(s.countedCashBase) : null,
        cashVarianceBase: s.cashVarianceBase !== null ? Number(s.cashVarianceBase) : null,
        totalSalesBase: Number(s.totalSalesBase),
        totalRefundsBase: Number(s.totalRefundsBase),
        cashPaidOutBase: Number(s.cashPaidOutBase),
      })),
      sales: sales.map((s) => ({
        ...s,
        exchangeRate: Number(s.exchangeRate),
        subtotalForeign: Number(s.subtotalForeign),
        discountForeign: Number(s.discountForeign),
        taxForeign: Number(s.taxForeign),
        totalForeign: Number(s.totalForeign),
        totalBase: Number(s.totalBase),
        cogsBase: Number(s.cogsBase),
        tenderedForeign: Number(s.tenderedForeign),
        changeForeign: Number(s.changeForeign),
        lines: s.lines.map((l) => ({
          ...l,
          qty: Number(l.qty),
          unitPriceForeign: Number(l.unitPriceForeign),
          discountPct: Number(l.discountPct),
          taxRate: Number(l.taxRate),
          lineTotalForeign: Number(l.lineTotalForeign),
          costBase: Number(l.costBase),
        })),
        payments: s.payments.map((p) => ({
          ...p,
          amountForeign: Number(p.amountForeign),
          amountBase: Number(p.amountBase),
        })),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const salePayloadSchema = posSalePayloadSchema;

const posActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('OPEN_SHIFT'),
    branchId: z.string(),
    warehouseId: z.string(),
    openingFloatBase: z.number().min(0),
    notes: z.string().optional(),
  }),
  z.object({
    action: z.literal('CLOSE_SHIFT'),
    shiftId: z.string(),
    countedCashBase: z.number().min(0),
    notes: z.string().optional(),
  }),
  z.object({
    action: z.literal('CASH_PAID_OUT'),
    shiftId: z.string(),
    amountBase: z.number().positive(),
    reason: z.string().min(2),
    kind: z.enum(['PAID_OUT', 'CASH_DROP']).default('PAID_OUT'),
  }),
  z.object({
    action: z.literal('APPROVE_SHIFT'),
    shiftId: z.string(),
    notes: z.string().optional(),
  }),
  salePayloadSchema.extend({ action: z.literal('SALE') }),
  z.object({
    action: z.literal('SYNC_OFFLINE'),
    transactions: z.array(salePayloadSchema).min(1).max(50),
  }),
  z.object({
    action: z.literal('REFUND'),
    shiftId: z.string(),
    originalSaleId: z.string(),
    reason: z.string().min(2),
    lines: z
      .array(z.object({ productId: z.string(), qty: z.number().positive() }))
      .optional(),
  }),
  z.object({
    action: z.literal('VOID'),
    originalSaleId: z.string(),
    reason: z.string().min(3),
  }),
  z.object({
    action: z.literal('DIRECT_RETURN'),
    clientTxId: z.string().optional().nullable(),
    shiftId: z.string(),
    customerId: z.string().optional().nullable(),
    salesmanCode: z.string().optional().nullable(),
    salesmanName: z.string().optional().nullable(),
    currencyCode: z.string().default('USD'),
    pricingMode: z.enum(['INCLUSIVE', 'EXCLUSIVE']).default('INCLUSIVE'),
    overallDiscountPct: z.number().min(0).max(100).default(0),
    refundMethod: z.nativeEnum(PaymentMethod).default('CASH'),
    reason: z.string().default('POS Customer Return / Credit Note'),
    lines: z
      .array(
        z.object({
          productId: z.string(),
          qty: z.number().positive(),
          unitPriceForeign: z.number().min(0),
          discountPct: z.number().min(0).max(100).default(0),
          taxRate: z.number().min(0).max(100).default(0),
        })
      )
      .min(1),
  }),
  z.object({
    action: z.literal('SAVE_SALESMAN_SETTINGS'),
    salesmanSettings: z.record(
      z.string(),
      z.object({
        name: z.string().optional(),
        restrictedProductIds: z.array(z.string()).default([]),
      })
    ),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('POS', 'CREATE');
    const body = posActionSchema.parse(await req.json());

    if (body.action === 'SAVE_SALESMAN_SETTINGS') {
      const canConfigure =
        ctx.permissions.canManageSettings ||
        ctx.permissions.canManageUsers ||
        ctx.role === 'SALES_MANAGER' ||
        ctx.role === 'BUSINESS_OWNER' ||
        ctx.role === 'SYSTEM_ADMIN';
      if (!canConfigure) {
        return NextResponse.json(
          { error: 'Only Admin, Business Owner, or Sales Manager can restrict salesman items.' },
          { status: 403 }
        );
      }
      await prisma.company.update({
        where: { id: ctx.company.id },
        data: { salesmanSettingsJson: body.salesmanSettings as object },
      });
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        userName: ctx.user.name,
        action: 'UPDATE_SALESMAN_RESTRICTIONS',
        entityType: 'Company',
        entityId: ctx.company.id,
        details: { slotsConfigured: Object.keys(body.salesmanSettings).length },
      });
      return NextResponse.json({ ok: true, salesmanSettings: body.salesmanSettings });
    }

    if (body.action === 'OPEN_SHIFT') {
      await assertBranchAccess(ctx, body.branchId);
      const shift = await prisma.$transaction(async (tx) => {
        const shiftNumber = await nextDocumentNumber(tx, ctx.company.id, 'POS_SHIFT');
        const created = await tx.posShift.create({
          data: {
            companyId: ctx.company.id,
            shiftNumber,
            branchId: body.branchId,
            warehouseId: body.warehouseId,
            cashierId: ctx.user.id,
            openingFloatBase: body.openingFloatBase,
            expectedCashBase: body.openingFloatBase,
            status: 'OPEN',
            notes: body.notes ?? null,
          },
        });
        await recordAudit(
          {
            companyId: ctx.company.id,
            userId: ctx.user.id,
            userName: ctx.user.name,
            action: 'POS_OPEN_SHIFT',
            entityType: 'PosShift',
            entityId: created.id,
            reference: shiftNumber,
            details: { openingFloatBase: body.openingFloatBase },
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ shift }, { status: 201 });
    }

    if (body.action === 'CLOSE_SHIFT') {
      const shift = await prisma.posShift.findFirst({
        where: { id: body.shiftId, companyId: ctx.company.id, status: 'OPEN' },
      });
      if (!shift) return NextResponse.json({ error: 'Open shift not found.' }, { status: 404 });
      await assertBranchAccess(ctx, shift.branchId);
      const variance = round2(body.countedCashBase - toNum(shift.expectedCashBase));
      const closed = await prisma.posShift.update({
        where: { id: shift.id },
        data: {
          status: 'CLOSED',
          closedAt: new Date(),
          countedCashBase: body.countedCashBase,
          cashVarianceBase: variance,
          notes: body.notes ?? shift.notes,
        },
      });
      if (Math.abs(variance) >= 1) {
        await createNotification({
          companyId: ctx.company.id,
          branchId: closed.branchId,
          category: 'SHIFT_VARIANCE',
          severity: Math.abs(variance) >= 50 ? 'CRITICAL' : 'WARN',
          title: `POS Cash ${variance < 0 ? 'Shortage' : 'Overage'}: ${closed.shiftNumber}`,
          message: `Shift ${closed.shiftNumber} closed by ${ctx.user.name} with variance ${ctx.company.baseCurrencyCode} ${variance.toFixed(2)} (Expected ${Number(closed.expectedCashBase).toFixed(2)}, Counted ${body.countedCashBase.toFixed(2)}).`,
          entityType: 'PosShift',
          entityId: closed.id,
          dedupeKey: `SHIFT_VARIANCE:${closed.id}`,
        });
      }
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'POS',
        action: 'POS_CLOSE_SHIFT',
        entityType: 'PosShift',
        entityId: closed.id,
        reference: closed.shiftNumber,
        details: {
          expectedCashBase: Number(closed.expectedCashBase),
          countedCashBase: body.countedCashBase,
          variance,
        },
      });
      return NextResponse.json({ shift: closed });
    }

    if (body.action === 'CASH_PAID_OUT') {
      const updatedShift = await prisma.$transaction(async (tx) => {
        const shift = await tx.posShift.findFirst({
          where: { id: body.shiftId, companyId: ctx.company.id, status: 'OPEN' },
        });
        if (!shift) throw new Error('Open POS shift not found.');
        await assertBranchAccess(ctx, shift.branchId);
        if (toNum(shift.expectedCashBase) < body.amountBase) {
          throw new Error('Cash paid out exceeds expected drawer cash balance.');
        }

        const cashAcc = await getSystemAccount(tx, ctx.company.id, 'CASH_ON_HAND');
        const targetAcc =
          body.kind === 'CASH_DROP'
            ? await getSystemAccount(tx, ctx.company.id, 'BANK_DEFAULT')
            : (await tx.account.findFirst({
                where: { companyId: ctx.company.id, type: 'EXPENSE', isActive: true },
                orderBy: { code: 'asc' },
              })) ?? cashAcc;

        const je = await postJournalEntry(tx, {
          companyId: ctx.company.id,
          entryDate: new Date(),
          reference: shift.shiftNumber,
          description: `${body.kind === 'CASH_DROP' ? 'POS Cash Drop' : 'POS Cash Paid Out'}: ${body.reason}`,
          sourceType: 'EXPENSE',
          sourceId: shift.id,
          currencyCode: ctx.company.baseCurrencyCode,
          exchangeRate: 1,
          createdById: ctx.user.id,
          lines: [
            {
              accountId: targetAcc.id,
              debitBase: body.amountBase,
              creditBase: 0,
              description: `${body.kind} (${shift.shiftNumber}) - ${body.reason}`,
              branchId: shift.branchId,
            },
            {
              accountId: cashAcc.id,
              debitBase: 0,
              creditBase: body.amountBase,
              description: `Drawer Cash Out (${shift.shiftNumber})`,
              branchId: shift.branchId,
            },
          ],
        });

        const prevMovements = Array.isArray(shift.cashMovementsJson)
          ? (shift.cashMovementsJson as object[])
          : [];
        const nextMovements = [
          ...prevMovements,
          {
            id: `cm_${Date.now()}`,
            kind: body.kind,
            amountBase: body.amountBase,
            reason: body.reason,
            journalEntryId: je.id,
            by: ctx.user.name,
            at: new Date().toISOString(),
          },
        ];

        const saved = await tx.posShift.update({
          where: { id: shift.id },
          data: {
            cashPaidOutBase: { increment: body.amountBase },
            expectedCashBase: { decrement: body.amountBase },
            cashMovementsJson: nextMovements,
          },
        });

        await recordAudit(
          {
            companyId: ctx.company.id,
            userId: ctx.user.id,
            username: ctx.user.username,
            userName: ctx.user.name,
            sessionId: ctx.sessionId,
            ipAddress: ctx.ipAddress,
            module: 'POS',
            action: `POS_${body.kind}`,
            entityType: 'PosShift',
            entityId: shift.id,
            reference: shift.shiftNumber,
            details: { amountBase: body.amountBase, reason: body.reason },
          },
          tx
        );

        return saved;
      });
      return NextResponse.json({ shift: updatedShift });
    }

    if (body.action === 'APPROVE_SHIFT') {
      const canApprove =
        hasModulePermission(ctx, 'POS', 'APPROVE') || ctx.permissions.canApproveTransactions;
      if (!canApprove) {
        return NextResponse.json(
          { error: 'Supervisor / Manager permission required to approve cash-up.' },
          { status: 403 }
        );
      }
      const shift = await prisma.posShift.findFirst({
        where: { id: body.shiftId, companyId: ctx.company.id, status: 'CLOSED' },
      });
      if (!shift) {
        return NextResponse.json({ error: 'Closed shift not found for approval.' }, { status: 404 });
      }
      if (
        shift.cashierId === ctx.user.id &&
        ctx.role !== 'SYSTEM_ADMIN' &&
        ctx.role !== 'BUSINESS_OWNER'
      ) {
        return NextResponse.json(
          { error: 'Segregation of Duties: cashier cannot approve their own shift cash-up.' },
          { status: 403 }
        );
      }
      const approved = await prisma.posShift.update({
        where: { id: shift.id },
        data: {
          supervisorApprovedById: ctx.user.id,
          supervisorApprovedByName: ctx.user.name,
          supervisorApprovedAt: new Date(),
          supervisorNotes: body.notes ?? 'Approved',
        },
      });
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'POS',
        action: 'POS_APPROVE_SHIFT',
        entityType: 'PosShift',
        entityId: approved.id,
        reference: approved.shiftNumber,
        details: { variance: Number(approved.cashVarianceBase ?? 0) },
      });
      return NextResponse.json({ shift: approved });
    }

    if (body.action === 'VOID') {
      const canVoid =
        hasModulePermission(ctx, 'POS', 'REVERSE') ||
        hasModulePermission(ctx, 'POS', 'APPROVE') ||
        ctx.permissions.canApproveTransactions ||
        ctx.permissions.canProcessCreditNotes ||
        ctx.role === 'SALES_MANAGER' ||
        ctx.role === 'BUSINESS_OWNER' ||
        ctx.role === 'SYSTEM_ADMIN';
      if (!canVoid) {
        return NextResponse.json(
          { error: 'Manager / Supervisor authorisation required to void POS receipts.' },
          { status: 403 }
        );
      }

      const voided = await prisma.$transaction(async (tx) => {
        const orig = await tx.posSale.findFirst({
          where: { id: body.originalSaleId, companyId: ctx.company.id },
          include: { lines: true, payments: true, shift: true },
        });
        if (!orig) throw new Error('POS receipt not found.');
        await assertBranchAccess(ctx, orig.branchId);
        if (orig.status === 'VOIDED') throw new Error('Receipt has already been voided.');
        if (orig.status === 'REFUNDED') throw new Error('Refunded receipts cannot be voided.');
        if (orig.shift.status !== 'OPEN') {
          throw new Error('Cannot void a receipt from a closed shift; issue a Credit Note return instead.');
        }

        for (const l of orig.lines) {
          const prod = await tx.product.findUnique({ where: { id: l.productId } });
          if (prod && !prod.isService) {
            const unitCost =
              toNum(l.qty) > 0 ? round2(toNum(l.costBase) / toNum(l.qty)) : toNum(prod.buyingPrice);
            await receiveStock(tx, {
              companyId: ctx.company.id,
              productId: l.productId,
              warehouseId: orig.warehouseId,
              qty: toNum(l.qty),
              unitCostBase: unitCost,
              movementType: 'CREDIT_RETURN_IN',
              referenceNumber: `VOID-${orig.receiptNumber}`,
              sourceType: 'POS_VOID',
              sourceId: orig.receiptNumber,
              notes: `Void ${orig.receiptNumber}: ${body.reason}`,
              userId: ctx.user.id,
            });
          }
        }

        let revJeId: string | null = null;
        let revJeNum: string | null = null;
        if (orig.journalEntryId) {
          const revJe = await reverseJournalEntry(
            tx,
            ctx.company.id,
            orig.journalEntryId,
            ctx.user.id,
            `POS Void ${orig.receiptNumber}: ${body.reason}`
          );
          revJeId = revJe.id;
          revJeNum = revJe.entryNumber;
        }

        const creditPaidBase = orig.payments
          .filter((p) => p.paymentMethod === 'CREDIT_ACCOUNT')
          .reduce((s, p) => s + toNum(p.amountBase), 0);
        if (creditPaidBase > 0 && orig.customerId) {
          await tx.customer.update({
            where: { id: orig.customerId },
            data: { currentBalanceBase: { decrement: round2(creditPaidBase) } },
          });
        }

        const cashPaidBase = orig.payments
          .filter((p) => p.paymentMethod === 'CASH')
          .reduce((s, p) => s + toNum(p.amountBase), 0);

        await tx.posShift.update({
          where: { id: orig.shiftId },
          data: {
            totalSalesBase: { decrement: toNum(orig.totalBase) },
            expectedCashBase: { decrement: round2(cashPaidBase) },
          },
        });

        const updatedSale = await tx.posSale.update({
          where: { id: orig.id },
          data: {
            status: 'VOIDED',
            voidedAt: new Date(),
            voidedById: ctx.user.id,
            voidReason: body.reason,
          },
        });

        await recordSyncedPosLifecycleEvent({
          tx,
          companyId: ctx.company.id,
          branchId: orig.branchId,
          posSaleId: orig.id,
          receiptNumber: orig.receiptNumber,
          clientTxId: orig.id,
          eventType: 'POS_VOID',
          journalEntryId: revJeId,
          journalEntryNumber: revJeNum,
          totalBase: -toNum(orig.totalBase),
          taxBase: -round2(toNum(orig.taxForeign) * toNum(orig.exchangeRate)),
          payments: orig.payments.map((p) => ({
            paymentMethod: p.paymentMethod,
            amountBase: -toNum(p.amountBase),
          })),
        });

        await recordAudit(
          {
            companyId: ctx.company.id,
            userId: ctx.user.id,
            username: ctx.user.username,
            userName: ctx.user.name,
            sessionId: ctx.sessionId,
            ipAddress: ctx.ipAddress,
            module: 'POS',
            action: 'POS_VOID_SALE',
            entityType: 'PosSale',
            entityId: orig.id,
            reference: orig.receiptNumber,
            details: { reason: body.reason, totalBase: toNum(orig.totalBase) },
          },
          tx
        );

        return updatedSale;
      });

      await createNotification({
        companyId: ctx.company.id,
        branchId: voided.branchId,
        category: 'REFUND_VOID',
        severity: 'WARN',
        title: `POS Sale Voided: ${voided.receiptNumber}`,
        message: `Receipt ${voided.receiptNumber} (${ctx.company.baseCurrencyCode} ${toNum(voided.totalBase).toFixed(2)}) voided by ${ctx.user.name}. Reason: ${body.reason}`,
        entityType: 'PosSale',
        entityId: voided.id,
        dedupeKey: `VOID:${voided.id}`,
      });

      return NextResponse.json({ sale: voided });
    }

    if (body.action === 'REFUND') {
      const canRefund =
        hasModulePermission(ctx, 'CREDIT_NOTES', 'CREATE') ||
        ctx.permissions.canProcessCreditNotes ||
        ctx.permissions.canApproveTransactions ||
        ctx.role === 'SALES_MANAGER' ||
        ctx.role === 'BUSINESS_OWNER' ||
        ctx.role === 'SYSTEM_ADMIN';
      if (!canRefund && body.lines === undefined) {
        // Still allow cashier shift refund if POS:CREATE/POST is granted, audited & notified
      }

      const refund = await prisma.$transaction(async (tx) => {
        const shift = await tx.posShift.findFirst({
          where: { id: body.shiftId, companyId: ctx.company.id, status: 'OPEN' },
        });
        if (!shift) throw new Error('An open POS shift is required to process refunds.');
        await assertBranchAccess(ctx, shift.branchId);
        const orig = await tx.posSale.findFirst({
          where: { id: body.originalSaleId, companyId: ctx.company.id },
          include: { lines: true, payments: true },
        });
        if (!orig) throw new Error('Original POS receipt not found.');
        if (orig.status === 'VOIDED') throw new Error('Voided receipt cannot be refunded.');
        if (orig.status === 'REFUNDED') throw new Error('This POS receipt has already been refunded.');

        // Share unified Credit Note / Returns sequence with 263 Accounts
        const receiptNumber = await nextDocumentNumber(tx, ctx.company.id, 'CREDIT_NOTE');
        let restockCostBase = 0;

        const partialMap = body.lines
          ? new Map(body.lines.map((l) => [l.productId, l.qty]))
          : null;

        const targetOrigLines = orig.lines.filter(
          (l) => !partialMap || (partialMap.get(l.productId) ?? 0) > 0
        );
        if (targetOrigLines.length === 0) {
          throw new Error('Select at least one valid line item from the original receipt to refund.');
        }

        let subtotalForeign = 0;
        let taxForeign = 0;
        let totalForeign = 0;
        const refundLineRecords = [];

        for (const l of targetOrigLines) {
          const origQty = toNum(l.qty);
          const returnQty = partialMap ? Math.min(origQty, partialMap.get(l.productId) ?? 0) : origQty;
          if (returnQty <= 0) continue;

          const ratio = origQty > 0 ? returnQty / origQty : 1;
          const lineTotalF = round2(toNum(l.lineTotalForeign) * ratio);
          const taxRate = toNum(l.taxRate);
          const lineSubF = taxRate > 0 ? round2(lineTotalF / (1 + taxRate / 100)) : lineTotalF;
          const lineTaxF = round2(lineTotalF - lineSubF);
          subtotalForeign = round2(subtotalForeign + lineSubF);
          taxForeign = round2(taxForeign + lineTaxF);
          totalForeign = round2(totalForeign + lineTotalF);

          let lineCostBase = 0;
          const prod = await tx.product.findUnique({ where: { id: l.productId } });
          if (prod && !prod.isService) {
            const unitCost = origQty > 0 ? round2(toNum(l.costBase) / origQty) : toNum(prod.buyingPrice);
            const rec = await receiveStock(tx, {
              companyId: ctx.company.id,
              productId: l.productId,
              warehouseId: orig.warehouseId,
              qty: returnQty,
              unitCostBase: unitCost,
              movementType: 'CREDIT_RETURN_IN',
              referenceNumber: receiptNumber,
              sourceType: 'POS_REFUND',
              sourceId: receiptNumber,
              notes: `POS Refund ${receiptNumber} (${body.reason})`,
              userId: ctx.user.id,
            });
            lineCostBase = rec.totalCostBase;
            restockCostBase = round2(restockCostBase + rec.totalCostBase);
          }

          refundLineRecords.push({
            productId: l.productId,
            itemCode: l.itemCode,
            description: l.description,
            qty: returnQty,
            unitPriceForeign: l.unitPriceForeign,
            discountPct: l.discountPct,
            taxRate: l.taxRate,
            lineTotalForeign: lineTotalF,
            costBase: lineCostBase,
          });
        }

        const subtotalBase = convertForeignToBase(subtotalForeign, toNum(orig.exchangeRate));
        const taxBase = convertForeignToBase(taxForeign, toNum(orig.exchangeRate));
        const totalBase = round2(subtotalBase + taxBase);

        const cashAcc = await getSystemAccount(tx, ctx.company.id, 'CASH_ON_HAND');
        const salesAcc = await getSystemAccount(tx, ctx.company.id, 'SALES_REVENUE');
        const vatOut = await getSystemAccount(tx, ctx.company.id, 'VAT_OUTPUT');
        const cogsAcc = await getSystemAccount(tx, ctx.company.id, 'COGS');
        const invAcc = await getSystemAccount(tx, ctx.company.id, 'INVENTORY_ASSET');

        const jeLines = [
          { accountId: salesAcc.id, debitBase: subtotalBase, creditBase: 0, description: `POS Refund ${receiptNumber}`, branchId: orig.branchId },
          { accountId: cashAcc.id, debitBase: 0, creditBase: totalBase, description: `POS Cash Refund ${receiptNumber}`, branchId: orig.branchId },
        ];
        if (taxBase > 0) {
          jeLines.push({ accountId: vatOut.id, debitBase: taxBase, creditBase: 0, description: `VAT Output Reversal ${receiptNumber}`, branchId: orig.branchId });
        }
        if (restockCostBase > 0) {
          jeLines.push(
            { accountId: invAcc.id, debitBase: restockCostBase, creditBase: 0, description: `Inventory Restock ${receiptNumber}`, branchId: orig.branchId },
            { accountId: cogsAcc.id, debitBase: 0, creditBase: restockCostBase, description: `COGS Reversal ${receiptNumber}`, branchId: orig.branchId }
          );
        }

        const je = await postJournalEntry(tx, {
          companyId: ctx.company.id,
          entryDate: new Date(),
          reference: receiptNumber,
          description: `POS Refund ${receiptNumber} (Ref ${orig.receiptNumber})`,
          sourceType: 'POS_REFUND',
          sourceId: receiptNumber,
          currencyCode: orig.currencyCode,
          exchangeRate: toNum(orig.exchangeRate),
          createdById: ctx.user.id,
          lines: jeLines,
        });

        await tx.posSale.update({
          where: { id: orig.id },
          data: { status: partialMap ? 'PARTIALLY_REFUNDED' : 'REFUNDED' },
        });
        await tx.posShift.update({
          where: { id: shift.id },
          data: {
            totalRefundsBase: { increment: totalBase },
            expectedCashBase: { decrement: totalBase },
          },
        });

        const termsSnapshot = await getActiveTermsSnapshotText(ctx.company.id, tx);

        const createdRef = await tx.posSale.create({
          data: {
            companyId: ctx.company.id,
            receiptNumber,
            shiftId: shift.id,
            saleType: 'REFUND',
            originalSaleId: orig.id,
            customerId: orig.customerId,
            branchId: orig.branchId,
            warehouseId: orig.warehouseId,
            cashierId: ctx.user.id,
            salesmanCode: orig.salesmanCode,
            salesmanName: orig.salesmanName,
            currencyCode: orig.currencyCode,
            exchangeRate: orig.exchangeRate,
            subtotalForeign,
            discountForeign: 0,
            taxForeign,
            totalForeign,
            totalBase,
            cogsBase: restockCostBase,
            journalEntryId: je.id,
            notes: body.reason,
            termsSnapshot,
            lines: { create: refundLineRecords },
            payments: {
              create: [
                {
                  paymentMethod: 'CASH',
                  amountForeign: totalForeign,
                  amountBase: totalBase,
                },
              ],
            },
          },
          include: {
            lines: true,
            payments: true,
            customer: {
              select: {
                id: true,
                code: true,
                name: true,
                phone: true,
                email: true,
                taxNumber: true,
                vatNumber: true,
                billingAddress: true,
              },
            },
            branch: { select: { id: true, code: true, name: true } },
            warehouse: { select: { id: true, code: true, name: true } },
          },
        });

        await recordSyncedPosLifecycleEvent({
          tx,
          companyId: ctx.company.id,
          branchId: orig.branchId,
          posSaleId: createdRef.id,
          receiptNumber,
          clientTxId: createdRef.id,
          eventType: 'POS_REFUND',
          journalEntryId: je.id,
          journalEntryNumber: je.entryNumber,
          totalBase: -totalBase,
          taxBase: -taxBase,
          payments: [{ paymentMethod: 'CASH', amountBase: -totalBase }],
        });

        await recordAudit(
          {
            companyId: ctx.company.id,
            userId: ctx.user.id,
            username: ctx.user.username,
            userName: ctx.user.name,
            sessionId: ctx.sessionId,
            ipAddress: ctx.ipAddress,
            module: 'POS',
            action: 'POS_REFUND',
            entityType: 'PosSale',
            entityId: createdRef.id,
            reference: receiptNumber,
            details: { originalSaleId: orig.id, totalBase, reason: body.reason },
          },
          tx
        );

        return createdRef;
      });

      await createNotification({
        companyId: ctx.company.id,
        branchId: refund.branchId,
        category: 'REFUND_VOID',
        severity: 'INFO',
        title: `POS Return / Credit Note: ${refund.receiptNumber}`,
        message: `Refund ${refund.receiptNumber} (${ctx.company.baseCurrencyCode} ${toNum(refund.totalBase).toFixed(2)}) processed by ${ctx.user.name}: ${body.reason}`,
        entityType: 'PosSale',
        entityId: refund.id,
        dedupeKey: `REFUND:${refund.id}`,
      });

      return NextResponse.json({ sale: refund }, { status: 201 });
    }

    if (body.action === 'DIRECT_RETURN') {
      const creditReturn = await prisma.$transaction(async (tx) => {
        const shift = await tx.posShift.findFirst({
          where: { id: body.shiftId, companyId: ctx.company.id, status: 'OPEN' },
        });
        if (!shift) throw new Error('An open POS shift is required to process returns or credit notes.');

        const company = await tx.company.findUnique({ where: { id: ctx.company.id } });
        if (!company) throw new Error('Company not found.');

        const effectiveSalesmanCode =
          ctx.role === 'SALESPERSON' || ctx.role === 'CASHIER'
            ? ctx.user.salesCode || body.salesmanCode || null
            : body.salesmanCode ?? null;
        const effectiveSalesmanName =
          ctx.role === 'SALESPERSON' || ctx.role === 'CASHIER'
            ? ctx.user.name
            : body.salesmanName ?? ctx.user.name;

        const restrictedSet = getRestrictedProductSet(company.salesmanSettingsJson, effectiveSalesmanCode);

        if (body.refundMethod === 'CREDIT_ACCOUNT' && !body.customerId) {
          throw new Error('Select a customer account for On Account Credit Note returns.');
        }

        const rateInfo = await resolveExchangeRate(ctx.company.id, body.currencyCode, new Date(), null, tx);
        // Share unified Credit Note / Returns sequence with 263 Accounts
        const receiptNumber = await nextDocumentNumber(tx, ctx.company.id, 'CREDIT_NOTE');

        let subtotalForeign = 0;
        let taxForeign = 0;
        let totalForeign = 0;
        let restockCostBase = 0;
        const lineRecords = [];

        for (const item of body.lines) {
          const prod = await tx.product.findFirst({
            where: { id: item.productId, companyId: ctx.company.id },
          });
          if (!prod) throw new Error('Product not found.');
          if (restrictedSet.has(prod.id)) {
            throw new Error(`Item ${prod.code} (${prod.name}) is restricted for ${effectiveSalesmanCode}.`);
          }

          const calc = calculateDocumentLine({
            qty: item.qty,
            unitPrice: item.unitPriceForeign,
            discountPct: item.discountPct,
            taxRate: company.vatEnabled ? item.taxRate : 0,
            pricingMode: body.pricingMode,
            overallDiscountPct: body.overallDiscountPct,
          });
          subtotalForeign += calc.lineSubtotalExcl;
          taxForeign += calc.lineTax;
          totalForeign += calc.lineTotalIncl;

          let lineCostBase = 0;
          if (!prod.isService) {
            const level = await tx.stockLevel.findUnique({
              where: {
                productId_warehouseId: { productId: prod.id, warehouseId: shift.warehouseId },
              },
            });
            const unitCost =
              level && toNum(level.weightedAvgCost) > 0
                ? toNum(level.weightedAvgCost)
                : toNum(prod.buyingPrice);
            const rec = await receiveStock(tx, {
              companyId: ctx.company.id,
              productId: prod.id,
              warehouseId: shift.warehouseId,
              qty: item.qty,
              unitCostBase: unitCost,
              movementType: 'CREDIT_RETURN_IN',
              referenceNumber: receiptNumber,
              sourceType: 'POS_REFUND',
              sourceId: receiptNumber,
              notes: `POS Return ${receiptNumber} (${body.reason})`,
              userId: ctx.user.id,
            });
            lineCostBase = rec.totalCostBase;
            restockCostBase = round2(restockCostBase + lineCostBase);
          }

          lineRecords.push({
            productId: prod.id,
            itemCode: prod.code,
            description: prod.name,
            qty: item.qty,
            unitPriceForeign: item.unitPriceForeign,
            discountPct: item.discountPct,
            taxRate: company.vatEnabled ? item.taxRate : 0,
            lineTotalForeign: calc.lineTotalIncl,
            costBase: lineCostBase,
          });
        }

        subtotalForeign = round2(subtotalForeign);
        taxForeign = round2(taxForeign);
        totalForeign = round2(totalForeign);

        const subtotalBase = convertForeignToBase(subtotalForeign, rateInfo.rateToBase);
        const taxBase = convertForeignToBase(taxForeign, rateInfo.rateToBase);
        const totalBase = round2(subtotalBase + taxBase);

        const { cashAcc, bankAcc, mobileMoneyAcc, debtorsAcc } = await resolvePosSettlementAccounts(
          tx,
          ctx.company.id
        );
        const salesAcc = await getSystemAccount(tx, ctx.company.id, 'SALES_REVENUE');
        const vatOut = await getSystemAccount(tx, ctx.company.id, 'VAT_OUTPUT');
        const cogsAcc = await getSystemAccount(tx, ctx.company.id, 'COGS');
        const invAcc = await getSystemAccount(tx, ctx.company.id, 'INVENTORY_ASSET');

        const jeLines: {
          accountId: string;
          debitBase: number;
          creditBase: number;
          description: string;
          customerId?: string | null;
        }[] = [
          {
            accountId: salesAcc.id,
            debitBase: subtotalBase,
            creditBase: 0,
            description: `POS Return / Credit Note ${receiptNumber}`,
            customerId: body.customerId ?? null,
          },
        ];

        const refundBucket = classifyPaymentMethod(body.refundMethod);
        if (refundBucket === 'CREDIT' && body.customerId) {
          jeLines.push({
            accountId: debtorsAcc.id,
            debitBase: 0,
            creditBase: totalBase,
            description: `POS On-Account Credit Note ${receiptNumber}`,
            customerId: body.customerId,
          });
          await tx.customer.update({
            where: { id: body.customerId },
            data: { currentBalanceBase: { decrement: totalBase } },
          });
        } else if (refundBucket === 'CASH') {
          jeLines.push({
            accountId: cashAcc.id,
            debitBase: 0,
            creditBase: totalBase,
            description: `POS Cash Refund ${receiptNumber}`,
          });
        } else if (refundBucket === 'MOBILE_MONEY') {
          jeLines.push({
            accountId: mobileMoneyAcc.id,
            debitBase: 0,
            creditBase: totalBase,
            description: `POS Mobile Money (${body.refundMethod}) Refund ${receiptNumber}`,
          });
        } else {
          jeLines.push({
            accountId: bankAcc.id,
            debitBase: 0,
            creditBase: totalBase,
            description: `POS Bank/Card (${body.refundMethod}) Refund ${receiptNumber}`,
          });
        }

        if (taxBase > 0) {
          jeLines.push({
            accountId: vatOut.id,
            debitBase: taxBase,
            creditBase: 0,
            description: `VAT Output Reversal ${receiptNumber}`,
          });
        }
        if (restockCostBase > 0) {
          jeLines.push(
            { accountId: invAcc.id, debitBase: restockCostBase, creditBase: 0, description: `Inventory Restock ${receiptNumber}` },
            { accountId: cogsAcc.id, debitBase: 0, creditBase: restockCostBase, description: `COGS Reversal ${receiptNumber}` }
          );
        }

        const je = await postJournalEntry(tx, {
          companyId: ctx.company.id,
          entryDate: new Date(),
          reference: receiptNumber,
          description: `POS Return ${receiptNumber} (${body.reason})`,
          sourceType: 'POS_REFUND',
          sourceId: receiptNumber,
          currencyCode: body.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          createdById: ctx.user.id,
          lines: jeLines,
        });

        await tx.posShift.update({
          where: { id: shift.id },
          data: {
            totalRefundsBase: { increment: totalBase },
            expectedCashBase:
              body.refundMethod === 'CASH' ? { decrement: totalBase } : undefined,
          },
        });

        const returnTermsSnapshot = await getActiveTermsSnapshotText(ctx.company.id, tx);

        const createdReturn = await tx.posSale.create({
          data: {
            companyId: ctx.company.id,
            receiptNumber,
            shiftId: shift.id,
            saleType: 'REFUND',
            customerId: body.customerId ?? null,
            branchId: shift.branchId,
            warehouseId: shift.warehouseId,
            cashierId: ctx.user.id,
            salesmanCode: effectiveSalesmanCode,
            salesmanName: effectiveSalesmanName,
            currencyCode: body.currencyCode,
            exchangeRate: rateInfo.rateToBase,
            subtotalForeign,
            discountForeign: 0,
            taxForeign,
            totalForeign,
            totalBase,
            cogsBase: restockCostBase,
            journalEntryId: je.id,
            termsSnapshot: returnTermsSnapshot,
            notes: body.reason,
            lines: { create: lineRecords },
            payments: {
              create: [
                {
                  paymentMethod: body.refundMethod,
                  amountForeign: totalForeign,
                  amountBase: totalBase,
                },
              ],
            },
          },
          include: {
            lines: true,
            payments: true,
            customer: {
              select: {
                id: true,
                code: true,
                name: true,
                phone: true,
                email: true,
                taxNumber: true,
                vatNumber: true,
                billingAddress: true,
              },
            },
            branch: { select: { id: true, code: true, name: true } },
            warehouse: { select: { id: true, code: true, name: true } },
          },
        });

        await recordSyncedPosLifecycleEvent({
          tx,
          companyId: ctx.company.id,
          branchId: shift.branchId,
          posSaleId: createdReturn.id,
          receiptNumber,
          clientTxId: createdReturn.id,
          eventType: 'POS_DIRECT_RETURN',
          journalEntryId: je.id,
          journalEntryNumber: je.entryNumber,
          totalBase: -totalBase,
          taxBase: -taxBase,
          payments: [{ paymentMethod: body.refundMethod, amountBase: -totalBase }],
        });

        await recordAudit(
          {
            companyId: ctx.company.id,
            userId: ctx.user.id,
            userName: ctx.user.name,
            action: 'POS_DIRECT_RETURN',
            entityType: 'PosSale',
            entityId: createdReturn.id,
            reference: receiptNumber,
            details: { totalForeign, totalBase, refundMethod: body.refundMethod, reason: body.reason },
          },
          tx
        );

        return createdReturn;
      });

      return NextResponse.json({ sale: creditReturn }, { status: 201 });
    }

    if (body.action === 'SYNC_OFFLINE') {
      const results: { clientTxId: string | null; ok: boolean; receiptNumber?: string; deduplicated?: boolean; error?: string }[] = [];
      for (const txItem of body.transactions) {
        try {
          const out = await executePosSaleWithIntegration({ ctx, saleReq: txItem });
          results.push({
            clientTxId: txItem.clientTxId ?? null,
            ok: true,
            receiptNumber: out.sale.receiptNumber,
            deduplicated: out.deduplicated,
          });
        } catch (err) {
          results.push({
            clientTxId: txItem.clientTxId ?? null,
            ok: false,
            error: err instanceof Error ? err.message : 'Sync error',
          });
        }
      }
      return NextResponse.json({ results });
    }

    // SALE
    const result = await executePosSaleWithIntegration({ ctx, saleReq: body });
    return NextResponse.json({ sale: result.sale, deduplicated: result.deduplicated }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
