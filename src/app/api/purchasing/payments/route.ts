import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PaymentMethod } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/auth';
import { postSupplierPayment } from '@/lib/accounting/purchasing-posting';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireAuth();
    const payments = await prisma.supplierPayment.findMany({
      where: { companyId: ctx.company.id },
      include: {
        supplier: { select: { id: true, code: true, name: true } },
        bankAccount: { select: { id: true, bankName: true, accountName: true } },
        allocations: {
          include: {
            purchaseDocument: { select: { id: true, docNumber: true } },
          },
        },
      },
      orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
      take: 150,
    });

    return NextResponse.json({
      payments: payments.map((p) => ({
        ...p,
        exchangeRate: Number(p.exchangeRate),
        amountForeign: Number(p.amountForeign),
        amountBase: Number(p.amountBase),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const paymentSchema = z.object({
  supplierId: z.string(),
  paymentDate: z.string(),
  bankAccountId: z.string().optional().nullable(),
  paymentMethod: z.nativeEnum(PaymentMethod),
  reference: z.string().optional().nullable(),
  currencyCode: z.string().default('USD'),
  overrideExchangeRate: z.number().positive().optional().nullable(),
  amountForeign: z.number().positive(),
  notes: z.string().optional().nullable(),
  allocations: z
    .array(
      z.object({
        purchaseDocumentId: z.string(),
        amountForeign: z.number().positive(),
      })
    )
    .optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth('canPostJournals');
    const body = paymentSchema.parse(await req.json());

    const payment = await prisma.$transaction((tx) =>
      postSupplierPayment(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        userName: ctx.user.name,
        supplierId: body.supplierId,
        paymentDate: new Date(body.paymentDate),
        bankAccountId: body.bankAccountId,
        paymentMethod: body.paymentMethod,
        reference: body.reference,
        currencyCode: body.currencyCode,
        overrideExchangeRate: body.overrideExchangeRate,
        amountForeign: body.amountForeign,
        notes: body.notes,
        allocations: body.allocations,
      })
    );

    return NextResponse.json({ payment }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
