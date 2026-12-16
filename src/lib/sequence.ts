import { Prisma } from '@prisma/client';

const DEFAULT_PREFIXES: Record<string, string> = {
  QUOTATION: 'QT-',
  PROFORMA: 'PF-',
  SALES_ORDER: 'SO-',
  TAX_INVOICE: 'INV-',
  CREDIT_NOTE: 'CN-',
  DELIVERY_NOTE: 'DN-',
  RECEIPT: 'RCP-',
  PURCHASE_QUOTATION: 'PQ-',
  PURCHASE_ORDER: 'PO-',
  GRN: 'GRN-',
  SUPPLIER_INVOICE: 'PINV-',
  SUPPLIER_CREDIT_NOTE: 'PCN-',
  SUPPLIER_PAYMENT: 'PAY-',
  JOURNAL: 'JNL-',
  STOCK_ADJUSTMENT: 'ADJ-',
  STOCK_TRANSFER: 'TRF-',
  STOCK_TAKE: 'STK-',
  STOCK_WRITE_OFF: 'WOF-',
  POS_SALE: 'POS-',
  POS_SHIFT: 'SHF-',
  EXPENSE: 'EXP-',
  PAYROLL_RUN: 'PRL-',
  LOAN: 'LN-',
};

/**
 * Generates an atomic, sequential document number inside the active Prisma transaction.
 */
export async function nextDocumentNumber(
  tx: Prisma.TransactionClient,
  companyId: string,
  docType: string
): Promise<string> {
  const prefix = DEFAULT_PREFIXES[docType] ?? `${docType.slice(0, 3).toUpperCase()}-`;
  const existing = await tx.documentSequence.findUnique({
    where: { companyId_docType: { companyId, docType } },
  });

  if (!existing) {
    await tx.documentSequence.create({
      data: {
        companyId,
        docType,
        prefix,
        nextNumber: 2,
        padding: 5,
      },
    });
    return `${prefix}${String(1).padStart(5, '0')}`;
  }

  const num = existing.nextNumber;
  await tx.documentSequence.update({
    where: { id: existing.id },
    data: { nextNumber: { increment: 1 } },
  });

  return `${existing.prefix}${String(num).padStart(existing.padding, '0')}`;
}
