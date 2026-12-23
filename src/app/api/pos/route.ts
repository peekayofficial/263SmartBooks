import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PaymentMethod } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/auth';
import { nextDocumentNumber, peekNextDocumentNumbers } from '@/lib/sequence';
import { convertForeignToBase, resolveExchangeRate } from '@/lib/accounting/currency';
import { issueStock, receiveStock } from '@/lib/accounting/inventory';
import { getSystemAccount, postJournalEntry } from '@/lib/accounting/ledger';
import { recordAudit } from '@/lib/audit';
import { calculateDocumentLine, round2, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireAuth();
    const [shifts, sales, company, nextNumbers, openQuotes] = await Promise.all([
      prisma.posShift.findMany({
        where: { companyId: ctx.company.id },
        include: {
          branch: { select: { id: true, code: true, name: true } },
          warehouse: { select: { id: true, code: true, name: true } },
          cashier: { select: { id: true, name: true } },
        },
        orderBy: { openedAt: 'desc' },
        take: 30,
      }),
      prisma.posSale.findMany({
        where: { companyId: ctx.company.id },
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
      salesmanSettings: (company?.salesmanSettingsJson as Record<string, unknown> | null) ?? {},
      shifts: shifts.map((s) => ({
        ...s,
        openingFloatBase: Number(s.openingFloatBase),
        expectedCashBase: Number(s.expectedCashBase),
        countedCashBase: s.countedCashBase !== null ? Number(s.countedCashBase) : null,
        cashVarianceBase: s.cashVarianceBase !== null ? Number(s.cashVarianceBase) : null,
        totalSalesBase: Number(s.totalSalesBase),
        totalRefundsBase: Number(s.totalRefundsBase),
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
    action: z.literal('SALE'),
    shiftId: z.string(),
    customerId: z.string().optional().nullable(),
    sourceDocumentId: z.string().optional().nullable(),
    salesmanCode: z.string().optional().nullable(),
    salesmanName: z.string().optional().nullable(),
    currencyCode: z.string().default('USD'),
    pricingMode: z.enum(['INCLUSIVE', 'EXCLUSIVE']).default('INCLUSIVE'),
    overallDiscountPct: z.number().min(0).max(100).default(0),
    tenderedForeign: z.number().min(0).default(0),
    notes: z.string().optional().nullable(),
    lines: z
      .array(
        z.object({
          productId: z.string(),
          qty: z.number().positive(),
          unitPriceForeign: z.number().min(0),
          discountPct: z.number().min(0).max(100).default(0),
          taxRate: z.number().min(0).max(100).default(15),
        })
      )
      .min(1),
    payments: z
      .array(
        z.object({
          paymentMethod: z.nativeEnum(PaymentMethod),
          amountForeign: z.number().positive(),
          reference: z.string().optional(),
        })
      )
      .min(1),
  }),
  z.object({
    action: z.literal('REFUND'),
    shiftId: z.string(),
    originalSaleId: z.string(),
    reason: z.string().min(2),
  }),
  z.object({
    action: z.literal('DIRECT_RETURN'),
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
          taxRate: z.number().min(0).max(100).default(15),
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

type SalesmanSettingMap = Record<string, { name?: string; restrictedProductIds?: string[] }>;

function getRestrictedProductSet(settings: unknown, salesmanCode?: string | null): Set<string> {
  if (!settings || !salesmanCode) return new Set();
  const entry = (settings as SalesmanSettingMap)[salesmanCode];
  return new Set(entry?.restrictedProductIds ?? []);
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth('canAccessPos');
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
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        userName: ctx.user.name,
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

    if (body.action === 'REFUND') {
      const refund = await prisma.$transaction(async (tx) => {
        const shift = await tx.posShift.findFirst({
          where: { id: body.shiftId, companyId: ctx.company.id, status: 'OPEN' },
        });
        if (!shift) throw new Error('An open POS shift is required to process refunds.');
        const orig = await tx.posSale.findFirst({
          where: { id: body.originalSaleId, companyId: ctx.company.id },
          include: { lines: true, payments: true },
        });
        if (!orig) throw new Error('Original POS receipt not found.');
        if (orig.status === 'REFUNDED') throw new Error('This POS receipt has already been refunded.');

        // Share unified Credit Note / Returns sequence with 263 Accounts
        const receiptNumber = await nextDocumentNumber(tx, ctx.company.id, 'CREDIT_NOTE');
        let restockCostBase = 0;

        for (const l of orig.lines) {
          const prod = await tx.product.findUnique({ where: { id: l.productId } });
          if (prod && !prod.isService) {
            const unitCost = toNum(l.qty) > 0 ? round2(toNum(l.costBase) / toNum(l.qty)) : toNum(prod.buyingPrice);
            const rec = await receiveStock(tx, {
              companyId: ctx.company.id,
              productId: l.productId,
              warehouseId: orig.warehouseId,
              qty: toNum(l.qty),
              unitCostBase: unitCost,
              movementType: 'CREDIT_RETURN_IN',
              referenceNumber: receiptNumber,
              sourceType: 'POS_REFUND',
              sourceId: receiptNumber,
              notes: `POS Refund ${receiptNumber} (${body.reason})`,
              userId: ctx.user.id,
            });
            restockCostBase = round2(restockCostBase + rec.totalCostBase);
          }
        }

        const subtotalBase = convertForeignToBase(toNum(orig.subtotalForeign), toNum(orig.exchangeRate));
        const taxBase = convertForeignToBase(toNum(orig.taxForeign), toNum(orig.exchangeRate));
        const totalBase = round2(subtotalBase + taxBase);

        const cashAcc = await getSystemAccount(tx, ctx.company.id, 'CASH_ON_HAND');
        const salesAcc = await getSystemAccount(tx, ctx.company.id, 'SALES_REVENUE');
        const vatOut = await getSystemAccount(tx, ctx.company.id, 'VAT_OUTPUT');
        const cogsAcc = await getSystemAccount(tx, ctx.company.id, 'COGS');
        const invAcc = await getSystemAccount(tx, ctx.company.id, 'INVENTORY_ASSET');

        const jeLines = [
          { accountId: salesAcc.id, debitBase: subtotalBase, creditBase: 0, description: `POS Refund ${receiptNumber}` },
          { accountId: cashAcc.id, debitBase: 0, creditBase: totalBase, description: `POS Cash Refund ${receiptNumber}` },
        ];
        if (taxBase > 0) {
          jeLines.push({ accountId: vatOut.id, debitBase: taxBase, creditBase: 0, description: `VAT Output Reversal ${receiptNumber}` });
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
          description: `POS Refund ${receiptNumber} (Ref ${orig.receiptNumber})`,
          sourceType: 'POS_REFUND',
          sourceId: receiptNumber,
          currencyCode: orig.currencyCode,
          exchangeRate: toNum(orig.exchangeRate),
          createdById: ctx.user.id,
          lines: jeLines,
        });

        await tx.posSale.update({ where: { id: orig.id }, data: { status: 'REFUNDED' } });
        await tx.posShift.update({
          where: { id: shift.id },
          data: {
            totalRefundsBase: { increment: totalBase },
            expectedCashBase: { decrement: totalBase },
          },
        });

        return tx.posSale.create({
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
            subtotalForeign: orig.subtotalForeign,
            discountForeign: 0,
            taxForeign: orig.taxForeign,
            totalForeign: orig.totalForeign,
            totalBase,
            cogsBase: restockCostBase,
            journalEntryId: je.id,
            notes: body.reason,
            lines: {
              create: orig.lines.map((ol) => ({
                productId: ol.productId,
                itemCode: ol.itemCode,
                description: ol.description,
                qty: ol.qty,
                unitPriceForeign: ol.unitPriceForeign,
                discountPct: ol.discountPct,
                taxRate: ol.taxRate,
                lineTotalForeign: ol.lineTotalForeign,
                costBase: ol.costBase,
              })),
            },
            payments: {
              create: [
                {
                  paymentMethod: 'CASH',
                  amountForeign: orig.totalForeign,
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

        const restrictedSet = getRestrictedProductSet(company.salesmanSettingsJson, body.salesmanCode);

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
            throw new Error(`Item ${prod.code} (${prod.name}) is restricted for ${body.salesmanCode}.`);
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

        const cashAcc = await getSystemAccount(tx, ctx.company.id, 'CASH_ON_HAND');
        const bankAcc = await getSystemAccount(tx, ctx.company.id, 'BANK_DEFAULT');
        const debtorsAcc = await getSystemAccount(tx, ctx.company.id, 'DEBTORS_CONTROL');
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

        if (body.refundMethod === 'CREDIT_ACCOUNT' && body.customerId) {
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
        } else if (body.refundMethod === 'CASH') {
          jeLines.push({
            accountId: cashAcc.id,
            debitBase: 0,
            creditBase: totalBase,
            description: `POS Cash Refund ${receiptNumber}`,
          });
        } else {
          jeLines.push({
            accountId: bankAcc.id,
            debitBase: 0,
            creditBase: totalBase,
            description: `POS ${body.refundMethod} Refund ${receiptNumber}`,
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
            salesmanCode: body.salesmanCode ?? null,
            salesmanName: body.salesmanName ?? null,
            currencyCode: body.currencyCode,
            exchangeRate: rateInfo.rateToBase,
            subtotalForeign,
            discountForeign: 0,
            taxForeign,
            totalForeign,
            totalBase,
            cogsBase: restockCostBase,
            journalEntryId: je.id,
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

    // SALE
    const sale = await prisma.$transaction(async (tx) => {
      const shift = await tx.posShift.findFirst({
        where: { id: body.shiftId, companyId: ctx.company.id, status: 'OPEN' },
      });
      if (!shift) throw new Error('Open POS shift required before making a sale.');

      const company = await tx.company.findUnique({ where: { id: ctx.company.id } });
      if (!company) throw new Error('Company not found.');

      const restrictedSet = getRestrictedProductSet(company.salesmanSettingsJson, body.salesmanCode);

      const rateInfo = await resolveExchangeRate(ctx.company.id, body.currencyCode, new Date(), null, tx);
      // Share unified Tax Invoice sequence with 263 Accounts (Pastel Partner + Pastel POS behavior)
      const receiptNumber = await nextDocumentNumber(tx, ctx.company.id, 'TAX_INVOICE');

      let subtotalForeign = 0;
      let taxForeign = 0;
      let totalForeign = 0;
      let totalCogsBase = 0;

      const lineRecords = [];
      for (const item of body.lines) {
        const prod = await tx.product.findFirst({
          where: { id: item.productId, companyId: ctx.company.id },
        });
        if (!prod) throw new Error('Product not found.');
        if (restrictedSet.has(prod.id)) {
          throw new Error(`Item ${prod.code} (${prod.name}) is restricted for ${body.salesmanCode}.`);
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
          const issued = await issueStock(tx, {
            companyId: ctx.company.id,
            productId: prod.id,
            warehouseId: shift.warehouseId,
            qty: item.qty,
            movementType: 'POS_OUT',
            referenceNumber: receiptNumber,
            sourceType: 'POS_SALE',
            sourceId: receiptNumber,
            notes: `POS Sale ${receiptNumber}`,
            userId: ctx.user.id,
            allowNegative: company.allowNegativeStock && ctx.permissions.canAllowNegativeStock,
          });
          lineCostBase = issued.totalCostBase;
          totalCogsBase = round2(totalCogsBase + lineCostBase);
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

      const totalPaidForeign = round2(body.payments.reduce((s, p) => s + p.amountForeign, 0));
      if (totalPaidForeign + 0.01 < totalForeign) {
        throw new Error(`Payment (${totalPaidForeign.toFixed(2)}) is less than POS total (${totalForeign.toFixed(2)}).`);
      }

      const cashAcc = await getSystemAccount(tx, ctx.company.id, 'CASH_ON_HAND');
      const bankAcc = await getSystemAccount(tx, ctx.company.id, 'BANK_DEFAULT');
      const debtorsAcc = await getSystemAccount(tx, ctx.company.id, 'DEBTORS_CONTROL');
      const salesAcc = await getSystemAccount(tx, ctx.company.id, 'SALES_REVENUE');
      const vatOut = await getSystemAccount(tx, ctx.company.id, 'VAT_OUTPUT');
      const cogsAcc = await getSystemAccount(tx, ctx.company.id, 'COGS');
      const invAcc = await getSystemAccount(tx, ctx.company.id, 'INVENTORY_ASSET');

      let cashInBase = 0;
      let creditInBase = 0;
      const paymentLines: {
        paymentMethod: PaymentMethod;
        amountForeign: number;
        amountBase: number;
        reference: string | null;
      }[] = [];

      const jeLines = [];
      let allocatedToTotalBase = 0;

      for (let idx = 0; idx < body.payments.length; idx++) {
        const p = body.payments[idx];
        const remainingNeedForeign = round2(Math.max(0, totalForeign - allocatedToTotalBase / rateInfo.rateToBase));
        const appliedForeign = idx === body.payments.length - 1 ? Math.min(p.amountForeign, remainingNeedForeign || p.amountForeign) : p.amountForeign;
        const appliedBase = idx === body.payments.length - 1 ? round2(totalBase - allocatedToTotalBase) : convertForeignToBase(appliedForeign, rateInfo.rateToBase);
        allocatedToTotalBase = round2(allocatedToTotalBase + appliedBase);

        if (p.paymentMethod === 'CREDIT_ACCOUNT') {
          if (!body.customerId) {
            throw new Error('Select a credit customer for Credit Account POS sales.');
          }
          creditInBase = round2(creditInBase + appliedBase);
          jeLines.push({
            accountId: debtorsAcc.id,
            debitBase: appliedBase,
            creditBase: 0,
            description: `POS Credit Sale ${receiptNumber}`,
            customerId: body.customerId,
          });
        } else if (p.paymentMethod === 'CASH') {
          cashInBase = round2(cashInBase + appliedBase);
          jeLines.push({
            accountId: cashAcc.id,
            debitBase: appliedBase,
            creditBase: 0,
            description: `POS Cash ${receiptNumber}`,
          });
        } else {
          jeLines.push({
            accountId: bankAcc.id,
            debitBase: appliedBase,
            creditBase: 0,
            description: `POS ${p.paymentMethod} ${receiptNumber}`,
          });
        }

        paymentLines.push({
          paymentMethod: p.paymentMethod,
          amountForeign: p.amountForeign,
          amountBase: appliedBase,
          reference: p.reference ?? null,
        });
      }

      jeLines.push({
        accountId: salesAcc.id,
        debitBase: 0,
        creditBase: subtotalBase,
        description: `POS Sales Revenue ${receiptNumber}`,
      });
      if (taxBase > 0) {
        jeLines.push({
          accountId: vatOut.id,
          debitBase: 0,
          creditBase: taxBase,
          description: `POS VAT Output ${receiptNumber}`,
        });
      }
      if (totalCogsBase > 0) {
        jeLines.push(
          { accountId: cogsAcc.id, debitBase: totalCogsBase, creditBase: 0, description: `POS COGS ${receiptNumber}` },
          { accountId: invAcc.id, debitBase: 0, creditBase: totalCogsBase, description: `POS Inventory Out ${receiptNumber}` }
        );
      }

      const je = await postJournalEntry(tx, {
        companyId: ctx.company.id,
        entryDate: new Date(),
        reference: receiptNumber,
        description: `POS Sale ${receiptNumber}`,
        sourceType: 'POS_SALE',
        sourceId: receiptNumber,
        currencyCode: body.currencyCode,
        exchangeRate: rateInfo.rateToBase,
        createdById: ctx.user.id,
        lines: jeLines,
      });

      if (creditInBase > 0 && body.customerId) {
        await tx.customer.update({
          where: { id: body.customerId },
          data: { currentBalanceBase: { increment: creditInBase } },
        });
      }

      await tx.posShift.update({
        where: { id: shift.id },
        data: {
          totalSalesBase: { increment: totalBase },
          expectedCashBase: { increment: cashInBase },
        },
      });

      const tenderedForeign = body.tenderedForeign > 0 ? body.tenderedForeign : totalPaidForeign;
      const changeForeign = round2(Math.max(0, tenderedForeign - totalForeign));

      const createdSale = await tx.posSale.create({
        data: {
          companyId: ctx.company.id,
          receiptNumber,
          shiftId: shift.id,
          saleType: 'SALE',
          customerId: body.customerId ?? null,
          branchId: shift.branchId,
          warehouseId: shift.warehouseId,
          cashierId: ctx.user.id,
          salesmanCode: body.salesmanCode ?? null,
          salesmanName: body.salesmanName ?? null,
          currencyCode: body.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          subtotalForeign,
          discountForeign: 0,
          taxForeign,
          totalForeign,
          totalBase,
          cogsBase: totalCogsBase,
          tenderedForeign,
          changeForeign,
          journalEntryId: je.id,
          notes: body.notes ?? null,
          lines: { create: lineRecords },
          payments: { create: paymentLines },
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

      // Mark recalled Quote / Order from 263 Accounts or 263 POS as CONVERTED
      if (body.sourceDocumentId) {
        await tx.salesDocument.updateMany({
          where: {
            id: body.sourceDocumentId,
            companyId: ctx.company.id,
            docType: { in: ['QUOTATION', 'PROFORMA', 'SALES_ORDER'] },
          },
          data: { status: 'CONVERTED' },
        });
      }

      await recordAudit(
        {
          companyId: ctx.company.id,
          userId: ctx.user.id,
          userName: ctx.user.name,
          action: 'POS_SALE',
          entityType: 'PosSale',
          entityId: createdSale.id,
          reference: receiptNumber,
          details: { totalForeign, totalBase, cogsBase: totalCogsBase },
        },
        tx
      );

      return createdSale;
    });

    return NextResponse.json({ sale }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
