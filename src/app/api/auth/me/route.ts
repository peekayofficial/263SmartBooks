import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getAuthContext, setSessionCookie } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { formatCompanyTermsSnapshot, getCompanyTerms } from '@/lib/services/terms-service';

export async function GET() {
  try {
    const ctx = await getAuthContext();
    if (!ctx) {
      return NextResponse.json({ authenticated: false }, { status: 401 });
    }

    const [allBranches, warehouses, currencies, latestRates, taxCodes, bankAccounts, companies, companyTerms] =
      await Promise.all([
        prisma.branch.findMany({
          where: { companyId: ctx.company.id, isActive: true },
          orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
        }),
        prisma.warehouse.findMany({
          where: { companyId: ctx.company.id, isActive: true },
          orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
        }),
        prisma.currency.findMany({
          where: { companyId: ctx.company.id, isActive: true },
          orderBy: [{ isBase: 'desc' }, { code: 'asc' }],
        }),
        prisma.exchangeRate.findMany({
          where: { companyId: ctx.company.id },
          orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
        }),
        prisma.taxCode.findMany({
          where: { companyId: ctx.company.id, isActive: true },
          orderBy: [{ isDefault: 'desc' }, { code: 'asc' }],
        }),
        prisma.bankAccount.findMany({
          where: { companyId: ctx.company.id, isActive: true },
          orderBy: [{ isDefault: 'desc' }, { bankName: 'asc' }],
        }),
        ctx.isPlatformAdmin
          ? prisma.company
              .findMany({
                select: {
                  id: true,
                  name: true,
                  tradingName: true,
                  databaseName: true,
                  fiscalYear: true,
                  isCurrentFiscalYear: true,
                  companyGroupKey: true,
                  baseCurrencyCode: true,
                  isSuspended: true,
                },
                orderBy: [{ isCurrentFiscalYear: 'desc' }, { createdAt: 'desc' }],
                take: 100,
              })
              .then((all) =>
                all.map((c) => ({
                  role: 'SYSTEM_ADMIN',
                  company: c,
                }))
              )
          : prisma.companyUser.findMany({
              where: { userId: ctx.user.id },
              include: {
                company: {
                  select: {
                    id: true,
                    name: true,
                    tradingName: true,
                    databaseName: true,
                    fiscalYear: true,
                    isCurrentFiscalYear: true,
                    companyGroupKey: true,
                    baseCurrencyCode: true,
                    isSuspended: true,
                  },
                },
              },
              orderBy: [{ company: { isCurrentFiscalYear: 'desc' } }, { company: { fiscalYear: 'desc' } }],
            }),
        getCompanyTerms(ctx.company.id),
      ]);

    const branches =
      ctx.branchAccessMode === 'RESTRICTED' &&
      ctx.role !== 'SYSTEM_ADMIN' &&
      ctx.role !== 'BUSINESS_OWNER'
        ? allBranches.filter((b) => ctx.allowedBranchIds.includes(b.id))
        : allBranches;

    const rateByCode: Record<string, { unitsPerBase: number; rateToBase: number }> = {};
    for (const r of latestRates) {
      if (!rateByCode[r.currencyCode]) {
        rateByCode[r.currencyCode] = {
          unitsPerBase: Number(r.unitsPerBase),
          rateToBase: Number(r.rateToBase),
        };
      }
    }

    const termsList = companyTerms.map((t) => ({
      id: t.id,
      sortOrder: t.sortOrder,
      title: t.title,
      body: t.body,
      isSystemDefault: t.isSystemDefault,
    }));
    const termsText = formatCompanyTermsSnapshot(termsList);

    return NextResponse.json({
      authenticated: true,
      ...ctx,
      company: {
        ...ctx.company,
        termsList,
        termsText,
      },
      branches,
      warehouses,
      currencies: currencies.map((c) => ({
        ...c,
        unitsPerBase: rateByCode[c.code]?.unitsPerBase ?? 1,
        rateToBase: rateByCode[c.code]?.rateToBase ?? 1,
      })),
      taxCodes: taxCodes.map((t) => ({ ...t, rate: Number(t.rate) })),
      bankAccounts: bankAccounts.map((b) => ({
        ...b,
        openingBalance: Number(b.openingBalance),
        currentBalance: Number(b.currentBalance),
      })),
      companies: companies.map((cu) => ({
        id: cu.company.id,
        name: cu.company.tradingName || cu.company.name,
        databaseName:
          cu.company.databaseName ||
          `${cu.company.name.replace(/[^a-zA-Z0-9]/g, '')}${cu.company.fiscalYear}`,
        fiscalYear: cu.company.fiscalYear,
        isCurrentFiscalYear: cu.company.isCurrentFiscalYear,
        baseCurrencyCode: cu.company.baseCurrencyCode,
        isSuspended: cu.company.isSuspended,
        role: cu.role,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { companyId } = (await req.json()) as { companyId: string };
    const membership = await prisma.companyUser.findUnique({
      where: { companyId_userId: { companyId, userId: ctx.user.id } },
    });
    const targetExists = ctx.isPlatformAdmin
      ? await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } })
      : null;
    if (!membership && !targetExists) {
      await prisma.systemErrorLog.create({
        data: {
          companyId: ctx.company.id,
          userId: ctx.user.id,
          route: '/api/auth/me',
          severity: 'SECURITY',
          message: `Blocked cross-company switch attempt to ${companyId}`,
          ipAddress: ctx.ipAddress,
        },
      });
      return NextResponse.json({ error: 'No access to target company' }, { status: 403 });
    }
    await setSessionCookie(
      {
        userId: ctx.user.id,
        companyId,
        email: ctx.user.email,
        name: ctx.user.name,
        username: ctx.user.username,
      },
      { createSessionRecord: true }
    );
    return NextResponse.json({ ok: true, companyId });
  } catch (err) {
    return handleApiError(err);
  }
}
