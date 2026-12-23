import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { getSystemAccount, postJournalEntry } from '@/lib/accounting/ledger';
import { recordAudit } from '@/lib/audit';
import { round2, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('GENERAL_LEDGER', 'VIEW');
    const [assets, budgets, accounts] = await Promise.all([
      prisma.fixedAsset.findMany({
        where: { companyId: ctx.company.id },
        orderBy: { assetCode: 'asc' },
      }),
      prisma.budget.findMany({
        where: { companyId: ctx.company.id },
        include: { account: { select: { id: true, code: true, name: true, type: true } } },
        orderBy: [{ fiscalYear: 'desc' }, { month: 'asc' }],
      }),
      prisma.account.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        orderBy: { code: 'asc' },
      }),
    ]);

    return NextResponse.json({
      assets: assets.map((a) => ({
        ...a,
        costBase: Number(a.costBase),
        salvageValueBase: Number(a.salvageValueBase),
        accumulatedDepreciationBase: Number(a.accumulatedDepreciationBase),
        netBookValueBase: Number(a.netBookValueBase),
      })),
      budgets: budgets.map((b) => ({
        ...b,
        budgetAmountBase: Number(b.budgetAmountBase),
      })),
      accounts,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ADD_ASSET'),
    assetCode: z.string().min(2),
    name: z.string().min(2),
    category: z.string().min(2),
    acquisitionDate: z.string(),
    costBase: z.number().positive(),
    salvageValueBase: z.number().min(0).default(0),
    usefulLifeMonths: z.number().int().positive(),
  }),
  z.object({
    action: z.literal('DEPRECIATE_MONTH'),
    assetId: z.string(),
    depreciationDate: z.string(),
  }),
  z.object({
    action: z.literal('UPSERT_BUDGET'),
    name: z.string().default('2026 Annual Operating Budget'),
    fiscalYear: z.number().int(),
    accountId: z.string(),
    month: z.number().int().min(1).max(12),
    budgetAmountBase: z.number().min(0),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('GENERAL_LEDGER', 'POST');
    const body = actionSchema.parse(await req.json());

    if (body.action === 'ADD_ASSET') {
      const assetAcc = await prisma.account.findFirst({
        where: { companyId: ctx.company.id, systemRole: 'FIXED_ASSET' },
      });
      const accumAcc = await prisma.account.findFirst({
        where: { companyId: ctx.company.id, systemRole: 'ACCUM_DEPRECIATION' },
      });
      const depExpAcc = await prisma.account.findFirst({
        where: { companyId: ctx.company.id, systemRole: 'DEPRECIATION_EXPENSE' },
      });
      if (!assetAcc || !accumAcc || !depExpAcc) {
        return NextResponse.json({ error: 'Fixed Asset GL control accounts not configured.' }, { status: 400 });
      }
      const asset = await prisma.fixedAsset.create({
        data: {
          companyId: ctx.company.id,
          assetCode: body.assetCode.toUpperCase().trim(),
          name: body.name.trim(),
          category: body.category.trim(),
          acquisitionDate: new Date(body.acquisitionDate),
          costBase: body.costBase,
          salvageValueBase: body.salvageValueBase,
          usefulLifeMonths: body.usefulLifeMonths,
          netBookValueBase: body.costBase,
          assetAccountId: assetAcc.id,
          accumDepAccountId: accumAcc.id,
          depExpAccountId: depExpAcc.id,
        },
      });
      return NextResponse.json({ asset }, { status: 201 });
    }

    if (body.action === 'DEPRECIATE_MONTH') {
      const updated = await prisma.$transaction(async (tx) => {
        const asset = await tx.fixedAsset.findFirst({
          where: { id: body.assetId, companyId: ctx.company.id },
        });
        if (!asset) throw new Error('Fixed asset not found.');
        const depreciable = Math.max(0, toNum(asset.costBase) - toNum(asset.salvageValueBase));
        const monthlyDep = round2(depreciable / asset.usefulLifeMonths);
        const maxRemaining = round2(Math.max(0, toNum(asset.netBookValueBase) - toNum(asset.salvageValueBase)));
        const charge = Math.min(monthlyDep, maxRemaining);
        if (charge <= 0) throw new Error('Asset is already fully depreciated.');

        const depExp = await getSystemAccount(tx, ctx.company.id, 'DEPRECIATION_EXPENSE');
        const accumDep = await getSystemAccount(tx, ctx.company.id, 'ACCUM_DEPRECIATION');

        await postJournalEntry(tx, {
          companyId: ctx.company.id,
          entryDate: new Date(body.depreciationDate),
          reference: `DEP-${asset.assetCode}`,
          description: `Monthly Depreciation - ${asset.name}`,
          sourceType: 'DEPRECIATION',
          sourceId: asset.id,
          createdById: ctx.user.id,
          lines: [
            { accountId: depExp.id, debitBase: charge, creditBase: 0, description: `Depreciation: ${asset.name}` },
            { accountId: accumDep.id, debitBase: 0, creditBase: charge, description: `Accum. Dep: ${asset.name}` },
          ],
        });

        const nextAccum = round2(toNum(asset.accumulatedDepreciationBase) + charge);
        const nextNbv = round2(toNum(asset.costBase) - nextAccum);
        const res = await tx.fixedAsset.update({
          where: { id: asset.id },
          data: {
            accumulatedDepreciationBase: nextAccum,
            netBookValueBase: nextNbv,
            lastDepreciatedAt: new Date(body.depreciationDate),
          },
        });
        await recordAudit(
          {
            companyId: ctx.company.id,
            userId: ctx.user.id,
            userName: ctx.user.name,
            action: 'RUN_DEPRECIATION',
            entityType: 'FixedAsset',
            entityId: asset.id,
            reference: asset.assetCode,
            details: { charge, nextNbv },
          },
          tx
        );
        return res;
      });
      return NextResponse.json({ asset: updated });
    }

    const budget = await prisma.budget.upsert({
      where: {
        companyId_fiscalYear_accountId_month: {
          companyId: ctx.company.id,
          fiscalYear: body.fiscalYear,
          accountId: body.accountId,
          month: body.month,
        },
      },
      update: {
        budgetAmountBase: body.budgetAmountBase,
        name: body.name,
      },
      create: {
        companyId: ctx.company.id,
        name: body.name,
        fiscalYear: body.fiscalYear,
        accountId: body.accountId,
        month: body.month,
        budgetAmountBase: body.budgetAmountBase,
      },
    });
    return NextResponse.json({ budget });
  } catch (err) {
    return handleApiError(err);
  }
}
