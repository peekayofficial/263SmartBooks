import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PaymentMethod } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { checkRequiresApproval, createNotification } from '@/lib/security';
import { postSupplierPayment } from '@/lib/accounting/purchasing-posting';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('SUPPLIER_PAYMENTS', 'VIEW');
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
    const ctx = await requireModuleAuth('SUPPLIER_PAYMENTS', 'POST');
    const body = paymentSchema.parse(await req.json());

    const check = await checkRequiresApproval({
      companyId: ctx.company.id,
      actionType: 'SUPPLIER_PAYMENT',
      amountBase: body.amountForeign,
      userRole: ctx.role,
    });
    if (check.required) {
      const approval = await prisma.approvalRequest.create({
        data: {
          companyId: ctx.company.id,
          module: 'SUPPLIER_PAYMENTS',
          actionType: 'SUPPLIER_PAYMENT',
          entityType: 'SupplierPayment',
          reference: body.reference ?? 'SUPPLIER_PAYMENT',
          amountBase: body.amountForeign,
          summary: `Supplier payment (${body.currencyCode} ${body.amountForeign.toFixed(2)}) awaiting approval`,
          payloadJson: { ...body, userName: ctx.user.name } as object,
          requestedById: ctx.user.id,
          requestedByName: ctx.user.name,
        },
      });
      await createNotification({
        companyId: ctx.company.id,
        category: 'UNAPPROVED_TX',
        severity: 'WARN',
        title: 'Supplier Payment Pending Approval',
        message: `${ctx.user.name} submitted supplier payment of ${body.currencyCode} ${body.amountForeign.toFixed(2)} for approval.`,
        entityType: 'ApprovalRequest',
        entityId: approval.id,
      });
      return NextResponse.json({ pendingApproval: true, approvalRequest: approval }, { status: 202 });
    }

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
