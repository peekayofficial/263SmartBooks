import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';
import { getCompanyTerms } from '@/lib/services/terms-service';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('SYSTEM_SETTINGS', 'VIEW');
    const [company, branches, warehouses, sequences, taxCodes, bankAccounts, companyTerms] =
      await Promise.all([
        prisma.company.findUnique({ where: { id: ctx.company.id } }),
        prisma.branch.findMany({ where: { companyId: ctx.company.id }, orderBy: { code: 'asc' } }),
        prisma.warehouse.findMany({ where: { companyId: ctx.company.id }, orderBy: { code: 'asc' } }),
        prisma.documentSequence.findMany({ where: { companyId: ctx.company.id }, orderBy: { docType: 'asc' } }),
        prisma.taxCode.findMany({ where: { companyId: ctx.company.id }, orderBy: { code: 'asc' } }),
        prisma.bankAccount.findMany({ where: { companyId: ctx.company.id }, include: { glAccount: true } }),
        getCompanyTerms(ctx.company.id),
      ]);
    return NextResponse.json({
      company,
      branches,
      warehouses,
      sequences,
      taxCodes,
      bankAccounts,
      companyTerms,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const updateSettingsSchema = z.object({
  action: z.enum(['UPDATE_COMPANY', 'ADD_BRANCH', 'ADD_WAREHOUSE', 'UPDATE_TAX', 'UPDATE_SEQUENCE']).default('UPDATE_COMPANY'),
  payload: z.record(z.string(), z.unknown()),
});

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('SYSTEM_SETTINGS', 'CONFIGURE');
    const body = updateSettingsSchema.parse(await req.json());
    const p = body.payload;

    if (body.action === 'UPDATE_COMPANY') {
      const updated = await prisma.company.update({
        where: { id: ctx.company.id },
        data: {
          name: p.name ? String(p.name) : undefined,
          tradingName: p.tradingName !== undefined ? String(p.tradingName ?? '') : undefined,
          address1: p.address1 !== undefined ? String(p.address1 ?? '') : undefined,
          address2: p.address2 !== undefined ? String(p.address2 ?? '') : undefined,
          city: p.city !== undefined ? String(p.city ?? '') : undefined,
          country: p.country ? String(p.country) : undefined,
          phone: p.phone !== undefined ? String(p.phone ?? '') : undefined,
          email: p.email !== undefined ? String(p.email ?? '') : undefined,
          website: p.website !== undefined ? String(p.website ?? '') : undefined,
          taxNumber: p.taxNumber !== undefined ? String(p.taxNumber ?? '') : undefined,
          vatNumber: p.vatNumber !== undefined ? String(p.vatNumber ?? '') : undefined,
          logoUrl: p.logoUrl !== undefined ? (p.logoUrl ? String(p.logoUrl) : null) : undefined,
          allowNegativeStock:
            typeof p.allowNegativeStock === 'boolean' ? p.allowNegativeStock : undefined,
          vatEnabled: typeof p.vatEnabled === 'boolean' ? p.vatEnabled : undefined,
          defaultTaxRate:
            p.defaultTaxRate !== undefined ? Number(p.defaultTaxRate) : undefined,
          fiscalYearStartMonth:
            p.fiscalYearStartMonth !== undefined ? Number(p.fiscalYearStartMonth) : undefined,
          invoiceTemplateJson:
            p.invoiceTemplateJson !== undefined ? (p.invoiceTemplateJson as object) : undefined,
          zimraIntegrationMode: p.zimraIntegrationMode ? String(p.zimraIntegrationMode) : undefined,
        },
      });
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        userName: ctx.user.name,
        action: 'UPDATE_COMPANY_SETTINGS',
        entityType: 'Company',
        entityId: updated.id,
        reference: updated.name,
      });
      return NextResponse.json({ company: updated });
    }

    if (body.action === 'ADD_BRANCH') {
      const branch = await prisma.branch.create({
        data: {
          companyId: ctx.company.id,
          code: String(p.code).toUpperCase().trim(),
          name: String(p.name).trim(),
          address: p.address ? String(p.address) : null,
          phone: p.phone ? String(p.phone) : null,
        },
      });
      return NextResponse.json({ branch });
    }

    if (body.action === 'ADD_WAREHOUSE') {
      const warehouse = await prisma.warehouse.create({
        data: {
          companyId: ctx.company.id,
          code: String(p.code).toUpperCase().trim(),
          name: String(p.name).trim(),
          branchId: p.branchId ? String(p.branchId) : null,
          address: p.address ? String(p.address) : null,
        },
      });
      return NextResponse.json({ warehouse });
    }

    if (body.action === 'UPDATE_SEQUENCE') {
      const seq = await prisma.documentSequence.upsert({
        where: { companyId_docType: { companyId: ctx.company.id, docType: String(p.docType) } },
        update: {
          prefix: String(p.prefix),
          nextNumber: Number(p.nextNumber),
          padding: Number(p.padding ?? 5),
        },
        create: {
          companyId: ctx.company.id,
          docType: String(p.docType),
          prefix: String(p.prefix),
          nextNumber: Number(p.nextNumber ?? 1),
          padding: Number(p.padding ?? 5),
        },
      });
      return NextResponse.json({ sequence: seq });
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}
