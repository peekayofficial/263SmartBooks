import { Prisma, SalesDocType } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { AuthContext } from '@/lib/auth';
import { round2, round4, toNum } from '@/lib/money';
import {
  createOrPostSalesDocument,
  postCustomerReceipt,
  type CreateSalesDocInput,
  type PostReceiptInput,
  type SalesLineInput,
} from '@/lib/accounting/sales-posting';
import {
  executePosSaleWithIntegration,
  type PosSalePayload,
} from '@/lib/accounting/pos-integration';

export type SalesChannel = 'ACCOUNTS' | 'POS' | 'QUICK_SALE';

export interface UnifiedSalesHistoryItem {
  id: string;
  sourceModule: SalesChannel;
  docNumber: string;
  docType: string;
  status: string;
  docDate: string;
  currencyCode: string;
  subtotalForeign: number;
  taxForeign: number;
  totalForeign: number;
  amountPaidForeign: number;
  balanceForeign: number;
  totalBase: number;
  customerId: string | null;
  customerName: string;
  salesCode: string | null;
  salesmanName: string | null;
  sourceDocumentNumber: string | null;
}

/**
 * Creates or posts any sales document (Quotation, Tax Invoice, Credit Note, Sales Return, Sales Order)
 * inside a Neon PostgreSQL transaction using the central InventoryService & DocumentSequence engine.
 */
export async function createDocument(
  input: CreateSalesDocInput,
  tx?: Prisma.TransactionClient
) {
  if (tx) {
    return createOrPostSalesDocument(tx, input);
  }
  return prisma.$transaction((innerTx) => createOrPostSalesDocument(innerTx, input));
}

/**
 * Converts a Quotation / Proforma / Sales Order into a Tax Invoice (supporting BOTH full and partial
 * line-by-line invoicing while tracking invoicedQty and PARTIALLY_CONVERTED / CONVERTED statuses).
 */
export async function convertQuotationToInvoice(params: {
  companyId: string;
  userId: string;
  userName: string;
  sourceDocumentId: string;
  selectedLines?: Array<{
    sourceLineId?: string;
    productId?: string | null;
    itemCode?: string;
    qty: number;
  }>;
  reservedDocNumber?: string | null;
  deviceId?: string | null;
  postImmediately?: boolean;
  allowNegativeStockOverride?: boolean;
}) {
  return prisma.$transaction(async (tx) => {
    const source = await tx.salesDocument.findFirst({
      where: { id: params.sourceDocumentId, companyId: params.companyId },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    if (!source) {
      throw new Error('Source quotation or order not found.');
    }

    const linesToInvoice: SalesLineInput[] = [];
    if (params.selectedLines && params.selectedLines.length > 0) {
      for (const reqLine of params.selectedLines) {
        const match = source.lines.find(
          (sl) =>
            (reqLine.sourceLineId && sl.id === reqLine.sourceLineId) ||
            (reqLine.productId && sl.productId === reqLine.productId) ||
            (reqLine.itemCode && sl.itemCode === reqLine.itemCode)
        );
        if (!match) {
          throw new Error(`Requested line not found on source document ${source.docNumber}.`);
        }
        const remaining = round4(toNum(match.qty) - toNum(match.invoicedQty));
        if (reqLine.qty <= 0 || reqLine.qty > remaining + 0.0001) {
          throw new Error(
            `Cannot invoice ${reqLine.qty} of "${match.description}" — only ${remaining} remaining on ${source.docNumber}.`
          );
        }
        linesToInvoice.push({
          productId: match.productId,
          sourceLineId: match.id,
          itemCode: match.itemCode,
          description: match.description,
          unit: match.unit,
          qty: reqLine.qty,
          unitPriceForeign: toNum(match.unitPriceForeign),
          discountPct: toNum(match.discountPct),
          taxCodeId: match.taxCodeId,
          taxRate: toNum(match.taxRate),
          warehouseId: match.warehouseId,
        });
      }
    } else {
      for (const sl of source.lines) {
        const remaining = round4(toNum(sl.qty) - toNum(sl.invoicedQty));
        if (remaining > 0.0001) {
          linesToInvoice.push({
            productId: sl.productId,
            sourceLineId: sl.id,
            itemCode: sl.itemCode,
            description: sl.description,
            unit: sl.unit,
            qty: remaining,
            unitPriceForeign: toNum(sl.unitPriceForeign),
            discountPct: toNum(sl.discountPct),
            taxCodeId: sl.taxCodeId,
            taxRate: toNum(sl.taxRate),
            warehouseId: sl.warehouseId,
          });
        }
      }
    }

    if (linesToInvoice.length === 0) {
      throw new Error(`Document ${source.docNumber} has no remaining uninvoiced quantities.`);
    }

    return createOrPostSalesDocument(tx, {
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      docType: 'TAX_INVOICE',
      docDate: new Date(),
      dueDate: source.dueDate,
      branchId: source.branchId,
      warehouseId: source.warehouseId,
      customerId: source.customerId,
      salespersonId: source.salespersonId ?? params.userId,
      salesCode: source.salesCode,
      reference: source.docNumber,
      sourceDocumentId: source.id,
      reservedDocNumber: params.reservedDocNumber ?? null,
      deviceId: params.deviceId ?? null,
      currencyCode: source.currencyCode,
      pricingMode: source.pricingMode,
      overallDiscountPct: toNum(source.overallDiscountPct),
      notes: source.notes,
      terms: source.terms,
      postImmediately: params.postImmediately ?? true,
      allowNegativeStockOverride: params.allowNegativeStockOverride ?? false,
      lines: linesToInvoice,
    });
  });
}

/**
 * Issues a partial or full Credit Note against a posted Tax Invoice, updating customer balances,
 * reversing financial postings, and restoring inventory ONLY if goodsReceivedApproved / restockItems is true.
 */
export async function createCreditNoteFromInvoice(params: {
  companyId: string;
  userId: string;
  userName: string;
  sourceInvoiceId: string;
  selectedLines?: Array<{
    productId?: string | null;
    itemCode?: string;
    qty: number;
  }>;
  goodsReceivedApproved: boolean;
  reason?: string | null;
  docType?: 'CREDIT_NOTE' | 'SALES_RETURN';
  postImmediately?: boolean;
}) {
  return prisma.$transaction(async (tx) => {
    const invoice = await tx.salesDocument.findFirst({
      where: {
        id: params.sourceInvoiceId,
        companyId: params.companyId,
        docType: 'TAX_INVOICE',
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    if (!invoice) {
      throw new Error('Original Tax Invoice not found.');
    }

    const creditLines: SalesLineInput[] = [];
    if (params.selectedLines && params.selectedLines.length > 0) {
      for (const reqLine of params.selectedLines) {
        const match = invoice.lines.find(
          (il) =>
            (reqLine.productId && il.productId === reqLine.productId) ||
            (reqLine.itemCode && il.itemCode === reqLine.itemCode)
        );
        if (!match) {
          throw new Error(`Line item not found on invoice ${invoice.docNumber}.`);
        }
        if (reqLine.qty <= 0 || reqLine.qty > toNum(match.qty) + 0.0001) {
          throw new Error(
            `Credit quantity (${reqLine.qty}) exceeds invoiced quantity (${toNum(match.qty)}) for ${match.itemCode}.`
          );
        }
        creditLines.push({
          productId: match.productId,
          itemCode: match.itemCode,
          description: match.description,
          unit: match.unit,
          qty: reqLine.qty,
          unitPriceForeign: toNum(match.unitPriceForeign),
          discountPct: toNum(match.discountPct),
          taxCodeId: match.taxCodeId,
          taxRate: toNum(match.taxRate),
          warehouseId: match.warehouseId,
        });
      }
    } else {
      for (const il of invoice.lines) {
        creditLines.push({
          productId: il.productId,
          itemCode: il.itemCode,
          description: il.description,
          unit: il.unit,
          qty: toNum(il.qty),
          unitPriceForeign: toNum(il.unitPriceForeign),
          discountPct: toNum(il.discountPct),
          taxCodeId: il.taxCodeId,
          taxRate: toNum(il.taxRate),
          warehouseId: il.warehouseId,
        });
      }
    }

    return createOrPostSalesDocument(tx, {
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      docType: params.docType ?? 'CREDIT_NOTE',
      docDate: new Date(),
      branchId: invoice.branchId,
      warehouseId: invoice.warehouseId,
      customerId: invoice.customerId,
      salespersonId: invoice.salespersonId ?? params.userId,
      salesCode: invoice.salesCode,
      reference: invoice.docNumber,
      sourceDocumentId: invoice.id,
      reason: params.reason ?? `Return / Credit against ${invoice.docNumber}`,
      currencyCode: invoice.currencyCode,
      pricingMode: invoice.pricingMode,
      overallDiscountPct: toNum(invoice.overallDiscountPct),
      restockItems: params.goodsReceivedApproved,
      goodsReceivedApproved: params.goodsReceivedApproved,
      postImmediately: params.postImmediately ?? true,
      lines: creditLines,
    });
  });
}

/**
 * Records a full or partial customer receipt linked to one or more Tax Invoices.
 */
export async function recordPaymentReceipt(
  input: PostReceiptInput,
  tx?: Prisma.TransactionClient
) {
  if (tx) {
    return postCustomerReceipt(tx, input);
  }
  return prisma.$transaction((innerTx) => postCustomerReceipt(innerTx, input));
}

/**
 * Executes a Quick Sale or POS sale through the shared Neon transactional pipeline so stock,
 * invoice sequences, GL postings, and sales history remain 100% unified with Accounts.
 */
export async function executeUnifiedPosOrQuickSale(params: {
  ctx: AuthContext;
  saleReq: PosSalePayload;
  channel?: 'POS' | 'QUICK_SALE';
  existingEventId?: string;
}) {
  const notesPrefix =
    params.channel === 'QUICK_SALE' && !params.saleReq.notes?.includes('[Quick Sale]')
      ? `[Quick Sale] ${params.saleReq.notes ?? ''}`.trim()
      : params.saleReq.notes;
  return executePosSaleWithIntegration({
    ctx: params.ctx,
    saleReq: { ...params.saleReq, notes: notesPrefix },
    existingEventId: params.existingEventId,
  });
}

/**
 * Lists unified sales history across Quick Sale, 263 POS, and 263 Accounts from Neon PostgreSQL.
 */
export async function listUnifiedSalesHistory(params: {
  companyId: string;
  branchIds?: string[];
  docType?: string;
  customerId?: string;
  fromDate?: Date;
  toDate?: Date;
  limit?: number;
}): Promise<UnifiedSalesHistoryItem[]> {
  const branchWhere =
    params.branchIds && params.branchIds.length > 0
      ? { branchId: { in: params.branchIds } }
      : {};
  const take = Math.min(500, Math.max(10, params.limit ?? 200));
  const includePos =
    !params.docType || params.docType === 'TAX_INVOICE' || params.docType === 'CREDIT_NOTE';

  const [docs, posSales] = await Promise.all([
    prisma.salesDocument.findMany({
      where: {
        companyId: params.companyId,
        ...branchWhere,
        ...(params.docType ? { docType: params.docType as SalesDocType } : {}),
        ...(params.customerId ? { customerId: params.customerId } : {}),
        ...(params.fromDate || params.toDate
          ? {
              docDate: {
                ...(params.fromDate ? { gte: params.fromDate } : {}),
                ...(params.toDate ? { lte: params.toDate } : {}),
              },
            }
          : {}),
      },
      include: {
        customer: { select: { id: true, name: true } },
        salesperson: { select: { id: true, name: true, salesCode: true } },
        sourceDocument: { select: { id: true, docNumber: true } },
      },
      orderBy: [{ docDate: 'desc' }, { createdAt: 'desc' }],
      take,
    }),
    includePos
      ? prisma.posSale.findMany({
          where: {
            companyId: params.companyId,
            ...branchWhere,
            status: { not: 'VOIDED' },
            ...(params.docType === 'TAX_INVOICE' ? { saleType: 'SALE' } : {}),
            ...(params.docType === 'CREDIT_NOTE' ? { saleType: 'REFUND' } : {}),
            ...(params.customerId ? { customerId: params.customerId } : {}),
            ...(params.fromDate || params.toDate
              ? {
                  saleDate: {
                    ...(params.fromDate ? { gte: params.fromDate } : {}),
                    ...(params.toDate ? { lte: params.toDate } : {}),
                  },
                }
              : {}),
          },
          include: {
            customer: { select: { id: true, name: true } },
            cashier: { select: { id: true, name: true, salesCode: true } },
          },
          orderBy: { saleDate: 'desc' },
          take,
        })
      : Promise.resolve([]),
  ]);

  const docRows: UnifiedSalesHistoryItem[] = docs.map((d) => ({
    id: d.id,
    sourceModule: 'ACCOUNTS',
    docNumber: d.docNumber,
    docType: d.docType,
    status: d.status,
    docDate: d.docDate.toISOString(),
    currencyCode: d.currencyCode,
    subtotalForeign: toNum(d.subtotalForeign),
    taxForeign: toNum(d.taxForeign),
    totalForeign: toNum(d.totalForeign),
    amountPaidForeign: toNum(d.amountPaidForeign),
    balanceForeign: toNum(d.balanceForeign),
    totalBase: toNum(d.totalBase),
    customerId: d.customerId,
    customerName: d.customer.name,
    salesCode: d.salesCode ?? d.salesperson?.salesCode ?? null,
    salesmanName: d.salesperson?.name ?? null,
    sourceDocumentNumber: d.sourceDocument?.docNumber ?? null,
  }));

  const posRows: UnifiedSalesHistoryItem[] = posSales.map((p) => ({
    id: p.id,
    sourceModule: p.notes?.includes('[Quick Sale]') ? 'QUICK_SALE' : 'POS',
    docNumber: p.receiptNumber,
    docType: p.saleType === 'REFUND' ? 'CREDIT_NOTE' : 'TAX_INVOICE',
    status: p.status,
    docDate: p.saleDate.toISOString(),
    currencyCode: p.currencyCode,
    subtotalForeign: toNum(p.subtotalForeign),
    taxForeign: toNum(p.taxForeign),
    totalForeign: toNum(p.totalForeign),
    amountPaidForeign: toNum(p.totalForeign),
    balanceForeign: 0,
    totalBase: toNum(p.totalBase),
    customerId: p.customerId,
    customerName: p.customer?.name ?? 'Cash Walk-In Customer',
    salesCode: p.salesmanCode ?? p.cashier?.salesCode ?? null,
    salesmanName: p.salesmanName ?? p.cashier?.name ?? null,
    sourceDocumentNumber: null,
  }));

  return [...docRows, ...posRows]
    .sort((a, b) => b.docDate.localeCompare(a.docDate))
    .slice(0, take);
}

/**
 * Computes real-time unified sales totals across Quick Sale, POS, and Accounts.
 */
export async function getSalesSummaryReport(params: {
  companyId: string;
  fromDate?: Date;
  toDate?: Date;
}) {
  const history = await listUnifiedSalesHistory({
    companyId: params.companyId,
    fromDate: params.fromDate,
    toDate: params.toDate,
    limit: 500,
  });

  let accountsInvoicesBase = 0;
  let posSalesBase = 0;
  let quickSalesBase = 0;
  let creditNotesBase = 0;
  let count = 0;

  for (const row of history) {
    if (row.docType === 'QUOTATION' || row.docType === 'PROFORMA' || row.docType === 'DELIVERY_NOTE') {
      continue;
    }
    if (row.docType === 'CREDIT_NOTE' || row.docType === 'SALES_RETURN') {
      creditNotesBase = round2(creditNotesBase + Math.abs(row.totalBase));
      continue;
    }
    count += 1;
    if (row.sourceModule === 'QUICK_SALE') quickSalesBase = round2(quickSalesBase + row.totalBase);
    else if (row.sourceModule === 'POS') posSalesBase = round2(posSalesBase + row.totalBase);
    else accountsInvoicesBase = round2(accountsInvoicesBase + row.totalBase);
  }

  return {
    transactionCount: count,
    accountsInvoicesBase,
    posSalesBase,
    quickSalesBase,
    creditNotesBase,
    netSalesBase: round2(accountsInvoicesBase + posSalesBase + quickSalesBase - creditNotesBase),
  };
}

export const SalesService = {
  createDocument,
  convertQuotationToInvoice,
  createCreditNoteFromInvoice,
  recordPaymentReceipt,
  executeUnifiedPosOrQuickSale,
  listUnifiedSalesHistory,
  getSalesSummaryReport,
};
