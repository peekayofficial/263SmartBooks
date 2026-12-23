import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { hasModulePermission, requireModuleAuth } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('CUSTOMER_ACCOUNTS', 'VIEW', { allowReadOnlyLookup: true });
    const canRead =
      hasModulePermission(ctx, 'CUSTOMER_ACCOUNTS', 'VIEW') ||
      hasModulePermission(ctx, 'POS', 'VIEW') ||
      hasModulePermission(ctx, 'QUOTATIONS', 'VIEW') ||
      hasModulePermission(ctx, 'TAX_INVOICES', 'VIEW') ||
      hasModulePermission(ctx, 'RECEIPTS', 'VIEW');
    if (!canRead) {
      return NextResponse.json({ error: 'Access denied: Customer Accounts.' }, { status: 403 });
    }
    const customerId = req.nextUrl.searchParams.get('id');

    if (customerId) {
      const [customer, documents, posSales, payments] = await Promise.all([
        prisma.customer.findFirst({
          where: { id: customerId, companyId: ctx.company.id },
        }),
        prisma.salesDocument.findMany({
          where: {
            companyId: ctx.company.id,
            customerId,
            docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE', 'QUOTATION', 'SALES_ORDER', 'PROFORMA', 'DELIVERY_NOTE'] },
          },
          orderBy: { docDate: 'desc' },
        }),
        prisma.posSale.findMany({
          where: { companyId: ctx.company.id, customerId },
          include: { payments: true },
          orderBy: { saleDate: 'desc' },
        }),
        prisma.customerPayment.findMany({
          where: { companyId: ctx.company.id, customerId },
          include: { allocations: true },
          orderBy: { paymentDate: 'desc' },
        }),
      ]);
      if (!customer) {
        return NextResponse.json({ error: 'Customer not found.' }, { status: 404 });
      }
      const mappedDocs = [
        ...documents.map((d) => ({
          ...d,
          totalForeign: Number(d.totalForeign),
          amountPaidForeign: Number(d.amountPaidForeign),
          balanceForeign: Number(d.balanceForeign),
          totalBase: Number(d.totalBase),
        })),
        ...posSales.map((p) => {
          const isCredit = p.payments.some((pay) => pay.paymentMethod === 'CREDIT_ACCOUNT');
          const totalF = Number(p.totalForeign);
          return {
            id: `pos-${p.id}`,
            docNumber: p.receiptNumber,
            docType: p.saleType === 'REFUND' ? 'CREDIT_NOTE' : 'TAX_INVOICE',
            docDate: p.saleDate,
            totalForeign: totalF,
            amountPaidForeign: isCredit ? 0 : totalF,
            balanceForeign: isCredit ? totalF : 0,
            totalBase: Number(p.totalBase),
            currencyCode: p.currencyCode,
            status: p.saleType === 'REFUND' ? 'POSTED' : isCredit ? 'POSTED' : 'PAID',
          };
        }),
      ].sort((a, b) => new Date(b.docDate).getTime() - new Date(a.docDate).getTime());

      return NextResponse.json({
        customer: {
          ...customer,
          creditLimit: Number(customer.creditLimit),
          currentBalanceBase: Number(customer.currentBalanceBase),
        },
        documents: mappedDocs,
        payments: payments.map((p) => ({
          ...p,
          amountForeign: Number(p.amountForeign),
          amountBase: Number(p.amountBase),
        })),
      });
    }

    const customers = await prisma.customer.findMany({
      where: { companyId: ctx.company.id },
      orderBy: { code: 'asc' },
    });

    return NextResponse.json({
      customers: customers.map((c) => ({
        ...c,
        creditLimit: Number(c.creditLimit),
        currentBalanceBase: Number(c.currentBalanceBase),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const customerSchema = z.object({
  code: z.string().min(2),
  name: z.string().min(2),
  contactName: z.string().optional().nullable(),
  email: z.string().optional().nullable(),
  phone: z.string().optional().nullable(),
  mobile: z.string().optional().nullable(),
  billingAddress: z.string().optional().nullable(),
  physicalAddress: z.string().optional().nullable(),
  taxNumber: z.string().optional().nullable(),
  vatNumber: z.string().optional().nullable(),
  categoryName: z.string().optional().nullable(),
  priceLevel: z.enum(['RETAIL', 'WHOLESALE']).default('RETAIL'),
  currencyCode: z.string().default('USD'),
  creditLimit: z.number().min(0).default(0),
  paymentTermsDays: z.number().int().min(0).default(30),
  salespersonCode: z.string().optional().nullable(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('CUSTOMER_ACCOUNTS', 'CREATE');
    const body = customerSchema.parse(await req.json());

    const customer = await prisma.customer.create({
      data: {
        companyId: ctx.company.id,
        code: body.code.toUpperCase().trim(),
        name: body.name.trim(),
        contactName: body.contactName ?? null,
        email: body.email ?? null,
        phone: body.phone ?? null,
        mobile: body.mobile ?? null,
        billingAddress: body.billingAddress ?? null,
        physicalAddress: body.physicalAddress ?? null,
        taxNumber: body.taxNumber ?? null,
        vatNumber: body.vatNumber ?? null,
        categoryName: body.categoryName ?? null,
        priceLevel: body.priceLevel,
        currencyCode: body.currencyCode,
        creditLimit: body.creditLimit,
        paymentTermsDays: body.paymentTermsDays,
        salespersonCode: body.salespersonCode ?? null,
      },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      userName: ctx.user.name,
      action: 'CREATE_CUSTOMER',
      entityType: 'Customer',
      entityId: customer.id,
      reference: customer.code,
      details: { name: customer.name },
    });

    return NextResponse.json({ customer }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('CUSTOMER_ACCOUNTS', 'EDIT');
    const body = (await req.json()) as { id: string } & Partial<z.infer<typeof customerSchema>> & {
      isActive?: boolean;
    };
    const updated = await prisma.customer.update({
      where: { id: body.id, companyId: ctx.company.id },
      data: {
        name: body.name,
        contactName: body.contactName,
        email: body.email,
        phone: body.phone,
        mobile: body.mobile,
        billingAddress: body.billingAddress,
        physicalAddress: body.physicalAddress,
        taxNumber: body.taxNumber,
        vatNumber: body.vatNumber,
        categoryName: body.categoryName,
        priceLevel: body.priceLevel,
        currencyCode: body.currencyCode,
        creditLimit: body.creditLimit,
        paymentTermsDays: body.paymentTermsDays,
        salespersonCode: body.salespersonCode,
        isActive: body.isActive,
      },
    });
    return NextResponse.json({ customer: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
