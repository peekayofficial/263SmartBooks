import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../lib/prisma';
import { decryptPayload, sha256Hex } from '../lib/crypto';
import { getExternalObject } from '../lib/external-storage';
import {
  inspectNeonStorageUsage,
  resolveStorageWarningLevel,
  runAutomaticStorageCleanup,
} from '../lib/storage-manager';

describe('Neon Automatic Storage Management, Backup Verification & Safe Cleanup', () => {
  let companyId = '';
  let userId = '';
  let branchId = '';
  let warehouseId = '';
  let customerId = '';
  const testArchiveDir = path.join(process.cwd(), '.sb263-test-archives');

  beforeAll(async () => {
    process.env.SB263_EXTERNAL_ARCHIVE_DIR = testArchiveDir;
    const tag = `st_${Date.now()}`;
    const company = await prisma.company.create({
      data: {
        name: `Storage Test Co ${tag}`,
        slug: `storage-test-${tag}`,
        email: `${tag}@example.co.zw`,
        fiscalYear: 2026,
      },
    });
    companyId = company.id;

    const user = await prisma.user.create({
      data: {
        name: 'Storage Tester',
        email: `${tag}@example.co.zw`,
        username: `stadmin_${tag}`,
        passwordHash: 'hash',
      },
    });
    userId = user.id;

    await prisma.companyUser.create({
      data: {
        companyId,
        userId,
        role: 'SYSTEM_ADMIN',
        permissions: ['ALL'],
        isDefault: true,
      },
    });

    const branch = await prisma.branch.create({
      data: {
        companyId,
        code: 'MAIN',
        name: 'Main Branch',
      },
    });
    branchId = branch.id;

    const wh = await prisma.warehouse.create({
      data: {
        companyId,
        branchId,
        code: 'WH1',
        name: 'Main Warehouse',
      },
    });
    warehouseId = wh.id;

    const cust = await prisma.customer.create({
      data: {
        companyId,
        code: `CUST-${tag}`,
        name: 'Protected Customer',
        currencyCode: 'USD',
      },
    });
    customerId = cust.id;
  });

  afterAll(async () => {
    if (companyId) {
      await prisma.archivedRecordRef.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.storageCleanupRun.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.storageManagementPolicy.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.salesDocumentLine.deleteMany({ where: { salesDocument: { companyId } } }).catch(() => {});
      await prisma.salesDocument.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.documentAttachment.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.journalLine.deleteMany({ where: { journalEntry: { companyId } } }).catch(() => {});
      await prisma.journalEntry.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.customer.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.warehouse.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.branch.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.companyBackup.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.auditLog.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.notification.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.systemErrorLog.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.userSession.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.companySecurityApproval.deleteMany({ where: { targetCompanyId: companyId } }).catch(() => {});
      await prisma.companyUser.deleteMany({ where: { companyId } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
      await prisma.company.delete({ where: { id: companyId } }).catch(() => {});
    }
    await fs.rm(testArchiveDir, { recursive: true, force: true }).catch(() => {});
    delete process.env.SB263_EXTERNAL_ARCHIVE_DIR;
  });

  it('evaluates 60%, 75%, 85%, 90%, and 95% warning tiers accurately and creates alerts', async () => {
    expect(resolveStorageWarningLevel(59.9)).toBe('OK');
    expect(resolveStorageWarningLevel(60)).toBe('WARN_60');
    expect(resolveStorageWarningLevel(75)).toBe('RECOMMEND_BACKUP_75');
    expect(resolveStorageWarningLevel(85)).toBe('IDENTIFY_ARCHIVE_85');
    expect(resolveStorageWarningLevel(90)).toBe('AUTO_CLEANUP_90');
    expect(resolveStorageWarningLevel(95)).toBe('CRITICAL_95');

    const quota = 100 * 1024 * 1024;
    const m60 = await inspectNeonStorageUsage(companyId, {
      usedBytesOverride: 62 * 1024 * 1024,
      quotaBytesOverride: quota,
      emitThresholdAlerts: true,
    });
    expect(m60.warningLevel).toBe('WARN_60');

    const m95 = await inspectNeonStorageUsage(companyId, {
      usedBytesOverride: 96 * 1024 * 1024,
      quotaBytesOverride: quota,
      emitThresholdAlerts: true,
    });
    expect(m95.warningLevel).toBe('CRITICAL_95');

    const dayKey = new Date().toISOString().slice(0, 10);
    const critNotif = await prisma.notification.findFirst({
      where: { companyId, dedupeKey: `NEON_STORAGE_95:${companyId}:${dayKey}` },
    });
    expect(critNotif).not.toBeNull();
    expect(critNotif?.severity).toBe('CRITICAL');
  });

  it('halts cleanup completely and protects records when pre-cleanup backup verification fails', async () => {
    const oldSession = await prisma.userSession.create({
      data: {
        companyId,
        userId,
        tokenId: `expired_failguard_${Date.now()}`,
        expiresAt: new Date(Date.now() - 20 * 86_400_000),
      },
    });

    const blocked = await runAutomaticStorageCleanup({
      companyId,
      triggerType: 'MANUAL',
      onlyWhenThresholdExceeded: false,
      simulateBackupFailure: true,
    });

    expect(blocked.status).toBe('BLOCKED_BACKUP');
    expect(blocked.backupVerified).toBe(false);
    expect(blocked.tempRecordsCleared).toBe(0);

    // Session must STILL exist because backup failed!
    const stillThere = await prisma.userSession.findUnique({ where: { id: oldSession.id } });
    expect(stillThere).not.toBeNull();

    const failAlert = await prisma.notification.findFirst({
      where: { companyId, category: 'BACKUP_FAILURE', severity: 'CRITICAL' },
    });
    expect(failAlert).not.toBeNull();
  });

  it('verifies external backup, cleans temp + old quotes + attachments, and NEVER deletes protected accounting records', async () => {
    const oldDate = new Date(Date.now() - 120 * 86_400_000);
    const attachOldDate = new Date(Date.now() - 45 * 86_400_000);

    // Priority 1: Expired temporary records
    const expSession = await prisma.userSession.create({
      data: {
        companyId,
        userId,
        tokenId: `exp_sess_${Date.now()}`,
        expiresAt: new Date(Date.now() - 15 * 86_400_000),
      },
    });
    const expApproval = await prisma.companySecurityApproval.create({
      data: {
        targetCompanyId: companyId,
        requestedByUserId: userId,
        operation: 'EDIT_COMPANY',
        codeHash: 'deadbeef',
        expiresAt: new Date(Date.now() - 15 * 86_400_000),
      },
    });
    const oldReadNotif = await prisma.notification.create({
      data: {
        companyId,
        category: 'LOW_STOCK',
        severity: 'INFO',
        title: 'Old resolved stock alert',
        message: 'Old alert',
        isRead: true,
        createdAt: new Date(Date.now() - 45 * 86_400_000),
      },
    });

    // Priority 2: Old expired quotation (eligible for external archive + safe removal)
    const oldQuote = await prisma.salesDocument.create({
      data: {
        companyId,
        docNumber: `Q-OLD-${Date.now()}`,
        docType: 'QUOTATION',
        status: 'DRAFT',
        docDate: oldDate,
        expiryDate: new Date(Date.now() - 95 * 86_400_000),
        branchId,
        warehouseId,
        customerId,
        totalBase: 450,
        createdById: userId,
        createdAt: oldDate,
      },
    });

    // Priority 3: Old attachment (eligible for external offload)
    const sampleDataUrl = 'data:text/plain;base64,' + Buffer.from('Sample Archived Receipt Payload 2026').toString('base64');
    const oldAtt = await prisma.documentAttachment.create({
      data: {
        companyId,
        entityType: 'SALES_DOCUMENT',
        entityId: 'protected-inv-1',
        fileName: 'receipt-scan.txt',
        mimeType: 'text/plain',
        fileSize: sampleDataUrl.length,
        dataUrl: sampleDataUrl,
        uploadedById: userId,
        createdAt: attachOldDate,
      },
    });

    // Protected records (MUST NEVER BE DELETED even when oldDate!)
    const protectedInv = await prisma.salesDocument.create({
      data: {
        companyId,
        docNumber: `I-PROT-${Date.now()}`,
        docType: 'TAX_INVOICE',
        status: 'POSTED',
        docDate: oldDate,
        branchId,
        warehouseId,
        customerId,
        totalBase: 1200,
        createdById: userId,
        createdAt: oldDate,
      },
    });
    const protectedCreditNote = await prisma.salesDocument.create({
      data: {
        companyId,
        docNumber: `C-PROT-${Date.now()}`,
        docType: 'CREDIT_NOTE',
        status: 'POSTED',
        docDate: oldDate,
        branchId,
        warehouseId,
        customerId,
        totalBase: 100,
        createdById: userId,
        createdAt: oldDate,
      },
    });
    const protectedAudit = await prisma.auditLog.create({
      data: {
        companyId,
        userId,
        userName: 'Storage Tester',
        action: 'PROTECTED_FISCAL_EVENT',
        entityType: 'SalesDocument',
        entityId: protectedInv.id,
        createdAt: oldDate,
      },
    });

    // Concurrent lock check: simulate active lock
    await prisma.storageManagementPolicy.update({
      where: { companyId },
      data: { lockToken: 'active-test-lock', lockAcquiredAt: new Date() },
    });
    const skippedLock = await runAutomaticStorageCleanup({
      companyId,
      triggerType: 'CRON',
      onlyWhenThresholdExceeded: false,
    });
    expect(skippedLock.status).toBe('SKIPPED');
    await prisma.storageManagementPolicy.update({
      where: { companyId },
      data: { lockToken: null, lockAcquiredAt: null },
    });

    // Execute real cleanup
    const res = await runAutomaticStorageCleanup({
      companyId,
      triggerType: 'MANUAL',
      onlyWhenThresholdExceeded: false,
      triggeredById: userId,
      triggeredByName: 'Storage Tester',
    });

    expect(res.status).toBe('COMPLETED');
    expect(res.backupVerified).toBe(true);
    expect(res.backupExternalKey).toBeTruthy();
    expect(res.tempRecordsCleared).toBeGreaterThanOrEqual(3);
    expect(res.quotationsArchived).toBe(1);
    expect(res.attachmentsOffloaded).toBe(1);

    // Verify external backup file is readable and decrypts cleanly
    const extBak = await getExternalObject({ key: res.backupExternalKey! });
    const parsedBundle = JSON.parse(extBak.body.toString('utf8')) as {
      checksumSha256: string;
      encryptedPayload: string | Record<string, unknown>;
    };
    const encStr =
      typeof parsedBundle.encryptedPayload === 'string'
        ? parsedBundle.encryptedPayload
        : JSON.stringify(parsedBundle.encryptedPayload);
    const decrypted = decryptPayload(encStr);
    expect(sha256Hex(decrypted)).toBe(parsedBundle.checksumSha256);

    // Verify temp records cleared
    expect(await prisma.userSession.findUnique({ where: { id: expSession.id } })).toBeNull();
    expect(await prisma.companySecurityApproval.findUnique({ where: { id: expApproval.id } })).toBeNull();
    expect(await prisma.notification.findUnique({ where: { id: oldReadNotif.id } })).toBeNull();

    // Verify old quotation archived externally + ArchivedRecordRef created + removed from active table
    expect(await prisma.salesDocument.findUnique({ where: { id: oldQuote.id } })).toBeNull();
    const ref = await prisma.archivedRecordRef.findUnique({
      where: {
        companyId_recordType_originalId: {
          companyId,
          recordType: 'QUOTATION',
          originalId: oldQuote.id,
        },
      },
    });
    expect(ref).not.toBeNull();
    expect(ref?.docNumber).toBe(oldQuote.docNumber);
    const archivedJson = await getExternalObject({
      key: ref!.externalStorageKey,
      bucket: ref!.externalBucket,
    });
    expect(archivedJson.checksumSha256).toBe(ref!.checksumSha256);
    expect(archivedJson.body.toString('utf8')).toContain(oldQuote.docNumber);

    // Verify attachment offloaded externally & retrievable
    const attRow = await prisma.documentAttachment.findUnique({ where: { id: oldAtt.id } });
    expect(attRow?.dataUrl).toBe('');
    expect(attRow?.offloadedAt).not.toBeNull();
    expect(attRow?.externalStorageKey).toBeTruthy();
    const extAtt = await getExternalObject({
      key: attRow!.externalStorageKey!,
      bucket: attRow!.externalBucket,
    });
    expect(extAtt.body.toString('utf8')).toBe(sampleDataUrl);
    expect(extAtt.checksumSha256).toBe(attRow!.checksumSha256);

    // Verify PROTECTED accounting & audit records remain 100% intact
    expect(await prisma.salesDocument.findUnique({ where: { id: protectedInv.id } })).not.toBeNull();
    expect(await prisma.salesDocument.findUnique({ where: { id: protectedCreditNote.id } })).not.toBeNull();
    expect(await prisma.auditLog.findUnique({ where: { id: protectedAudit.id } })).not.toBeNull();
  });
});
