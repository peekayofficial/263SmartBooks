import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { getExternalObject } from '@/lib/external-storage';
import {
  getOrCreateStoragePolicy,
  inspectNeonStorageUsage,
  PROTECTED_ACCOUNTING_MODELS,
  runAutomaticStorageCleanup,
} from '@/lib/storage-manager';
import { recordAudit } from '@/lib/audit';

function serializeBigIntMetrics(row: {
  id: string;
  companyId: string;
  autoCleanupEnabled: boolean;
  quotaLimitBytes: bigint;
  quotationRetentionDays: number;
  attachmentOffloadDays: number;
  tempRetentionDays: number;
  lastCheckedAt: Date | null;
  lastCleanupAt: Date | null;
  lastStorageBytes: bigint | null;
  previousStorageBytes: bigint | null;
  lastSpaceRecoveredBytes: bigint;
  lastCleanupStatus: string;
  lastBackupId: string | null;
  lastBackupAt: Date | null;
  lastBackupVerifyStatus: string;
  totalQuotationsArchived: number;
  totalTempRecordsCleared: number;
  totalAttachmentsOffloaded: number;
}) {
  return {
    id: row.id,
    companyId: row.companyId,
    autoCleanupEnabled: row.autoCleanupEnabled,
    quotaLimitBytes: Number(row.quotaLimitBytes),
    quotationRetentionDays: row.quotationRetentionDays,
    attachmentOffloadDays: row.attachmentOffloadDays,
    tempRetentionDays: row.tempRetentionDays,
    lastCheckedAt: row.lastCheckedAt,
    lastCleanupAt: row.lastCleanupAt,
    lastStorageBytes: row.lastStorageBytes !== null ? Number(row.lastStorageBytes) : null,
    previousStorageBytes: row.previousStorageBytes !== null ? Number(row.previousStorageBytes) : null,
    lastSpaceRecoveredBytes: Number(row.lastSpaceRecoveredBytes),
    lastCleanupStatus: row.lastCleanupStatus,
    lastBackupId: row.lastBackupId,
    lastBackupAt: row.lastBackupAt,
    lastBackupVerifyStatus: row.lastBackupVerifyStatus,
    totalQuotationsArchived: row.totalQuotationsArchived,
    totalTempRecordsCleared: row.totalTempRecordsCleared,
    totalAttachmentsOffloaded: row.totalAttachmentsOffloaded,
  };
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('COMPANY_MANAGEMENT', 'VIEW');

    const archiveKey = req.nextUrl.searchParams.get('archiveKey')?.trim();
    if (archiveKey) {
      const ref = await prisma.archivedRecordRef.findFirst({
        where: { companyId: ctx.company.id, externalStorageKey: archiveKey },
      });
      if (!ref) {
        return NextResponse.json({ error: 'Archived record not found.' }, { status: 404 });
      }
      const ext = await getExternalObject({
        key: ref.externalStorageKey,
        bucket: ref.externalBucket,
      });
      if (ext.checksumSha256 !== ref.checksumSha256) {
        return NextResponse.json({ error: 'Archived integrity check failed.' }, { status: 422 });
      }
      return NextResponse.json({
        reference: ref,
        archive: JSON.parse(ext.body.toString('utf8')),
      });
    }

    const metrics = await inspectNeonStorageUsage(ctx.company.id, { emitThresholdAlerts: true });
    const [policy, runs, archivedRefs] = await Promise.all([
      getOrCreateStoragePolicy(ctx.company.id),
      prisma.storageCleanupRun.findMany({
        where: { companyId: ctx.company.id },
        orderBy: { startedAt: 'desc' },
        take: 15,
      }),
      prisma.archivedRecordRef.findMany({
        where: { companyId: ctx.company.id },
        orderBy: { archivedAt: 'desc' },
        take: 25,
      }),
    ]);

    return NextResponse.json({
      metrics,
      policy: serializeBigIntMetrics(policy),
      runs: runs.map((r) => ({
        ...r,
        beforeBytes: Number(r.beforeBytes),
        afterBytes: r.afterBytes !== null ? Number(r.afterBytes) : null,
        recoveredBytes: Number(r.recoveredBytes),
        quotaBytes: Number(r.quotaBytes),
        usagePct: Number(r.usagePct),
      })),
      archivedRefs: archivedRefs.map((a) => ({
        ...a,
        totalBase: Number(a.totalBase),
      })),
      protectedRecords: PROTECTED_ACCOUNTING_MODELS,
    });
  } catch (err) {
    return handleApiError(err, '/api/storage');
  }
}

const storageActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('CHECK_STORAGE'),
  }),
  z.object({
    action: z.literal('RUN_CLEANUP'),
    force: z.boolean().default(false),
  }),
  z.object({
    action: z.literal('UPDATE_POLICY'),
    autoCleanupEnabled: z.boolean().optional(),
    quotationRetentionDays: z.number().int().min(30).max(3650).optional(),
    attachmentOffloadDays: z.number().int().min(7).max(3650).optional(),
    tempRetentionDays: z.number().int().min(1).max(365).optional(),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('COMPANY_MANAGEMENT', 'CONFIGURE');
    const body = storageActionSchema.parse(await req.json());

    if (body.action === 'CHECK_STORAGE') {
      const metrics = await inspectNeonStorageUsage(ctx.company.id, { emitThresholdAlerts: true });
      const policy = await getOrCreateStoragePolicy(ctx.company.id);
      return NextResponse.json({ metrics, policy: serializeBigIntMetrics(policy) });
    }

    if (body.action === 'UPDATE_POLICY') {
      const updated = await prisma.storageManagementPolicy.upsert({
        where: { companyId: ctx.company.id },
        update: {
          ...(typeof body.autoCleanupEnabled === 'boolean'
            ? { autoCleanupEnabled: body.autoCleanupEnabled }
            : {}),
          ...(body.quotationRetentionDays !== undefined
            ? { quotationRetentionDays: body.quotationRetentionDays }
            : {}),
          ...(body.attachmentOffloadDays !== undefined
            ? { attachmentOffloadDays: body.attachmentOffloadDays }
            : {}),
          ...(body.tempRetentionDays !== undefined
            ? { tempRetentionDays: body.tempRetentionDays }
            : {}),
        },
        create: {
          companyId: ctx.company.id,
          autoCleanupEnabled: body.autoCleanupEnabled ?? true,
          quotationRetentionDays: body.quotationRetentionDays ?? 90,
          attachmentOffloadDays: body.attachmentOffloadDays ?? 30,
          tempRetentionDays: body.tempRetentionDays ?? 7,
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
        action: 'UPDATE_STORAGE_POLICY',
        entityType: 'StorageManagementPolicy',
        entityId: updated.id,
        details: serializeBigIntMetrics(updated),
      });
      return NextResponse.json({ policy: serializeBigIntMetrics(updated) });
    }

    const result = await runAutomaticStorageCleanup({
      companyId: ctx.company.id,
      triggerType: 'MANUAL',
      onlyWhenThresholdExceeded: !body.force,
      triggeredById: ctx.user.id,
      triggeredByName: ctx.user.name,
    });
    const policy = await getOrCreateStoragePolicy(ctx.company.id);
    return NextResponse.json({
      result,
      policy: serializeBigIntMetrics(policy),
    });
  } catch (err) {
    return handleApiError(err, '/api/storage');
  }
}
