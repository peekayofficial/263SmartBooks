import { PaymentMethod, PricingMode, Prisma, PurchaseDocType } from '@prisma/client';
import { calculateDocumentLine, round2, toNum } from '@/lib/money';
import { nextDocumentNumber } from '@/lib/sequence';
import { recordAudit } from '@/lib/audit';
import { convertForeignToBase, resolveExchangeRate } from './currency';
import { issueStock, receiveStock } from './inventory';
import { getSystemAccount, postJournalEntry } from './ledger';

export interface PurchaseLineInput {
  productId?: string | null;
  itemCode: string;
  description: string;
  unit?: string;
  qtyOrdered: number;
  unitCostForeign: number;
  discountPct?: number;
  taxCodeId?: string | null;
  taxRate?: number;
}

export interface CreatePurchaseDocInput {
  companyId: string;
  userId: string;
  userName: string;
  docType: PurchaseDocType;
  docDate: Date;
  dueDate?: Date | null;
  branchId: string;
  warehouseId: string;
  supplierId: string;
  reference?: string | null;
  sourceDocumentId?: string | null;
  currencyCode: string;
  overrideExchangeRate?: number | null;
  pricingMode: PricingMode;
  notes?: string | null;
  postImmediately?: boolean;
  lines: PurchaseLineInput[];
}

export async function createOrPostPurchaseDocument(
  tx: Prisma.TransactionClient,
  input: CreatePurchaseDocInput
) {
  if (!input.lines || input.lines.length === 0) {
    throw new Error('At least one line item is required.');
  }

  const company = await tx.company.findUnique({ where: { id: input.companyId } });
  if (!company) throw new Error('Company not found.');

  const supplier = await tx.supplier.findFirst({
    where: { id: input.supplierId, companyId: input.companyId },
  });
  if (!supplier) throw new Error('Supplier not found.');

  const rateInfo = await resolveExchangeRate(
    input.companyId,
    input.currencyCode,
    input.docDate,
    input.overrideExchangeRate,
    tx
  );

  let subtotalForeign = 0;
  let taxForeign = 0;
  let totalForeign = 0;

  const computedLines = input.lines.map((line, idx) => {
    const calc = calculateDocumentLine({
      qty: line.qtyOrdered,
      unitPrice: line.unitCostForeign,
      discountPct: line.discountPct ?? 0,
      taxRate: company.vatEnabled ? (line.taxRate ?? 0) : 0,
      pricingMode: input.pricingMode,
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
      qtyOrdered: line.qtyOrdered,
      qtyReceived:
        input.docType === 'GOODS_RECEIVED_NOTE' || input.docType === 'SUPPLIER_INVOICE'
          ? line.qtyOrdered
          : 0,
      unitCostForeign: line.unitCostForeign,
      discountPct: line.discountPct ?? 0,
      taxCodeId: line.taxCodeId ?? null,
      taxRate: company.vatEnabled ? (line.taxRate ?? 0) : 0,
      lineSubtotalForeign: calc.lineSubtotalExcl,
      lineTaxForeign: calc.lineTax,
      lineTotalForeign: calc.lineTotalIncl,
    };
  });

  subtotalForeign = round2(subtotalForeign);
  taxForeign = round2(taxForeign);
  totalForeign = round2(totalForeign);

  const subtotalBase = convertForeignToBase(subtotalForeign, rateInfo.rateToBase);
  const taxBase = convertForeignToBase(taxForeign, rateInfo.rateToBase);
  const totalBase = round2(subtotalBase + taxBase);

  const docTypeKey =
    input.docType === 'GOODS_RECEIVED_NOTE' ? 'GRN' : input.docType;
  const docNumber = await nextDocumentNumber(tx, input.companyId, docTypeKey);

  const shouldPost =
    input.postImmediately &&
    (input.docType === 'GOODS_RECEIVED_NOTE' ||
      input.docType === 'SUPPLIER_INVOICE' ||
      input.docType === 'SUPPLIER_CREDIT_NOTE');

  // Check if Supplier Invoice is converted from an already-received GRN (avoid double-receiving stock!)
  let sourceDoc = null;
  if (input.sourceDocumentId) {
    sourceDoc = await tx.purchaseDocument.findUnique({
      where: { id: input.sourceDocumentId },
    });
  }

  let journalEntryId: string | null = null;

  if (shouldPost) {
    const invAcc = await getSystemAccount(tx, input.companyId, 'INVENTORY_ASSET');
    const grnAccrualAcc = await getSystemAccount(tx, input.companyId, 'GRN_ACCRUAL');
    const creditorsAcc = await getSystemAccount(tx, input.companyId, 'CREDITORS_CONTROL');
    const vatInAcc = await getSystemAccount(tx, input.companyId, 'VAT_INPUT');

    if (input.docType === 'GOODS_RECEIVED_NOTE') {
      for (const line of computedLines) {
        if (!line.productId) continue;
        const unitCostBase = convertForeignToBase(
          line.qtyOrdered > 0 ? line.lineSubtotalForeign / line.qtyOrdered : line.unitCostForeign,
          rateInfo.rateToBase
        );
        await receiveStock(tx, {
          companyId: input.companyId,
          productId: line.productId,
          warehouseId: input.warehouseId,
          qty: line.qtyOrdered,
          unitCostBase,
          movementType: 'GRN_IN',
          referenceNumber: docNumber,
          sourceType: 'GRN',
          sourceId: docNumber,
          notes: `GRN ${docNumber} from ${supplier.name}`,
          userId: input.userId,
          receivedDate: input.docDate,
        });
        await tx.product.update({
          where: { id: line.productId },
          data: { buyingPrice: unitCostBase },
        });
      }

      const je = await postJournalEntry(tx, {
        companyId: input.companyId,
        entryDate: input.docDate,
        reference: docNumber,
        description: `Goods Received Note ${docNumber} - ${supplier.name}`,
        sourceType: 'GRN',
        sourceId: docNumber,
        currencyCode: input.currencyCode,
        exchangeRate: rateInfo.rateToBase,
        createdById: input.userId,
        lines: [
          {
            accountId: invAcc.id,
            description: `Inventory Received - ${docNumber}`,
            currencyCode: input.currencyCode,
            exchangeRate: rateInfo.rateToBase,
            debitForeign: subtotalForeign,
            debitBase: subtotalBase,
            creditBase: 0,
            supplierId: supplier.id,
            branchId: input.branchId,
          },
          {
            accountId: grnAccrualAcc.id,
            description: `GRN Accrual - ${docNumber}`,
            currencyCode: input.currencyCode,
            exchangeRate: rateInfo.rateToBase,
            creditForeign: subtotalForeign,
            debitBase: 0,
            creditBase: subtotalBase,
            supplierId: supplier.id,
            branchId: input.branchId,
          },
        ],
      });
      journalEntryId = je.id;

      if (sourceDoc && sourceDoc.docType === 'PURCHASE_ORDER') {
        await tx.purchaseDocument.update({
          where: { id: sourceDoc.id },
          data: { status: 'RECEIVED' },
        });
      }
    } else if (input.docType === 'SUPPLIER_INVOICE') {
      const fromGrn = sourceDoc?.docType === 'GOODS_RECEIVED_NOTE';
      if (!fromGrn) {
        for (const line of computedLines) {
          if (!line.productId) continue;
          const unitCostBase = convertForeignToBase(
            line.qtyOrdered > 0 ? line.lineSubtotalForeign / line.qtyOrdered : line.unitCostForeign,
            rateInfo.rateToBase
          );
          await receiveStock(tx, {
            companyId: input.companyId,
            productId: line.productId,
            warehouseId: input.warehouseId,
            qty: line.qtyOrdered,
            unitCostBase,
            movementType: 'GRN_IN',
            referenceNumber: docNumber,
            sourceType: 'SUPPLIER_INVOICE',
            sourceId: docNumber,
            notes: `Supplier Invoice ${docNumber} from ${supplier.name}`,
            userId: input.userId,
            receivedDate: input.docDate,
          });
        }
      }

      const debitTargetAccountId = fromGrn ? grnAccrualAcc.id : invAcc.id;
      const lines = [
        {
          accountId: debitTargetAccountId,
          description: `Supplier Invoice ${docNumber} - ${supplier.name}`,
          currencyCode: input.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          debitForeign: subtotalForeign,
          debitBase: subtotalBase,
          creditBase: 0,
          supplierId: supplier.id,
          branchId: input.branchId,
        },
        {
          accountId: creditorsAcc.id,
          description: `Payable ${docNumber} - ${supplier.name}`,
          currencyCode: input.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          creditForeign: totalForeign,
          debitBase: 0,
          creditBase: totalBase,
          supplierId: supplier.id,
          branchId: input.branchId,
        },
      ];
      if (taxBase > 0) {
        lines.push({
          accountId: vatInAcc.id,
          description: `VAT Input - ${docNumber}`,
          currencyCode: input.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          debitForeign: taxForeign,
          debitBase: taxBase,
          creditBase: 0,
          supplierId: supplier.id,
          branchId: input.branchId,
        });
      }

      const je = await postJournalEntry(tx, {
        companyId: input.companyId,
        entryDate: input.docDate,
        reference: docNumber,
        description: `Supplier Invoice ${docNumber} - ${supplier.name}`,
        sourceType: 'PURCHASE_INVOICE',
        sourceId: docNumber,
        currencyCode: input.currencyCode,
        exchangeRate: rateInfo.rateToBase,
        createdById: input.userId,
        lines,
      });
      journalEntryId = je.id;

      await tx.supplier.update({
        where: { id: supplier.id },
        data: { currentBalanceBase: { increment: totalBase } },
      });

      if (sourceDoc && (sourceDoc.docType === 'PURCHASE_ORDER' || sourceDoc.docType === 'GOODS_RECEIVED_NOTE')) {
        await tx.purchaseDocument.update({
          where: { id: sourceDoc.id },
          data: { status: 'POSTED' },
        });
      }
    } else if (input.docType === 'SUPPLIER_CREDIT_NOTE') {
      for (const line of computedLines) {
        if (!line.productId) continue;
        await issueStock(tx, {
          companyId: input.companyId,
          productId: line.productId,
          warehouseId: input.warehouseId,
          qty: line.qtyOrdered,
          movementType: 'PURCHASE_RETURN_OUT',
          referenceNumber: docNumber,
          sourceType: 'SUPPLIER_CREDIT_NOTE',
          sourceId: docNumber,
          notes: `Purchase Return ${docNumber} to ${supplier.name}`,
          userId: input.userId,
          allowNegative: company.allowNegativeStock,
        });
      }

      const lines = [
        {
          accountId: creditorsAcc.id,
          description: `Supplier Credit Note ${docNumber} - ${supplier.name}`,
          currencyCode: input.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          debitForeign: totalForeign,
          debitBase: totalBase,
          creditBase: 0,
          supplierId: supplier.id,
          branchId: input.branchId,
        },
        {
          accountId: invAcc.id,
          description: `Purchase Return Inventory - ${docNumber}`,
          currencyCode: input.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          creditForeign: subtotalForeign,
          debitBase: 0,
          creditBase: subtotalBase,
          supplierId: supplier.id,
          branchId: input.branchId,
        },
      ];
      if (taxBase > 0) {
        lines.push({
          accountId: vatInAcc.id,
          description: `VAT Input Reversal - ${docNumber}`,
          currencyCode: input.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          creditForeign: taxForeign,
          debitBase: 0,
          creditBase: taxBase,
          supplierId: supplier.id,
          branchId: input.branchId,
        });
      }

      const je = await postJournalEntry(tx, {
        companyId: input.companyId,
        entryDate: input.docDate,
        reference: docNumber,
        description: `Supplier Credit Note ${docNumber} - ${supplier.name}`,
        sourceType: 'PURCHASE_CREDIT_NOTE',
        sourceId: docNumber,
        currencyCode: input.currencyCode,
        exchangeRate: rateInfo.rateToBase,
        createdById: input.userId,
        lines,
      });
      journalEntryId = je.id;

      await tx.supplier.update({
        where: { id: supplier.id },
        data: { currentBalanceBase: { decrement: totalBase } },
      });
    }
  }

  const createdDoc = await tx.purchaseDocument.create({
    data: {
      companyId: input.companyId,
      docNumber,
      docType: input.docType,
      status: shouldPost ? (input.docType === 'GOODS_RECEIVED_NOTE' ? 'RECEIVED' : 'POSTED') : 'DRAFT',
      docDate: input.docDate,
      dueDate: input.dueDate ?? null,
      branchId: input.branchId,
      warehouseId: input.warehouseId,
      supplierId: supplier.id,
      reference: input.reference ?? null,
      sourceDocumentId: input.sourceDocumentId ?? null,
      currencyCode: input.currencyCode,
      exchangeRate: rateInfo.rateToBase,
      pricingMode: input.pricingMode,
      subtotalForeign,
      discountForeign: 0,
      taxForeign,
      totalForeign,
      amountPaidForeign: 0,
      balanceForeign: input.docType === 'SUPPLIER_INVOICE' ? totalForeign : 0,
      subtotalBase,
      taxBase,
      totalBase,
      notes: input.notes ?? null,
      journalEntryId,
      createdById: input.userId,
      postedAt: shouldPost ? new Date() : null,
      lines: {
        create: computedLines,
      },
    },
    include: {
      supplier: true,
      lines: true,
    },
  });

  await recordAudit(
    {
      companyId: input.companyId,
      userId: input.userId,
      userName: input.userName,
      action: shouldPost ? `POST_${input.docType}` : `CREATE_${input.docType}`,
      entityType: 'PurchaseDocument',
      entityId: createdDoc.id,
      reference: docNumber,
      details: { supplier: supplier.name, totalForeign, totalBase },
    },
    tx
  );

  return createdDoc;
}

export async function postSupplierPayment(
  tx: Prisma.TransactionClient,
  input: {
    companyId: string;
    userId: string;
    userName: string;
    supplierId: string;
    paymentDate: Date;
    bankAccountId?: string | null;
    paymentMethod: PaymentMethod;
    reference?: string | null;
    currencyCode: string;
    overrideExchangeRate?: number | null;
    amountForeign: number;
    notes?: string | null;
    allocations?: { purchaseDocumentId: string; amountForeign: number }[];
  }
) {
  const supplier = await tx.supplier.findFirst({
    where: { id: input.supplierId, companyId: input.companyId },
  });
  if (!supplier) throw new Error('Supplier not found.');

  const rateInfo = await resolveExchangeRate(
    input.companyId,
    input.currencyCode,
    input.paymentDate,
    input.overrideExchangeRate,
    tx
  );

  const amountForeign = round2(input.amountForeign);
  if (amountForeign <= 0) throw new Error('Payment amount must be positive.');

  const amountBase = convertForeignToBase(amountForeign, rateInfo.rateToBase);
  const paymentNumber = await nextDocumentNumber(tx, input.companyId, 'SUPPLIER_PAYMENT');

  let creditAccountId: string;
  if (input.bankAccountId) {
    const bank = await tx.bankAccount.findFirst({
      where: { id: input.bankAccountId, companyId: input.companyId },
    });
    if (!bank) throw new Error('Bank account not found.');
    creditAccountId = bank.accountId;
    await tx.bankAccount.update({
      where: { id: bank.id },
      data: { currentBalance: { decrement: amountBase } },
    });
  } else if (input.paymentMethod === 'CASH') {
    creditAccountId = (await getSystemAccount(tx, input.companyId, 'CASH_ON_HAND')).id;
  } else {
    creditAccountId = (await getSystemAccount(tx, input.companyId, 'BANK_DEFAULT')).id;
  }

  const creditorsAcc = await getSystemAccount(tx, input.companyId, 'CREDITORS_CONTROL');
  const fxAcc = await getSystemAccount(tx, input.companyId, 'FX_GAIN_LOSS');

  let totalAllocatedForeign = 0;
  let totalSettledBase = 0;
  const allocRecords: {
    purchaseDocumentId: string;
    amountForeign: number;
    amountBase: number;
    fxGainLossBase: number;
  }[] = [];

  for (const alloc of input.allocations ?? []) {
    if (alloc.amountForeign <= 0) continue;
    const pInv = await tx.purchaseDocument.findFirst({
      where: { id: alloc.purchaseDocumentId, companyId: input.companyId, supplierId: supplier.id },
    });
    if (!pInv) continue;

    const allocAmt = round2(Math.min(alloc.amountForeign, toNum(pInv.balanceForeign)));
    if (allocAmt <= 0) continue;

    const paidBase = convertForeignToBase(allocAmt, rateInfo.rateToBase);
    const invBase = convertForeignToBase(allocAmt, toNum(pInv.exchangeRate));
    const fxDiff = round2(invBase - paidBase);

    totalAllocatedForeign = round2(totalAllocatedForeign + allocAmt);
    totalSettledBase = round2(totalSettledBase + invBase);

    const newPaid = round2(toNum(pInv.amountPaidForeign) + allocAmt);
    const newBal = round2(Math.max(0, toNum(pInv.balanceForeign) - allocAmt));

    await tx.purchaseDocument.update({
      where: { id: pInv.id },
      data: {
        amountPaidForeign: newPaid,
        balanceForeign: newBal,
        status: newBal <= 0.009 ? 'PAID' : 'PARTIALLY_PAID',
      },
    });

    allocRecords.push({
      purchaseDocumentId: pInv.id,
      amountForeign: allocAmt,
      amountBase: paidBase,
      fxGainLossBase: fxDiff,
    });
  }

  const unallocatedForeign = round2(Math.max(0, amountForeign - totalAllocatedForeign));
  const unallocatedBase = convertForeignToBase(unallocatedForeign, rateInfo.rateToBase);
  const creditorsDebitBase = round2(totalSettledBase + unallocatedBase);

  const journalLines = [
    {
      accountId: creditorsAcc.id,
      description: `Supplier Payment ${paymentNumber} - ${supplier.name}`,
      currencyCode: input.currencyCode,
      exchangeRate: rateInfo.rateToBase,
      debitForeign: amountForeign,
      debitBase: creditorsDebitBase,
      creditBase: 0,
      supplierId: supplier.id,
    },
    {
      accountId: creditAccountId,
      description: `Bank/Cash Out ${paymentNumber} - ${supplier.name}`,
      currencyCode: input.currencyCode,
      exchangeRate: rateInfo.rateToBase,
      creditForeign: amountForeign,
      debitBase: 0,
      creditBase: amountBase,
      supplierId: supplier.id,
    },
  ];

  const residualFx = round2(creditorsDebitBase - amountBase);
  if (Math.abs(residualFx) >= 0.01) {
    if (residualFx > 0) {
      journalLines.push({
        accountId: fxAcc.id,
        description: `Realized FX Gain - ${paymentNumber}`,
        currencyCode: input.currencyCode,
        exchangeRate: rateInfo.rateToBase,
        creditForeign: residualFx,
        debitBase: 0,
        creditBase: residualFx,
        supplierId: supplier.id,
      });
    } else {
      journalLines.push({
        accountId: fxAcc.id,
        description: `Realized FX Loss - ${paymentNumber}`,
        currencyCode: input.currencyCode,
        exchangeRate: rateInfo.rateToBase,
        debitForeign: Math.abs(residualFx),
        debitBase: Math.abs(residualFx),
        creditBase: 0,
        supplierId: supplier.id,
      });
    }
  }

  const je = await postJournalEntry(tx, {
    companyId: input.companyId,
    entryDate: input.paymentDate,
    reference: paymentNumber,
    description: `Supplier Payment ${paymentNumber} - ${supplier.name}`,
    sourceType: 'SUPPLIER_PAYMENT',
    sourceId: paymentNumber,
    currencyCode: input.currencyCode,
    exchangeRate: rateInfo.rateToBase,
    createdById: input.userId,
    lines: journalLines,
  });

  await tx.supplier.update({
    where: { id: supplier.id },
    data: { currentBalanceBase: { decrement: creditorsDebitBase } },
  });

  const payment = await tx.supplierPayment.create({
    data: {
      companyId: input.companyId,
      paymentNumber,
      paymentDate: input.paymentDate,
      supplierId: supplier.id,
      bankAccountId: input.bankAccountId ?? null,
      paymentMethod: input.paymentMethod,
      reference: input.reference ?? null,
      currencyCode: input.currencyCode,
      exchangeRate: rateInfo.rateToBase,
      amountForeign,
      amountBase,
      notes: input.notes ?? null,
      journalEntryId: je.id,
      createdById: input.userId,
      allocations: {
        create: allocRecords,
      },
    },
  });

  await recordAudit(
    {
      companyId: input.companyId,
      userId: input.userId,
      userName: input.userName,
      action: 'POST_SUPPLIER_PAYMENT',
      entityType: 'SupplierPayment',
      entityId: payment.id,
      reference: paymentNumber,
      details: { supplier: supplier.name, amountForeign, amountBase },
    },
    tx
  );

  return payment;
}
