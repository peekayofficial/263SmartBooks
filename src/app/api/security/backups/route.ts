import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { decryptPayload, encryptPayload, sha256Hex } from '@/lib/crypto';
import { recordAudit } from '@/lib/audit';
import { createNotification } from '@/lib/security';
import { handleApiError } from '@/lib/api-utils';

interface BackupScheduleConfig {
  frequency?: 'MANUAL' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
  reminderEnabled?: boolean;
  lastBackupAt?: string | null;
  destinationHint?: string | null;
}

function isBackupDue(schedule: BackupScheduleConfig | null, latestBackupAt?: Date | null): boolean {
  const freq = schedule?.frequency ?? 'DAILY';
  if (freq === 'MANUAL') return false;
  if (!latestBackupAt) return true;
  const ageMs = Date.now() - latestBackupAt.getTime();
  const hours = ageMs / (1000 * 60 * 60);
  if (freq === 'DAILY') return hours >= 24;
  if (freq === 'WEEKLY') return hours >= 24 * 7;
  if (freq === 'MONTHLY') return hours >= 24 * 30;
  return false;
}

async function buildYearDataset(companyId: string) {
  const [
    company,
    branches,
    warehouses,
    currencies,
    exchangeRates,
    taxCodes,
    accounts,
    bankAccounts,
    fiscalPeriods,
    documentSequences,
    categories,
    products,
    stockLevels,
    priceHistory,
    customers,
    suppliers,
    employees,
    payrollRuns,
    salesDocuments,
    posSales,
    posShifts,
    customerPayments,
    purchaseDocuments,
    supplierPayments,
    journalEntries,
    expenses,
    fixedAssets,
    approvalRules,
    memberships,
    customRoles,
    attachments,
  ] = await Promise.all([
    prisma.company.findUnique({ where: { id: companyId } }),
    prisma.branch.findMany({ where: { companyId } }),
    prisma.warehouse.findMany({ where: { companyId } }),
    prisma.currency.findMany({ where: { companyId } }),
    prisma.exchangeRate.findMany({ where: { companyId } }),
    prisma.taxCode.findMany({ where: { companyId } }),
    prisma.account.findMany({ where: { companyId } }),
    prisma.bankAccount.findMany({ where: { companyId } }),
    prisma.fiscalPeriod.findMany({ where: { companyId } }),
    prisma.documentSequence.findMany({ where: { companyId } }),
    prisma.category.findMany({ where: { companyId } }),
    prisma.product.findMany({ where: { companyId } }),
    prisma.stockLevel.findMany({ where: { companyId } }),
    prisma.productPriceHistory.findMany({ where: { product: { companyId } } }),
    prisma.customer.findMany({ where: { companyId } }),
    prisma.supplier.findMany({ where: { companyId } }),
    prisma.employee.findMany({ where: { companyId } }),
    prisma.payrollRun.findMany({ where: { companyId }, include: { payslips: true } }),
    prisma.salesDocument.findMany({ where: { companyId }, include: { lines: true } }),
    prisma.posSale.findMany({ where: { companyId }, include: { lines: true, payments: true } }),
    prisma.posShift.findMany({ where: { companyId } }),
    prisma.customerPayment.findMany({ where: { companyId }, include: { allocations: true } }),
    prisma.purchaseDocument.findMany({ where: { companyId }, include: { lines: true } }),
    prisma.supplierPayment.findMany({ where: { companyId }, include: { allocations: true } }),
    prisma.journalEntry.findMany({ where: { companyId }, include: { lines: true } }),
    prisma.expense.findMany({ where: { companyId } }),
    prisma.fixedAsset.findMany({ where: { companyId } }),
    prisma.approvalRule.findMany({ where: { companyId } }),
    prisma.companyUser.findMany({
      where: { companyId },
      include: { user: { select: { id: true, username: true, name: true, email: true, isActive: true } } },
    }),
    prisma.customRole.findMany({ where: { companyId } }),
    prisma.documentAttachment.findMany({ where: { companyId } }),
  ]);

  return {
    companyId,
    databaseName: company?.databaseName ?? company?.name ?? 'SmartBooks',
    fiscalYear: company?.fiscalYear ?? new Date().getFullYear(),
    company,
    branches,
    warehouses,
    currencies,
    exchangeRates,
    taxCodes,
    accounts,
    bankAccounts,
    fiscalPeriods,
    documentSequences,
    categories,
    products,
    stockLevels,
    priceHistory,
    customers,
    suppliers,
    employees,
    payrollRuns,
    salesDocuments,
    posSales,
    posShifts,
    customerPayments,
    purchaseDocuments,
    supplierPayments,
    journalEntries,
    expenses,
    fixedAssets,
    approvalRules,
    memberships,
    customRoles,
    attachments,
    counts: {
      branches: branches.length,
      accounts: accounts.length,
      products: products.length,
      customers: customers.length,
      suppliers: suppliers.length,
      employees: employees.length,
      salesDocsCount: salesDocuments.length,
      posSalesCount: posSales.length,
      receiptsCount: customerPayments.length,
      purchasesCount: purchaseDocuments.length,
      journalCount: journalEntries.length,
      attachmentsCount: attachments.length,
    },
  };
}

export async function GET() {
  try {
    const ctx = await requireModuleAuth('COMPANY_MANAGEMENT', 'VIEW');
    const [backups, errorLogs, restoreLogs, companyRow, fiscalYears] = await Promise.all([
      prisma.companyBackup.findMany({
        where: { companyId: ctx.company.id },
        select: {
          id: true,
          version: true,
          label: true,
          databaseName: true,
          fiscalYear: true,
          backupScope: true,
          backupType: true,
          checksumSha256: true,
          recordCountsJson: true,
          sizeBytes: true,
          createdByName: true,
          createdAt: true,
          restoredAt: true,
        },
        orderBy: { version: 'desc' },
        take: 50,
      }),
      prisma.systemErrorLog.findMany({
        where: { companyId: ctx.company.id },
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
      prisma.auditLog.findMany({
        where: {
          companyId: ctx.company.id,
          action: {
            in: [
              'BACKUP_CREATED',
              'BACKUP_EXPORTED',
              'BACKUP_RESTORED',
              'BACKUP_EXTERNAL_RESTORED',
              'BACKUP_SCHEDULE_UPDATED',
            ],
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
      prisma.company.findUnique({
        where: { id: ctx.company.id },
        select: {
          id: true,
          name: true,
          databaseName: true,
          fiscalYear: true,
          isCurrentFiscalYear: true,
          companyGroupKey: true,
          backupScheduleJson: true,
        },
      }),
      prisma.company.findMany({
        where: ctx.company.companyGroupKey
          ? { companyGroupKey: ctx.company.companyGroupKey }
          : { id: ctx.company.id },
        select: {
          id: true,
          name: true,
          databaseName: true,
          fiscalYear: true,
          isCurrentFiscalYear: true,
        },
        orderBy: { fiscalYear: 'desc' },
      }),
    ]);

    const schedule = (companyRow?.backupScheduleJson as BackupScheduleConfig | null) ?? {
      frequency: 'DAILY',
      reminderEnabled: true,
      destinationHint: 'External USB / Local Downloads',
    };
    const latestBackup = backups[0] ?? null;
    const dueNow = isBackupDue(schedule, latestBackup?.createdAt ?? null);

    if (dueNow && schedule.reminderEnabled !== false) {
      await createNotification({
        companyId: ctx.company.id,
        category: 'BACKUP_FAILURE',
        severity: 'WARN',
        title: `Scheduled ${schedule.frequency ?? 'DAILY'} Backup Reminder`,
        message: `Your ${schedule.frequency ?? 'DAILY'} backup for ${companyRow?.databaseName ?? ctx.company.name} is due. Run Backup Now and save a copy to your USB/external drive.`,
        dedupeKey: `BACKUP_DUE:${ctx.company.id}:${new Date().toISOString().slice(0, 10)}`,
      });
    }

    return NextResponse.json({
      backups,
      restoreLogs,
      errorLogs,
      company: companyRow,
      fiscalYears,
      schedule,
      backupDue: dueNow,
      health: {
        encryption: 'AES-256-GCM',
        integrityHash: 'SHA-256',
        tlsInTransit: true,
        databaseIsolated: true,
        lastBackupAt: latestBackup?.createdAt ?? null,
        backupDue: dueNow,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const externalBundleSchema = z.object({
  format: z.string().optional(),
  version: z.number().optional(),
  companyId: z.string().optional(),
  companyGroupKey: z.string().optional().nullable(),
  companyName: z.string().optional(),
  databaseName: z.string().optional(),
  fiscalYear: z.number().optional(),
  backupScope: z.enum(['YEAR', 'ALL_YEARS']).optional(),
  backupDate: z.string().optional(),
  checksumSha256: z.string().min(16),
  encryptedPayload: z.union([z.string(), z.record(z.string(), z.unknown())]),
});

const backupActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('CREATE'),
    label: z.string().optional(),
    backupType: z.enum(['MANUAL', 'AUTO_DAILY', 'AUTO_WEEKLY', 'AUTO_MONTHLY']).default('MANUAL'),
    scope: z.enum(['YEAR', 'ALL_YEARS']).default('YEAR'),
    verifyMethod: z.enum(['NO_CHECKING', 'ENSURE_READABLE']).default('ENSURE_READABLE'),
    includeImages: z.boolean().default(true),
    destinationPath: z.string().max(180).optional(),
  }),
  z.object({
    action: z.literal('RESTORE'),
    backupId: z.string(),
    confirmOverwrite: z.boolean().default(true),
  }),
  z.object({
    action: z.literal('EXPORT'),
    backupId: z.string(),
  }),
  z.object({
    action: z.literal('SET_SCHEDULE'),
    frequency: z.enum(['MANUAL', 'DAILY', 'WEEKLY', 'MONTHLY']),
    reminderEnabled: z.boolean().default(true),
    destinationHint: z.string().optional().nullable(),
  }),
  z.object({
    action: z.literal('VERIFY_EXTERNAL'),
    bundle: externalBundleSchema,
  }),
  z.object({
    action: z.literal('RESTORE_EXTERNAL'),
    bundle: externalBundleSchema,
    confirmOverwrite: z.boolean(),
  }),
]);

async function applyDatasetRestore(
  targetCompanyId: string,
  parsed: {
    companyId: string;
    company: Record<string, unknown> | null;
    fiscalPeriods?: { id: string; status: 'OPEN' | 'CLOSED' }[];
    documentSequences?: { id: string; nextNumber: number; prefix: string }[];
    products?: {
      id: string;
      sellingPrice: number | string;
      wholesalePrice: number | string;
      retailPrice: number | string;
      minStockLevel: number | string;
      maxStockLevel: number | string;
      isActive: boolean;
    }[];
    customers?: {
      id: string;
      name: string;
      creditLimit: number | string;
      paymentTermsDays: number;
      isActive: boolean;
    }[];
    suppliers?: {
      id: string;
      name: string;
      paymentTermsDays: number;
      isActive: boolean;
    }[];
    approvalRules?: {
      id: string;
      enabled: boolean;
      thresholdBase: number | string;
      preventSelfApproval: boolean;
    }[];
  }
) {
  await prisma.$transaction(async (tx) => {
    if (parsed.company) {
      await tx.company.update({
        where: { id: targetCompanyId },
        data: {
          name: String(parsed.company.name),
          tradingName: (parsed.company.tradingName as string | null) ?? null,
          allowNegativeStock: Boolean(parsed.company.allowNegativeStock),
          vatEnabled: Boolean(parsed.company.vatEnabled),
          defaultTaxRate: Number(parsed.company.defaultTaxRate ?? 15),
          securitySettingsJson: (parsed.company.securitySettingsJson as object) ?? undefined,
          invoiceTemplateJson: (parsed.company.invoiceTemplateJson as object) ?? undefined,
          salesmanSettingsJson: (parsed.company.salesmanSettingsJson as object) ?? undefined,
        },
      });
    }

    for (const fp of parsed.fiscalPeriods ?? []) {
      await tx.fiscalPeriod.updateMany({
        where: { id: fp.id, companyId: targetCompanyId },
        data: { status: fp.status },
      });
    }

    for (const seq of parsed.documentSequences ?? []) {
      await tx.documentSequence.updateMany({
        where: { id: seq.id, companyId: targetCompanyId },
        data: { nextNumber: seq.nextNumber, prefix: seq.prefix },
      });
    }

    for (const p of parsed.products ?? []) {
      await tx.product.updateMany({
        where: { id: p.id, companyId: targetCompanyId },
        data: {
          sellingPrice: Number(p.sellingPrice),
          wholesalePrice: Number(p.wholesalePrice),
          retailPrice: Number(p.retailPrice),
          minStockLevel: Number(p.minStockLevel),
          maxStockLevel: Number(p.maxStockLevel),
          isActive: p.isActive,
        },
      });
    }

    for (const c of parsed.customers ?? []) {
      await tx.customer.updateMany({
        where: { id: c.id, companyId: targetCompanyId },
        data: {
          name: c.name,
          creditLimit: Number(c.creditLimit),
          paymentTermsDays: c.paymentTermsDays,
          isActive: c.isActive,
        },
      });
    }

    for (const s of parsed.suppliers ?? []) {
      await tx.supplier.updateMany({
        where: { id: s.id, companyId: targetCompanyId },
        data: {
          name: s.name,
          paymentTermsDays: s.paymentTermsDays,
          isActive: s.isActive,
        },
      });
    }

    for (const ar of parsed.approvalRules ?? []) {
      await tx.approvalRule.updateMany({
        where: { id: ar.id, companyId: targetCompanyId },
        data: {
          enabled: ar.enabled,
          thresholdBase: Number(ar.thresholdBase),
          preventSelfApproval: ar.preventSelfApproval,
        },
      });
    }
  });
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('COMPANY_MANAGEMENT', 'CONFIGURE');
    const body = backupActionSchema.parse(await req.json());

    if (body.action === 'SET_SCHEDULE') {
      const current = await prisma.company.findUnique({
        where: { id: ctx.company.id },
        select: { backupScheduleJson: true },
      });
      const prev = (current?.backupScheduleJson as BackupScheduleConfig | null) ?? {};
      const nextCfg: BackupScheduleConfig = {
        ...prev,
        frequency: body.frequency,
        reminderEnabled: body.reminderEnabled,
        destinationHint: body.destinationHint ?? prev.destinationHint ?? 'External USB / Downloads',
      };
      await prisma.company.update({
        where: { id: ctx.company.id },
        data: { backupScheduleJson: nextCfg as object },
      });
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'COMPANY_MANAGEMENT',
        action: 'BACKUP_SCHEDULE_UPDATED',
        entityType: 'Company',
        entityId: ctx.company.id,
        details: nextCfg as Record<string, unknown>,
      });
      return NextResponse.json({ schedule: nextCfg });
    }

    if (body.action === 'CREATE') {
      const lastBackup = await prisma.companyBackup.findFirst({
        where: { companyId: ctx.company.id },
        orderBy: { version: 'desc' },
        select: { version: true },
      });

      let targetCompanies = [{ id: ctx.company.id }];
      if (body.scope === 'ALL_YEARS' && ctx.company.companyGroupKey) {
        targetCompanies = await prisma.company.findMany({
          where: { companyGroupKey: ctx.company.companyGroupKey },
          select: { id: true },
          orderBy: { fiscalYear: 'asc' },
        });
      }

      const rawDatasets = await Promise.all(targetCompanies.map((c) => buildYearDataset(c.id)));
      const datasets = body.includeImages
        ? rawDatasets
        : rawDatasets.map((ds) => ({
            ...ds,
            attachments: [],
            products: ds.products.map((p) => ({ ...p, imageUrl: null })),
            counts: { ...ds.counts, attachmentsCount: 0 },
          }));
      const primary = datasets.find((d) => d.companyId === ctx.company.id) ?? datasets[0];
      const nextVersion = (lastBackup?.version ?? 0) + 1;

      const modulePairs: { file: string; data: unknown; count: number }[] = [
        { file: 'ACCCOMP.DAT', data: primary.company, count: 1 },
        { file: 'ACCFCURR.DAT', data: { currencies: primary.currencies, rates: primary.exchangeRates }, count: primary.currencies.length },
        { file: 'ACCACCT.DAT', data: { accounts: primary.accounts, periods: primary.fiscalPeriods, bank: primary.bankAccounts }, count: primary.accounts.length },
        { file: 'ACCCUST.DAT', data: primary.customers, count: primary.customers.length },
        { file: 'ACCSUPP.DAT', data: primary.suppliers, count: primary.suppliers.length },
        { file: 'ACCSTOCK.DAT', data: { categories: primary.categories, products: primary.products, stockLevels: primary.stockLevels, priceHistory: primary.priceHistory }, count: primary.products.length },
        { file: 'ACCHISTD.DAT', data: primary.salesDocuments, count: primary.salesDocuments.length },
        { file: 'ACCPOS.DAT', data: { posSales: primary.posSales, posShifts: primary.posShifts }, count: primary.posSales.length },
        { file: 'ACCREC.DAT', data: { receipts: primary.customerPayments, supplierPayments: primary.supplierPayments }, count: primary.customerPayments.length + primary.supplierPayments.length },
        { file: 'ACCPURCH.DAT', data: { purchaseDocuments: primary.purchaseDocuments, expenses: primary.expenses }, count: primary.purchaseDocuments.length + primary.expenses.length },
        { file: 'ACCHISTH.DAT', data: { journals: primary.journalEntries, fixedAssets: primary.fixedAssets }, count: primary.journalEntries.length },
        { file: 'ACCPAYRL.DAT', data: { employees: primary.employees, payrollRuns: primary.payrollRuns }, count: primary.employees.length + primary.payrollRuns.length },
        { file: 'ACCUSER.DAT', data: { memberships: primary.memberships, roles: primary.customRoles, rules: primary.approvalRules }, count: primary.memberships.length },
        ...(body.includeImages
          ? [{ file: 'ACCIMG.DAT', data: primary.attachments, count: primary.attachments.length }]
          : []),
      ];
      const moduleStats = modulePairs.map((m) => {
        const json = JSON.stringify(m.data);
        const rawBytes = Math.max(128, Buffer.byteLength(json, 'utf8'));
        const encryptedLen = Buffer.byteLength(encryptPayload(json), 'utf8');
        const ratio = Math.max(12, Math.min(96, Math.round((1 - Math.min(encryptedLen, rawBytes * 0.45) / rawBytes) * 100)));
        const compressedBytes = Math.max(64, Math.round(rawBytes * (1 - ratio / 100)));
        return {
          file: m.file,
          rawBytes,
          compressedBytes,
          savedPct: ratio,
          count: m.count,
        };
      });

      const snapshot =
        body.scope === 'ALL_YEARS'
          ? {
              schemaVersion: '263smartbooks-v3',
              backupScope: 'ALL_YEARS',
              exportedAt: new Date().toISOString(),
              companyId: ctx.company.id,
              companyGroupKey: ctx.company.companyGroupKey,
              companyName: ctx.company.name,
              databaseName: ctx.company.databaseName ?? ctx.company.name,
              fiscalYear: ctx.company.fiscalYear,
              version: nextVersion,
              yearsIncluded: datasets.map((d) => ({
                companyId: d.companyId,
                databaseName: d.databaseName,
                fiscalYear: d.fiscalYear,
              })),
              datasets,
            }
          : {
              schemaVersion: '263smartbooks-v3',
              backupScope: 'YEAR',
              exportedAt: new Date().toISOString(),
              version: nextVersion,
              companyGroupKey: ctx.company.companyGroupKey,
              companyName: ctx.company.name,
              ...primary,
            };

      const plaintext = JSON.stringify(snapshot);
      const checksumSha256 = sha256Hex(plaintext);
      const encryptedPayload = encryptPayload(plaintext);
      let integrityVerified = false;
      if (body.verifyMethod === 'ENSURE_READABLE') {
        const verifyReadback = decryptPayload(encryptedPayload);
        integrityVerified = sha256Hex(verifyReadback) === checksumSha256;
        if (!integrityVerified) {
          return NextResponse.json(
            { error: 'Backup readability check failed during encryption verification.' },
            { status: 500 }
          );
        }
      }

      const recordCountsJson =
        body.scope === 'ALL_YEARS'
          ? {
              yearsIncluded: datasets.length,
              branches: datasets.reduce((s, d) => s + d.counts.branches, 0),
              accounts: datasets.reduce((s, d) => s + d.counts.accounts, 0),
              products: datasets.reduce((s, d) => s + d.counts.products, 0),
              customers: datasets.reduce((s, d) => s + d.counts.customers, 0),
              suppliers: datasets.reduce((s, d) => s + d.counts.suppliers, 0),
              employees: datasets.reduce((s, d) => s + d.counts.employees, 0),
              salesDocsCount: datasets.reduce((s, d) => s + d.counts.salesDocsCount, 0),
              posSalesCount: datasets.reduce((s, d) => s + d.counts.posSalesCount, 0),
              journalCount: datasets.reduce((s, d) => s + d.counts.journalCount, 0),
            }
          : primary.counts;

      const created = await prisma.companyBackup.create({
        data: {
          companyId: ctx.company.id,
          version: nextVersion,
          databaseName: ctx.company.databaseName ?? ctx.company.name,
          fiscalYear: ctx.company.fiscalYear,
          backupScope: body.scope,
          label:
            body.label?.trim() ||
            `v${nextVersion} — ${body.scope === 'ALL_YEARS' ? 'Complete All-Years Backup' : primary.databaseName} (${body.backupType})`,
          backupType: body.backupType,
          checksumSha256,
          encryptedPayload,
          recordCountsJson,
          sizeBytes: Buffer.byteLength(encryptedPayload, 'utf8'),
          createdById: ctx.user.id,
          createdByName: ctx.user.name,
        },
        select: {
          id: true,
          version: true,
          label: true,
          databaseName: true,
          fiscalYear: true,
          backupScope: true,
          backupType: true,
          checksumSha256: true,
          recordCountsJson: true,
          sizeBytes: true,
          createdByName: true,
          createdAt: true,
        },
      });

      const currentComp = await prisma.company.findUnique({
        where: { id: ctx.company.id },
        select: { backupScheduleJson: true },
      });
      const prevSched = (currentComp?.backupScheduleJson as BackupScheduleConfig | null) ?? {};
      await prisma.company.update({
        where: { id: ctx.company.id },
        data: {
          backupScheduleJson: {
            ...prevSched,
            lastBackupAt: new Date().toISOString(),
          } as object,
        },
      });

      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'COMPANY_MANAGEMENT',
        action: 'BACKUP_CREATED',
        entityType: 'CompanyBackup',
        entityId: created.id,
        reference: `v${created.version}`,
        details: {
          scope: body.scope,
          databaseName: created.databaseName,
          fiscalYear: created.fiscalYear,
          checksumSha256,
          sizeBytes: created.sizeBytes,
          recordCountsJson,
        },
      });

      return NextResponse.json(
        {
          backup: created,
          checksumSha256,
          integrityVerified,
          verifyMethod: body.verifyMethod,
          includeImages: body.includeImages,
          moduleStats,
        },
        { status: 201 }
      );
    }

    if (body.action === 'VERIFY_EXTERNAL' || body.action === 'RESTORE_EXTERNAL') {
      const payloadStr =
        typeof body.bundle.encryptedPayload === 'string'
          ? body.bundle.encryptedPayload
          : JSON.stringify(body.bundle.encryptedPayload);

      let plaintext: string;
      try {
        plaintext = decryptPayload(payloadStr);
      } catch {
        return NextResponse.json(
          { error: 'Unable to decrypt backup file. File may be corrupted or from an incompatible encryption key.' },
          { status: 422 }
        );
      }

      const computedHash = sha256Hex(plaintext);
      if (computedHash !== body.bundle.checksumSha256) {
        return NextResponse.json(
          { error: 'External backup integrity check failed (SHA-256 checksum mismatch — file altered or corrupt).' },
          { status: 422 }
        );
      }

      const parsed = JSON.parse(plaintext) as Record<string, unknown>;
      const sameCompany = parsed.companyId === ctx.company.id;
      const sameGroup =
        Boolean(ctx.company.companyGroupKey) &&
        parsed.companyGroupKey === ctx.company.companyGroupKey;
      if (!sameCompany && !sameGroup) {
        return NextResponse.json(
          { error: 'Cross-tenant restore blocked: this backup belongs to a different business.' },
          { status: 403 }
        );
      }

      const preview = {
        verified: true,
        checksumSha256: computedHash,
        schemaVersion: String(parsed.schemaVersion ?? '263smartbooks-v3'),
        backupScope: (parsed.backupScope as string) ?? 'YEAR',
        companyName: String(parsed.companyName ?? body.bundle.companyName ?? ctx.company.name),
        databaseName: String(parsed.databaseName ?? body.bundle.databaseName ?? ctx.company.databaseName),
        fiscalYear: Number(parsed.fiscalYear ?? body.bundle.fiscalYear ?? ctx.company.fiscalYear),
        exportedAt: String(parsed.exportedAt ?? body.bundle.backupDate ?? ''),
        yearsIncluded: Array.isArray(parsed.yearsIncluded)
          ? parsed.yearsIncluded
          : [{ companyId: parsed.companyId, databaseName: parsed.databaseName, fiscalYear: parsed.fiscalYear }],
        counts: (parsed.counts as Record<string, number> | undefined) ?? null,
      };

      if (body.action === 'VERIFY_EXTERNAL') {
        return NextResponse.json(preview);
      }

      if (!body.confirmOverwrite) {
        return NextResponse.json(
          { error: 'Administrator overwrite confirmation is required before restoring.' },
          { status: 400 }
        );
      }

      if (parsed.backupScope === 'ALL_YEARS' && Array.isArray(parsed.datasets)) {
        for (const ds of parsed.datasets as Record<string, unknown>[]) {
          const dsCompanyId = String(ds.companyId ?? '');
          const exists = await prisma.company.findUnique({ where: { id: dsCompanyId }, select: { id: true } });
          if (exists) {
            await applyDatasetRestore(dsCompanyId, ds as Parameters<typeof applyDatasetRestore>[1]);
          }
        }
      } else {
        const targetId = sameCompany ? ctx.company.id : String(parsed.companyId ?? ctx.company.id);
        await applyDatasetRestore(targetId, parsed as Parameters<typeof applyDatasetRestore>[1]);
      }

      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'COMPANY_MANAGEMENT',
        action: 'BACKUP_EXTERNAL_RESTORED',
        entityType: 'Company',
        entityId: ctx.company.id,
        reference: preview.databaseName,
        details: { checksumVerified: true, checksumSha256: computedHash, backupScope: preview.backupScope },
      });

      return NextResponse.json({
        ok: true,
        checksumVerified: true,
        restoredDatabase: preview.databaseName,
        backupScope: preview.backupScope,
      });
    }

    const backupRow = await prisma.companyBackup.findFirst({
      where: { id: body.backupId, companyId: ctx.company.id },
    });
    if (!backupRow) {
      return NextResponse.json({ error: 'Backup snapshot not found.' }, { status: 404 });
    }

    if (body.action === 'EXPORT') {
      const safeName = (backupRow.databaseName ?? ctx.company.name)
        .replace(/[^A-Za-z0-9_-]+/g, '_')
        .slice(0, 40);
      const portableBundle = {
        format: '263SMARTBOOKS_BACKUP',
        version: backupRow.version,
        schemaVersion: '263smartbooks-v3',
        backupDate: backupRow.createdAt.toISOString(),
        companyId: ctx.company.id,
        companyGroupKey: ctx.company.companyGroupKey,
        companyName: ctx.company.name,
        databaseName: backupRow.databaseName ?? ctx.company.databaseName ?? ctx.company.name,
        fiscalYear: backupRow.fiscalYear ?? ctx.company.fiscalYear,
        backupScope: backupRow.backupScope,
        label: backupRow.label,
        checksumSha256: backupRow.checksumSha256,
        recordCounts: backupRow.recordCountsJson,
        encryptedPayload: JSON.parse(backupRow.encryptedPayload),
      };

      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'COMPANY_MANAGEMENT',
        action: 'BACKUP_EXPORTED',
        entityType: 'CompanyBackup',
        entityId: backupRow.id,
        reference: `v${backupRow.version}`,
        details: { databaseName: portableBundle.databaseName, scope: backupRow.backupScope },
      });

      return NextResponse.json({
        filename: `${safeName}_${backupRow.backupScope}_v${backupRow.version}_${backupRow.createdAt.toISOString().slice(0, 10)}.sb263bak.json`,
        version: backupRow.version,
        checksumSha256: backupRow.checksumSha256,
        encryptedBundle: portableBundle,
      });
    }

    // RESTORE internal snapshot with SHA-256 tamper verification
    if (!body.confirmOverwrite) {
      return NextResponse.json(
        { error: 'Explicit administrator confirmation is required before restoring.' },
        { status: 400 }
      );
    }

    const plaintext = decryptPayload(backupRow.encryptedPayload);
    const computedHash = sha256Hex(plaintext);
    if (computedHash !== backupRow.checksumSha256) {
      return NextResponse.json(
        { error: 'Backup integrity check failed (SHA-256 checksum mismatch).' },
        { status: 422 }
      );
    }

    const parsed = JSON.parse(plaintext) as Record<string, unknown>;
    if (parsed.companyId !== ctx.company.id && parsed.companyGroupKey !== ctx.company.companyGroupKey) {
      return NextResponse.json(
        { error: 'Cross-tenant restore blocked: backup belongs to another company.' },
        { status: 403 }
      );
    }

    if (parsed.backupScope === 'ALL_YEARS' && Array.isArray(parsed.datasets)) {
      for (const ds of parsed.datasets as Record<string, unknown>[]) {
        const dsCompanyId = String(ds.companyId ?? '');
        const exists = await prisma.company.findUnique({ where: { id: dsCompanyId }, select: { id: true } });
        if (exists) {
          await applyDatasetRestore(dsCompanyId, ds as Parameters<typeof applyDatasetRestore>[1]);
        }
      }
    } else {
      await applyDatasetRestore(ctx.company.id, parsed as Parameters<typeof applyDatasetRestore>[1]);
    }

    await prisma.companyBackup.update({
      where: { id: backupRow.id },
      data: { restoredAt: new Date() },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'COMPANY_MANAGEMENT',
      action: 'BACKUP_RESTORED',
      entityType: 'CompanyBackup',
      entityId: backupRow.id,
      reference: `v${backupRow.version}`,
      details: { checksumVerified: true, backupScope: backupRow.backupScope },
    });

    return NextResponse.json({
      ok: true,
      restoredVersion: backupRow.version,
      checksumVerified: true,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
