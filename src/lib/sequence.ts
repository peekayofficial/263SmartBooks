import { Prisma } from '@prisma/client';
import { prisma } from './prisma';

const DEFAULT_PREFIXES: Record<string, string> = {
  QUOTATION: 'QT-',
  PROFORMA: 'PF-',
  SALES_ORDER: 'SO-',
  TAX_INVOICE: 'INV-',
  CREDIT_NOTE: 'CN-',
  SALES_RETURN: 'SR-',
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
  'SR-',
  'SBQ',
  'SBI',
  'SBC',
  'SBR',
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
  if (docType === 'SALES_RETURN') return `${two}R`;
  return DEFAULT_PREFIXES[docType] ?? `${docType.slice(0, 3).toUpperCase()}-`;
}

export function formatSequenceNumber(prefix: string, num: number, padding = 5): string {
  return `${prefix}${String(num).padStart(padding, '0')}`;
}

export function parseSequenceNumber(docNumber: string): { prefix: string; numericValue: number; padding: number } | null {
  const m = /^([A-Za-z-]+?)(\d+)$/.exec(docNumber.trim());
  if (!m) return null;
  const num = Number(m[2]);
  if (!Number.isInteger(num) || num <= 0) return null;
  return { prefix: m[1], numericValue: num, padding: m[2].length };
}

async function lockOrInitSequenceRow(
  tx: Prisma.TransactionClient,
  companyId: string,
  docType: string
): Promise<{ id: string; prefix: string; nextNumber: number; padding: number }> {
  const company = await tx.company.findUnique({
    where: { id: companyId },
    select: { tradingName: true, name: true },
  });
  const compTitle = company?.tradingName || company?.name;
  const companySpecificPrefix = defaultPrefixForCompanyDoc(compTitle, docType);

  // Atomically seed row if absent (concurrency-safe under READ COMMITTED)
  const seedId = `seq_${companyId.slice(-8)}_${docType.toLowerCase()}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  await tx.$executeRaw`
    INSERT INTO "DocumentSequence" ("id", "companyId", "docType", "prefix", "nextNumber", "padding", "updatedAt")
    VALUES (${seedId}, ${companyId}, ${docType}, ${companySpecificPrefix}, 1, 5, NOW())
    ON CONFLICT ("companyId", "docType") DO NOTHING
  `;

  // Acquire exclusive row-level lock until the enclosing PostgreSQL transaction commits
  const lockedRows = await tx.$queryRaw<
    { id: string; prefix: string; nextNumber: number; padding: number }[]
  >`
    SELECT "id", "prefix", "nextNumber", "padding"
    FROM "DocumentSequence"
    WHERE "companyId" = ${companyId} AND "docType" = ${docType}
    FOR UPDATE
  `;

  const row = lockedRows[0];
  if (!row) {
    throw new Error(`Failed to lock DocumentSequence for ${companyId}/${docType}`);
  }

  let effectivePrefix = row.prefix;
  if (row.nextNumber === 1 && GENERIC_LEGACY_PREFIXES.has(row.prefix)) {
    effectivePrefix = companySpecificPrefix;
  }

  return {
    id: row.id,
    prefix: effectivePrefix,
    nextNumber: row.nextNumber,
    padding: row.padding || 5,
  };
}

/**
 * Peeks the next formatted document numbers for a list of docTypes without incrementing.
 * Shared across 263 POS & 263 Accounts using the company's unique 2-letter prefix (e.g. PCQ00001 / PCI00001 / PCC00001 / PCR00001).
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
 * Generates an atomic, sequential document number inside the active Prisma transaction
 * using PostgreSQL row-level locking (SELECT ... FOR UPDATE).
 * Supports validating & consuming pre-reserved offline document numbers so concurrent
 * terminals never collide, invent unreserved numbers, or reuse issued numbers.
 */
export async function nextDocumentNumber(
  tx: Prisma.TransactionClient,
  companyId: string,
  docType: string,
  options?: {
    reservedDocNumber?: string | null;
    deviceId?: string | null;
  }
): Promise<string> {
  const locked = await lockOrInitSequenceRow(tx, companyId, docType);

  if (options?.reservedDocNumber) {
    const requested = options.reservedDocNumber.trim();
    const parsed = parseSequenceNumber(requested);
    if (!parsed) {
      throw new Error(`Invalid reserved document number format: ${requested}`);
    }

    // Lock matching reservation row to verify offline block authority and range
    const matchingReservations = await tx.$queryRaw<
      {
        id: string;
        prefix: string;
        padding: number;
        startNumber: number;
        endNumber: number;
        nextNumber: number;
        deviceId: string;
      }[]
    >`
      SELECT "id", "prefix", "padding", "startNumber", "endNumber", "nextNumber", "deviceId"
      FROM "DocumentNumberReservation"
      WHERE "companyId" = ${companyId}
        AND "docType" = ${docType}
        AND "prefix" = ${parsed.prefix}
        AND "startNumber" <= ${parsed.numericValue}
        AND "endNumber" >= ${parsed.numericValue}
      FOR UPDATE
    `;

    const resRow = matchingReservations.find(
      (r) => !options.deviceId || r.deviceId === options.deviceId
    );
    if (!resRow) {
      throw new Error(
        `Document number ${requested} is outside any reserved offline number block for ${docType}. Sync required to resolve sequence conflict.`
      );
    }

    // Prevent reusing an already-persisted number
    const [existingDoc, existingPos] = await Promise.all([
      tx.salesDocument.findFirst({
        where: { companyId, docNumber: requested },
        select: { id: true },
      }),
      tx.posSale.findFirst({
        where: { companyId, receiptNumber: requested },
        select: { id: true },
      }),
    ]);
    if (existingDoc || existingPos) {
      throw new Error(`Reserved document number ${requested} has already been issued.`);
    }

    const updatedCursor = Math.max(resRow.nextNumber, parsed.numericValue + 1);
    await tx.documentNumberReservation.update({
      where: { id: resRow.id },
      data: {
        nextNumber: updatedCursor,
        status: updatedCursor > resRow.endNumber ? 'EXHAUSTED' : 'ACTIVE',
      },
    });

    if (locked.nextNumber <= parsed.numericValue) {
      await tx.documentSequence.update({
        where: { id: locked.id },
        data: {
          prefix: locked.prefix,
          nextNumber: parsed.numericValue + 1,
        },
      });
    }

    return formatSequenceNumber(resRow.prefix, parsed.numericValue, resRow.padding || locked.padding);
  }

  const num = locked.nextNumber;
  await tx.documentSequence.update({
    where: { id: locked.id },
    data: {
      prefix: locked.prefix,
      nextNumber: num + 1,
    },
  });

  return formatSequenceNumber(locked.prefix, num, locked.padding);
}

/**
 * Reserves a disjoint sequential block of document numbers (e.g. PCQ00020..PCQ00044)
 * exclusively for one registered device under SELECT ... FOR UPDATE, preventing collisions.
 */
export async function reserveDocumentNumberBlock(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    deviceId: string;
    docType: string;
    blockSize?: number;
  }
) {
  const blockSize = Math.max(1, Math.min(200, Math.floor(params.blockSize ?? 25)));
  const locked = await lockOrInitSequenceRow(tx, params.companyId, params.docType);
  const startNumber = locked.nextNumber;
  const endNumber = startNumber + blockSize - 1;

  await tx.documentSequence.update({
    where: { id: locked.id },
    data: {
      prefix: locked.prefix,
      nextNumber: endNumber + 1,
    },
  });

  return tx.documentNumberReservation.create({
    data: {
      companyId: params.companyId,
      deviceId: params.deviceId,
      docType: params.docType,
      prefix: locked.prefix,
      padding: locked.padding,
      startNumber,
      endNumber,
      nextNumber: startNumber,
      status: 'ACTIVE',
    },
  });
}

/**
 * Ensures a registered device has active offline number capacity for each requested docType.
 */
export async function ensureDeviceReservedBlocks(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    deviceId: string;
    docTypes: string[];
    minRemaining?: number;
    blockSize?: number;
  }
) {
  const minRemaining = Math.max(1, params.minRemaining ?? 5);
  const blockSize = Math.max(minRemaining, params.blockSize ?? 25);

  const active = await tx.documentNumberReservation.findMany({
    where: {
      companyId: params.companyId,
      deviceId: params.deviceId,
      docType: { in: params.docTypes },
      status: 'ACTIVE',
    },
    orderBy: [{ startNumber: 'asc' }],
  });

  const byType = new Map<string, typeof active>();
  for (const r of active) {
    const arr = byType.get(r.docType) ?? [];
    arr.push(r);
    byType.set(r.docType, arr);
  }

  const out: typeof active = [];
  for (const docType of params.docTypes) {
    const list = byType.get(docType) ?? [];
    const remaining = list.reduce(
      (sum, r) => sum + Math.max(0, r.endNumber - r.nextNumber + 1),
      0
    );
    out.push(...list);
    if (remaining < minRemaining) {
      const created = await reserveDocumentNumberBlock(tx, {
        companyId: params.companyId,
        deviceId: params.deviceId,
        docType,
        blockSize,
      });
      out.push(created);
    }
  }
  return out;
}
