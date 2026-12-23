import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PaymentMethod } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { assertBranchAccess, requireModuleAuth } from '@/lib/auth';
import { nextDocumentNumber } from '@/lib/sequence';
import { convertForeignToBase, resolveExchangeRate } from '@/lib/accounting/currency';
import { getSystemAccount, postJournalEntry } from '@/lib/accounting/ledger';
import { recordAudit } from '@/lib/audit';
import { round2 } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('JOURNALS', 'VIEW');
    const expenses = await prisma.expense.findMany({
      where: { companyId: ctx.company.id },
      include: {
        glAccount: { select: { id: true, code: true, name: true } },
        bankAccount: { select: { id: true, bankName: true, accountName: true } },
        branch: { select: { id: true, code: true, name: true } },
      },
      orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
      take: 150,
    });

    return NextResponse.json({
      expenses: expenses.map((e) => ({
        ...e,
        subtotal: Number(e.subtotal),
        taxAmount: Number(e.taxAmount),
        totalAmount: Number(e.totalAmount),
        baseTotal: Number(e.baseTotal),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const createExpenseSchema = z.object({
  expenseDate: z.string(),
  branchId: z.string().optional().nullable(),
  accountId: z.string(),
  bankAccountId: z.string().optional().nullable(),
  payee: z.string().min(2),
  description: z.string().min(2),
  currencyCode: z.string().default('USD'),
  subtotal: z.number().positive(),
  taxRate: z.number().min(0).max(100).default(0),
  paymentMethod: z.nativeEnum(PaymentMethod).default('BANK_TRANSFER'),
  reference: z.string().optional().nullable(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('JOURNALS', 'POST');
    const body = createExpenseSchema.parse(await req.json());
    await assertBranchAccess(ctx, body.branchId);

    const expense = await prisma.$transaction(async (tx) => {
      const expenseDate = new Date(body.expenseDate);
      const rateInfo = await resolveExchangeRate(ctx.company.id, body.currencyCode, expenseDate, null, tx);
      const subtotal = round2(body.subtotal);
      const taxAmount = round2(subtotal * (body.taxRate / 100));
      const totalAmount = round2(subtotal + taxAmount);

      const subtotalBase = convertForeignToBase(subtotal, rateInfo.rateToBase);
      const taxBase = convertForeignToBase(taxAmount, rateInfo.rateToBase);
      const baseTotal = round2(subtotalBase + taxBase);

      const expenseNumber = await nextDocumentNumber(tx, ctx.company.id, 'EXPENSE');

      let creditAccountId: string;
      if (body.bankAccountId) {
        const bank = await tx.bankAccount.findFirst({
          where: { id: body.bankAccountId, companyId: ctx.company.id },
        });
        if (!bank) throw new Error('Bank account not found.');
        creditAccountId = bank.accountId;
        await tx.bankAccount.update({
          where: { id: bank.id },
          data: { currentBalance: { decrement: baseTotal } },
        });
      } else if (body.paymentMethod === 'CASH') {
        creditAccountId = (await getSystemAccount(tx, ctx.company.id, 'CASH_ON_HAND')).id;
      } else {
        creditAccountId = (await getSystemAccount(tx, ctx.company.id, 'BANK_DEFAULT')).id;
      }

      const lines = [
        {
          accountId: body.accountId,
          description: `${body.payee}: ${body.description}`,
          currencyCode: body.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          debitForeign: subtotal,
          debitBase: subtotalBase,
          creditBase: 0,
          branchId: body.branchId ?? null,
        },
        {
          accountId: creditAccountId,
          description: `Expense Payment ${expenseNumber}`,
          currencyCode: body.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          creditForeign: totalAmount,
          debitBase: 0,
          creditBase: baseTotal,
          branchId: body.branchId ?? null,
        },
      ];
      if (taxBase > 0) {
        const vatIn = await getSystemAccount(tx, ctx.company.id, 'VAT_INPUT');
        lines.push({
          accountId: vatIn.id,
          description: `VAT Input - ${expenseNumber}`,
          currencyCode: body.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          debitForeign: taxAmount,
          debitBase: taxBase,
          creditBase: 0,
          branchId: body.branchId ?? null,
        });
      }

      const je = await postJournalEntry(tx, {
        companyId: ctx.company.id,
        entryDate: expenseDate,
        reference: expenseNumber,
        description: `Expense ${expenseNumber} - ${body.payee}`,
        sourceType: 'EXPENSE',
        sourceId: expenseNumber,
        currencyCode: body.currencyCode,
        exchangeRate: rateInfo.rateToBase,
        createdById: ctx.user.id,
        lines,
      });

      const created = await tx.expense.create({
        data: {
          companyId: ctx.company.id,
          expenseNumber,
          expenseDate,
          branchId: body.branchId ?? null,
          accountId: body.accountId,
          bankAccountId: body.bankAccountId ?? null,
          payee: body.payee,
          description: body.description,
          currencyCode: body.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          subtotal,
          taxAmount,
          totalAmount,
          baseTotal,
          paymentMethod: body.paymentMethod,
          reference: body.reference ?? null,
          journalEntryId: je.id,
          createdById: ctx.user.id,
        },
      });

      await recordAudit(
        {
          companyId: ctx.company.id,
          userId: ctx.user.id,
          userName: ctx.user.name,
          action: 'POST_EXPENSE',
          entityType: 'Expense',
          entityId: created.id,
          reference: expenseNumber,
          details: { payee: body.payee, baseTotal },
        },
        tx
      );

      return created;
    });

    return NextResponse.json({ expense }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
