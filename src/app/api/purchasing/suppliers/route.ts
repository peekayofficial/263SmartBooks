import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { hasModulePermission, requireModuleAuth } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('SUPPLIER_ACCOUNTS', 'VIEW', { allowReadOnlyLookup: true });
    if (
      !hasModulePermission(ctx, 'SUPPLIER_ACCOUNTS', 'VIEW') &&
      !hasModulePermission(ctx, 'PURCHASES', 'VIEW') &&
      !hasModulePermission(ctx, 'SUPPLIER_INVOICES', 'VIEW') &&
      !hasModulePermission(ctx, 'SUPPLIER_PAYMENTS', 'VIEW')
    ) {
      return NextResponse.json({ error: 'Access denied: Supplier Accounts.' }, { status: 403 });
    }
    const supplierId = req.nextUrl.searchParams.get('id');

    if (supplierId) {
      const [supplier, documents, payments] = await Promise.all([
        prisma.supplier.findFirst({ where: { id: supplierId, companyId: ctx.company.id } }),
        prisma.purchaseDocument.findMany({
          where: { companyId: ctx.company.id, supplierId },
          orderBy: { docDate: 'desc' },
        }),
        prisma.supplierPayment.findMany({
          where: { companyId: ctx.company.id, supplierId },
          orderBy: { paymentDate: 'desc' },
        }),
      ]);
      if (!supplier) return NextResponse.json({ error: 'Supplier not found' }, { status: 404 });
      return NextResponse.json({
        supplier: { ...supplier, currentBalanceBase: Number(supplier.currentBalanceBase) },
        documents: documents.map((d) => ({
          ...d,
          totalForeign: Number(d.totalForeign),
          amountPaidForeign: Number(d.amountPaidForeign),
          balanceForeign: Number(d.balanceForeign),
          totalBase: Number(d.totalBase),
        })),
        payments: payments.map((p) => ({
          ...p,
          amountForeign: Number(p.amountForeign),
          amountBase: Number(p.amountBase),
        })),
      });
    }

    const suppliers = await prisma.supplier.findMany({
      where: { companyId: ctx.company.id },
      orderBy: { code: 'asc' },
    });

    return NextResponse.json({
      suppliers: suppliers.map((s) => ({
        ...s,
        currentBalanceBase: Number(s.currentBalanceBase),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const supplierSchema = z.object({
  code: z.string().min(2),
  name: z.string().min(2),
  contactName: z.string().optional().nullable(),
  email: z.string().optional().nullable(),
  phone: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  taxNumber: z.string().optional().nullable(),
  vatNumber: z.string().optional().nullable(),
  currencyCode: z.string().default('USD'),
  paymentTermsDays: z.number().int().min(0).default(30),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('SUPPLIER_ACCOUNTS', 'CREATE');
    const body = supplierSchema.parse(await req.json());

    const supplier = await prisma.supplier.create({
      data: {
        companyId: ctx.company.id,
        code: body.code.toUpperCase().trim(),
        name: body.name.trim(),
        contactName: body.contactName ?? null,
        email: body.email ?? null,
        phone: body.phone ?? null,
        address: body.address ?? null,
        taxNumber: body.taxNumber ?? null,
        vatNumber: body.vatNumber ?? null,
        currencyCode: body.currencyCode,
        paymentTermsDays: body.paymentTermsDays,
      },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      userName: ctx.user.name,
      action: 'CREATE_SUPPLIER',
      entityType: 'Supplier',
      entityId: supplier.id,
      reference: supplier.code,
      details: { name: supplier.name },
    });

    return NextResponse.json({ supplier }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
