import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { round2, toNum } from '@/lib/money';

export interface ResolvedRate {
  currencyCode: string;
  unitsPerBase: number; // e.g., 27.50 ZiG per 1 USD
  rateToBase: number;   // e.g., 1 / 27.50 = 0.03636364 USD per 1 ZiG
}

/**
 * Resolves the historical exchange rate effective on or before `asOfDate`.
 * Never mutates past transactions when rates change later.
 */
export async function resolveExchangeRate(
  companyId: string,
  currencyCode: string,
  asOfDate: Date = new Date(),
  overrideUnitsPerBase?: number | null,
  tx?: Prisma.TransactionClient
): Promise<ResolvedRate> {
  const client = tx ?? prisma;
  const company = await client.company.findUnique({
    where: { id: companyId },
    select: { baseCurrencyCode: true },
  });
  const baseCode = company?.baseCurrencyCode ?? 'USD';

  if (currencyCode.toUpperCase() === baseCode.toUpperCase()) {
    return {
      currencyCode: baseCode,
      unitsPerBase: 1,
      rateToBase: 1,
    };
  }

  if (overrideUnitsPerBase && overrideUnitsPerBase > 0) {
    return {
      currencyCode,
      unitsPerBase: overrideUnitsPerBase,
      rateToBase: Number((1 / overrideUnitsPerBase).toFixed(8)),
    };
  }

  const rateRow = await client.exchangeRate.findFirst({
    where: {
      companyId,
      currencyCode,
      effectiveDate: { lte: asOfDate },
    },
    orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
  });

  if (!rateRow) {
    const fallbackRow = await client.exchangeRate.findFirst({
      where: { companyId, currencyCode },
      orderBy: [{ effectiveDate: 'asc' }],
    });
    if (!fallbackRow) {
      throw new Error(`No exchange rate configured for ${currencyCode}`);
    }
    return {
      currencyCode,
      unitsPerBase: toNum(fallbackRow.unitsPerBase),
      rateToBase: toNum(fallbackRow.rateToBase),
    };
  }

  return {
    currencyCode,
    unitsPerBase: toNum(rateRow.unitsPerBase),
    rateToBase: toNum(rateRow.rateToBase),
  };
}

export function convertForeignToBase(foreignAmount: number, rateToBase: number): number {
  return round2(foreignAmount * rateToBase);
}

export function convertBaseToForeign(baseAmount: number, unitsPerBase: number): number {
  return round2(baseAmount * unitsPerBase);
}
