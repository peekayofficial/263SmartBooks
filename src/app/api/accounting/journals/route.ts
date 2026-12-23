import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { JournalSource } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { checkRequiresApproval } from '@/lib/security';
import { postJournalEntry, reverseJournalEntry } from '@/lib/accounting/ledger';
import { resolveExchangeRate, convertForeignToBase } from '@/lib/accounting/currency';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('JOURNALS', 'VIEW');
    const accountId = req.nextUrl.searchParams.get('accountId');
    const sourceType = req.nextUrl.searchParams.get('sourceType');
    const from = req.nextUrl.searchParams.get('from');
    const to = req.nextUrl.searchParams.get('to');

    const entries = await prisma.journalEntry.findMany({
      where: {
        companyId: ctx.company.id,
        ...(sourceType ? { sourceType: sourceType as JournalSource } : {}),
        ...(from || to
          ? {
              entryDate: {
                ...(from ? { gte: new Date(from) } : {}),
                ...(to ? { lte: new Date(to) } : {}),
              },
            }
          : {}),
        ...(accountId ? { lines: { some: { accountId } } } : {}),
      },
      include: {
        lines: {
          include: {
            account: { select: { id: true, code: true, name: true, type: true } },
          },
          orderBy: { lineNumber: 'asc' },
        },
        createdBy: { select: { id: true, name: true } },
      },
      orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });

    return NextResponse.json({
      entries: entries.map((e) => ({
        ...e,
        exchangeRate: Number(e.exchangeRate),
        totalDebitBase: Number(e.totalDebitBase),
        totalCreditBase: Number(e.totalCreditBase),
        lines: e.lines.map((l) => ({
          ...l,
          exchangeRate: Number(l.exchangeRate),
          debitForeign: Number(l.debitForeign),
          creditForeign: Number(l.creditForeign),
          debitBase: Number(l.debitBase),
          creditBase: Number(l.creditBase),
        })),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const journalRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('POST'),
    entryDate: z.string(),
    reference: z.string().optional(),
    description: z.string().min(2),
    sourceType: z.nativeEnum(JournalSource).default('MANUAL'),
    currencyCode: z.string().default('USD'),
    overrideExchangeRate: z.number().positive().optional().nullable(),
    lines: z
      .array(
        z.object({
          accountId: z.string(),
          description: z.string().optional(),
          debitForeign: z.number().min(0).default(0),
          creditForeign: z.number().min(0).default(0),
          branchId: z.string().optional().nullable(),
        })
      )
      .min(2),
  }),
  z.object({
    action: z.literal('REVERSE'),
    journalEntryId: z.string(),
    reason: z.string().min(3),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json();
    const isReverse = raw?.action === 'REVERSE';
    const ctx = await requireModuleAuth('JOURNALS', isReverse ? 'REVERSE' : 'POST');
    const body = journalRequestSchema.parse(raw);

    if (body.action === 'REVERSE') {
      const reversal = await prisma.$transaction(async (tx) => {
        const rev = await reverseJournalEntry(
          tx,
          ctx.company.id,
          body.journalEntryId,
          ctx.user.id,
          body.reason
        );
        await recordAudit(
          {
            companyId: ctx.company.id,
            userId: ctx.user.id,
            userName: ctx.user.name,
            action: 'REVERSE_JOURNAL',
            entityType: 'JournalEntry',
            entityId: rev.id,
            reference: rev.entryNumber,
            details: { originalEntryId: body.journalEntryId, reason: body.reason },
          },
          tx
        );
        return rev;
      });
      return NextResponse.json({ entry: reversal }, { status: 201 });
    }

    const entryDate = new Date(body.entryDate);
    const ratePreview = await resolveExchangeRate(
      ctx.company.id,
      body.currencyCode,
      entryDate,
      body.overrideExchangeRate
    );
    const totalBasePreview = body.lines.reduce(
      (s, l) => s + convertForeignToBase(l.debitForeign, ratePreview.rateToBase),
      0
    );
    const approvalCheck = await checkRequiresApproval({
      companyId: ctx.company.id,
      actionType: 'JOURNAL_ENTRY',
      amountBase: totalBasePreview,
      userRole: ctx.role,
    });
    if (approvalCheck.required) {
      const approval = await prisma.approvalRequest.create({
        data: {
          companyId: ctx.company.id,
          module: 'JOURNALS',
          actionType: 'JOURNAL_ENTRY',
          entityType: 'JournalEntry',
          reference: body.reference ?? body.description.slice(0, 30),
          amountBase: totalBasePreview,
          summary: `Manual Journal (${body.currencyCode}) total ${totalBasePreview.toFixed(2)}: ${body.description}`,
          payloadJson: body as object,
          requestedById: ctx.user.id,
          requestedByName: ctx.user.name,
        },
      });
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'JOURNALS',
        action: 'JOURNAL_SUBMITTED_FOR_APPROVAL',
        entityType: 'ApprovalRequest',
        entityId: approval.id,
        details: { amountBase: totalBasePreview },
      });
      return NextResponse.json(
        { pendingApproval: true, approvalRequest: approval },
        { status: 202 }
      );
    }

    const entry = await prisma.$transaction(async (tx) => {
      const rateInfo = await resolveExchangeRate(
        ctx.company.id,
        body.currencyCode,
        entryDate,
        body.overrideExchangeRate,
        tx
      );
      const posted = await postJournalEntry(tx, {
        companyId: ctx.company.id,
        entryDate,
        reference: body.reference,
        description: body.description,
        sourceType: body.sourceType,
        currencyCode: body.currencyCode,
        exchangeRate: rateInfo.rateToBase,
        createdById: ctx.user.id,
        lines: body.lines.map((l) => ({
          accountId: l.accountId,
          description: l.description,
          currencyCode: body.currencyCode,
          exchangeRate: rateInfo.rateToBase,
          debitForeign: l.debitForeign,
          creditForeign: l.creditForeign,
          debitBase: convertForeignToBase(l.debitForeign, rateInfo.rateToBase),
          creditBase: convertForeignToBase(l.creditForeign, rateInfo.rateToBase),
          branchId: l.branchId ?? null,
        })),
      });

      await recordAudit(
        {
          companyId: ctx.company.id,
          userId: ctx.user.id,
          userName: ctx.user.name,
          action: 'POST_MANUAL_JOURNAL',
          entityType: 'JournalEntry',
          entityId: posted.id,
          reference: posted.entryNumber,
          details: { totalDebitBase: Number(posted.totalDebitBase) },
        },
        tx
      );
      return posted;
    });

    return NextResponse.json({ entry }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
