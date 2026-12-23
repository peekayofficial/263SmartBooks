import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('TAX_MANAGEMENT', 'VIEW', { allowReadOnlyLookup: true });
    const [currencies, rates] = await Promise.all([
      prisma.currency.findMany({
        where: { companyId: ctx.company.id },
        orderBy: [{ isBase: 'desc' }, { code: 'asc' }],
      }),
      prisma.exchangeRate.findMany({
        where: { companyId: ctx.company.id },
        orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
        take: 100,
      }),
    ]);

    return NextResponse.json({
      baseCurrencyCode: ctx.company.baseCurrencyCode,
      currencies,
      rates: rates.map((r) => ({
        ...r,
        unitsPerBase: Number(r.unitsPerBase),
        rateToBase: Number(r.rateToBase),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const createCurrencyOrRateSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('CURRENCY'),
    code: z.string().min(2).max(6),
    name: z.string().min(2),
    symbol: z.string().min(1).max(6),
    unitsPerBase: z.number().positive(),
  }),
  z.object({
    kind: z.literal('RATE'),
    currencyCode: z.string().min(2).max(6),
    unitsPerBase: z.number().positive(),
    effectiveDate: z.string(),
    notes: z.string().optional(),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('TAX_MANAGEMENT', 'CONFIGURE');
    const body = createCurrencyOrRateSchema.parse(await req.json());

    if (body.kind === 'CURRENCY') {
      const code = body.code.toUpperCase().trim();
      const currency = await prisma.currency.create({
        data: {
          companyId: ctx.company.id,
          code,
          name: body.name.trim(),
          symbol: body.symbol,
          isBase: false,
        },
      });
      const rate = await prisma.exchangeRate.create({
        data: {
          companyId: ctx.company.id,
          currencyCode: code,
          unitsPerBase: body.unitsPerBase,
          rateToBase: Number((1 / body.unitsPerBase).toFixed(8)),
          effectiveDate: new Date(),
          source: 'MANUAL',
          notes: 'Initial currency setup',
        },
      });
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        userName: ctx.user.name,
        action: 'ADD_CURRENCY',
        entityType: 'Currency',
        entityId: currency.id,
        reference: code,
        details: { unitsPerBase: body.unitsPerBase },
      });
      return NextResponse.json({ currency, rate });
    }

    const rate = await prisma.exchangeRate.create({
      data: {
        companyId: ctx.company.id,
        currencyCode: body.currencyCode.toUpperCase().trim(),
        unitsPerBase: body.unitsPerBase,
        rateToBase: Number((1 / body.unitsPerBase).toFixed(8)),
        effectiveDate: new Date(body.effectiveDate),
        source: 'MANUAL_OVERRIDE',
        notes: body.notes ?? null,
      },
    });
    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      userName: ctx.user.name,
      action: 'UPDATE_EXCHANGE_RATE',
      entityType: 'ExchangeRate',
      entityId: rate.id,
      reference: rate.currencyCode,
      details: { unitsPerBase: body.unitsPerBase, effectiveDate: body.effectiveDate },
    });
    return NextResponse.json({ rate });
  } catch (err) {
    return handleApiError(err);
  }
}
