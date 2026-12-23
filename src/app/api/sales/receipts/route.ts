import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PaymentMethod } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { postCustomerReceipt } from '@/lib/accounting/sales-posting';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('RECEIPTS', 'VIEW');
    const payments = await prisma.customerPayment.findMany({
      where: { companyId: ctx.company.id },
      include: {
        customer: { select: { id: true, code: true, name: true } },
        bankAccount: { select: { id: true, bankName: true, accountName: true } },
        allocations: {
          include: {
            salesDocument: { select: { id: true, docNumber: true, totalForeign: true } },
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
        unallocatedBase: Number(p.unallocatedBase),
        allocations: p.allocations.map((a) => ({
          ...a,
          amountForeign: Number(a.amountForeign),
          amountBase: Number(a.amountBase),
          fxGainLossBase: Number(a.fxGainLossBase),
        })),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const receiptSchema = z.object({
  customerId: z.string(),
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
        salesDocumentId: z.string(),
        amountForeign: z.number().positive(),
      })
    )
    .optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('RECEIPTS', 'POST');
    const body = receiptSchema.parse(await req.json());

    if (body.overrideExchangeRate && !ctx.permissions.canChangeExchangeRates) {
      return NextResponse.json(
        { error: 'Permission denied: cannot override exchange rates.' },
        { status: 403 }
      );
    }

    const payment = await prisma.$transaction((tx) =>
      postCustomerReceipt(tx, {
        companyId: ctx.company.id,
        userId: ctx.user.id,
        userName: ctx.user.name,
        customerId: body.customerId,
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
