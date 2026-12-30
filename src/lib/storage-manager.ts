import { prisma } from '@/lib/prisma';
import { recordAudit } from '@/lib/audit';
import { createNotification } from '@/lib/security';
import { recordSystemError } from '@/lib/api-utils';
import { createAndVerifyExternalCompanyBackup } from '@/lib/backup-service';
import { getExternalObject, isExternalS3Configured, putVerifiedExternalObject } from '@/lib/external-storage';
import { generateSecureToken, sha256Hex } from '@/lib/crypto';
import { round2, toNum } from '@/lib/money';

export const DEFAULT_NEON_FREE_QUOTA_BYTES = Number(
  process.env.NEON_STORAGE_LIMIT_BYTES ?? 512 * 1024 * 1024
); // 512 MB Neon Free Tier

export const PROTECTED_ACCOUNTING_DOC_TYPES = new Set([
  'TAX_INVOICE',
  'PROFORMA',
  'SALES_ORDER',
  'CREDIT_NOTE',
  'DELIVERY_NOTE',
]);

export const PROTECTED_ACCOUNTING_MODELS = [
  'SalesDocument(TAX_INVOICE|CREDIT_NOTE|SALES_ORDER|PROFORMA|DELIVERY_NOTE)',
  'PosSale',
  'PosPayment',
  'PosShift',
  'CustomerPayment',
  'PurchaseDocument',
  'SupplierPayment',
  'PayrollRun',
  'Payslip',
  'StockMovement',
  'FifoLayer',
  'StockLevel',
  'JournalEntry',
  'JournalLine',
  'Expense',
  'FixedAsset',
  'AuditLog',
] as const;

export type StorageWarningLevel =
  | 'OK'
  | 'WARN_60'
  | 'RECOMMEND_BACKUP_75'
  | 'IDENTIFY_ARCHIVE_85'
  | 'AUTO_CLEANUP_90'
  | 'CRITICAL_95';

export function resolveStorageWarningLevel(usagePct: number): StorageWarningLevel {
  if (usagePct >= 95) return 'CRITICAL_95';
  if (usagePct >= 90) return 'AUTO_CLEANUP_90';
  if (usagePct >= 85) return 'IDENTIFY_ARCHIVE_85';
  if (usagePct >= 75) return 'RECOMMEND_BACKUP_75';
  if (usagePct >= 60) return 'WARN_60';
  return 'OK';
}

export interface NeonStorageMetrics {
  databaseBytes: number;
  quotaBytes: number;
  usagePct: number;
  warningLevel: StorageWarningLevel;
  neonProjectStorageBytes: number | null;
  measurementSource: 'PG_DATABASE_SIZE' | 'NEON_API_AND_PG';
  externalDriver: 'EXTERNAL_S3' | 'EXTERNAL_FS';
  tables: {
    userSessionBytes: number;
    salesDocumentBytes: number;
    documentAttachmentBytes: number;
    companyBackupBytes: number;
    syncRecordBytes: number;
    notificationBytes: number;
    auditLogBytes: number;
  };
  eligibleCandidates: {
    expiredTempCount: number;
    oldQuotationCount: number;
    offloadableAttachmentCount: number;
  };
}

async function fetchNeonApiStorageBytes(): Promise<number | null> {
  const apiKey = process.env.NEON_API_KEY?.trim();
  const projectId = process.env.NEON_PROJECT_ID?.trim();
  if (!apiKey || !projectId) return null;
  try {
    const res = await fetch(`https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      project?: { synthetic_storage_size?: number | null };
    };
    const val = json?.project?.synthetic_storage_size;
    return typeof val === 'number' && Number.isFinite(val) ? val : null;
  } catch {
    return null;
  }
}

export async function measureNeonDatabaseBytes(): Promise<{
  databaseBytes: number;
  tables: NeonStorageMetrics['tables'];
}> {
  const rows = await prisma.$queryRawUnsafe<
    {
      db_bytes: bigint | number;
      sess_bytes: bigint | number;
      sales_bytes: bigint | number;
      attach_bytes: bigint | number;
      backup_bytes: bigint | number;
      sync_bytes: bigint | number;
      notif_bytes: bigint | number;
      audit_bytes: bigint | number;
    }[]
  >(`
    SELECT
      pg_database_size(current_database())::bigint AS db_bytes,
      pg_total_relation_size('"UserSession"')::bigint AS sess_bytes,
      pg_total_relation_size('"SalesDocument"')::bigint AS sales_bytes,
      pg_total_relation_size('"DocumentAttachment"')::bigint AS attach_bytes,
      pg_total_relation_size('"CompanyBackup"')::bigint AS backup_bytes,
      pg_total_relation_size('"SyncRecord"')::bigint AS sync_bytes,
      pg_total_relation_size('"Notification"')::bigint AS notif_bytes,
      pg_total_relation_size('"AuditLog"')::bigint AS audit_bytes
  `);

  const row = rows[0];
  const n = (v: bigint | number | undefined) => Number(v ?? 0);
  return {
    databaseBytes: n(row?.db_bytes),
    tables: {
      userSessionBytes: n(row?.sess_bytes),
      salesDocumentBytes: n(row?.sales_bytes),
      documentAttachmentBytes: n(row?.attach_bytes),
      companyBackupBytes: n(row?.backup_bytes),
      syncRecordBytes: n(row?.sync_bytes),
      notificationBytes: n(row?.notif_bytes),
      auditLogBytes: n(row?.audit_bytes),
    },
  };
}

export async function getOrCreateStoragePolicy(companyId: string) {
  const existing = await prisma.storageManagementPolicy.findUnique({
    where: { companyId },
  });
  if (existing) return existing;

  try {
    return await prisma.storageManagementPolicy.create({
      data: {
        companyId,
        quotaLimitBytes: BigInt(DEFAULT_NEON_FREE_QUOTA_BYTES),
      },
    });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'P2002') {
      const winner = await prisma.storageManagementPolicy.findUnique({
        where: { companyId },
      });
      if (winner) return winner;
    }
    throw err;
  }
}

async function countEligibleRecords(params: {
  companyId: string;
  tempRetentionDays: number;
  quotationRetentionDays: number;
  attachmentOffloadDays: number;
}) {
  const now = new Date();
  const tempCutoff = new Date(now.getTime() - params.tempRetentionDays * 86_400_000);
  const quoteCutoff = new Date(now.getTime() - params.quotationRetentionDays * 86_400_000);
  const attachCutoff = new Date(now.getTime() - params.attachmentOffloadDays * 86_400_000);
  const notifCutoff = new Date(now.getTime() - Math.max(params.tempRetentionDays, 30) * 86_400_000);
  const syncCutoff = new Date(now.getTime() - Math.max(params.tempRetentionDays, 60) * 86_400_000);

  const [
    expiredSessions,
    expiredApprovals,
    oldReadNotifs,
    oldSyncedRecords,
    oldQuotes,
    oldAttachments,
  ] = await Promise.all([
    prisma.userSession.count({
      where: {
        companyId: params.companyId,
        OR: [{ expiresAt: { lt: tempCutoff } }, { revokedAt: { lt: tempCutoff } }],
      },
    }),
    prisma.companySecurityApproval.count({
      where: {
        targetCompanyId: params.companyId,
        OR: [{ expiresAt: { lt: tempCutoff } }, { usedAt: { lt: tempCutoff } }],
      },
    }),
    prisma.notification.count({
      where: {
        companyId: params.companyId,
        isRead: true,
        severity: { not: 'CRITICAL' },
        createdAt: { lt: notifCutoff },
      },
    }),
    prisma.syncRecord.count({
      where: {
        companyId: params.companyId,
        status: 'SYNCED',
        serverEntityId: { not: null },
        syncedAt: { lt: syncCutoff },
      },
    }),
    prisma.salesDocument.count({
      where: {
        companyId: params.companyId,
        docType: 'QUOTATION',
        createdAt: { lt: quoteCutoff },
        OR: [{ expiryDate: { lt: now } }, { status: { in: ['DRAFT', 'CANCELLED', 'CONVERTED'] } }],
        derivedDocuments: { none: {} },
      },
    }),
    prisma.documentAttachment.count({
      where: {
        companyId: params.companyId,
        offloadedAt: null,
        createdAt: { lt: attachCutoff },
        dataUrl: { not: '' },
      },
    }),
  ]);

  return {
    expiredTempCount: expiredSessions + expiredApprovals + oldReadNotifs + oldSyncedRecords,
    oldQuotationCount: oldQuotes,
    offloadableAttachmentCount: oldAttachments,
  };
}

export async function inspectNeonStorageUsage(
  companyId: string,
  options?: {
    usedBytesOverride?: number;
    quotaBytesOverride?: number;
    emitThresholdAlerts?: boolean;
  }
): Promise<NeonStorageMetrics> {
  const policy = await getOrCreateStoragePolicy(companyId);
  const [{ databaseBytes, tables }, neonProjectStorageBytes, eligibleCandidates] = await Promise.all([
    measureNeonDatabaseBytes(),
    fetchNeonApiStorageBytes(),
    countEligibleRecords({
      companyId,
      tempRetentionDays: policy.tempRetentionDays,
      quotationRetentionDays: policy.quotationRetentionDays,
      attachmentOffloadDays: policy.attachmentOffloadDays,
    }),
  ]);

  const effectiveBytes =
    options?.usedBytesOverride ??
    (neonProjectStorageBytes !== null ? Math.max(databaseBytes, neonProjectStorageBytes) : databaseBytes);
  const quotaBytes = options?.quotaBytesOverride ?? Number(policy.quotaLimitBytes);
  const usagePct = quotaBytes > 0 ? round2((effectiveBytes / quotaBytes) * 100) : 0;
  const warningLevel = resolveStorageWarningLevel(usagePct);

  await prisma.storageManagementPolicy.update({
    where: { companyId },
    data: {
      lastCheckedAt: new Date(),
      ...(policy.lastStorageBytes !== null ? { previousStorageBytes: policy.lastStorageBytes } : {}),
      lastStorageBytes: BigInt(effectiveBytes),
    },
  });

  if (options?.emitThresholdAlerts !== false && warningLevel !== 'OK') {
    const dayKey = new Date().toISOString().slice(0, 10);
    const mbUsed = (effectiveBytes / (1024 * 1024)).toFixed(1);
    const mbQuota = (quotaBytes / (1024 * 1024)).toFixed(0);

    if (warningLevel === 'CRITICAL_95') {
      await createNotification({
        companyId,
        category: 'SYSTEM_ERROR',
        severity: 'CRITICAL',
        title: `Critical Storage Alert (${usagePct.toFixed(1)}%)`,
        message: `Neon storage reached ${mbUsed}/${mbQuota} MB (${usagePct.toFixed(1)}%). Automatic safe space recovery is prioritized.`,
        entityType: 'StorageManagementPolicy',
        entityId: policy.id,
        dedupeKey: `NEON_STORAGE_95:${companyId}:${dayKey}`,
      });
    } else if (warningLevel === 'AUTO_CLEANUP_90') {
      await createNotification({
        companyId,
        category: 'BACKUP_FAILURE',
        severity: 'WARN',
        title: `Storage Cleanup Triggered (${usagePct.toFixed(1)}%)`,
        message: `Neon storage at ${mbUsed}/${mbQuota} MB (${usagePct.toFixed(1)}%). Verified backup and safe archival initiated.`,
        entityType: 'StorageManagementPolicy',
        entityId: policy.id,
        dedupeKey: `NEON_STORAGE_90:${companyId}:${dayKey}`,
      });
    } else if (warningLevel === 'IDENTIFY_ARCHIVE_85') {
      await createNotification({
        companyId,
        category: 'BACKUP_FAILURE',
        severity: 'WARN',
        title: `Archive Candidates Ready (${usagePct.toFixed(1)}%)`,
        message: `Neon storage at ${usagePct.toFixed(1)}%. Identified ${eligibleCandidates.expiredTempCount} temp record(s), ${eligibleCandidates.oldQuotationCount} old quotation(s), and ${eligibleCandidates.offloadableAttachmentCount} attachment(s).`,
        entityType: 'StorageManagementPolicy',
        entityId: policy.id,
        dedupeKey: `NEON_STORAGE_85:${companyId}:${dayKey}`,
      });
    } else if (warningLevel === 'RECOMMEND_BACKUP_75') {
      await createNotification({
        companyId,
        category: 'BACKUP_FAILURE',
        severity: 'WARN',
        title: `Backup Recommended (${usagePct.toFixed(1)}%)`,
        message: `Neon storage reached ${mbUsed}/${mbQuota} MB (${usagePct.toFixed(1)}%). Export a verified company backup before auto-archiving begins.`,
        entityType: 'StorageManagementPolicy',
        entityId: policy.id,
        dedupeKey: `NEON_STORAGE_75:${companyId}:${dayKey}`,
      });
    } else if (warningLevel === 'WARN_60') {
      await createNotification({
        companyId,
        category: 'SYSTEM_ERROR',
        severity: 'WARN',
        title: `Storage Notice (${usagePct.toFixed(1)}%)`,
        message: `Neon database storage is at ${mbUsed}/${mbQuota} MB (${usagePct.toFixed(1)}%).`,
        entityType: 'StorageManagementPolicy',
        entityId: policy.id,
        dedupeKey: `NEON_STORAGE_60:${companyId}:${dayKey}`,
      });
    }
  }

  return {
    databaseBytes: effectiveBytes,
    quotaBytes,
    usagePct,
    warningLevel,
    neonProjectStorageBytes,
    measurementSource: neonProjectStorageBytes !== null ? 'NEON_API_AND_PG' : 'PG_DATABASE_SIZE',
    externalDriver: isExternalS3Configured() ? 'EXTERNAL_S3' : 'EXTERNAL_FS',
    tables,
    eligibleCandidates,
  };
}

const LOCK_STALE_MS = 15 * 60_000;

/**
 * Pool-safe atomic lease lock on StorageManagementPolicy so concurrent cron runs
 * or requests cannot execute cleanup simultaneously (safe with Neon PgBouncer pooling).
 */
async function acquireCleanupLock(companyId: string): Promise<{ acquired: boolean; lockToken?: string }> {
  const token = generateSecureToken(12);
  const now = new Date();
  const staleBefore = new Date(now.getTime() - LOCK_STALE_MS);

  const claim = await prisma.storageManagementPolicy.updateMany({
    where: {
      companyId,
      OR: [{ lockToken: null }, { lockAcquiredAt: { lt: staleBefore } }],
    },
    data: {
      lockToken: token,
      lockAcquiredAt: now,
      lastCleanupStatus: 'RUNNING',
    },
  });

  if (claim.count === 0) {
    return { acquired: false };
  }

  return { acquired: true, lockToken: token };
}

async function releaseCleanupLock(companyId: string, lockToken?: string) {
  if (!lockToken) return;
  await prisma.storageManagementPolicy
    .updateMany({
      where: { companyId, lockToken },
      data: { lockToken: null, lockAcquiredAt: null },
    })
    .catch(() => {});
}

export interface StorageCleanupExecutionResult {
  status: 'COMPLETED' | 'SKIPPED' | 'BLOCKED_BACKUP' | 'FAILED';
  warningLevel: StorageWarningLevel;
  beforeBytes: number;
  afterBytes: number;
  recoveredBytes: number;
  usagePct: number;
  backupVerified: boolean;
  backupId?: string | null;
  backupExternalKey?: string | null;
  tempRecordsCleared: number;
  quotationsArchived: number;
  attachmentsOffloaded: number;
  vacuumExecuted: boolean;
  reason?: string;
  errorMessage?: string;
}

export async function runAutomaticStorageCleanup(params: {
  companyId: string;
  triggerType: 'CRON' | 'AUTO_THRESHOLD' | 'MANUAL';
  onlyWhenThresholdExceeded?: boolean;
  triggeredById?: string | null;
  triggeredByName?: string | null;
  usedBytesOverride?: number;
  quotaBytesOverride?: number;
  simulateBackupFailure?: boolean;
}): Promise<StorageCleanupExecutionResult> {
  await getOrCreateStoragePolicy(params.companyId);
  const lock = await acquireCleanupLock(params.companyId);
  if (!lock.acquired) {
    return {
      status: 'SKIPPED',
      warningLevel: 'OK',
      beforeBytes: 0,
      afterBytes: 0,
      recoveredBytes: 0,
      usagePct: 0,
      backupVerified: false,
      tempRecordsCleared: 0,
      quotationsArchived: 0,
      attachmentsOffloaded: 0,
      vacuumExecuted: false,
      reason: 'Cleanup already running for this workspace.',
    };
  }

  let runId: string | null = null;
  let beforeBytes = 0;

  try {
    const policy = await getOrCreateStoragePolicy(params.companyId);
    const inspection = await inspectNeonStorageUsage(params.companyId, {
      usedBytesOverride: params.usedBytesOverride,
      quotaBytesOverride: params.quotaBytesOverride,
      emitThresholdAlerts: true,
    });
    beforeBytes = inspection.databaseBytes;

    // Only execute destructive cleanup automatically at >= 90%, unless forced manually
    if (params.onlyWhenThresholdExceeded && inspection.usagePct < 90) {
      await prisma.storageManagementPolicy.update({
        where: { companyId: params.companyId },
        data: { lastCleanupStatus: 'IDLE' },
      });
      await prisma.storageCleanupRun.create({
        data: {
          companyId: params.companyId,
          triggerType: params.triggerType,
          status: 'SKIPPED',
          warningLevel: inspection.warningLevel,
          beforeBytes: BigInt(beforeBytes),
          afterBytes: BigInt(beforeBytes),
          recoveredBytes: BigInt(0),
          quotaBytes: BigInt(inspection.quotaBytes),
          usagePct: inspection.usagePct,
          errorMessage: `Usage at ${inspection.usagePct.toFixed(1)}% (< 90% auto-cleanup threshold).`,
          completedAt: new Date(),
        },
      });
      return {
        status: 'SKIPPED',
        warningLevel: inspection.warningLevel,
        beforeBytes,
        afterBytes: beforeBytes,
        recoveredBytes: 0,
        usagePct: inspection.usagePct,
        backupVerified: false,
        tempRecordsCleared: 0,
        quotationsArchived: 0,
        attachmentsOffloaded: 0,
        vacuumExecuted: false,
        reason: `Storage at ${inspection.usagePct.toFixed(1)}% (below 90% threshold).`,
      };
    }

    const runRow = await prisma.storageCleanupRun.create({
      data: {
        companyId: params.companyId,
        triggerType: params.triggerType,
        status: 'RUNNING',
        warningLevel: inspection.warningLevel,
        beforeBytes: BigInt(beforeBytes),
        quotaBytes: BigInt(inspection.quotaBytes),
        usagePct: inspection.usagePct,
      },
    });
    runId = runRow.id;

    // =========================================================================
    // STEP 1: MANDATORY VERIFIED EXTERNAL BACKUP BEFORE ANY CLEANUP
    // =========================================================================
    let backupResult: Awaited<ReturnType<typeof createAndVerifyExternalCompanyBackup>>;
    try {
      if (params.simulateBackupFailure) {
        throw new Error('Simulated pre-cleanup backup verification failure.');
      }
      backupResult = await createAndVerifyExternalCompanyBackup({
        companyId: params.companyId,
        backupType: 'AUTO_CLEANUP',
        createdById: params.triggeredById ?? null,
        createdByName: params.triggeredByName ?? 'Automated Storage Guard',
      });
      if (!backupResult.verified) {
        throw new Error('Backup integrity check returned unverified.');
      }
    } catch (backupErr) {
      const msg = backupErr instanceof Error ? backupErr.message : 'Backup verification failed.';
      await prisma.storageManagementPolicy.update({
        where: { companyId: params.companyId },
        data: {
          lastCleanupStatus: 'BLOCKED_BACKUP',
          lastBackupVerifyStatus: 'FAILED',
        },
      });
      await prisma.storageCleanupRun.update({
        where: { id: runId },
        data: {
          status: 'BLOCKED_BACKUP',
          backupVerified: false,
          errorMessage: msg,
          completedAt: new Date(),
        },
      });
      await recordSystemError({
        companyId: params.companyId,
        userId: params.triggeredById ?? null,
        route: '/lib/storage-manager',
        severity: 'ERROR',
        message: `Storage cleanup aborted — backup failed verification: ${msg}`,
      });
      await createNotification({
        companyId: params.companyId,
        category: 'BACKUP_FAILURE',
        severity: 'CRITICAL',
        title: 'Cleanup Stopped: Backup Verification Failed',
        message: `Automatic cleanup halted safely without deleting records because external backup verification failed: ${msg}`,
        entityType: 'StorageCleanupRun',
        entityId: runId,
        dedupeKey: `CLEANUP_BACKUP_FAIL:${params.companyId}:${runId}`,
      });
      return {
        status: 'BLOCKED_BACKUP',
        warningLevel: inspection.warningLevel,
        beforeBytes,
        afterBytes: beforeBytes,
        recoveredBytes: 0,
        usagePct: inspection.usagePct,
        backupVerified: false,
        tempRecordsCleared: 0,
        quotationsArchived: 0,
        attachmentsOffloaded: 0,
        vacuumExecuted: false,
        errorMessage: msg,
      };
    }

    await prisma.storageManagementPolicy.update({
      where: { companyId: params.companyId },
      data: {
        lastBackupId: backupResult.backupId,
        lastBackupAt: new Date(),
        lastBackupVerifyStatus: 'VERIFIED',
      },
    });

    // =========================================================================
    // STEP 2: PRIORITY 1 — SAFE TEMPORARY DATA CLEANUP (NEVER ACCOUNTING DATA)
    // =========================================================================
    const now = new Date();
    const tempCutoff = new Date(now.getTime() - policy.tempRetentionDays * 86_400_000);
    const notifCutoff = new Date(now.getTime() - Math.max(policy.tempRetentionDays, 30) * 86_400_000);
    const syncCutoff = new Date(now.getTime() - Math.max(policy.tempRetentionDays, 60) * 86_400_000);

    let tempRecordsCleared = 0;

    // 2a. Expired/revoked sessions (global expired PasswordResetTokens also cleaned safely in batch)
    const sessDel = await prisma.userSession.deleteMany({
      where: {
        companyId: params.companyId,
        OR: [{ expiresAt: { lt: tempCutoff } }, { revokedAt: { lt: tempCutoff } }],
      },
    });
    tempRecordsCleared += sessDel.count;

    const approvalDel = await prisma.companySecurityApproval.deleteMany({
      where: {
        targetCompanyId: params.companyId,
        OR: [{ expiresAt: { lt: tempCutoff } }, { usedAt: { lt: tempCutoff } }],
      },
    });
    tempRecordsCleared += approvalDel.count;

    const resetTokenDel = await prisma.passwordResetToken.deleteMany({
      where: {
        user: { companyUsers: { some: { companyId: params.companyId } } },
        OR: [{ expiresAt: { lt: tempCutoff } }, { usedAt: { lt: tempCutoff } }],
      },
    });
    tempRecordsCleared += resetTokenDel.count;

    const notifDel = await prisma.notification.deleteMany({
      where: {
        companyId: params.companyId,
        isRead: true,
        severity: { not: 'CRITICAL' },
        createdAt: { lt: notifCutoff },
      },
    });
    tempRecordsCleared += notifDel.count;

    const syncDel = await prisma.syncRecord.deleteMany({
      where: {
        companyId: params.companyId,
        status: 'SYNCED',
        serverEntityId: { not: null },
        syncedAt: { lt: syncCutoff },
      },
    });
    tempRecordsCleared += syncDel.count;

    // Prune redundant DB ciphertext from OLDER auto backups ONLY if verified & stored externally
    await prisma.companyBackup.updateMany({
      where: {
        companyId: params.companyId,
        id: { not: backupResult.backupId },
        backupType: 'AUTO_CLEANUP',
        restorableVerified: true,
        externalStorageKey: { not: null },
        NOT: { encryptedPayload: { startsWith: '{"externalRef":true' } },
      },
      data: {
        encryptedPayload: '{"externalRef":true}',
      },
    });

    // =========================================================================
    // STEP 3: PRIORITY 2 — ARCHIVE OLD QUOTATIONS (NEVER INVOICES / CREDIT NOTES)
    // =========================================================================
    const quoteCutoff = new Date(now.getTime() - policy.quotationRetentionDays * 86_400_000);
    let quotationsArchived = 0;

    while (true) {
      const candidates = await prisma.salesDocument.findMany({
        where: {
          companyId: params.companyId,
          docType: 'QUOTATION',
          createdAt: { lt: quoteCutoff },
          OR: [{ expiryDate: { lt: now } }, { status: { in: ['DRAFT', 'CANCELLED', 'CONVERTED'] } }],
          derivedDocuments: { none: {} },
        },
        include: {
          lines: true,
          customer: { select: { id: true, name: true } },
        },
        orderBy: { docDate: 'asc' },
        take: 50,
      });
      if (candidates.length === 0) break;

      // Hard safety guard — never touch protected accounting document types
      for (const doc of candidates) {
        if (PROTECTED_ACCOUNTING_DOC_TYPES.has(doc.docType) || doc.docType !== 'QUOTATION') {
          throw new Error(`Safety violation aborted: refused to archive protected ${doc.docType} (${doc.docNumber}).`);
        }
      }

      const archiveKey = `archives/quotations/${params.companyId}/${now.toISOString().slice(0, 10)}_${Date.now()}_${quotationsArchived}.json`;
      const archivePayload = JSON.stringify({
        companyId: params.companyId,
        recordType: 'QUOTATION',
        archivedAt: now.toISOString(),
        backupId: backupResult.backupId,
        quotations: candidates,
      });
      const expectedSha = sha256Hex(archivePayload);

      const putArchive = await putVerifiedExternalObject({
        key: archiveKey,
        content: archivePayload,
        contentType: 'application/json',
      });
      // Read back & parse archive JSON to confirm 100% recoverable before deleting rows
      const readBackArchive = await getExternalObject({ key: putArchive.key, bucket: putArchive.bucket });
      if (readBackArchive.checksumSha256 !== expectedSha) {
        throw new Error(`Quotation archive read-back verification failed for ${archiveKey}.`);
      }
      const parsedArchive = JSON.parse(readBackArchive.body.toString('utf8')) as {
        quotations?: { id: string }[];
      };
      if (!Array.isArray(parsedArchive.quotations) || parsedArchive.quotations.length !== candidates.length) {
        throw new Error(`Quotation archive count mismatch for ${archiveKey}.`);
      }

      await prisma.$transaction(async (tx) => {
        for (const q of candidates) {
          await tx.archivedRecordRef.upsert({
            where: {
              companyId_recordType_originalId: {
                companyId: params.companyId,
                recordType: 'QUOTATION',
                originalId: q.id,
              },
            },
            update: {
              externalBucket: putArchive.bucket,
              externalStorageKey: putArchive.key,
              checksumSha256: expectedSha,
              verifiedAt: new Date(putArchive.verifiedAt),
            },
            create: {
              companyId: params.companyId,
              recordType: 'QUOTATION',
              originalId: q.id,
              docNumber: q.docNumber,
              recordDate: q.docDate,
              customerId: q.customerId,
              customerName: q.customer?.name ?? null,
              totalBase: toNum(q.totalBase),
              externalBucket: putArchive.bucket,
              externalStorageKey: putArchive.key,
              checksumSha256: expectedSha,
              verifiedAt: new Date(putArchive.verifiedAt),
            },
          });
        }

        await tx.salesDocument.deleteMany({
          where: {
            companyId: params.companyId,
            docType: 'QUOTATION',
            id: { in: candidates.map((c) => c.id) },
          },
        });
      });

      quotationsArchived += candidates.length;
    }

    // =========================================================================
    // STEP 4: PRIORITY 3 — OFFLOAD OLD ATTACHMENTS TO EXTERNAL OBJECT STORAGE
    // =========================================================================
    const attachCutoff = new Date(now.getTime() - policy.attachmentOffloadDays * 86_400_000);
    let attachmentsOffloaded = 0;

    while (true) {
      const oldAtts = await prisma.documentAttachment.findMany({
        where: {
          companyId: params.companyId,
          offloadedAt: null,
          createdAt: { lt: attachCutoff },
          dataUrl: { not: '' },
        },
        orderBy: { createdAt: 'asc' },
        take: 25,
      });
      if (oldAtts.length === 0) break;

      for (const att of oldAtts) {
        const extKey = `archives/attachments/${params.companyId}/${att.id}_${att.fileName.replace(/[^A-Za-z0-9._-]/g, '_')}`;
        const expectedSha = sha256Hex(att.dataUrl);
        const putAtt = await putVerifiedExternalObject({
          key: extKey,
          content: att.dataUrl,
          contentType: 'text/plain',
        });
        const readBackAtt = await getExternalObject({ key: putAtt.key, bucket: putAtt.bucket });
        if (readBackAtt.checksumSha256 !== expectedSha) {
          throw new Error(`Attachment external verification mismatch for ${att.id}.`);
        }

        await prisma.documentAttachment.update({
          where: { id: att.id },
          data: {
            externalBucket: putAtt.bucket,
            externalStorageKey: putAtt.key,
            checksumSha256: expectedSha,
            offloadedAt: new Date(putAtt.verifiedAt),
            dataUrl: '',
          },
        });

        await prisma.archivedRecordRef.upsert({
          where: {
            companyId_recordType_originalId: {
              companyId: params.companyId,
              recordType: 'ATTACHMENT',
              originalId: att.id,
            },
          },
          update: {
            externalBucket: putAtt.bucket,
            externalStorageKey: putAtt.key,
            checksumSha256: expectedSha,
            verifiedAt: new Date(putAtt.verifiedAt),
          },
          create: {
            companyId: params.companyId,
            recordType: 'ATTACHMENT',
            originalId: att.id,
            docNumber: att.fileName,
            recordDate: att.createdAt,
            totalBase: 0,
            externalBucket: putAtt.bucket,
            externalStorageKey: putAtt.key,
            checksumSha256: expectedSha,
            verifiedAt: new Date(putAtt.verifiedAt),
          },
        });

        attachmentsOffloaded += 1;
      }
    }

    // =========================================================================
    // STEP 5: VACUUM (ANALYZE) BEST-EFFORT + MEASURE REAL POST-CLEANUP SIZE
    // =========================================================================
    let vacuumExecuted = false;
    try {
      for (const tbl of ['"UserSession"', '"SalesDocument"', '"DocumentAttachment"', '"Notification"', '"SyncRecord"']) {
        await prisma.$executeRawUnsafe(`VACUUM (ANALYZE) ${tbl}`);
      }
      vacuumExecuted = true;
    } catch {
      // Serverless pooled connections or non-owner roles may skip VACUUM cleanly without failing cleanup
      vacuumExecuted = false;
    }

    const postMeasure = await measureNeonDatabaseBytes();
    const afterBytes = postMeasure.databaseBytes;
    const recoveredBytes = Math.max(0, beforeBytes - afterBytes);
    const postPct =
      inspection.quotaBytes > 0 ? round2((afterBytes / inspection.quotaBytes) * 100) : 0;

    await prisma.storageManagementPolicy.update({
      where: { companyId: params.companyId },
      data: {
        lastCleanupAt: new Date(),
        previousStorageBytes: BigInt(beforeBytes),
        lastStorageBytes: BigInt(afterBytes),
        lastSpaceRecoveredBytes: BigInt(recoveredBytes),
        lastCleanupStatus: 'COMPLETED',
        totalQuotationsArchived: { increment: quotationsArchived },
        totalTempRecordsCleared: { increment: tempRecordsCleared },
        totalAttachmentsOffloaded: { increment: attachmentsOffloaded },
      },
    });

    await prisma.storageCleanupRun.update({
      where: { id: runId },
      data: {
        status: 'COMPLETED',
        afterBytes: BigInt(afterBytes),
        recoveredBytes: BigInt(recoveredBytes),
        usagePct: postPct,
        backupId: backupResult.backupId,
        backupExternalKey: backupResult.externalStorageKey,
        backupChecksum: backupResult.checksumSha256,
        backupVerified: true,
        tempRecordsCleared,
        quotationsArchived,
        attachmentsOffloaded,
        vacuumExecuted,
        completedAt: new Date(),
      },
    });

    await recordAudit({
      companyId: params.companyId,
      userId: params.triggeredById ?? null,
      userName: params.triggeredByName ?? 'Automated Storage Guard',
      module: 'COMPANY_MANAGEMENT',
      action: 'STORAGE_CLEANUP_COMPLETED',
      entityType: 'StorageCleanupRun',
      entityId: runId,
      reference: `v${backupResult.version}`,
      details: {
        beforeBytes,
        afterBytes,
        recoveredBytes,
        tempRecordsCleared,
        quotationsArchived,
        attachmentsOffloaded,
        backupExternalKey: backupResult.externalStorageKey,
        vacuumExecuted,
      },
    });

    const recoveredMb = (recoveredBytes / (1024 * 1024)).toFixed(2);
    await createNotification({
      companyId: params.companyId,
      category: 'DAILY_SUMMARY',
      severity: 'INFO',
      title: 'Storage Cleanup Completed',
      message: `Verified backup saved (${backupResult.externalDriver}). Cleared ${tempRecordsCleared} temp, archived ${quotationsArchived} quotation(s), offloaded ${attachmentsOffloaded} attachment(s). Recovered ${recoveredMb} MB.`,
      entityType: 'StorageCleanupRun',
      entityId: runId,
      dedupeKey: `STORAGE_CLEANUP_OK:${runId}`,
    });

    return {
      status: 'COMPLETED',
      warningLevel: resolveStorageWarningLevel(postPct),
      beforeBytes,
      afterBytes,
      recoveredBytes,
      usagePct: postPct,
      backupVerified: true,
      backupId: backupResult.backupId,
      backupExternalKey: backupResult.externalStorageKey,
      tempRecordsCleared,
      quotationsArchived,
      attachmentsOffloaded,
      vacuumExecuted,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Storage cleanup failed.';
    if (runId) {
      await prisma.storageCleanupRun
        .update({
          where: { id: runId },
          data: {
            status: 'FAILED',
            errorMessage: msg,
            completedAt: new Date(),
          },
        })
        .catch(() => {});
    }
    await prisma.storageManagementPolicy
      .update({
        where: { companyId: params.companyId },
        data: { lastCleanupStatus: 'FAILED' },
      })
      .catch(() => {});

    await recordSystemError({
      companyId: params.companyId,
      userId: params.triggeredById ?? null,
      route: '/lib/storage-manager',
      severity: 'ERROR',
      message: `Neon automatic storage cleanup error: ${msg}`,
    });

    await createNotification({
      companyId: params.companyId,
      category: 'SYSTEM_ERROR',
      severity: 'CRITICAL',
      title: 'Storage Cleanup Failed (Protected Retry Safe)',
      message: `Cleanup stopped safely without losing data: ${msg}. Retry from Backup & Storage.`,
      entityType: 'StorageManagementPolicy',
      dedupeKey: `STORAGE_CLEANUP_ERR:${params.companyId}:${new Date().toISOString().slice(0, 13)}`,
    });

    return {
      status: 'FAILED',
      warningLevel: 'OK',
      beforeBytes,
      afterBytes: beforeBytes,
      recoveredBytes: 0,
      usagePct: 0,
      backupVerified: false,
      tempRecordsCleared: 0,
      quotationsArchived: 0,
      attachmentsOffloaded: 0,
      vacuumExecuted: false,
      errorMessage: msg,
    };
  } finally {
    await releaseCleanupLock(params.companyId, lock.lockToken);
  }
}

/**
 * Throttled once-per-6h background storage check for active requests (never continuous polling).
 */
const STORAGE_ALERT_COOLDOWN_MS = 6 * 60 * 60_000;
const globalStorageCooldown = globalThis as unknown as {
  sb263StorageCheckAt?: Map<string, number>;
};
const lastStorageCheckByCompany =
  globalStorageCooldown.sb263StorageCheckAt ?? new Map<string, number>();
if (!globalStorageCooldown.sb263StorageCheckAt) {
  globalStorageCooldown.sb263StorageCheckAt = lastStorageCheckByCompany;
}

export async function maybeEvaluateStorageThresholds(companyId: string) {
  const now = Date.now();
  const prev = lastStorageCheckByCompany.get(companyId) ?? 0;
  if (now - prev < STORAGE_ALERT_COOLDOWN_MS) return null;
  lastStorageCheckByCompany.set(companyId, now);

  const inspection = await inspectNeonStorageUsage(companyId, { emitThresholdAlerts: true });
  const policy = await getOrCreateStoragePolicy(companyId);
  if (policy.autoCleanupEnabled && inspection.usagePct >= 90) {
    await runAutomaticStorageCleanup({
      companyId,
      triggerType: 'AUTO_THRESHOLD',
      onlyWhenThresholdExceeded: true,
    });
  }
  return inspection;
}
