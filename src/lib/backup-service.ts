import { prisma } from '@/lib/prisma';
import { decryptPayload, encryptPayload, sha256Hex } from '@/lib/crypto';
import { getExternalObject, putVerifiedExternalObject } from '@/lib/external-storage';

export async function buildYearDataset(companyId: string) {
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

export async function resolveBackupEncryptedPayload(backupRow: {
  encryptedPayload: string;
  externalStorageKey?: string | null;
}): Promise<string> {
  if (
    backupRow.externalStorageKey &&
    (!backupRow.encryptedPayload || backupRow.encryptedPayload.startsWith('{"externalRef":true'))
  ) {
    const ext = await getExternalObject({ key: backupRow.externalStorageKey });
    const parsedBundle = JSON.parse(ext.body.toString('utf8')) as {
      encryptedPayload: string | Record<string, unknown>;
    };
    return typeof parsedBundle.encryptedPayload === 'string'
      ? parsedBundle.encryptedPayload
      : JSON.stringify(parsedBundle.encryptedPayload);
  }
  return backupRow.encryptedPayload;
}

/**
 * Generates a full encrypted company backup, uploads it outside Neon PostgreSQL,
 * verifies checksum + decryption + restorable company schema integrity before returning.
 */
export async function createAndVerifyExternalCompanyBackup(params: {
  companyId: string;
  backupType?: 'MANUAL' | 'AUTO_DAILY' | 'AUTO_WEEKLY' | 'AUTO_MONTHLY' | 'AUTO_CLEANUP';
  createdById?: string | null;
  createdByName?: string | null;
  label?: string;
}): Promise<{
  verified: boolean;
  backupId: string;
  version: number;
  checksumSha256: string;
  externalDriver: 'EXTERNAL_S3' | 'EXTERNAL_FS';
  externalBucket: string;
  externalStorageKey: string;
  sizeBytes: number;
  errorMessage?: string;
}> {
  const companyRow = await prisma.company.findUnique({
    where: { id: params.companyId },
    select: { id: true, name: true, databaseName: true, fiscalYear: true, companyGroupKey: true },
  });
  if (!companyRow) {
    throw new Error('Company not found for backup.');
  }

  const lastBackup = await prisma.companyBackup.findFirst({
    where: { companyId: params.companyId },
    orderBy: { version: 'desc' },
    select: { version: true },
  });
  const nextVersion = (lastBackup?.version ?? 0) + 1;

  let targetCompanies = [{ id: params.companyId }];
  if (companyRow.companyGroupKey) {
    targetCompanies = await prisma.company.findMany({
      where: { companyGroupKey: companyRow.companyGroupKey },
      select: { id: true },
      orderBy: { fiscalYear: 'asc' },
    });
  }

  const datasets = await Promise.all(targetCompanies.map((c) => buildYearDataset(c.id)));
  const scope = datasets.length > 1 ? 'ALL_YEARS' : 'YEAR';
  const primary = datasets.find((d) => d.companyId === params.companyId) ?? datasets[0];

  const snapshot =
    scope === 'ALL_YEARS'
      ? {
          schemaVersion: '263smartbooks-v3',
          backupScope: 'ALL_YEARS',
          exportedAt: new Date().toISOString(),
          companyId: companyRow.id,
          companyGroupKey: companyRow.companyGroupKey,
          companyName: companyRow.name,
          databaseName: companyRow.databaseName ?? companyRow.name,
          fiscalYear: companyRow.fiscalYear,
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
          companyGroupKey: companyRow.companyGroupKey,
          companyName: companyRow.name,
          ...primary,
        };

  const plaintext = JSON.stringify(snapshot);
  const checksumSha256 = sha256Hex(plaintext);
  const encryptedPayload = encryptPayload(plaintext);

  const portableBundle = {
    format: '263SMARTBOOKS_BACKUP',
    version: nextVersion,
    schemaVersion: '263smartbooks-v3',
    backupDate: new Date().toISOString(),
    companyId: companyRow.id,
    companyGroupKey: companyRow.companyGroupKey,
    companyName: companyRow.name,
    databaseName: companyRow.databaseName ?? companyRow.name,
    fiscalYear: companyRow.fiscalYear,
    backupScope: scope,
    checksumSha256,
    encryptedPayload: JSON.parse(encryptedPayload),
  };

  const externalKey = `backups/${companyRow.id}/${new Date().toISOString().slice(0, 10)}_v${nextVersion}_${Date.now()}.sb263bak.json`;
  const bundleText = JSON.stringify(portableBundle);
  const sizeBytes = Buffer.byteLength(bundleText, 'utf8');

  const putResult = await putVerifiedExternalObject({
    key: externalKey,
    content: bundleText,
    contentType: 'application/json',
  });

  // Read-back decrypt & restorable schema verification (strict requirement before any cleanup)
  const readBack = await getExternalObject({ key: putResult.key, bucket: putResult.bucket });
  if (readBack.checksumSha256 !== putResult.checksumSha256) {
    throw new Error('External backup read-back SHA-256 verification failed.');
  }
  const readBundle = JSON.parse(readBack.body.toString('utf8')) as {
    checksumSha256: string;
    encryptedPayload: string | Record<string, unknown>;
  };
  const payloadStr =
    typeof readBundle.encryptedPayload === 'string'
      ? readBundle.encryptedPayload
      : JSON.stringify(readBundle.encryptedPayload);
  const decryptedPlaintext = decryptPayload(payloadStr);
  const decryptedHash = sha256Hex(decryptedPlaintext);
  if (decryptedHash !== checksumSha256) {
    throw new Error('Decrypted backup payload SHA-256 mismatch — backup cannot be verified as restorable.');
  }

  const parsedRestorable = JSON.parse(decryptedPlaintext) as Record<string, unknown>;
  const hasCompanyData =
    parsedRestorable.companyId === companyRow.id &&
    (parsedRestorable.backupScope === 'ALL_YEARS'
      ? Array.isArray(parsedRestorable.datasets) && parsedRestorable.datasets.length > 0
      : Boolean(parsedRestorable.company));
  if (!hasCompanyData) {
    throw new Error('Restorable snapshot structure verification failed.');
  }

  const recordCountsJson =
    scope === 'ALL_YEARS'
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

  // Store ONLY a compact verified pointer inside PostgreSQL so pre-cleanup backups do not bloat Neon storage
  const compactRefPayload = JSON.stringify({
    externalRef: true,
    driver: putResult.driver,
    bucket: putResult.bucket,
    key: putResult.key,
    verifiedAt: putResult.verifiedAt,
  });

  const created = await prisma.companyBackup.create({
    data: {
      companyId: companyRow.id,
      version: nextVersion,
      label:
        params.label?.trim() ||
        `v${nextVersion} — Pre-Cleanup Verified Backup (${putResult.driver})`,
      databaseName: companyRow.databaseName ?? companyRow.name,
      fiscalYear: companyRow.fiscalYear,
      backupScope: scope,
      backupType: params.backupType ?? 'AUTO_CLEANUP',
      checksumSha256,
      encryptedPayload: compactRefPayload,
      externalStorageKey: putResult.key,
      externalVerifiedAt: new Date(putResult.verifiedAt),
      verificationStatus: 'VERIFIED',
      restorableVerified: true,
      recordCountsJson,
      sizeBytes,
      createdById: params.createdById ?? null,
      createdByName: params.createdByName ?? 'Automated Storage Guard',
    },
    select: { id: true, version: true },
  });

  return {
    verified: true,
    backupId: created.id,
    version: created.version,
    checksumSha256,
    externalDriver: putResult.driver,
    externalBucket: putResult.bucket,
    externalStorageKey: putResult.key,
    sizeBytes,
  };
}
