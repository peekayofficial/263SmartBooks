import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('BANKING', 'VIEW');
    const bankAccountId = req.nextUrl.searchParams.get('bankAccountId');

    const [bankAccounts, statementLines, cashbookLines] = await Promise.all([
      prisma.bankAccount.findMany({
        where: { companyId: ctx.company.id },
        include: { glAccount: { select: { id: true, code: true, name: true } } },
        orderBy: [{ isDefault: 'desc' }, { bankName: 'asc' }],
      }),
      prisma.bankStatementLine.findMany({
        where: {
          companyId: ctx.company.id,
          ...(bankAccountId ? { bankAccountId } : {}),
        },
        orderBy: { txDate: 'desc' },
        take: 150,
      }),
      prisma.journalLine.findMany({
        where: {
          journalEntry: { companyId: ctx.company.id, status: 'POSTED' },
          account: { subType: 'Cash & Bank' },
        },
        include: {
          account: { select: { id: true, code: true, name: true } },
          journalEntry: {
            select: { id: true, entryNumber: true, entryDate: true, reference: true, description: true },
          },
        },
        orderBy: { journalEntry: { entryDate: 'desc' } },
        take: 150,
      }),
    ]);

    return NextResponse.json({
      bankAccounts: bankAccounts.map((b) => ({
        ...b,
        openingBalance: Number(b.openingBalance),
        currentBalance: Number(b.currentBalance),
      })),
      statementLines: statementLines.map((s) => ({ ...s, amount: Number(s.amount) })),
      cashbookLines: cashbookLines.map((c) => ({
        ...c,
        debitBase: Number(c.debitBase),
        creditBase: Number(c.creditBase),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const bankingActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ADD_STATEMENT_LINE'),
    bankAccountId: z.string(),
    txDate: z.string(),
    description: z.string().min(2),
    reference: z.string().optional(),
    amount: z.number(),
  }),
  z.object({
    action: z.literal('RECONCILE'),
    statementLineId: z.string(),
    journalEntryId: z.string().optional(),
  }),
  z.object({
    action: z.literal('ADD_BANK_ACCOUNT'),
    bankName: z.string().min(2),
    accountName: z.string().min(2),
    accountNumber: z.string().min(3),
    currencyCode: z.string().default('USD'),
    accountId: z.string(),
    openingBalance: z.number().default(0),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json();
    const mod = raw?.action === 'RECONCILE' ? 'BANK_RECONCILIATION' : 'BANKING';
    const ctx = await requireModuleAuth(mod, 'POST');
    const body = bankingActionSchema.parse(raw);

    if (body.action === 'ADD_BANK_ACCOUNT') {
      const bank = await prisma.bankAccount.create({
        data: {
          companyId: ctx.company.id,
          accountId: body.accountId,
          bankName: body.bankName,
          accountName: body.accountName,
          accountNumber: body.accountNumber,
          currencyCode: body.currencyCode,
          openingBalance: body.openingBalance,
          currentBalance: body.openingBalance,
        },
      });
      return NextResponse.json({ bankAccount: bank }, { status: 201 });
    }

    if (body.action === 'ADD_STATEMENT_LINE') {
      const line = await prisma.bankStatementLine.create({
        data: {
          companyId: ctx.company.id,
          bankAccountId: body.bankAccountId,
          txDate: new Date(body.txDate),
          description: body.description,
          reference: body.reference ?? null,
          amount: body.amount,
        },
      });
      return NextResponse.json({ statementLine: line }, { status: 201 });
    }

    const updated = await prisma.bankStatementLine.update({
      where: { id: body.statementLineId, companyId: ctx.company.id },
      data: {
        isReconciled: true,
        matchedJournalEntryId: body.journalEntryId ?? null,
        reconciledAt: new Date(),
      },
    });
    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      userName: ctx.user.name,
      action: 'BANK_RECONCILE',
      entityType: 'BankStatementLine',
      entityId: updated.id,
      reference: updated.reference ?? updated.description,
    });
    return NextResponse.json({ statementLine: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
