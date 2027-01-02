import { PaymentMethod, PricingMode, Prisma, SalesDocType } from '@prisma/client';
import { calculateDocumentLine, round2, toNum } from '@/lib/money';
import { nextDocumentNumber } from '@/lib/sequence';
import { recordAudit } from '@/lib/audit';
import { convertForeignToBase, resolveExchangeRate } from './currency';
import { issueStock, receiveStock } from './inventory';
import { getSystemAccount, postJournalEntry } from './ledger';
import { getActiveTermsSnapshotText } from '@/lib/services/terms-service';

export interface SalesLineInput {
  productId?: string | null;
  sourceLineId?: string | null;
  itemCode: string;
  description: string;
  unit?: string;
  qty: number;
  unitPriceForeign: number;
  discountPct?: number;
  taxCodeId?: string | null;
  taxRate?: number;
  warehouseId?: string | null;
}

export interface CreateSalesDocInput {
  companyId: string;
  userId: string;
  userName: string;
  docType: SalesDocType;
  docDate: Date;
  dueDate?: Date | null;
  expiryDate?: Date | null;
  branchId: string;
  warehouseId: string;
  customerId: string;
  salespersonId?: string | null;
  salesCode?: string | null;
  reference?: string | null;
  clientTxId?: string | null;
  reservedDocNumber?: string | null;
  deviceId?: string | null;
  sourceDocumentId?: string | null;
  reason?: string | null;
  currencyCode: string;
  overrideExchangeRate?: number | null;
  pricingMode: PricingMode;
  overallDiscountPct?: number;
  restockItems?: boolean;
  goodsReceivedApproved?: boolean;
  notes?: string | null;
  terms?: string | null;
  customerSnapshotJson?: Record<string, string | null> | null;
  postImmediately?: boolean;
  allowNegativeStockOverride?: boolean;
  lines: SalesLineInput[];
  immediatePayment?: {
    paymentMethod: PaymentMethod;
    bankAccountId?: string | null;
    amountForeign: number;
    reference?: string;
  } | null;
}

export async function createOrPostSalesDocument(
  tx: Prisma.TransactionClient,
  input: CreateSalesDocInput
) {
  if (!input.lines || input.lines.length === 0) {
    throw new Error('At least one line item is required.');
  }

  if (input.clientTxId) {
    const existingDoc = await tx.salesDocument.findUnique({
      where: {
        companyId_clientTxId: {
          companyId: input.companyId,
          clientTxId: input.clientTxId,
        },
      },
      include: {
        customer: true,
        lines: true,
        branch: true,
        warehouse: true,
      },
    });
    if (existingDoc) {
      return existingDoc;
    }
  }

  const company = await tx.company.findUnique({ where: { id: input.companyId } });
  if (!company) throw new Error('Company not found.');

  const customer = await tx.customer.findFirst({
    where: { id: input.customerId, companyId: input.companyId },
  });
  if (!customer) throw new Error('Customer not found.');

  const rateInfo = await resolveExchangeRate(
    input.companyId,
    input.currencyCode,
    input.docDate,
    input.overrideExchangeRate,
    tx
  );

  const overallDisc = input.overallDiscountPct ?? 0;

  let subtotalForeign = 0;
  let taxForeign = 0;
  let totalForeign = 0;

  const computedLines = input.lines.map((line, idx) => {
    const calc = calculateDocumentLine({
      qty: line.qty,
      unitPrice: line.unitPriceForeign,
      discountPct: line.discountPct ?? 0,
      taxRate: company.vatEnabled ? (line.taxRate ?? 0) : 0,
      pricingMode: input.pricingMode,
      overallDiscountPct: overallDisc,
    });
    subtotalForeign += calc.lineSubtotalExcl;
    taxForeign += calc.lineTax;
    totalForeign += calc.lineTotalIncl;
    return {
      lineNumber: idx + 1,
      productId: line.productId ?? null,
      itemCode: line.itemCode,
      description: line.description,
      unit: line.unit ?? 'Each',
      qty: line.qty,
      originalQty: line.qty,
      unitPriceForeign: line.unitPriceForeign,
      discountPct: line.discountPct ?? 0,
      taxCodeId: line.taxCodeId ?? null,
      taxRate: company.vatEnabled ? (line.taxRate ?? 0) : 0,
      lineSubtotalForeign: calc.lineSubtotalExcl,
      lineTaxForeign: calc.lineTax,
      lineTotalForeign: calc.lineTotalIncl,
      costPriceBase: 0,
      lineCogsBase: 0,
      warehouseId: line.warehouseId ?? input.warehouseId,
    };
  });

  subtotalForeign = round2(subtotalForeign);
  taxForeign = round2(taxForeign);
  totalForeign = round2(totalForeign);

  const subtotalBase = convertForeignToBase(subtotalForeign, rateInfo.rateToBase);
  const taxBase = convertForeignToBase(taxForeign, rateInfo.rateToBase);
  const totalBase = round2(subtotalBase + taxBase);

  const docNumber = await nextDocumentNumber(tx, input.companyId, input.docType, {
    reservedDocNumber: input.reservedDocNumber ?? null,
    deviceId: input.deviceId ?? null,
  });
  const isCreditDoc = input.docType === 'CREDIT_NOTE' || input.docType === 'SALES_RETURN';
  const shouldPost =
    input.postImmediately &&
    (input.docType === 'TAX_INVOICE' || isCreditDoc);

  // Enforce partial/full Credit Note bounds against original Tax Invoice
  if (isCreditDoc && input.sourceDocumentId) {
    const origInv = await tx.salesDocument.findFirst({
      where: { id: input.sourceDocumentId, companyId: input.companyId },
    });
    if (origInv && origInv.docType === 'TAX_INVOICE') {
      const priorCredits = await tx.salesDocument.aggregate({
        where: {
          companyId: input.companyId,
          sourceDocumentId: origInv.id,
          docType: { in: ['CREDIT_NOTE', 'SALES_RETURN'] },
          status: { not: 'CANCELLED' },
        },
        _sum: { totalForeign: true },
      });
      const alreadyCredited = toNum(priorCredits._sum.totalForeign);
      const maxCreditable = round2(toNum(origInv.totalForeign) - alreadyCredited);
      if (totalForeign > maxCreditable + 0.01) {
        throw new Error(
          `Credit Note (${totalForeign.toFixed(2)}) exceeds remaining creditable balance (${maxCreditable.toFixed(2)}) on Invoice ${origInv.docNumber}.`
        );
      }
    }
  }

  // Enforce credit limit on posted credit sales (when no full immediate payment)
  if (
    shouldPost &&
    input.docType === 'TAX_INVOICE' &&
    toNum(customer.creditLimit) > 0 &&
    !input.immediatePayment
  ) {
    const projectedBalance = round2(toNum(customer.currentBalanceBase) + totalBase);
    if (projectedBalance > toNum(customer.creditLimit)) {
      throw new Error(
        `Credit limit exceeded for ${customer.name}: projected ${projectedBalance.toFixed(2)} > limit ${toNum(customer.creditLimit).toFixed(2)}.`
      );
    }
  }

  let totalCogsBase = 0;

  const shouldRestock =
    input.goodsReceivedApproved !== undefined
      ? input.goodsReceivedApproved
      : (input.restockItems ?? true);

  // Handle inventory movements if posting TAX_INVOICE or CREDIT_NOTE / SALES_RETURN
  if (shouldPost && input.docType === 'TAX_INVOICE') {
    const allowNeg = company.allowNegativeStock && Boolean(input.allowNegativeStockOverride);
    for (const line of computedLines) {
      if (!line.productId) continue;
      const issued = await issueStock(tx, {
        companyId: input.companyId,
        productId: line.productId,
        warehouseId: line.warehouseId,
        qty: line.qty,
        movementType: 'SALE_OUT',
        referenceNumber: docNumber,
        sourceType: 'TAX_INVOICE',
        sourceId: docNumber,
        notes: `Tax Invoice ${docNumber} to ${customer.name}`,
        userId: input.userId,
        allowNegative: allowNeg,
      });
      line.costPriceBase = issued.unitCostBase;
      line.lineCogsBase = issued.totalCostBase;
      totalCogsBase = round2(totalCogsBase + issued.totalCostBase);
    }
  } else if (shouldPost && isCreditDoc && shouldRestock) {
    for (const line of computedLines) {
      if (!line.productId) continue;
      const prod = await tx.product.findUnique({ where: { id: line.productId } });
      const level = await tx.stockLevel.findUnique({
        where: {
          productId_warehouseId: {
            productId: line.productId,
            warehouseId: line.warehouseId,
          },
        },
      });
      const unitCost =
        level && toNum(level.weightedAvgCost) > 0
          ? toNum(level.weightedAvgCost)
          : toNum(prod?.buyingPrice ?? 0);

      const ret = await receiveStock(tx, {
        companyId: input.companyId,
        productId: line.productId,
        warehouseId: line.warehouseId,
        qty: line.qty,
        unitCostBase: unitCost,
        movementType: 'CREDIT_RETURN_IN',
        referenceNumber: docNumber,
        sourceType: 'CREDIT_NOTE',
        sourceId: docNumber,
        notes: `Credit Note ${docNumber} return from ${customer.name}`,
        userId: input.userId,
      });
      line.costPriceBase = unitCost;
      line.lineCogsBase = ret.totalCostBase;
      totalCogsBase = round2(totalCogsBase + ret.totalCostBase);
    }
  }

  let journalEntryId: string | null = null;
  if (shouldPost) {
    const debtorsAcc = await getSystemAccount(tx, input.companyId, 'DEBTORS_CONTROL');
    const salesAcc = await getSystemAccount(tx, input.companyId, 'SALES_REVENUE');
    const vatOutAcc = await getSystemAccount(tx, input.companyId, 'VAT_OUTPUT');
    const cogsAcc = await getSystemAccount(tx, input.companyId, 'COGS');
    const invAcc = await getSystemAccount(tx, input.companyId, 'INVENTORY_ASSET');

    if (input.docType === 'TAX_INVOICE') {
      const lines = [
        {
          accountId: debtorsAcc.id,
          description: `Invoice ${docNumber} - ${customer.name}`,
          currencyCode: input.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          debitForeign: totalForeign,
          debitBase: totalBase,
          creditBase: 0,
          customerId: customer.id,
          branchId: input.branchId,
        },
        {
          accountId: salesAcc.id,
          description: `Sales Revenue - ${docNumber}`,
          currencyCode: input.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          creditForeign: subtotalForeign,
          debitBase: 0,
          creditBase: subtotalBase,
          customerId: customer.id,
          branchId: input.branchId,
        },
      ];
      if (taxBase > 0) {
        lines.push({
          accountId: vatOutAcc.id,
          description: `VAT Output - ${docNumber}`,
          currencyCode: input.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          creditForeign: taxForeign,
          debitBase: 0,
          creditBase: taxBase,
          customerId: customer.id,
          branchId: input.branchId,
        });
      }
      if (totalCogsBase > 0) {
        lines.push(
          {
            accountId: cogsAcc.id,
            description: `Cost of Goods Sold - ${docNumber}`,
            currencyCode: company.baseCurrencyCode,
            exchangeRate: 1,
            debitForeign: totalCogsBase,
            debitBase: totalCogsBase,
            creditBase: 0,
            customerId: customer.id,
            branchId: input.branchId,
          },
          {
            accountId: invAcc.id,
            description: `Inventory Out - ${docNumber}`,
            currencyCode: company.baseCurrencyCode,
            exchangeRate: 1,
            creditForeign: totalCogsBase,
            debitBase: 0,
            creditBase: totalCogsBase,
            customerId: customer.id,
            branchId: input.branchId,
          }
        );
      }

      const je = await postJournalEntry(tx, {
        companyId: input.companyId,
        entryDate: input.docDate,
        reference: docNumber,
        description: `Tax Invoice ${docNumber} - ${customer.name}`,
        sourceType: 'SALES_INVOICE',
        sourceId: docNumber,
        currencyCode: input.currencyCode,
        exchangeRate: rateInfo.rateToBase,
        createdById: input.userId,
        lines,
      });
      journalEntryId = je.id;

      await tx.customer.update({
        where: { id: customer.id },
        data: { currentBalanceBase: { increment: totalBase } },
      });
    } else if (isCreditDoc) {
      const lines = [
        {
          accountId: salesAcc.id,
          description: `Sales Return ${docNumber} - ${customer.name}`,
          currencyCode: input.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          debitForeign: subtotalForeign,
          debitBase: subtotalBase,
          creditBase: 0,
          customerId: customer.id,
          branchId: input.branchId,
        },
        {
          accountId: debtorsAcc.id,
          description: `Credit Note ${docNumber} - ${customer.name}`,
          currencyCode: input.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          creditForeign: totalForeign,
          debitBase: 0,
          creditBase: totalBase,
          customerId: customer.id,
          branchId: input.branchId,
        },
      ];
      if (taxBase > 0) {
        lines.push({
          accountId: vatOutAcc.id,
          description: `VAT Output Reversal - ${docNumber}`,
          currencyCode: input.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          debitForeign: taxForeign,
          debitBase: taxBase,
          creditBase: 0,
          customerId: customer.id,
          branchId: input.branchId,
        });
      }
      if (totalCogsBase > 0) {
        lines.push(
          {
            accountId: invAcc.id,
            description: `Inventory Return - ${docNumber}`,
            currencyCode: company.baseCurrencyCode,
            exchangeRate: 1,
            debitForeign: totalCogsBase,
            debitBase: totalCogsBase,
            creditBase: 0,
            customerId: customer.id,
            branchId: input.branchId,
          },
          {
            accountId: cogsAcc.id,
            description: `COGS Reversal - ${docNumber}`,
            currencyCode: company.baseCurrencyCode,
            exchangeRate: 1,
            creditForeign: totalCogsBase,
            debitBase: 0,
            creditBase: totalCogsBase,
            customerId: customer.id,
            branchId: input.branchId,
          }
        );
      }

      const je = await postJournalEntry(tx, {
        companyId: input.companyId,
        entryDate: input.docDate,
        reference: docNumber,
        description: `Credit Note ${docNumber} - ${customer.name}${input.reason ? ` (${input.reason})` : ''}`,
        sourceType: 'SALES_CREDIT_NOTE',
        sourceId: docNumber,
        currencyCode: input.currencyCode,
        exchangeRate: rateInfo.rateToBase,
        createdById: input.userId,
        lines,
      });
      journalEntryId = je.id;

      await tx.customer.update({
        where: { id: customer.id },
        data: { currentBalanceBase: { decrement: totalBase } },
      });

      // If linked to an original Tax Invoice, reduce its outstanding balance
      if (input.sourceDocumentId) {
        const origInv = await tx.salesDocument.findUnique({
          where: { id: input.sourceDocumentId },
        });
        if (origInv && origInv.docType === 'TAX_INVOICE') {
          const newBal = Math.max(0, round2(toNum(origInv.balanceForeign) - totalForeign));
          const newPaid = round2(toNum(origInv.amountPaidForeign) + totalForeign);
          await tx.salesDocument.update({
            where: { id: origInv.id },
            data: {
              amountPaidForeign: Math.min(toNum(origInv.totalForeign), newPaid),
              balanceForeign: newBal,
              status: newBal <= 0 ? 'PAID' : 'PARTIALLY_PAID',
            },
          });
        }
      }
    }
  }

  // Track partial vs full conversion on source Quotation / Proforma / Sales Order
  if (input.sourceDocumentId && !isCreditDoc) {
    const sourceDoc = await tx.salesDocument.findFirst({
      where: {
        id: input.sourceDocumentId,
        companyId: input.companyId,
        docType: { in: ['QUOTATION', 'PROFORMA', 'SALES_ORDER'] },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });

    if (sourceDoc) {
      const updatedLineInvoiced = new Map<string, number>();
      for (const sLine of sourceDoc.lines) {
        updatedLineInvoiced.set(sLine.id, toNum(sLine.invoicedQty));
      }

      for (let i = 0; i < input.lines.length; i++) {
        const inLine = input.lines[i];
        const matchedSourceLine = inLine.sourceLineId
          ? sourceDoc.lines.find((sl) => sl.id === inLine.sourceLineId)
          : sourceDoc.lines.find(
              (sl) =>
                (inLine.productId && sl.productId === inLine.productId && (updatedLineInvoiced.get(sl.id) ?? 0) < toNum(sl.qty)) ||
                (sl.itemCode === inLine.itemCode && (updatedLineInvoiced.get(sl.id) ?? 0) < toNum(sl.qty))
            );
        if (matchedSourceLine) {
          const already = updatedLineInvoiced.get(matchedSourceLine.id) ?? 0;
          const remaining = Math.max(0, toNum(matchedSourceLine.qty) - already);
          if (inLine.qty > remaining + 0.0001) {
            throw new Error(
              `Line "${matchedSourceLine.description}" cannot invoice ${inLine.qty}; only ${remaining} remaining on ${sourceDoc.docNumber}.`
            );
          }
          const nextInvoiced = round2(already + inLine.qty);
          updatedLineInvoiced.set(matchedSourceLine.id, nextInvoiced);
          await tx.salesDocumentLine.update({
            where: { id: matchedSourceLine.id },
            data: { invoicedQty: nextInvoiced },
          });
        }
      }

      const allLinesConverted =
        sourceDoc.lines.length > 0 &&
        sourceDoc.lines.every(
          (sl) => (updatedLineInvoiced.get(sl.id) ?? 0) >= toNum(sl.qty) - 0.0001
        );

      await tx.salesDocument.update({
        where: { id: sourceDoc.id },
        data: {
          status: allLinesConverted ? 'CONVERTED' : 'PARTIALLY_CONVERTED',
        },
      });
    }
  }

  const resolvedTermsSnapshot =
    input.terms && input.terms.trim().length > 0
      ? input.terms.trim()
      : await getActiveTermsSnapshotText(input.companyId, tx);

  const createdDoc = await tx.salesDocument.create({
    data: {
      companyId: input.companyId,
      docNumber,
      docType: input.docType,
      status: shouldPost ? 'POSTED' : 'DRAFT',
      docDate: input.docDate,
      dueDate: input.dueDate ?? null,
      expiryDate: input.expiryDate ?? null,
      branchId: input.branchId,
      warehouseId: input.warehouseId,
      customerId: customer.id,
      salespersonId: input.salespersonId ?? input.userId,
      salesCode: input.salesCode ?? null,
      reference: input.reference ?? null,
      clientTxId: input.clientTxId ?? null,
      sourceDocumentId: input.sourceDocumentId ?? null,
      reason: input.reason ?? null,
      currencyCode: input.currencyCode,
      exchangeRate: rateInfo.rateToBase,
      pricingMode: input.pricingMode,
      overallDiscountPct: overallDisc,
      subtotalForeign,
      discountForeign: 0,
      taxForeign,
      totalForeign,
      amountPaidForeign: 0,
      balanceForeign: input.docType === 'TAX_INVOICE' ? totalForeign : 0,
      subtotalBase,
      taxBase,
      totalBase,
      cogsBase: totalCogsBase,
      restockItems: input.restockItems ?? true,
      notes: input.notes ?? null,
      terms: resolvedTermsSnapshot,
      customerSnapshotJson: input.customerSnapshotJson ? (input.customerSnapshotJson as Prisma.InputJsonValue) : Prisma.JsonNull,
      journalEntryId,
      createdById: input.userId,
      postedAt: shouldPost ? new Date() : null,
      lines: {
        create: computedLines,
      },
    },
    include: {
      customer: true,
      lines: true,
      branch: true,
      warehouse: true,
    },
  });

  // Process immediate receipt if provided on a posted TAX_INVOICE
  if (
    shouldPost &&
    input.docType === 'TAX_INVOICE' &&
    input.immediatePayment &&
    input.immediatePayment.amountForeign > 0
  ) {
    await postCustomerReceipt(tx, {
      companyId: input.companyId,
      userId: input.userId,
      userName: input.userName,
      customerId: customer.id,
      paymentDate: input.docDate,
      bankAccountId: input.immediatePayment.bankAccountId ?? null,
      paymentMethod: input.immediatePayment.paymentMethod,
      reference: input.immediatePayment.reference ?? docNumber,
      currencyCode: input.currencyCode,
      overrideExchangeRate: input.overrideExchangeRate,
      amountForeign: Math.min(totalForeign, input.immediatePayment.amountForeign),
      allocations: [
        {
          salesDocumentId: createdDoc.id,
          amountForeign: Math.min(totalForeign, input.immediatePayment.amountForeign),
        },
      ],
    });
  }

  await recordAudit(
    {
      companyId: input.companyId,
      userId: input.userId,
      userName: input.userName,
      action: shouldPost ? `POST_${input.docType}` : `CREATE_${input.docType}`,
      entityType: 'SalesDocument',
      entityId: createdDoc.id,
      reference: docNumber,
      details: {
        customer: customer.name,
        totalForeign,
        currencyCode: input.currencyCode,
        totalBase,
      },
    },
    tx
  );

  return createdDoc;
}

export interface PostReceiptInput {
  companyId: string;
  userId: string;
  userName: string;
  customerId: string;
  paymentDate: Date;
  bankAccountId?: string | null;
  paymentMethod: PaymentMethod;
  reference?: string | null;
  currencyCode: string;
  overrideExchangeRate?: number | null;
  amountForeign: number;
  notes?: string | null;
  allocations?: { salesDocumentId: string; amountForeign: number }[];
}

export async function postCustomerReceipt(
  tx: Prisma.TransactionClient,
  input: PostReceiptInput
) {
  const customer = await tx.customer.findFirst({
    where: { id: input.customerId, companyId: input.companyId },
  });
  if (!customer) throw new Error('Customer not found.');

  const rateInfo = await resolveExchangeRate(
    input.companyId,
    input.currencyCode,
    input.paymentDate,
    input.overrideExchangeRate,
    tx
  );

  const amountForeign = round2(input.amountForeign);
  if (amountForeign <= 0) throw new Error('Receipt amount must be positive.');

  const amountBase = convertForeignToBase(amountForeign, rateInfo.rateToBase);
  const receiptNumber = await nextDocumentNumber(tx, input.companyId, 'RECEIPT');

  let debitAccountId: string;
  if (input.bankAccountId) {
    const bank = await tx.bankAccount.findFirst({
      where: { id: input.bankAccountId, companyId: input.companyId },
    });
    if (!bank) throw new Error('Bank account not found.');
    debitAccountId = bank.accountId;
    await tx.bankAccount.update({
      where: { id: bank.id },
      data: { currentBalance: { increment: amountBase } },
    });
  } else if (input.paymentMethod === 'CASH') {
    debitAccountId = (await getSystemAccount(tx, input.companyId, 'CASH_ON_HAND')).id;
  } else if (
    input.paymentMethod === 'MOBILE_MONEY' ||
    input.paymentMethod === 'ECOCASH' ||
    input.paymentMethod === 'ONEMONEY' ||
    input.paymentMethod === 'INNBUCKS'
  ) {
    debitAccountId = (await getSystemAccount(tx, input.companyId, 'MOBILE_MONEY_CLEARING')).id;
  } else {
    debitAccountId = (await getSystemAccount(tx, input.companyId, 'BANK_DEFAULT')).id;
  }

  const debtorsAcc = await getSystemAccount(tx, input.companyId, 'DEBTORS_CONTROL');
  const fxAcc = await getSystemAccount(tx, input.companyId, 'FX_GAIN_LOSS');

  let totalAllocatedForeign = 0;
  let totalInvoiceSettledBase = 0;
  let totalFxDiffBase = 0;

  const allocRecords: {
    salesDocumentId: string;
    amountForeign: number;
    amountBase: number;
    fxGainLossBase: number;
  }[] = [];

  for (const alloc of input.allocations ?? []) {
    if (alloc.amountForeign <= 0) continue;
    const inv = await tx.salesDocument.findFirst({
      where: { id: alloc.salesDocumentId, companyId: input.companyId, customerId: customer.id },
    });
    if (!inv) continue;

    const allocAmt = round2(Math.min(alloc.amountForeign, toNum(inv.balanceForeign)));
    if (allocAmt <= 0) continue;

    const paidAtReceiptRateBase = convertForeignToBase(allocAmt, rateInfo.rateToBase);
    const settledAtInvoiceRateBase = convertForeignToBase(allocAmt, toNum(inv.exchangeRate));
    // If receipt base > invoice base, we received MORE local currency -> FX Gain (Credit FX Gain/Loss)
    const fxGainLoss = round2(paidAtReceiptRateBase - settledAtInvoiceRateBase);

    totalAllocatedForeign = round2(totalAllocatedForeign + allocAmt);
    totalInvoiceSettledBase = round2(totalInvoiceSettledBase + settledAtInvoiceRateBase);
    totalFxDiffBase = round2(totalFxDiffBase + fxGainLoss);

    const newPaid = round2(toNum(inv.amountPaidForeign) + allocAmt);
    const newBal = round2(Math.max(0, toNum(inv.balanceForeign) - allocAmt));

    await tx.salesDocument.update({
      where: { id: inv.id },
      data: {
        amountPaidForeign: newPaid,
        balanceForeign: newBal,
        status: newBal <= 0.009 ? 'PAID' : 'PARTIALLY_PAID',
      },
    });

    allocRecords.push({
      salesDocumentId: inv.id,
      amountForeign: allocAmt,
      amountBase: paidAtReceiptRateBase,
      fxGainLossBase: fxGainLoss,
    });
  }

  const unallocatedForeign = round2(Math.max(0, amountForeign - totalAllocatedForeign));
  const unallocatedBase = convertForeignToBase(unallocatedForeign, rateInfo.rateToBase);
  const debtorsCreditBase = round2(totalInvoiceSettledBase + unallocatedBase);

  const journalLines = [
    {
      accountId: debitAccountId,
      description: `Receipt ${receiptNumber} - ${customer.name}`,
      currencyCode: input.currencyCode,
      exchangeRate: rateInfo.rateToBase,
      debitForeign: amountForeign,
      debitBase: amountBase,
      creditBase: 0,
      customerId: customer.id,
    },
    {
      accountId: debtorsAcc.id,
      description: `Customer Settlement ${receiptNumber} - ${customer.name}`,
      currencyCode: input.currencyCode,
      exchangeRate: rateInfo.rateToBase,
      creditForeign: amountForeign,
      debitBase: 0,
      creditBase: debtorsCreditBase,
      customerId: customer.id,
    },
  ];

  // Post realized FX difference so journal balances cleanly
  const residualFx = round2(amountBase - debtorsCreditBase);
  if (Math.abs(residualFx) >= 0.01) {
    if (residualFx > 0) {
      // Cash received > Debtors cleared -> FX Gain (Credit)
      journalLines.push({
        accountId: fxAcc.id,
        description: `Realized FX Gain - ${receiptNumber}`,
        currencyCode: input.currencyCode,
        exchangeRate: rateInfo.rateToBase,
        creditForeign: residualFx,
        debitBase: 0,
        creditBase: residualFx,
        customerId: customer.id,
      });
    } else {
      // Cash received < Debtors cleared -> FX Loss (Debit)
      journalLines.push({
        accountId: fxAcc.id,
        description: `Realized FX Loss - ${receiptNumber}`,
        currencyCode: input.currencyCode,
        exchangeRate: rateInfo.rateToBase,
        debitForeign: Math.abs(residualFx),
        debitBase: Math.abs(residualFx),
        creditBase: 0,
        customerId: customer.id,
      });
    }
  }

  const je = await postJournalEntry(tx, {
    companyId: input.companyId,
    entryDate: input.paymentDate,
    reference: receiptNumber,
    description: `Customer Receipt ${receiptNumber} - ${customer.name}`,
    sourceType: 'CUSTOMER_RECEIPT',
    sourceId: receiptNumber,
    currencyCode: input.currencyCode,
    exchangeRate: rateInfo.rateToBase,
    createdById: input.userId,
    lines: journalLines,
  });

  await tx.customer.update({
    where: { id: customer.id },
    data: { currentBalanceBase: { decrement: debtorsCreditBase } },
  });

  const payment = await tx.customerPayment.create({
    data: {
      companyId: input.companyId,
      receiptNumber,
      paymentDate: input.paymentDate,
      customerId: customer.id,
      bankAccountId: input.bankAccountId ?? null,
      paymentMethod: input.paymentMethod,
      reference: input.reference ?? null,
      currencyCode: input.currencyCode,
      exchangeRate: rateInfo.rateToBase,
      amountForeign,
      amountBase,
      unallocatedBase,
      notes: input.notes ?? null,
      journalEntryId: je.id,
      createdById: input.userId,
      allocations: {
        create: allocRecords,
      },
    },
    include: {
      customer: true,
      allocations: true,
    },
  });

  await recordAudit(
    {
      companyId: input.companyId,
      userId: input.userId,
      userName: input.userName,
      action: 'POST_CUSTOMER_RECEIPT',
      entityType: 'CustomerPayment',
      entityId: payment.id,
      reference: receiptNumber,
      details: {
        customer: customer.name,
        amountForeign,
        currencyCode: input.currencyCode,
        amountBase,
        fxDiffBase: totalFxDiffBase,
      },
    },
    tx
  );

  return payment;
}
