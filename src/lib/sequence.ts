import { Prisma } from '@prisma/client';
import { prisma } from './prisma';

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

export function formatSequenceNumber(prefix: string, num: number, padding = 5): string {
  return `${prefix}${String(num).padStart(padding, '0')}`;
}

/**
 * Peeks the next formatted document numbers for a list of docTypes without incrementing.
 */
export async function peekNextDocumentNumbers(
  companyId: string,
  docTypes: string[],
  db?: Prisma.TransactionClient
): Promise<Record<string, string>> {
  const client = db ?? prisma;
  const rows = await client.documentSequence.findMany({
    where: { companyId, docType: { in: docTypes } },
  });
  const byType = new Map(rows.map((r) => [r.docType, r]));
  const result: Record<string, string> = {};
  for (const dt of docTypes) {
    const seq = byType.get(dt);
    const prefix = seq?.prefix ?? DEFAULT_PREFIXES[dt] ?? `${dt.slice(0, 3).toUpperCase()}-`;
    const nextNum = seq?.nextNumber ?? 1;
    const padding = seq?.padding ?? 5;
    result[dt] = formatSequenceNumber(prefix, nextNum, padding);
  }
  return result;
}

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
    return formatSequenceNumber(prefix, 1, 5);
  }

  const num = existing.nextNumber;
  await tx.documentSequence.update({
    where: { id: existing.id },
    data: { nextNumber: { increment: 1 } },
  });

  return formatSequenceNumber(existing.prefix, num, existing.padding);
}
