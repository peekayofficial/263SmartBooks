import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { StockOperationType } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { checkRequiresApproval, createNotification } from '@/lib/security';
import { nextDocumentNumber } from '@/lib/sequence';
import { issueStock, receiveStock } from '@/lib/accounting/inventory';
import { getSystemAccount, postJournalEntry } from '@/lib/accounting/ledger';
import { recordAudit } from '@/lib/audit';
import { round2, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('INVENTORY', 'VIEW');
    const productId = req.nextUrl.searchParams.get('productId');

    const [operations, movements] = await Promise.all([
      prisma.stockOperation.findMany({
        where: { companyId: ctx.company.id },
        include: {
          fromWarehouse: { select: { id: true, code: true, name: true } },
          toWarehouse: { select: { id: true, code: true, name: true } },
          lines: {
            include: {
              product: { select: { id: true, code: true, name: true, unit: true } },
            },
          },
        },
        orderBy: [{ opDate: 'desc' }, { createdAt: 'desc' }],
        take: 100,
      }),
      prisma.stockMovement.findMany({
        where: {
          companyId: ctx.company.id,
          ...(productId ? { productId } : {}),
        },
        include: {
          product: { select: { id: true, code: true, name: true } },
          warehouse: { select: { id: true, code: true, name: true } },
          user: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 150,
      }),
    ]);

    return NextResponse.json({
      operations: operations.map((op) => ({
        ...op,
        lines: op.lines.map((l) => ({
          ...l,
          systemQty: Number(l.systemQty),
          qtyChange: Number(l.qtyChange),
          unitCostBase: Number(l.unitCostBase),
          totalCostBase: Number(l.totalCostBase),
        })),
      })),
      movements: movements.map((m) => ({
        ...m,
        qtyChange: Number(m.qtyChange),
        unitCostBase: Number(m.unitCostBase),
        totalCostBase: Number(m.totalCostBase),
        balanceAfter: Number(m.balanceAfter),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const stockOpSchema = z.object({
  operationType: z.nativeEnum(StockOperationType),
  opDate: z.string(),
  fromWarehouseId: z.string(),
  toWarehouseId: z.string().optional().nullable(),
  reason: z.string().min(2),
  lines: z
    .array(
      z.object({
        productId: z.string(),
        qty: z.number(), // For ADJUSTMENT: signed (+/-); for TRANSFER/WRITE_OFF: positive qty; for STOCK_TAKE: countedQty
        unitCostBase: z.number().min(0).optional(),
        isDamaged: z.boolean().optional(),
      })
    )
    .min(1),
});

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json();
    const isTransfer = raw?.operationType === 'TRANSFER';
    const ctx = await requireModuleAuth(
      isTransfer ? 'STOCK_TRANSFERS' : 'STOCK_ADJUSTMENTS',
      'POST'
    );
    const body = stockOpSchema.parse(raw);

    if (!isTransfer) {
      const estProducts = await prisma.product.findMany({
        where: { id: { in: body.lines.map((l) => l.productId) }, companyId: ctx.company.id },
        select: { id: true, buyingPrice: true },
      });
      const priceMap = new Map(estProducts.map((p) => [p.id, toNum(p.buyingPrice)]));
      const estValue = body.lines.reduce(
        (s, l) => s + Math.abs(l.qty) * (l.unitCostBase ?? priceMap.get(l.productId) ?? 0),
        0
      );
      const approvalCheck = await checkRequiresApproval({
        companyId: ctx.company.id,
        actionType: 'STOCK_ADJUSTMENT',
        amountBase: estValue,
        userRole: ctx.role,
      });
      if (approvalCheck.required) {
        const approval = await prisma.approvalRequest.create({
          data: {
            companyId: ctx.company.id,
            module: 'STOCK_ADJUSTMENTS',
            actionType: 'STOCK_ADJUSTMENT',
            entityType: 'StockOperation',
            reference: body.operationType,
            amountBase: estValue,
            summary: `${body.operationType} (~${ctx.company.baseCurrencyCode} ${estValue.toFixed(2)}): ${body.reason}`,
            payloadJson: body as object,
            requestedById: ctx.user.id,
            requestedByName: ctx.user.name,
          },
        });
        return NextResponse.json({ pendingApproval: true, approvalRequest: approval }, { status: 202 });
      }
    }

    if (body.operationType === 'TRANSFER' && (!body.toWarehouseId || body.toWarehouseId === body.fromWarehouseId)) {
      return NextResponse.json(
        { error: 'Stock transfer requires a distinct destination warehouse.' },
        { status: 400 }
      );
    }

    const op = await prisma.$transaction(async (tx) => {
      const seqKey = `STOCK_${body.operationType}`;
      const docNumber = await nextDocumentNumber(tx, ctx.company.id, seqKey);
      const opDate = new Date(body.opDate);

      let netValuationChange = 0; // positive = increase in inventory asset, negative = decrease
      const opLines: {
        productId: string;
        systemQty: number;
        qtyChange: number;
        unitCostBase: number;
        totalCostBase: number;
        isDamaged: boolean;
      }[] = [];

      for (const line of body.lines) {
        const product = await tx.product.findFirst({
          where: { id: line.productId, companyId: ctx.company.id },
        });
        if (!product) throw new Error('Product not found.');
        if (product.isService) continue;

        const level = await tx.stockLevel.findUnique({
          where: {
            productId_warehouseId: {
              productId: line.productId,
              warehouseId: body.fromWarehouseId,
            },
          },
        });
        const systemQty = level ? toNum(level.onHand) : 0;
        const defaultCost =
          level && toNum(level.weightedAvgCost) > 0
            ? toNum(level.weightedAvgCost)
            : toNum(product.buyingPrice);

        if (body.operationType === 'TRANSFER') {
          const qty = Math.abs(line.qty);
          if (qty <= 0) continue;
          const issued = await issueStock(tx, {
            companyId: ctx.company.id,
            productId: line.productId,
            warehouseId: body.fromWarehouseId,
            qty,
            movementType: 'TRANSFER_OUT',
            referenceNumber: docNumber,
            sourceType: 'STOCK_TRANSFER',
            sourceId: docNumber,
            notes: `Transfer out to destination warehouse (${body.reason})`,
            userId: ctx.user.id,
          });
          await receiveStock(tx, {
            companyId: ctx.company.id,
            productId: line.productId,
            warehouseId: body.toWarehouseId!,
            qty,
            unitCostBase: issued.unitCostBase,
            movementType: 'TRANSFER_IN',
            referenceNumber: docNumber,
            sourceType: 'STOCK_TRANSFER',
            sourceId: docNumber,
            notes: `Transfer in from source warehouse (${body.reason})`,
            userId: ctx.user.id,
            receivedDate: opDate,
          });
          opLines.push({
            productId: line.productId,
            systemQty,
            qtyChange: qty,
            unitCostBase: issued.unitCostBase,
            totalCostBase: issued.totalCostBase,
            isDamaged: false,
          });
        } else if (body.operationType === 'WRITE_OFF') {
          const qty = Math.abs(line.qty);
          if (qty <= 0) continue;
          const issued = await issueStock(tx, {
            companyId: ctx.company.id,
            productId: line.productId,
            warehouseId: body.fromWarehouseId,
            qty,
            movementType: line.isDamaged ? 'DAMAGED_OUT' : 'WRITE_OFF_OUT',
            referenceNumber: docNumber,
            sourceType: 'STOCK_WRITE_OFF',
            sourceId: docNumber,
            notes: body.reason,
            userId: ctx.user.id,
            isDamaged: Boolean(line.isDamaged),
          });
          netValuationChange = round2(netValuationChange - issued.totalCostBase);
          opLines.push({
            productId: line.productId,
            systemQty,
            qtyChange: -qty,
            unitCostBase: issued.unitCostBase,
            totalCostBase: issued.totalCostBase,
            isDamaged: Boolean(line.isDamaged),
          });
        } else {
          // ADJUSTMENT (signed delta) or STOCK_TAKE (line.qty = countedQty)
          const delta =
            body.operationType === 'STOCK_TAKE' ? line.qty - systemQty : line.qty;
          if (Math.abs(delta) < 0.0001) continue;

          if (delta > 0) {
            const unitCost = line.unitCostBase ?? defaultCost;
            const rec = await receiveStock(tx, {
              companyId: ctx.company.id,
              productId: line.productId,
              warehouseId: body.fromWarehouseId,
              qty: delta,
              unitCostBase: unitCost,
              movementType:
                body.operationType === 'STOCK_TAKE' ? 'STOCK_TAKE_VAR' : 'ADJUSTMENT_IN',
              referenceNumber: docNumber,
              sourceType: body.operationType,
              sourceId: docNumber,
              notes: body.reason,
              userId: ctx.user.id,
              receivedDate: opDate,
            });
            netValuationChange = round2(netValuationChange + rec.totalCostBase);
            opLines.push({
              productId: line.productId,
              systemQty,
              qtyChange: delta,
              unitCostBase: unitCost,
              totalCostBase: rec.totalCostBase,
              isDamaged: false,
            });
          } else {
            const issued = await issueStock(tx, {
              companyId: ctx.company.id,
              productId: line.productId,
              warehouseId: body.fromWarehouseId,
              qty: Math.abs(delta),
              movementType:
                body.operationType === 'STOCK_TAKE' ? 'STOCK_TAKE_VAR' : 'ADJUSTMENT_OUT',
              referenceNumber: docNumber,
              sourceType: body.operationType,
              sourceId: docNumber,
              notes: body.reason,
              userId: ctx.user.id,
            });
            netValuationChange = round2(netValuationChange - issued.totalCostBase);
            opLines.push({
              productId: line.productId,
              systemQty,
              qtyChange: delta,
              unitCostBase: issued.unitCostBase,
              totalCostBase: issued.totalCostBase,
              isDamaged: false,
            });
          }
        }
      }

      let journalEntryId: string | null = null;
      if (Math.abs(netValuationChange) >= 0.01) {
        const invAcc = await getSystemAccount(tx, ctx.company.id, 'INVENTORY_ASSET');
        const adjAcc = await getSystemAccount(tx, ctx.company.id, 'INVENTORY_ADJUSTMENT');
        const absVal = Math.abs(netValuationChange);

        const je = await postJournalEntry(tx, {
          companyId: ctx.company.id,
          entryDate: opDate,
          reference: docNumber,
          description: `${body.operationType} ${docNumber}: ${body.reason}`,
          sourceType:
            body.operationType === 'WRITE_OFF' ? 'STOCK_WRITE_OFF' : 'STOCK_ADJUSTMENT',
          sourceId: docNumber,
          createdById: ctx.user.id,
          lines:
            netValuationChange > 0
              ? [
                  { accountId: invAcc.id, debitBase: absVal, creditBase: 0, description: `${docNumber} Stock Gain` },
                  { accountId: adjAcc.id, debitBase: 0, creditBase: absVal, description: `${docNumber} Adjustment` },
                ]
              : [
                  { accountId: adjAcc.id, debitBase: absVal, creditBase: 0, description: `${docNumber} Shrinkage/Write-off` },
                  { accountId: invAcc.id, debitBase: 0, creditBase: absVal, description: `${docNumber} Stock Out` },
                ],
        });
        journalEntryId = je.id;
      }

      const createdOp = await tx.stockOperation.create({
        data: {
          companyId: ctx.company.id,
          docNumber,
          operationType: body.operationType,
          opDate,
          fromWarehouseId: body.fromWarehouseId,
          toWarehouseId: body.toWarehouseId ?? null,
          reason: body.reason,
          status: 'POSTED',
          journalEntryId,
          createdById: ctx.user.id,
          postedAt: new Date(),
          lines: {
            create: opLines,
          },
        },
        include: { lines: true },
      });

      await recordAudit(
        {
          companyId: ctx.company.id,
          userId: ctx.user.id,
          userName: ctx.user.name,
          action: `POST_${body.operationType}`,
          entityType: 'StockOperation',
          entityId: createdOp.id,
          reference: docNumber,
          details: { reason: body.reason, netValuationChange },
        },
        tx
      );

      return createdOp;
    });

    await createNotification({
      companyId: ctx.company.id,
      category: 'STOCK_ADJUSTMENT',
      severity: 'INFO',
      title: `Stock ${op.operationType}: ${op.docNumber}`,
      message: `${op.docNumber} executed by ${ctx.user.name} (${body.reason}).`,
      entityType: 'StockOperation',
      entityId: op.id,
      dedupeKey: `STOCK_OP:${op.id}`,
    });

    return NextResponse.json({ operation: op }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
