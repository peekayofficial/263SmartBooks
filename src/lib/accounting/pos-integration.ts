import { PaymentMethod, Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { AuthContext, assertBranchAccess } from '@/lib/auth';
import { nextDocumentNumber } from '@/lib/sequence';
import { convertForeignToBase, resolveExchangeRate } from '@/lib/accounting/currency';
import { issueStock } from '@/lib/accounting/inventory';
import { getSystemAccount, postJournalEntry } from '@/lib/accounting/ledger';
import { createNotification, getNotificationSetting, logSecurityEvent, notifyDailySalesUpdate } from '@/lib/security';
import { recordAudit } from '@/lib/audit';
import { calculateDocumentLine, round2, toNum } from '@/lib/money';
import { getActiveTermsSnapshotText } from '@/lib/services/terms-service';

export const posSalePayloadSchema = z.object({
  clientTxId: z.string().optional().nullable(),
  requestedDocNumber: z.string().optional().nullable(),
  deviceId: z.string().optional().nullable(),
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
        taxRate: z.number().min(0).max(100).default(0),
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
});

export type PosSalePayload = z.infer<typeof posSalePayloadSchema>;

type SalesmanSettingMap = Record<string, { name?: string; restrictedProductIds?: string[] }>;

export function getRestrictedProductSet(settings: unknown, salesmanCode?: string | null): Set<string> {
  if (!settings || !salesmanCode) return new Set();
  const entry = (settings as SalesmanSettingMap)[salesmanCode];
  return new Set(entry?.restrictedProductIds ?? []);
}

export type SettlementBucket = 'CASH' | 'BANK' | 'MOBILE_MONEY' | 'CREDIT';

export function classifyPaymentMethod(method: PaymentMethod): SettlementBucket {
  if (method === 'CASH') return 'CASH';
  if (method === 'CREDIT_ACCOUNT') return 'CREDIT';
  if (
    method === 'MOBILE_MONEY' ||
    method === 'ECOCASH' ||
    method === 'ONEMONEY' ||
    method === 'INNBUCKS'
  ) {
    return 'MOBILE_MONEY';
  }
  return 'BANK'; // BANK_TRANSFER, ZIPIT, CARD
}

export async function resolvePosSettlementAccounts(
  tx: Prisma.TransactionClient,
  companyId: string
) {
  const [cashAcc, bankAcc, mobileMoneyAcc, debtorsAcc] = await Promise.all([
    getSystemAccount(tx, companyId, 'CASH_ON_HAND'),
    getSystemAccount(tx, companyId, 'BANK_DEFAULT'),
    getSystemAccount(tx, companyId, 'MOBILE_MONEY_CLEARING'),
    getSystemAccount(tx, companyId, 'DEBTORS_CONTROL'),
  ]);
  return { cashAcc, bankAcc, mobileMoneyAcc, debtorsAcc };
}

export function summarizePaymentBuckets(
  payments: { paymentMethod: PaymentMethod; amountBase: number }[]
) {
  let cashBase = 0;
  let bankBase = 0;
  let mobileMoneyBase = 0;
  let creditBase = 0;
  for (const p of payments) {
    const amt = round2(toNum(p.amountBase));
    const bucket = classifyPaymentMethod(p.paymentMethod);
    if (bucket === 'CASH') cashBase = round2(cashBase + amt);
    else if (bucket === 'BANK') bankBase = round2(bankBase + amt);
    else if (bucket === 'MOBILE_MONEY') mobileMoneyBase = round2(mobileMoneyBase + amt);
    else creditBase = round2(creditBase + amt);
  }
  return { cashBase, bankBase, mobileMoneyBase, creditBase };
}

/**
 * Executes a single POS Sale atomically across Inventory, Customer Sub-Ledger,
 * General Ledger (with separate Cash, Bank/Card/ZIPIT, Mobile Money & AR lines),
 * VAT Output, and PosIntegrationEvent tracking.
 * Prevents duplicate accounting entries via `clientTxId` idempotency.
 */
export async function executePosSaleWithIntegration(params: {
  ctx: AuthContext;
  saleReq: PosSalePayload;
  existingEventId?: string;
}) {
  const { ctx, saleReq, existingEventId } = params;

  try {
    // 1. Idempotency check: prevent duplicate sales/accounting postings
    if (saleReq.clientTxId) {
      const existingSale = await prisma.posSale.findUnique({
        where: {
          companyId_clientTxId: { companyId: ctx.company.id, clientTxId: saleReq.clientTxId },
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
      if (existingSale) {
        const buckets = summarizePaymentBuckets(
          existingSale.payments.map((p) => ({
            paymentMethod: p.paymentMethod,
            amountBase: toNum(p.amountBase),
          }))
        );
        const je = existingSale.journalEntryId
          ? await prisma.journalEntry.findUnique({
              where: { id: existingSale.journalEntryId },
              select: { entryNumber: true },
            })
          : null;

        await prisma.posIntegrationEvent.upsert({
          where: {
            companyId_clientTxId: { companyId: ctx.company.id, clientTxId: saleReq.clientTxId },
          },
          update: {
            status: 'SYNCED',
            posSaleId: existingSale.id,
            receiptNumber: existingSale.receiptNumber,
            journalEntryId: existingSale.journalEntryId,
            journalEntryNumber: je?.entryNumber ?? null,
            lastError: null,
            syncedAt: existingSale.createdAt,
          },
          create: {
            companyId: ctx.company.id,
            branchId: existingSale.branchId,
            posSaleId: existingSale.id,
            receiptNumber: existingSale.receiptNumber,
            clientTxId: saleReq.clientTxId,
            eventType: 'POS_SALE',
            status: 'SYNCED',
            journalEntryId: existingSale.journalEntryId,
            journalEntryNumber: je?.entryNumber ?? null,
            totalBase: existingSale.totalBase,
            taxBase: round2(toNum(existingSale.taxForeign) * toNum(existingSale.exchangeRate)),
            ...buckets,
            syncedAt: existingSale.createdAt,
          },
        });
        return { sale: existingSale, deduplicated: true };
      }
    }

    const isAdminOrOwner =
      ctx.role === 'SYSTEM_ADMIN' || ctx.role === 'BUSINESS_OWNER' || ctx.isPlatformAdmin;

    // Require EcoCash / swipe receipt number when Card/Swipe is selected
    for (const p of saleReq.payments) {
      if (p.paymentMethod === 'CARD' && (!p.reference || p.reference.trim().length < 2)) {
        throw new Error(
          'Card / Swipe payment requires an EcoCash or Swipe receipt reference number.'
        );
      }
    }

    // Admin-only discount & price control
    const maxDiscLine = Math.max(
      saleReq.overallDiscountPct,
      ...saleReq.lines.map((l) => l.discountPct)
    );
    if (maxDiscLine > 0 && !isAdminOrOwner) {
      throw new Error('Only Admin accounts can apply discounts.');
    }

    // 3. Atomic POS + Inventory + Sub-Ledger + GL + Integration Event transaction
    const created = await prisma.$transaction(async (tx) => {
      const shift = await tx.posShift.findFirst({
        where: { id: saleReq.shiftId, companyId: ctx.company.id, status: 'OPEN' },
      });
      if (!shift) throw new Error('Open POS shift required before making a sale.');
      await assertBranchAccess(ctx, shift.branchId);

      const company = await tx.company.findUnique({ where: { id: ctx.company.id } });
      if (!company) throw new Error('Company not found.');

      const effectiveSalesmanCode =
        ctx.role === 'SALESPERSON' || ctx.role === 'CASHIER'
          ? ctx.user.salesCode || saleReq.salesmanCode || null
          : saleReq.salesmanCode ?? null;
      const effectiveSalesmanName =
        ctx.role === 'SALESPERSON' || ctx.role === 'CASHIER'
          ? ctx.user.name
          : saleReq.salesmanName ?? ctx.user.name;

      const restrictedSet = getRestrictedProductSet(
        company.salesmanSettingsJson,
        effectiveSalesmanCode
      );

      const rateInfo = await resolveExchangeRate(
        ctx.company.id,
        saleReq.currencyCode,
        new Date(),
        null,
        tx
      );
      const receiptNumber = await nextDocumentNumber(tx, ctx.company.id, 'TAX_INVOICE', {
        reservedDocNumber: saleReq.requestedDocNumber ?? null,
        deviceId: saleReq.deviceId ?? null,
      });

      let subtotalForeign = 0;
      let discountForeign = 0;
      let taxForeign = 0;
      let totalForeign = 0;
      let totalCogsBase = 0;

      const lineRecords = [];
      for (const item of saleReq.lines) {
        const prod = await tx.product.findFirst({
          where: { id: item.productId, companyId: ctx.company.id },
        });
        if (!prod) throw new Error('Product not found.');
        if (!isAdminOrOwner) {
          const allowedPrices = [
            round2(toNum(prod.sellingPrice) * rateInfo.unitsPerBase),
            round2(toNum(prod.retailPrice) * rateInfo.unitsPerBase),
            round2(toNum(prod.wholesalePrice) * rateInfo.unitsPerBase),
          ];
          const matchesCatalog = allowedPrices.some((p) => Math.abs(p - item.unitPriceForeign) <= 0.05);
          if (!matchesCatalog) {
            throw new Error(
              `Only Admin accounts can change the price of ${prod.code} (${prod.name}).`
            );
          }
        }
        if (restrictedSet.has(prod.id)) {
          throw new Error(
            `Item ${prod.code} (${prod.name}) is restricted for ${effectiveSalesmanCode}.`
          );
        }

        const calc = calculateDocumentLine({
          qty: item.qty,
          unitPrice: item.unitPriceForeign,
          discountPct: item.discountPct,
          taxRate: company.vatEnabled ? item.taxRate : 0,
          pricingMode: saleReq.pricingMode,
          overallDiscountPct: saleReq.overallDiscountPct,
        });
        const grossLine = round2(item.qty * item.unitPriceForeign);
        const discountedLine =
          saleReq.pricingMode === 'INCLUSIVE' ? calc.lineTotalIncl : calc.lineSubtotalExcl;
        subtotalForeign += calc.lineSubtotalExcl;
        discountForeign += round2(Math.max(0, grossLine - discountedLine));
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
      discountForeign = round2(discountForeign);
      taxForeign = round2(taxForeign);
      totalForeign = round2(totalForeign);

      const subtotalBase = convertForeignToBase(subtotalForeign, rateInfo.rateToBase);
      const taxBase = convertForeignToBase(taxForeign, rateInfo.rateToBase);
      const totalBase = round2(subtotalBase + taxBase);

      const totalPaidForeign = round2(
        saleReq.payments.reduce((s, p) => s + p.amountForeign, 0)
      );
      if (totalPaidForeign + 0.01 < totalForeign) {
        throw new Error(
          `Payment (${totalPaidForeign.toFixed(2)}) is less than POS total (${totalForeign.toFixed(2)}).`
        );
      }

      const { cashAcc, bankAcc, mobileMoneyAcc, debtorsAcc } = await resolvePosSettlementAccounts(
        tx,
        ctx.company.id
      );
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

      for (let idx = 0; idx < saleReq.payments.length; idx++) {
        const p = saleReq.payments[idx];
        const remainingNeedForeign = round2(
          Math.max(0, totalForeign - allocatedToTotalBase / rateInfo.rateToBase)
        );
        const appliedForeign =
          idx === saleReq.payments.length - 1
            ? Math.min(p.amountForeign, remainingNeedForeign || p.amountForeign)
            : p.amountForeign;
        const appliedBase =
          idx === saleReq.payments.length - 1
            ? round2(totalBase - allocatedToTotalBase)
            : convertForeignToBase(appliedForeign, rateInfo.rateToBase);
        allocatedToTotalBase = round2(allocatedToTotalBase + appliedBase);

        const bucket = classifyPaymentMethod(p.paymentMethod);
        if (bucket === 'CREDIT') {
          if (!saleReq.customerId) {
            throw new Error('Select a credit customer for Credit Account POS sales.');
          }
          creditInBase = round2(creditInBase + appliedBase);
          jeLines.push({
            accountId: debtorsAcc.id,
            debitBase: appliedBase,
            creditBase: 0,
            description: `POS Credit Sale ${receiptNumber}`,
            customerId: saleReq.customerId,
            branchId: shift.branchId,
          });
        } else if (bucket === 'CASH') {
          cashInBase = round2(cashInBase + appliedBase);
          jeLines.push({
            accountId: cashAcc.id,
            debitBase: appliedBase,
            creditBase: 0,
            description: `POS Cash ${receiptNumber}`,
            branchId: shift.branchId,
          });
        } else if (bucket === 'MOBILE_MONEY') {
          jeLines.push({
            accountId: mobileMoneyAcc.id,
            debitBase: appliedBase,
            creditBase: 0,
            description: `POS Mobile Money (${p.paymentMethod}) ${receiptNumber}`,
            branchId: shift.branchId,
          });
        } else {
          jeLines.push({
            accountId: bankAcc.id,
            debitBase: appliedBase,
            creditBase: 0,
            description: `POS Bank/Card (${p.paymentMethod}) ${receiptNumber}`,
            branchId: shift.branchId,
          });
        }

        paymentLines.push({
          paymentMethod: p.paymentMethod,
          amountForeign: p.amountForeign,
          amountBase: appliedBase,
          reference: p.reference ?? null,
        });
      }

      if (creditInBase > 0 && saleReq.customerId) {
        const cust = await tx.customer.findUnique({ where: { id: saleReq.customerId } });
        if (cust && toNum(cust.creditLimit) > 0) {
          const projected = round2(toNum(cust.currentBalanceBase) + creditInBase);
          if (projected > toNum(cust.creditLimit)) {
            throw new Error(
              `Customer credit limit exceeded (${projected.toFixed(2)} > ${toNum(cust.creditLimit).toFixed(2)}).`
            );
          }
        }
      }

      jeLines.push({
        accountId: salesAcc.id,
        debitBase: 0,
        creditBase: subtotalBase,
        description: `POS Sales Revenue ${receiptNumber}`,
        branchId: shift.branchId,
      });
      if (taxBase > 0) {
        jeLines.push({
          accountId: vatOut.id,
          debitBase: 0,
          creditBase: taxBase,
          description: `POS VAT Output ${receiptNumber}`,
          branchId: shift.branchId,
        });
      }
      if (totalCogsBase > 0) {
        jeLines.push(
          {
            accountId: cogsAcc.id,
            debitBase: totalCogsBase,
            creditBase: 0,
            description: `POS COGS ${receiptNumber}`,
            branchId: shift.branchId,
          },
          {
            accountId: invAcc.id,
            debitBase: 0,
            creditBase: totalCogsBase,
            description: `POS Inventory Out ${receiptNumber}`,
            branchId: shift.branchId,
          }
        );
      }

      const je = await postJournalEntry(tx, {
        companyId: ctx.company.id,
        entryDate: new Date(),
        reference: receiptNumber,
        description: `POS Sale ${receiptNumber}`,
        sourceType: 'POS_SALE',
        sourceId: receiptNumber,
        currencyCode: saleReq.currencyCode,
        exchangeRate: rateInfo.rateToBase,
        createdById: ctx.user.id,
        lines: jeLines,
      });

      if (creditInBase > 0 && saleReq.customerId) {
        await tx.customer.update({
          where: { id: saleReq.customerId },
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

      const tenderedForeign =
        saleReq.tenderedForeign > 0 ? saleReq.tenderedForeign : totalPaidForeign;
      const changeForeign = round2(Math.max(0, tenderedForeign - totalForeign));

      const termsSnapshot = await getActiveTermsSnapshotText(ctx.company.id, tx);

      const createdSale = await tx.posSale.create({
        data: {
          companyId: ctx.company.id,
          receiptNumber,
          clientTxId: saleReq.clientTxId ?? null,
          shiftId: shift.id,
          saleType: 'SALE',
          customerId: saleReq.customerId ?? null,
          branchId: shift.branchId,
          warehouseId: shift.warehouseId,
          cashierId: ctx.user.id,
          salesmanCode: effectiveSalesmanCode,
          salesmanName: effectiveSalesmanName,
          currencyCode: saleReq.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          subtotalForeign,
          discountForeign,
          taxForeign,
          totalForeign,
          totalBase,
          cogsBase: totalCogsBase,
          tenderedForeign,
          changeForeign,
          journalEntryId: je.id,
          notes: saleReq.notes ?? null,
          termsSnapshot,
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

      if (saleReq.sourceDocumentId) {
        await tx.salesDocument.updateMany({
          where: {
            id: saleReq.sourceDocumentId,
            companyId: ctx.company.id,
            docType: { in: ['QUOTATION', 'PROFORMA', 'SALES_ORDER'] },
          },
          data: { status: 'CONVERTED' },
        });
      }

      const buckets = summarizePaymentBuckets(paymentLines);
      if (existingEventId) {
        await tx.posIntegrationEvent.update({
          where: { id: existingEventId },
          data: {
            branchId: shift.branchId,
            posSaleId: createdSale.id,
            receiptNumber,
            status: 'SYNCED',
            journalEntryId: je.id,
            journalEntryNumber: je.entryNumber,
            totalBase,
            taxBase,
            ...buckets,
            attempts: { increment: 1 },
            lastError: null,
            syncedAt: new Date(),
          },
        });
      } else if (saleReq.clientTxId) {
        await tx.posIntegrationEvent.upsert({
          where: {
            companyId_clientTxId: { companyId: ctx.company.id, clientTxId: saleReq.clientTxId },
          },
          update: {
            branchId: shift.branchId,
            posSaleId: createdSale.id,
            receiptNumber,
            status: 'SYNCED',
            journalEntryId: je.id,
            journalEntryNumber: je.entryNumber,
            totalBase,
            taxBase,
            ...buckets,
            attempts: { increment: 1 },
            lastError: null,
            syncedAt: new Date(),
          },
          create: {
            companyId: ctx.company.id,
            branchId: shift.branchId,
            posSaleId: createdSale.id,
            receiptNumber,
            clientTxId: saleReq.clientTxId,
            eventType: 'POS_SALE',
            status: 'SYNCED',
            journalEntryId: je.id,
            journalEntryNumber: je.entryNumber,
            totalBase,
            taxBase,
            ...buckets,
            payloadJson: saleReq as object,
            syncedAt: new Date(),
          },
        });
      } else {
        await tx.posIntegrationEvent.create({
          data: {
            companyId: ctx.company.id,
            branchId: shift.branchId,
            posSaleId: createdSale.id,
            receiptNumber,
            eventType: 'POS_SALE',
            status: 'SYNCED',
            journalEntryId: je.id,
            journalEntryNumber: je.entryNumber,
            totalBase,
            taxBase,
            ...buckets,
            payloadJson: saleReq as object,
            syncedAt: new Date(),
          },
        });
      }

      await recordAudit(
        {
          companyId: ctx.company.id,
          userId: ctx.user.id,
          username: ctx.user.username,
          userName: ctx.user.name,
          sessionId: ctx.sessionId,
          ipAddress: ctx.ipAddress,
          module: 'POS',
          action: 'POS_SALE',
          entityType: 'PosSale',
          entityId: createdSale.id,
          reference: receiptNumber,
          details: {
            totalForeign,
            totalBase,
            cogsBase: totalCogsBase,
            journalEntryNumber: je.entryNumber,
            clientTxId: saleReq.clientTxId ?? null,
          },
        },
        tx
      );

      return createdSale;
    });

    const setting = await getNotificationSetting(ctx.company.id);
    if (toNum(created.totalBase) >= toNum(setting.unusualSaleThresholdBase)) {
      await createNotification({
        companyId: ctx.company.id,
        branchId: created.branchId,
        category: 'UNUSUAL_SALE',
        severity: 'INFO',
        title: `High-Value POS Sale: ${created.receiptNumber}`,
        message: `POS sale ${created.receiptNumber} of ${ctx.company.baseCurrencyCode} ${toNum(created.totalBase).toFixed(2)} processed by ${ctx.user.name}.`,
        entityType: 'PosSale',
        entityId: created.id,
        dedupeKey: `UNUSUAL_SALE:${created.id}`,
      });
    }

    await notifyDailySalesUpdate(ctx.company.id, ctx.company.baseCurrencyCode);

    return { sale: created, deduplicated: false };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'POS integration sync failed';

    // Capture failed integration event durably outside rolled-back transaction so
    // authorised users can investigate, fix root cause (e.g. closed period / stock) & retry safely.
    try {
      const approxTotal = round2(
        saleReq.payments.reduce((s, p) => s + toNum(p.amountForeign), 0)
      );
      if (existingEventId) {
        await prisma.posIntegrationEvent.update({
          where: { id: existingEventId },
          data: {
            status: 'FAILED',
            attempts: { increment: 1 },
            lastError: errMsg,
          },
        });
      } else if (saleReq.clientTxId) {
        await prisma.posIntegrationEvent.upsert({
          where: {
            companyId_clientTxId: { companyId: ctx.company.id, clientTxId: saleReq.clientTxId },
          },
          update: {
            status: 'FAILED',
            attempts: { increment: 1 },
            lastError: errMsg,
            payloadJson: saleReq as object,
          },
          create: {
            companyId: ctx.company.id,
            clientTxId: saleReq.clientTxId,
            eventType: 'POS_SALE',
            status: 'FAILED',
            totalBase: approxTotal,
            lastError: errMsg,
            payloadJson: saleReq as object,
          },
        });
      } else {
        await prisma.posIntegrationEvent.create({
          data: {
            companyId: ctx.company.id,
            eventType: 'POS_SALE',
            status: 'FAILED',
            totalBase: approxTotal,
            lastError: errMsg,
            payloadJson: saleReq as object,
          },
        });
      }

      await logSecurityEvent({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        route: '/api/integrations/pos',
        severity: 'ERROR',
        message: `263 POS sync failure: ${errMsg}`,
        details: { clientTxId: saleReq.clientTxId ?? null, shiftId: saleReq.shiftId },
        ipAddress: ctx.ipAddress,
      });

      await createNotification({
        companyId: ctx.company.id,
        category: 'SYSTEM_ERROR',
        severity: 'CRITICAL',
        title: 'POS Integration Sync Failed',
        message: `POS transaction failed to post to 263 Accounts: ${errMsg}`,
        entityType: 'PosIntegrationEvent',
        dedupeKey: `POS_SYNC_FAIL:${saleReq.clientTxId ?? Date.now()}`,
      });
    } catch {
      // Do not mask original error if logging itself fails
    }

    throw err;
  }
}

export async function recordSyncedPosLifecycleEvent(params: {
  tx: Prisma.TransactionClient;
  companyId: string;
  branchId?: string | null;
  posSaleId: string;
  receiptNumber: string;
  clientTxId?: string | null;
  eventType: 'POS_REFUND' | 'POS_DIRECT_RETURN' | 'POS_VOID';
  journalEntryId?: string | null;
  journalEntryNumber?: string | null;
  totalBase: number;
  taxBase: number;
  payments?: { paymentMethod: PaymentMethod; amountBase: number }[];
}) {
  const buckets = summarizePaymentBuckets(params.payments ?? []);
  return params.tx.posIntegrationEvent.create({
    data: {
      companyId: params.companyId,
      branchId: params.branchId ?? null,
      posSaleId: params.posSaleId,
      receiptNumber: params.receiptNumber,
      clientTxId: params.clientTxId ? `${params.eventType}:${params.clientTxId}` : null,
      eventType: params.eventType,
      status: 'SYNCED',
      journalEntryId: params.journalEntryId ?? null,
      journalEntryNumber: params.journalEntryNumber ?? null,
      totalBase: round2(params.totalBase),
      taxBase: round2(params.taxBase),
      ...buckets,
      syncedAt: new Date(),
    },
  });
}
