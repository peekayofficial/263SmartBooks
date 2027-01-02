import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { recordAudit } from '@/lib/audit';

export interface CompanyTermItem {
  id?: string;
  sortOrder: number;
  title: string;
  body: string;
  isSystemDefault?: boolean;
}

/**
 * Authoritative server-side default Terms & Conditions automatically inherited by
 * every newly registered company and restored via "Restore System Defaults".
 */
export const SYSTEM_DEFAULT_COMPANY_TERMS: ReadonlyArray<{
  sortOrder: number;
  title: string;
  body: string;
}> = [
  {
    sortOrder: 1,
    title: 'Payment Terms',
    body: 'Payment shall be made in accordance with the agreed payment terms. All outstanding balances remain payable until fully settled.',
  },
  {
    sortOrder: 2,
    title: 'Goods & Services',
    body: 'All goods and services supplied are subject to the agreed specifications and conditions. Any queries, discrepancies or disputes must be reported to the supplier within a reasonable period.',
  },
];

export function formatCompanyTermsSnapshot(
  terms: ReadonlyArray<{ sortOrder: number; title: string; body: string }>
): string {
  const ordered = [...terms].sort((a, b) => a.sortOrder - b.sortOrder);
  return ordered
    .map((t, idx) => `${idx + 1}. ${t.title.trim()}: ${t.body.trim()}`)
    .join('\n');
}

export async function seedDefaultTermsForCompany(
  tx: Prisma.TransactionClient,
  companyId: string,
  userId?: string | null
) {
  const existingCount = await tx.companyTerm.count({ where: { companyId } });
  if (existingCount > 0) {
    return tx.companyTerm.findMany({
      where: { companyId },
      orderBy: { sortOrder: 'asc' },
    });
  }

  await tx.companyTerm.createMany({
    data: SYSTEM_DEFAULT_COMPANY_TERMS.map((t) => ({
      companyId,
      sortOrder: t.sortOrder,
      title: t.title,
      body: t.body,
      isSystemDefault: true,
      updatedByUserId: userId ?? null,
    })),
  });

  return tx.companyTerm.findMany({
    where: { companyId },
    orderBy: { sortOrder: 'asc' },
  });
}

export async function getCompanyTerms(
  companyId: string,
  db?: Prisma.TransactionClient
) {
  const client = db ?? prisma;
  const existing = await client.companyTerm.findMany({
    where: { companyId },
    orderBy: { sortOrder: 'asc' },
  });
  if (existing.length > 0) {
    return existing;
  }

  if (db) {
    return seedDefaultTermsForCompany(db, companyId);
  }
  return prisma.$transaction((tx) => seedDefaultTermsForCompany(tx, companyId));
}

export async function getActiveTermsSnapshotText(
  companyId: string,
  db?: Prisma.TransactionClient
): Promise<string> {
  const terms = await getCompanyTerms(companyId, db);
  return formatCompanyTermsSnapshot(terms);
}

export async function saveCompanyTerms(params: {
  companyId: string;
  userId: string;
  userName: string;
  ipAddress?: string | null;
  items: Array<{ title: string; body: string }>;
}) {
  const cleanItems = params.items
    .map((t, idx) => ({
      sortOrder: idx + 1,
      title: t.title.trim(),
      body: t.body.trim(),
    }))
    .filter((t) => t.title.length > 0 && t.body.length > 0);

  if (cleanItems.length === 0) {
    throw new Error('At least one Terms & Conditions entry is required.');
  }

  return prisma.$transaction(async (tx) => {
    const previous = await tx.companyTerm.findMany({
      where: { companyId: params.companyId },
      orderBy: { sortOrder: 'asc' },
    });

    await tx.companyTerm.deleteMany({ where: { companyId: params.companyId } });
    await tx.companyTerm.createMany({
      data: cleanItems.map((item) => ({
        companyId: params.companyId,
        sortOrder: item.sortOrder,
        title: item.title,
        body: item.body,
        isSystemDefault: false,
        updatedByUserId: params.userId,
      })),
    });

    const updated = await tx.companyTerm.findMany({
      where: { companyId: params.companyId },
      orderBy: { sortOrder: 'asc' },
    });

    const company = await tx.company.findUnique({
      where: { id: params.companyId },
      select: { invoiceTemplateJson: true },
    });
    const tpl =
      company?.invoiceTemplateJson && typeof company.invoiceTemplateJson === 'object'
        ? ({ ...(company.invoiceTemplateJson as Record<string, unknown>) } as Record<string, unknown>)
        : {};
    tpl.footerNote = formatCompanyTermsSnapshot(updated);
    await tx.company.update({
      where: { id: params.companyId },
      data: { invoiceTemplateJson: tpl as Prisma.InputJsonValue },
    });

    await recordAudit(
      {
        companyId: params.companyId,
        userId: params.userId,
        userName: params.userName,
        ipAddress: params.ipAddress ?? undefined,
        module: 'SYSTEM_SETTINGS',
        action: 'UPDATE_TERMS_CONDITIONS',
        entityType: 'CompanyTerm',
        entityId: params.companyId,
        oldValues: {
          terms: previous.map((p) => ({
            sortOrder: p.sortOrder,
            title: p.title,
            body: p.body,
          })),
        },
        newValues: {
          terms: updated.map((u) => ({
            sortOrder: u.sortOrder,
            title: u.title,
            body: u.body,
          })),
        },
      },
      tx
    );

    return updated;
  });
}

export async function restoreDefaultCompanyTerms(params: {
  companyId: string;
  userId: string;
  userName: string;
  ipAddress?: string | null;
}) {
  return prisma.$transaction(async (tx) => {
    const previous = await tx.companyTerm.findMany({
      where: { companyId: params.companyId },
      orderBy: { sortOrder: 'asc' },
    });

    await tx.companyTerm.deleteMany({ where: { companyId: params.companyId } });
    const restored = await seedDefaultTermsForCompany(tx, params.companyId, params.userId);

    const company = await tx.company.findUnique({
      where: { id: params.companyId },
      select: { invoiceTemplateJson: true },
    });
    const tpl =
      company?.invoiceTemplateJson && typeof company.invoiceTemplateJson === 'object'
        ? ({ ...(company.invoiceTemplateJson as Record<string, unknown>) } as Record<string, unknown>)
        : {};
    tpl.footerNote = formatCompanyTermsSnapshot(restored);
    await tx.company.update({
      where: { id: params.companyId },
      data: { invoiceTemplateJson: tpl as Prisma.InputJsonValue },
    });

    await recordAudit(
      {
        companyId: params.companyId,
        userId: params.userId,
        userName: params.userName,
        ipAddress: params.ipAddress ?? undefined,
        module: 'SYSTEM_SETTINGS',
        action: 'RESTORE_DEFAULT_TERMS',
        entityType: 'CompanyTerm',
        entityId: params.companyId,
        oldValues: {
          terms: previous.map((p) => ({
            sortOrder: p.sortOrder,
            title: p.title,
            body: p.body,
          })),
        },
        newValues: {
          terms: restored.map((r) => ({
            sortOrder: r.sortOrder,
            title: r.title,
            body: r.body,
          })),
        },
      },
      tx
    );

    return restored;
  });
}

export const TermsService = {
  SYSTEM_DEFAULT_COMPANY_TERMS,
  formatCompanyTermsSnapshot,
  seedDefaultTermsForCompany,
  getCompanyTerms,
  getActiveTermsSnapshotText,
  saveCompanyTerms,
  restoreDefaultCompanyTerms,
};
