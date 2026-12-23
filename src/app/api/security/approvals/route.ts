import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { hasModulePermission, requireModuleAuth } from '@/lib/auth';
import { ensureApprovalRules, logSecurityEvent } from '@/lib/security';
import { createOrPostSalesDocument } from '@/lib/accounting/sales-posting';
import { createOrPostPurchaseDocument, postSupplierPayment } from '@/lib/accounting/purchasing-posting';
import { postJournalEntry } from '@/lib/accounting/ledger';
import { issueStock, receiveStock } from '@/lib/accounting/inventory';
import { nextDocumentNumber } from '@/lib/sequence';
import { recordAudit } from '@/lib/audit';
import { round2 } from '@/lib/money';
import type { ModuleKey } from '@/lib/permissions';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('FINANCIAL_REPORTS', 'VIEW', { allowReadOnlyLookup: true });
    const status = req.nextUrl.searchParams.get('status');

    const [rules, requests] = await Promise.all([
      ensureApprovalRules(ctx.company.id),
      prisma.approvalRequest.findMany({
        where: {
          companyId: ctx.company.id,
          ...(status ? { status } : {}),
        },
        orderBy: { requestedAt: 'desc' },
        take: 150,
      }),
    ]);

    return NextResponse.json({
      rules: rules.map((r) => ({
        ...r,
        thresholdBase: Number(r.thresholdBase),
        maxDiscountPct: r.maxDiscountPct !== null ? Number(r.maxDiscountPct) : null,
      })),
      requests: requests.map((reqRow) => ({
        ...reqRow,
        amountBase: Number(reqRow.amountBase),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const updateRuleSchema = z.object({
  id: z.string(),
  enabled: z.boolean().optional(),
  thresholdBase: z.number().min(0).optional(),
  maxDiscountPct: z.number().min(0).max(100).nullable().optional(),
  requiredLevel: z.number().int().min(1).max(3).optional(),
  preventSelfApproval: z.boolean().optional(),
  approverRolesJson: z.array(z.string()).optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('SYSTEM_SETTINGS', 'CONFIGURE');
    const body = updateRuleSchema.parse(await req.json());

    const existing = await prisma.approvalRule.findFirst({
      where: { id: body.id, companyId: ctx.company.id },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Approval rule not found.' }, { status: 404 });
    }

    const updated = await prisma.approvalRule.update({
      where: { id: existing.id },
      data: {
        enabled: body.enabled ?? existing.enabled,
        thresholdBase: body.thresholdBase ?? existing.thresholdBase,
        maxDiscountPct:
          body.maxDiscountPct !== undefined ? body.maxDiscountPct : existing.maxDiscountPct,
        requiredLevel: body.requiredLevel ?? existing.requiredLevel,
        preventSelfApproval: body.preventSelfApproval ?? existing.preventSelfApproval,
        approverRolesJson:
          body.approverRolesJson !== undefined
            ? (body.approverRolesJson as object)
            : (existing.approverRolesJson as object | undefined),
      },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'SYSTEM_SETTINGS',
      action: 'UPDATE_APPROVAL_RULE',
      entityType: 'ApprovalRule',
      entityId: updated.id,
      reference: updated.actionType,
      oldValues: {
        enabled: existing.enabled,
        thresholdBase: Number(existing.thresholdBase),
        preventSelfApproval: existing.preventSelfApproval,
      },
      newValues: {
        enabled: updated.enabled,
        thresholdBase: Number(updated.thresholdBase),
        preventSelfApproval: updated.preventSelfApproval,
      },
    });

    return NextResponse.json({ rule: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

const decideApprovalSchema = z.object({
  requestId: z.string(),
  decision: z.enum(['APPROVE', 'REJECT']),
  notes: z.string().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('FINANCIAL_REPORTS', 'VIEW', { allowReadOnlyLookup: true });
    const body = decideApprovalSchema.parse(await req.json());

    const reqRow = await prisma.approvalRequest.findFirst({
      where: { id: body.requestId, companyId: ctx.company.id },
    });
    if (!reqRow) {
      return NextResponse.json({ error: 'Approval request not found.' }, { status: 404 });
    }
    if (reqRow.status !== 'PENDING') {
      return NextResponse.json({ error: `Request is already ${reqRow.status}.` }, { status: 400 });
    }

    const opNeed = body.decision === 'APPROVE' ? 'APPROVE' : 'REJECT';
    const modKey = (reqRow.module || 'JOURNALS') as ModuleKey;
    const canDecide =
      hasModulePermission(ctx, modKey, opNeed) || ctx.permissions.canApproveTransactions;

    if (!canDecide) {
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: modKey,
        action: 'SECURITY_APPROVAL_DENIED',
        entityType: 'ApprovalRequest',
        entityId: reqRow.id,
        reference: reqRow.reference ?? reqRow.actionType,
      });
      return NextResponse.json(
        { error: `Permission denied: you do not have ${opNeed} authority for ${modKey}.` },
        { status: 403 }
      );
    }

    const rule = await prisma.approvalRule.findUnique({
      where: {
        companyId_actionType: { companyId: ctx.company.id, actionType: reqRow.actionType },
      },
    });
    const preventSelf = rule ? rule.preventSelfApproval : true;

    // Enforce Segregation of Duties (SoD)
    if (preventSelf && reqRow.requestedById === ctx.user.id) {
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: modKey,
        action: 'SECURITY_SOD_VIOLATION',
        entityType: 'ApprovalRequest',
        entityId: reqRow.id,
        reference: reqRow.actionType,
        details: { message: 'User attempted self-approval of own transaction' },
      });
      await logSecurityEvent({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        route: '/api/security/approvals',
        message: `Segregation of Duties violation: ${ctx.user.name} attempted to ${body.decision} their own ${reqRow.actionType}`,
        ipAddress: ctx.ipAddress,
      });
      return NextResponse.json(
        {
          error:
            'Segregation of Duties violation: you cannot approve or reject your own transaction.',
        },
        { status: 403 }
      );
    }

    if (body.decision === 'REJECT') {
      const rejected = await prisma.approvalRequest.update({
        where: { id: reqRow.id },
        data: {
          status: 'REJECTED',
          reviewedById: ctx.user.id,
          reviewedByName: ctx.user.name,
          reviewedAt: new Date(),
          reviewNotes: body.notes ?? 'Rejected by approver',
        },
      });
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: modKey,
        action: 'APPROVAL_REJECTED',
        entityType: 'ApprovalRequest',
        entityId: reqRow.id,
        reference: reqRow.reference ?? reqRow.actionType,
        details: { requestedBy: reqRow.requestedByName, notes: body.notes },
      });
      return NextResponse.json({ request: rejected });
    }

    // APPROVE + Execute transaction atomically
    const payload = reqRow.payloadJson as Record<string, unknown>;
    const executed = await prisma.$transaction(async (tx) => {
      let entityId = reqRow.entityId;

      if (reqRow.actionType === 'SUPPLIER_PAYMENT') {
        const pay = await postSupplierPayment(tx, {
          companyId: ctx.company.id,
          userId: reqRow.requestedById,
          userName: reqRow.requestedByName,
          supplierId: String(payload.supplierId),
          paymentDate: new Date(String(payload.paymentDate)),
          bankAccountId: (payload.bankAccountId as string | null) ?? null,
          paymentMethod: payload.paymentMethod as never,
          reference: (payload.reference as string | null) ?? null,
          currencyCode: String(payload.currencyCode || 'USD'),
          overrideExchangeRate: (payload.overrideExchangeRate as number | null) ?? null,
          amountForeign: Number(payload.amountForeign),
          notes: `Approved by ${ctx.user.name}${body.notes ? `: ${body.notes}` : ''}`,
          allocations: (payload.allocations as { purchaseDocumentId: string; amountForeign: number }[]) ?? [],
        });
        entityId = pay.id;
      } else if (reqRow.actionType === 'JOURNAL_ENTRY') {
        const je = await postJournalEntry(tx, {
          companyId: ctx.company.id,
          entryDate: new Date(String(payload.entryDate)),
          reference: payload.reference as string | undefined,
          description: String(payload.description),
          sourceType: (payload.sourceType as never) ?? 'MANUAL',
          currencyCode: String(payload.currencyCode || 'USD'),
          exchangeRate: Number(payload.rateToBase ?? 1),
          createdById: reqRow.requestedById,
          approvedById: ctx.user.id,
          lines: payload.lines as never[],
        });
        entityId = je.id;
      } else if (
        reqRow.actionType === 'CREDIT_NOTE' ||
        reqRow.actionType === 'EXCESS_DISCOUNT'
      ) {
        const doc = await createOrPostSalesDocument(tx, {
          companyId: ctx.company.id,
          userId: reqRow.requestedById,
          userName: reqRow.requestedByName,
          docType: payload.docType as never,
          docDate: new Date(String(payload.docDate)),
          dueDate: payload.dueDate ? new Date(String(payload.dueDate)) : null,
          expiryDate: payload.expiryDate ? new Date(String(payload.expiryDate)) : null,
          branchId: String(payload.branchId),
          warehouseId: String(payload.warehouseId),
          customerId: String(payload.customerId),
          salespersonId: reqRow.requestedById,
          salesCode: (payload.salesCode as string | null) ?? null,
          reference: (payload.reference as string | null) ?? null,
          sourceDocumentId: (payload.sourceDocumentId as string | null) ?? null,
          reason: (payload.reason as string | null) ?? null,
          currencyCode: String(payload.currencyCode || 'USD'),
          overrideExchangeRate: (payload.overrideExchangeRate as number | null) ?? null,
          pricingMode: (payload.pricingMode as never) ?? 'EXCLUSIVE',
          overallDiscountPct: Number(payload.overallDiscountPct ?? 0),
          restockItems: Boolean(payload.restockItems ?? true),
          notes: (payload.notes as string | null) ?? null,
          terms: (payload.terms as string | null) ?? null,
          customerSnapshotJson: (payload.customerSnapshotJson as Record<string, string | null> | null) ?? null,
          postImmediately: Boolean(payload.postImmediately ?? true),
          allowNegativeStockOverride: false,
          lines: payload.lines as never[],
          immediatePayment: (payload.immediatePayment as never) ?? null,
        });
        entityId = doc.id;
      } else if (reqRow.actionType === 'PURCHASE_ORDER') {
        const po = await createOrPostPurchaseDocument(tx, {
          companyId: ctx.company.id,
          userId: reqRow.requestedById,
          userName: reqRow.requestedByName,
          docType: payload.docType as never,
          docDate: new Date(String(payload.docDate)),
          dueDate: payload.dueDate ? new Date(String(payload.dueDate)) : null,
          branchId: String(payload.branchId),
          warehouseId: String(payload.warehouseId),
          supplierId: String(payload.supplierId),
          reference: (payload.reference as string | null) ?? null,
          sourceDocumentId: (payload.sourceDocumentId as string | null) ?? null,
          currencyCode: String(payload.currencyCode || 'USD'),
          overrideExchangeRate: (payload.overrideExchangeRate as number | null) ?? null,
          pricingMode: (payload.pricingMode as never) ?? 'EXCLUSIVE',
          notes: (payload.notes as string | null) ?? null,
          postImmediately: Boolean(payload.postImmediately ?? false),
          lines: payload.lines as never[],
        });
        entityId = po.id;
      } else if (reqRow.actionType === 'PRICE_CHANGE') {
        const updatedProd = await tx.product.update({
          where: { id: String(payload.productId), companyId: ctx.company.id },
          data: {
            sellingPrice: payload.sellingPrice !== undefined ? Number(payload.sellingPrice) : undefined,
            wholesalePrice: payload.wholesalePrice !== undefined ? Number(payload.wholesalePrice) : undefined,
            retailPrice: payload.retailPrice !== undefined ? Number(payload.retailPrice) : undefined,
          },
        });
        await tx.productPriceHistory.create({
          data: {
            productId: updatedProd.id,
            oldBuyingPrice: updatedProd.buyingPrice,
            newBuyingPrice: updatedProd.buyingPrice,
            oldSellingPrice: Number(payload.oldSellingPrice ?? updatedProd.sellingPrice),
            newSellingPrice: updatedProd.sellingPrice,
            changedByName: `${reqRow.requestedByName} (Approved by ${ctx.user.name})`,
          },
        });
        entityId = updatedProd.id;
      } else if (reqRow.actionType === 'STOCK_ADJUSTMENT') {
        const docNumber = await nextDocumentNumber(tx, ctx.company.id, 'STOCK_OP');
        const opLines = payload.lines as {
          productId: string;
          qty: number;
          unitCostBase?: number | null;
          isDamaged?: boolean;
        }[];
        const fromWh = String(payload.fromWarehouseId);
        let totalImpact = 0;
        for (const l of opLines) {
          if (l.qty >= 0) {
            const res = await receiveStock(tx, {
              companyId: ctx.company.id,
              productId: l.productId,
              warehouseId: fromWh,
              qty: l.qty,
              unitCostBase: l.unitCostBase ?? 0,
              movementType: 'ADJUSTMENT_IN',
              referenceNumber: docNumber,
              sourceType: 'STOCK_OP',
              sourceId: docNumber,
              notes: String(payload.reason || 'Approved Stock Adjustment'),
              userId: reqRow.requestedById,
            });
            totalImpact = round2(totalImpact + res.totalCostBase);
          } else {
            const res = await issueStock(tx, {
              companyId: ctx.company.id,
              productId: l.productId,
              warehouseId: fromWh,
              qty: Math.abs(l.qty),
              movementType: 'ADJUSTMENT_OUT',
              referenceNumber: docNumber,
              sourceType: 'STOCK_OP',
              sourceId: docNumber,
              notes: String(payload.reason || 'Approved Stock Adjustment'),
              userId: reqRow.requestedById,
              isDamaged: Boolean(l.isDamaged),
            });
            totalImpact = round2(totalImpact + res.totalCostBase);
          }
        }
        entityId = docNumber;
        void totalImpact;
      }

      const updatedReq = await tx.approvalRequest.update({
        where: { id: reqRow.id },
        data: {
          status: 'EXECUTED',
          entityId: entityId ?? reqRow.entityId,
          reviewedById: ctx.user.id,
          reviewedByName: ctx.user.name,
          reviewedAt: new Date(),
          executedAt: new Date(),
          reviewNotes: body.notes ?? 'Approved and executed',
        },
      });
      return updatedReq;
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: modKey,
      action: 'APPROVAL_APPROVED_AND_EXECUTED',
      entityType: 'ApprovalRequest',
      entityId: reqRow.id,
      reference: reqRow.reference ?? reqRow.actionType,
      details: { requestedBy: reqRow.requestedByName, amountBase: Number(reqRow.amountBase) },
    });

    return NextResponse.json({ request: executed });
  } catch (err) {
    return handleApiError(err);
  }
}
