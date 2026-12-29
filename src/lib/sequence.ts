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

const GENERIC_LEGACY_PREFIXES = new Set([
  'QT-',
  'QTN',
  'QTN-',
  'INV-',
  'INV',
  'CN-',
  'CN',
  'SBQ',
  'SBI',
  'SBC',
]);

/**
 * Derives a clean 2-letter company code from the company trading name / legal name.
 * Example: "Print Circuit" -> "PC", "Harare Hardware" -> "HH", "Acme" -> "AC".
 */
export function deriveCompanyCodePrefix(companyName?: string | null): string {
  const cleanWords = (companyName || '')
    .trim()
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w.length > 0 && /[A-Za-z]/.test(w));

  if (cleanWords.length >= 2) {
    const first = cleanWords[0].replace(/[^A-Za-z]/g, '')[0] || 'S';
    const second = cleanWords[1].replace(/[^A-Za-z]/g, '')[0] || 'B';
    return `${first}${second}`.toUpperCase();
  }
  const letters = (companyName || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  if (letters.length >= 2) return letters.slice(0, 2);
  if (letters.length === 1) return `${letters}B`;
  return 'SB';
}

export function defaultPrefixForCompanyDoc(
  companyName: string | null | undefined,
  docType: string
): string {
  const two = deriveCompanyCodePrefix(companyName);
  if (docType === 'QUOTATION') return `${two}Q`;
  if (docType === 'TAX_INVOICE') return `${two}I`;
  if (docType === 'CREDIT_NOTE') return `${two}C`;
  return DEFAULT_PREFIXES[docType] ?? `${docType.slice(0, 3).toUpperCase()}-`;
}

export function formatSequenceNumber(prefix: string, num: number, padding = 5): string {
  return `${prefix}${String(num).padStart(padding, '0')}`;
}

/**
 * Peeks the next formatted document numbers for a list of docTypes without incrementing.
 * Shared across 263 POS & 263 Accounts using the company's unique 2-letter prefix (e.g. PCQ00001 / PCI00001 / PCC00001).
 */
export async function peekNextDocumentNumbers(
  companyId: string,
  docTypes: string[],
  db?: Prisma.TransactionClient
): Promise<Record<string, string>> {
  const client = db ?? prisma;
  const [company, rows] = await Promise.all([
    client.company.findUnique({
      where: { id: companyId },
      select: { tradingName: true, name: true },
    }),
    client.documentSequence.findMany({
      where: { companyId, docType: { in: docTypes } },
    }),
  ]);
  const compTitle = company?.tradingName || company?.name;
  const byType = new Map(rows.map((r) => [r.docType, r]));
  const result: Record<string, string> = {};
  for (const dt of docTypes) {
    const seq = byType.get(dt);
    const companySpecificPrefix = defaultPrefixForCompanyDoc(compTitle, dt);
    const rawPrefix = seq?.prefix;
    const prefix =
      !rawPrefix || (seq?.nextNumber === 1 && GENERIC_LEGACY_PREFIXES.has(rawPrefix))
        ? companySpecificPrefix
        : rawPrefix;
    const nextNum = seq?.nextNumber ?? 1;
    const padding = seq?.padding ?? 5;
    result[dt] = formatSequenceNumber(prefix, nextNum, padding);
  }
  return result;
}

/**
 * Generates an atomic, sequential document number inside the active Prisma transaction.
 * Used by both 263 POS and 263 Accounts so sequences never collide or drift out of sync.
 */
export async function nextDocumentNumber(
  tx: Prisma.TransactionClient,
  companyId: string,
  docType: string
): Promise<string> {
  const [company, existing] = await Promise.all([
    tx.company.findUnique({
      where: { id: companyId },
      select: { tradingName: true, name: true },
    }),
    tx.documentSequence.findUnique({
      where: { companyId_docType: { companyId, docType } },
    }),
  ]);
  const compTitle = company?.tradingName || company?.name;
  const companySpecificPrefix = defaultPrefixForCompanyDoc(compTitle, docType);

  if (!existing) {
    await tx.documentSequence.create({
      data: {
        companyId,
        docType,
        prefix: companySpecificPrefix,
        nextNumber: 2,
        padding: 5,
      },
    });
    return formatSequenceNumber(companySpecificPrefix, 1, 5);
  }

  let effectivePrefix = existing.prefix;
  if (existing.nextNumber === 1 && GENERIC_LEGACY_PREFIXES.has(existing.prefix)) {
    effectivePrefix = companySpecificPrefix;
  }

  const num = existing.nextNumber;
  await tx.documentSequence.update({
    where: { id: existing.id },
    data: {
      prefix: effectivePrefix,
      nextNumber: { increment: 1 },
    },
  });

  return formatSequenceNumber(effectivePrefix, num, existing.padding);
}
