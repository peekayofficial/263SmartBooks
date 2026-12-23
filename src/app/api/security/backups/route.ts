import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { decryptPayload, encryptPayload, sha256Hex } from '@/lib/crypto';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('COMPANY_MANAGEMENT', 'VIEW');
    const [backups, errorLogs] = await Promise.all([
      prisma.companyBackup.findMany({
        where: { companyId: ctx.company.id },
        select: {
          id: true,
          version: true,
          label: true,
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
    ]);

    return NextResponse.json({
      backups,
      errorLogs,
      health: {
        encryption: 'AES-256-GCM',
        integrityHash: 'SHA-256',
        tlsInTransit: true,
        databaseIsolated: true,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const backupActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('CREATE'),
    label: z.string().optional(),
    backupType: z.enum(['MANUAL', 'AUTO_DAILY']).default('MANUAL'),
  }),
  z.object({
    action: z.literal('RESTORE'),
    backupId: z.string(),
  }),
  z.object({
    action: z.literal('EXPORT'),
    backupId: z.string(),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('COMPANY_MANAGEMENT', 'CONFIGURE');
    const body = backupActionSchema.parse(await req.json());

    if (body.action === 'CREATE') {
      const [
        company,
        branches,
        warehouses,
        currencies,
        exchangeRates,
        taxCodes,
        accounts,
        fiscalPeriods,
        documentSequences,
        categories,
        products,
        stockLevels,
        customers,
        suppliers,
        employees,
        approvalRules,
        salesDocsCount,
        journalCount,
        lastBackup,
      ] = await Promise.all([
        prisma.company.findUnique({ where: { id: ctx.company.id } }),
        prisma.branch.findMany({ where: { companyId: ctx.company.id } }),
        prisma.warehouse.findMany({ where: { companyId: ctx.company.id } }),
        prisma.currency.findMany({ where: { companyId: ctx.company.id } }),
        prisma.exchangeRate.findMany({ where: { companyId: ctx.company.id } }),
        prisma.taxCode.findMany({ where: { companyId: ctx.company.id } }),
        prisma.account.findMany({ where: { companyId: ctx.company.id } }),
        prisma.fiscalPeriod.findMany({ where: { companyId: ctx.company.id } }),
        prisma.documentSequence.findMany({ where: { companyId: ctx.company.id } }),
        prisma.category.findMany({ where: { companyId: ctx.company.id } }),
        prisma.product.findMany({ where: { companyId: ctx.company.id } }),
        prisma.stockLevel.findMany({ where: { companyId: ctx.company.id } }),
        prisma.customer.findMany({ where: { companyId: ctx.company.id } }),
        prisma.supplier.findMany({ where: { companyId: ctx.company.id } }),
        prisma.employee.findMany({ where: { companyId: ctx.company.id } }),
        prisma.approvalRule.findMany({ where: { companyId: ctx.company.id } }),
        prisma.salesDocument.count({ where: { companyId: ctx.company.id } }),
        prisma.journalEntry.count({ where: { companyId: ctx.company.id } }),
        prisma.companyBackup.findFirst({
          where: { companyId: ctx.company.id },
          orderBy: { version: 'desc' },
          select: { version: true },
        }),
      ]);

      const snapshot = {
        schemaVersion: '263smartbooks-v2',
        exportedAt: new Date().toISOString(),
        companyId: ctx.company.id,
        company,
        branches,
        warehouses,
        currencies,
        exchangeRates,
        taxCodes,
        accounts,
        fiscalPeriods,
        documentSequences,
        categories,
        products,
        stockLevels,
        customers,
        suppliers,
        employees,
        approvalRules,
      };

      const plaintext = JSON.stringify(snapshot);
      const checksumSha256 = sha256Hex(plaintext);
      const encryptedPayload = encryptPayload(plaintext);
      const nextVersion = (lastBackup?.version ?? 0) + 1;

      const recordCountsJson = {
        branches: branches.length,
        accounts: accounts.length,
        products: products.length,
        customers: customers.length,
        suppliers: suppliers.length,
        employees: employees.length,
        salesDocsCount,
        journalCount,
      };

      const created = await prisma.companyBackup.create({
        data: {
          companyId: ctx.company.id,
          version: nextVersion,
          label:
            body.label?.trim() ||
            `v${nextVersion} — ${body.backupType === 'AUTO_DAILY' ? 'Automated Daily Snapshot' : 'Manual Encrypted Backup'}`,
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
          backupType: true,
          checksumSha256: true,
          recordCountsJson: true,
          sizeBytes: true,
          createdByName: true,
          createdAt: true,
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
        details: { checksumSha256, sizeBytes: created.sizeBytes, recordCountsJson },
      });

      return NextResponse.json({ backup: created }, { status: 201 });
    }

    const backupRow = await prisma.companyBackup.findFirst({
      where: { id: body.backupId, companyId: ctx.company.id },
    });
    if (!backupRow) {
      return NextResponse.json({ error: 'Backup snapshot not found.' }, { status: 404 });
    }

    if (body.action === 'EXPORT') {
      return NextResponse.json({
        filename: `263smartbooks-backup-v${backupRow.version}.sb263bak.json`,
        version: backupRow.version,
        checksumSha256: backupRow.checksumSha256,
        encryptedBundle: JSON.parse(backupRow.encryptedPayload),
      });
    }

    // RESTORE with SHA-256 tamper verification
    const plaintext = decryptPayload(backupRow.encryptedPayload);
    const computedHash = sha256Hex(plaintext);
    if (computedHash !== backupRow.checksumSha256) {
      return NextResponse.json(
        { error: 'Backup integrity check failed (SHA-256 checksum mismatch).' },
        { status: 422 }
      );
    }

    const parsed = JSON.parse(plaintext) as {
      companyId: string;
      company: Record<string, unknown> | null;
      fiscalPeriods: { id: string; status: 'OPEN' | 'CLOSED' }[];
      documentSequences: { id: string; nextNumber: number; prefix: string }[];
      products: { id: string; sellingPrice: number | string; wholesalePrice: number | string; retailPrice: number | string; minStockLevel: number | string; maxStockLevel: number | string; isActive: boolean }[];
      customers: { id: string; name: string; creditLimit: number | string; paymentTermsDays: number; isActive: boolean }[];
      approvalRules: { id: string; enabled: boolean; thresholdBase: number | string; preventSelfApproval: boolean }[];
    };

    if (parsed.companyId !== ctx.company.id) {
      return NextResponse.json(
        { error: 'Cross-tenant restore blocked: backup belongs to another company.' },
        { status: 403 }
      );
    }

    await prisma.$transaction(async (tx) => {
      if (parsed.company) {
        await tx.company.update({
          where: { id: ctx.company.id },
          data: {
            name: String(parsed.company.name),
            tradingName: (parsed.company.tradingName as string | null) ?? null,
            allowNegativeStock: Boolean(parsed.company.allowNegativeStock),
            vatEnabled: Boolean(parsed.company.vatEnabled),
            defaultTaxRate: Number(parsed.company.defaultTaxRate ?? 15),
            securitySettingsJson: (parsed.company.securitySettingsJson as object) ?? undefined,
          },
        });
      }

      for (const fp of parsed.fiscalPeriods ?? []) {
        await tx.fiscalPeriod.updateMany({
          where: { id: fp.id, companyId: ctx.company.id },
          data: { status: fp.status },
        });
      }

      for (const p of parsed.products ?? []) {
        await tx.product.updateMany({
          where: { id: p.id, companyId: ctx.company.id },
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
          where: { id: c.id, companyId: ctx.company.id },
          data: {
            name: c.name,
            creditLimit: Number(c.creditLimit),
            paymentTermsDays: c.paymentTermsDays,
            isActive: c.isActive,
          },
        });
      }

      for (const ar of parsed.approvalRules ?? []) {
        await tx.approvalRule.updateMany({
          where: { id: ar.id, companyId: ctx.company.id },
          data: {
            enabled: ar.enabled,
            thresholdBase: Number(ar.thresholdBase),
            preventSelfApproval: ar.preventSelfApproval,
          },
        });
      }

      await tx.companyBackup.update({
        where: { id: backupRow.id },
        data: { restoredAt: new Date() },
      });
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
      details: { checksumVerified: true },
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
