import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PosIntegrationStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { hasModulePermission, requireModuleAuth } from '@/lib/auth';
import {
  executePosSaleWithIntegration,
  posSalePayloadSchema,
  summarizePaymentBuckets,
} from '@/lib/accounting/pos-integration';
import { recordAudit } from '@/lib/audit';
import { round2, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('GENERAL_LEDGER', 'VIEW', { allowReadOnlyLookup: true });
    const canView =
      hasModulePermission(ctx, 'GENERAL_LEDGER', 'VIEW') ||
      hasModulePermission(ctx, 'JOURNALS', 'VIEW') ||
      hasModulePermission(ctx, 'FINANCIAL_REPORTS', 'VIEW') ||
      hasModulePermission(ctx, 'POS', 'VIEW');
    if (!canView) {
      return NextResponse.json(
        { error: 'Access denied: POS & Accounting Integration dashboard requires GL, Reports, or POS view permission.' },
        { status: 403 }
      );
    }

    const fromStr = req.nextUrl.searchParams.get('from');
    const toStr = req.nextUrl.searchParams.get('to');
    const branchId = req.nextUrl.searchParams.get('branchId') || undefined;
    const statusParam = req.nextUrl.searchParams.get('status') || undefined;
    const q = (req.nextUrl.searchParams.get('q') ?? '').trim().toLowerCase();

    const fromDate = fromStr ? new Date(`${fromStr}T00:00:00.000Z`) : new Date('2026-01-01T00:00:00.000Z');
    const toDate = toStr ? new Date(`${toStr}T23:59:59.999Z`) : new Date('2026-12-31T23:59:59.999Z');

    const branchScope =
      ctx.branchAccessMode === 'RESTRICTED' &&
      ctx.role !== 'SYSTEM_ADMIN' &&
      ctx.role !== 'BUSINESS_OWNER'
        ? { branchId: { in: ctx.allowedBranchIds } }
        : branchId
          ? { branchId }
          : {};

    const validStatuses: PosIntegrationStatus[] = ['SYNCED', 'PENDING', 'FAILED', 'RESOLVED'];
    const statusFilter =
      statusParam && validStatuses.includes(statusParam as PosIntegrationStatus)
        ? (statusParam as PosIntegrationStatus)
        : undefined;

    const [events, sales, branches] = await Promise.all([
      prisma.posIntegrationEvent.findMany({
        where: {
          companyId: ctx.company.id,
          createdAt: { gte: fromDate, lte: toDate },
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(branchId ? { branchId } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 250,
      }),
      prisma.posSale.findMany({
        where: {
          companyId: ctx.company.id,
          saleDate: { gte: fromDate, lte: toDate },
          ...branchScope,
        },
        include: {
          branch: { select: { id: true, code: true, name: true } },
          payments: true,
        },
        orderBy: { saleDate: 'desc' },
      }),
      prisma.branch.findMany({
        where: { companyId: ctx.company.id },
        select: { id: true, code: true, name: true },
      }),
    ]);

    const journalIds = Array.from(
      new Set(sales.map((s) => s.journalEntryId).filter((id): id is string => Boolean(id)))
    );
    const journals = journalIds.length
      ? await prisma.journalEntry.findMany({
          where: { id: { in: journalIds }, companyId: ctx.company.id },
          include: { lines: true },
        })
      : [];
    const journalMap = new Map(journals.map((j) => [j.id, j]));
    const branchMap = new Map(branches.map((b) => [b.id, `${b.code} — ${b.name}`]));

    // Separate Cash, Bank/Card/ZIPIT, Mobile Money, On-Account + Daily POS vs GL Reconciliation
    let cashTotalBase = 0;
    let bankTotalBase = 0;
    let mobileMoneyTotalBase = 0;
    let creditTotalBase = 0;
    let vatOutputBase = 0;
    let totalPosNetBase = 0;
    let totalGlPostedBase = 0;
    let unlinkedPosCount = 0;
    let unbalancedJournalCount = 0;

    type DayRow = {
      key: string;
      date: string;
      branchId: string;
      branchName: string;
      posCount: number;
      posVoidedCount: number;
      posGrossSalesBase: number;
      posRefundsBase: number;
      posNetBase: number;
      posVatBase: number;
      glPostedBase: number;
      cashBase: number;
      bankBase: number;
      mobileMoneyBase: number;
      creditBase: number;
      varianceBase: number;
      status: 'MATCHED' | 'VARIANCE';
    };

    const dailyMap = new Map<string, DayRow>();

    for (const s of sales) {
      const dayKey = s.saleDate.toISOString().slice(0, 10);
      const mapKey = `${dayKey}__${s.branchId}`;
      const row = dailyMap.get(mapKey) ?? {
        key: mapKey,
        date: dayKey,
        branchId: s.branchId,
        branchName: s.branch ? `${s.branch.code} — ${s.branch.name}` : 'Main',
        posCount: 0,
        posVoidedCount: 0,
        posGrossSalesBase: 0,
        posRefundsBase: 0,
        posNetBase: 0,
        posVatBase: 0,
        glPostedBase: 0,
        cashBase: 0,
        bankBase: 0,
        mobileMoneyBase: 0,
        creditBase: 0,
        varianceBase: 0,
        status: 'MATCHED' as const,
      };

      if (s.status === 'VOIDED') {
        row.posVoidedCount += 1;
        // Voided sales must have a REVERSED original journal in 263 Accounts
        const je = s.journalEntryId ? journalMap.get(s.journalEntryId) : null;
        if (!je || je.status !== 'REVERSED') {
          unlinkedPosCount += 1;
        }
        dailyMap.set(mapKey, row);
        continue;
      }

      const sign = s.saleType === 'REFUND' ? -1 : 1;
      const saleBase = round2(sign * toNum(s.totalBase));
      const vatBase = round2(sign * toNum(s.taxForeign) * toNum(s.exchangeRate));

      row.posCount += 1;
      if (sign > 0) row.posGrossSalesBase = round2(row.posGrossSalesBase + toNum(s.totalBase));
      else row.posRefundsBase = round2(row.posRefundsBase + toNum(s.totalBase));
      row.posNetBase = round2(row.posNetBase + saleBase);
      row.posVatBase = round2(row.posVatBase + vatBase);

      totalPosNetBase = round2(totalPosNetBase + saleBase);
      vatOutputBase = round2(vatOutputBase + vatBase);

      const buckets = summarizePaymentBuckets(
        s.payments.map((p) => ({
          paymentMethod: p.paymentMethod,
          amountBase: sign * toNum(p.amountBase),
        }))
      );
      row.cashBase = round2(row.cashBase + buckets.cashBase);
      row.bankBase = round2(row.bankBase + buckets.bankBase);
      row.mobileMoneyBase = round2(row.mobileMoneyBase + buckets.mobileMoneyBase);
      row.creditBase = round2(row.creditBase + buckets.creditBase);

      cashTotalBase = round2(cashTotalBase + buckets.cashBase);
      bankTotalBase = round2(bankTotalBase + buckets.bankBase);
      mobileMoneyTotalBase = round2(mobileMoneyTotalBase + buckets.mobileMoneyBase);
      creditTotalBase = round2(creditTotalBase + buckets.creditBase);

      const je = s.journalEntryId ? journalMap.get(s.journalEntryId) : null;
      if (!je) {
        unlinkedPosCount += 1;
      } else {
        const drSum = round2(je.lines.reduce((sum, l) => sum + toNum(l.debitBase), 0));
        const crSum = round2(je.lines.reduce((sum, l) => sum + toNum(l.creditBase), 0));
        if (Math.abs(drSum - crSum) >= 0.02) {
          unbalancedJournalCount += 1;
        }
        if (je.status === 'POSTED') {
          row.glPostedBase = round2(row.glPostedBase + saleBase);
          totalGlPostedBase = round2(totalGlPostedBase + saleBase);
        }
      }

      dailyMap.set(mapKey, row);
    }

    const dailyReconciliation = Array.from(dailyMap.values())
      .map((r) => {
        const variance = round2(r.posNetBase - r.glPostedBase);
        return {
          ...r,
          varianceBase: variance,
          status: Math.abs(variance) < 0.02 ? ('MATCHED' as const) : ('VARIANCE' as const),
        };
      })
      .sort((a, b) => b.date.localeCompare(a.date));

    const allCounts = await prisma.posIntegrationEvent.groupBy({
      by: ['status'],
      where: { companyId: ctx.company.id },
      _count: { id: true },
    });
    const countMap = new Map(allCounts.map((c) => [c.status, c._count.id]));

    let formattedEvents = events.map((ev) => ({
      ...ev,
      branchName: ev.branchId ? branchMap.get(ev.branchId) ?? 'Main' : 'Unassigned',
      totalBase: Number(ev.totalBase),
      taxBase: Number(ev.taxBase),
      cashBase: Number(ev.cashBase),
      bankBase: Number(ev.bankBase),
      mobileMoneyBase: Number(ev.mobileMoneyBase),
      creditBase: Number(ev.creditBase),
    }));

    if (q) {
      formattedEvents = formattedEvents.filter(
        (ev) =>
          (ev.receiptNumber ?? '').toLowerCase().includes(q) ||
          (ev.clientTxId ?? '').toLowerCase().includes(q) ||
          (ev.journalEntryNumber ?? '').toLowerCase().includes(q) ||
          (ev.lastError ?? '').toLowerCase().includes(q) ||
          ev.eventType.toLowerCase().includes(q)
      );
    }

    return NextResponse.json({
      summary: {
        syncedCount: countMap.get('SYNCED') ?? 0,
        pendingCount: countMap.get('PENDING') ?? 0,
        failedCount: countMap.get('FAILED') ?? 0,
        resolvedCount: countMap.get('RESOLVED') ?? 0,
        totalPosNetBase,
        totalGlPostedBase,
        reconciliationVarianceBase: round2(totalPosNetBase - totalGlPostedBase),
        cashTotalBase,
        bankTotalBase,
        mobileMoneyTotalBase,
        creditTotalBase,
        vatOutputBase,
        unlinkedPosCount,
        unbalancedJournalCount,
      },
      dailyReconciliation,
      events: formattedEvents,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const integrationActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('POST_POS_TRANSACTION'),
    sale: posSalePayloadSchema,
  }),
  z.object({
    action: z.literal('RECONCILE_BACKFILL'),
  }),
  z.object({
    action: z.literal('RETRY_EVENT'),
    eventId: z.string(),
  }),
  z.object({
    action: z.literal('RESOLVE_EVENT'),
    eventId: z.string(),
    resolutionNotes: z.string().min(4),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json();

    if (raw?.action === 'POST_POS_TRANSACTION') {
      const ctx = await requireModuleAuth('POS', 'CREATE');
      const body = integrationActionSchema.parse(raw);
      if (body.action !== 'POST_POS_TRANSACTION') throw new Error('Invalid action');
      const out = await executePosSaleWithIntegration({ ctx, saleReq: body.sale });
      return NextResponse.json(
        { ok: true, sale: out.sale, deduplicated: out.deduplicated },
        { status: out.deduplicated ? 200 : 201 }
      );
    }

    if (raw?.action === 'RESOLVE_EVENT') {
      const ctx = await requireModuleAuth('JOURNALS', 'APPROVE', { allowReadOnlyLookup: true });
      const canResolve =
        ctx.role === 'SYSTEM_ADMIN' ||
        ctx.role === 'BUSINESS_OWNER' ||
        ctx.role === 'FINANCE_MANAGER' ||
        ctx.role === 'ACCOUNTANT' ||
        hasModulePermission(ctx, 'JOURNALS', 'APPROVE') ||
        hasModulePermission(ctx, 'SYSTEM_SETTINGS', 'CONFIGURE');
      if (!canResolve) {
        return NextResponse.json(
          { error: 'Manager, Accountant, or Administrator approval required to resolve integration errors.' },
          { status: 403 }
        );
      }

      const body = integrationActionSchema.parse(raw);
      if (body.action !== 'RESOLVE_EVENT') throw new Error('Invalid action');

      const ev = await prisma.posIntegrationEvent.findFirst({
        where: { id: body.eventId, companyId: ctx.company.id },
      });
      if (!ev) {
        return NextResponse.json({ error: 'Integration event not found.' }, { status: 404 });
      }

      const updated = await prisma.posIntegrationEvent.update({
        where: { id: ev.id },
        data: {
          status: 'RESOLVED',
          resolutionNotes: body.resolutionNotes.trim(),
          resolvedById: ctx.user.id,
          resolvedByName: ctx.user.name,
          resolvedAt: new Date(),
        },
      });

      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'GENERAL_LEDGER',
        action: 'INTEGRATION_EVENT_RESOLVED',
        entityType: 'PosIntegrationEvent',
        entityId: updated.id,
        reference: updated.receiptNumber ?? updated.clientTxId ?? updated.id,
        details: { notes: body.resolutionNotes },
      });

      return NextResponse.json({ ok: true, event: updated });
    }

    if (raw?.action === 'RETRY_EVENT') {
      const ctx = await requireModuleAuth('POS', 'CREATE', { allowReadOnlyLookup: true });
      const canRetry =
        ctx.role === 'SYSTEM_ADMIN' ||
        ctx.role === 'BUSINESS_OWNER' ||
        ctx.role === 'FINANCE_MANAGER' ||
        ctx.role === 'ACCOUNTANT' ||
        ctx.role === 'SALES_MANAGER' ||
        hasModulePermission(ctx, 'JOURNALS', 'POST') ||
        hasModulePermission(ctx, 'POS', 'CREATE');
      if (!canRetry) {
        return NextResponse.json({ error: 'Permission denied to retry POS sync.' }, { status: 403 });
      }

      const body = integrationActionSchema.parse(raw);
      if (body.action !== 'RETRY_EVENT') throw new Error('Invalid action');

      const ev = await prisma.posIntegrationEvent.findFirst({
        where: { id: body.eventId, companyId: ctx.company.id },
      });
      if (!ev) {
        return NextResponse.json({ error: 'Integration event not found.' }, { status: 404 });
      }
      if (ev.status === 'SYNCED') {
        return NextResponse.json({ ok: true, deduplicated: true, message: 'Event is already synced to 263 Accounts.' });
      }
      if (!ev.payloadJson) {
        return NextResponse.json({ error: 'No stored POS transaction payload available to retry.' }, { status: 400 });
      }

      const parsedSale = posSalePayloadSchema.parse(ev.payloadJson);
      const result = await executePosSaleWithIntegration({
        ctx,
        saleReq: parsedSale,
        existingEventId: ev.id,
      });

      return NextResponse.json({
        ok: true,
        deduplicated: result.deduplicated,
        sale: result.sale,
      });
    }

    // RECONCILE_BACKFILL
    const ctx = await requireModuleAuth('GENERAL_LEDGER', 'VIEW', { allowReadOnlyLookup: true });
    const canRecon =
      ctx.role === 'SYSTEM_ADMIN' ||
      ctx.role === 'BUSINESS_OWNER' ||
      ctx.role === 'FINANCE_MANAGER' ||
      ctx.role === 'ACCOUNTANT' ||
      hasModulePermission(ctx, 'GENERAL_LEDGER', 'VIEW') ||
      hasModulePermission(ctx, 'POS', 'VIEW');
    if (!canRecon) {
      return NextResponse.json({ error: 'Access denied.' }, { status: 403 });
    }

    const [sales, existingEvents] = await Promise.all([
      prisma.posSale.findMany({
        where: { companyId: ctx.company.id },
        include: { payments: true },
        orderBy: { saleDate: 'desc' },
        take: 500,
      }),
      prisma.posIntegrationEvent.findMany({
        where: { companyId: ctx.company.id },
        select: { posSaleId: true, clientTxId: true },
      }),
    ]);

    const seenSaleIds = new Set(existingEvents.map((e) => e.posSaleId).filter(Boolean));
    const journalIds = Array.from(
      new Set(sales.map((s) => s.journalEntryId).filter((id): id is string => Boolean(id)))
    );
    const journals = journalIds.length
      ? await prisma.journalEntry.findMany({
          where: { id: { in: journalIds }, companyId: ctx.company.id },
          select: { id: true, entryNumber: true },
        })
      : [];
    const journalNumMap = new Map(journals.map((j) => [j.id, j.entryNumber]));

    let createdEvents = 0;
    let unmatchedSales = 0;

    for (const s of sales) {
      if (seenSaleIds.has(s.id)) continue;
      const sign = s.saleType === 'REFUND' ? -1 : 1;
      const buckets = summarizePaymentBuckets(
        s.payments.map((p) => ({
          paymentMethod: p.paymentMethod,
          amountBase: sign * toNum(p.amountBase),
        }))
      );
      const hasJe = Boolean(s.journalEntryId);
      if (!hasJe) unmatchedSales += 1;

      try {
        await prisma.posIntegrationEvent.create({
          data: {
            companyId: ctx.company.id,
            branchId: s.branchId,
            posSaleId: s.id,
            receiptNumber: s.receiptNumber,
            clientTxId: s.clientTxId ?? `backfill_${s.id}`,
            eventType: s.saleType === 'REFUND' ? 'POS_REFUND' : 'POS_SALE',
            status: hasJe ? 'SYNCED' : 'FAILED',
            journalEntryId: s.journalEntryId,
            journalEntryNumber: s.journalEntryId ? journalNumMap.get(s.journalEntryId) ?? null : null,
            totalBase: round2(sign * toNum(s.totalBase)),
            taxBase: round2(sign * toNum(s.taxForeign) * toNum(s.exchangeRate)),
            ...buckets,
            lastError: hasJe ? null : 'POS transaction has no linked General Ledger Journal Entry.',
            syncedAt: hasJe ? s.createdAt : null,
          },
        });
        createdEvents += 1;
      } catch {
        // Ignore unique conflict on parallel reconciliation
      }
    }

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'GENERAL_LEDGER',
      action: 'POS_GL_RECONCILIATION',
      entityType: 'PosIntegrationEvent',
      entityId: ctx.company.id,
      details: { createdEvents, unmatchedSales, scannedSales: sales.length },
    });

    return NextResponse.json({
      ok: true,
      scannedSales: sales.length,
      createdEvents,
      unmatchedSales,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
