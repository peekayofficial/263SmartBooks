import { NextRequest, NextResponse } from 'next/server';
import { PaymentMethod } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { assertBranchAccess, hasModulePermission, requireModuleAuth } from '@/lib/auth';
import { getAccountBalances } from '@/lib/accounting/ledger';
import { round2, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

function resolvePeriodRange(
  period: string,
  fromParam?: string | null,
  toParam?: string | null,
  tzOffsetMinutes?: number
) {
  const shiftMs = (tzOffsetMinutes ?? 0) * 60_000;
  const localNow = new Date(Date.now() + shiftMs);
  const y = localNow.getUTCFullYear();
  const m = localNow.getUTCMonth();
  const d = localNow.getUTCDate();
  const dow = localNow.getUTCDay();

  const makeUtcBound = (yy: number, mm: number, dd: number, endOfDay = false) =>
    new Date(
      Date.UTC(yy, mm, dd, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0) -
        shiftMs
    );

  let start = makeUtcBound(y, m, 1, false);
  let end = makeUtcBound(y, m + 1, 0, true);

  if (period === 'today') {
    start = makeUtcBound(y, m, d, false);
    end = makeUtcBound(y, m, d, true);
  } else if (period === 'week') {
    const diff = d - dow + (dow === 0 ? -6 : 1);
    start = makeUtcBound(y, m, diff, false);
    end = makeUtcBound(y, m, diff + 6, true);
  } else if (period === 'quarter') {
    const q = Math.floor(m / 3);
    start = makeUtcBound(y, q * 3, 1, false);
    end = makeUtcBound(y, q * 3 + 3, 0, true);
  } else if (period === 'year') {
    start = makeUtcBound(y, 0, 1, false);
    end = makeUtcBound(y, 11, 31, true);
  } else if (period === 'custom' && fromParam && toParam) {
    start = new Date(`${fromParam}T00:00:00`);
    end = new Date(`${toParam}T23:59:59.999`);
  }

  const todayStart = makeUtcBound(y, m, d, false);
  const todayEnd = makeUtcBound(y, m, d, true);

  const spanMs = Math.max(86_400_000, end.getTime() - start.getTime() + 1);
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(prevEnd.getTime() - spanMs + 1);

  return { start, end, prevStart, prevEnd, todayStart, todayEnd, activeYear: y };
}

function channelBucket(method: PaymentMethod): { key: string; label: string } {
  if (method === 'CASH') return { key: 'CASH', label: 'Cash' };
  if (method === 'ECOCASH' || method === 'ONEMONEY' || method === 'INNBUCKS' || method === 'MOBILE_MONEY') {
    return { key: 'MOBILE_MONEY', label: 'Mobile Money (EcoCash / InnBucks / OneMoney)' };
  }
  if (method === 'CREDIT_ACCOUNT') return { key: 'CREDIT', label: 'On Account (Credit)' };
  return { key: 'BANK', label: 'Bank / Card / ZIPIT' };
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('FINANCIAL_REPORTS', 'VIEW', {
      allowReadOnlyLookup: true,
    });
    const period =
      req.nextUrl.searchParams.get('period') ??
      req.nextUrl.searchParams.get('preset') ??
      'month';
    const fromParam = req.nextUrl.searchParams.get('from');
    const toParam = req.nextUrl.searchParams.get('to');
    const branchIdParam = req.nextUrl.searchParams.get('branchId');
    const tzParam = req.nextUrl.searchParams.get('tzOffset');
    const tzOffset = tzParam !== null && !Number.isNaN(Number(tzParam)) ? Number(tzParam) : 0;
    if (branchIdParam) await assertBranchAccess(ctx, branchIdParam);

    const branchScope =
      ctx.branchAccessMode === 'RESTRICTED' &&
      ctx.role !== 'SYSTEM_ADMIN' &&
      ctx.role !== 'BUSINESS_OWNER'
        ? branchIdParam && ctx.allowedBranchIds.includes(branchIdParam)
          ? { branchId: branchIdParam }
          : { branchId: { in: ctx.allowedBranchIds } }
        : branchIdParam
          ? { branchId: branchIdParam }
          : {};

    const canViewFinancials =
      ctx.permissions.canViewFinancialReports ||
      hasModulePermission(ctx, 'FINANCIAL_REPORTS', 'VIEW');

    const { start, end, prevStart, prevEnd, todayStart, todayEnd, activeYear } = resolvePeriodRange(
      period,
      fromParam,
      toParam,
      tzOffset
    );
    const now = new Date();

    const [
      salesDocs,
      posSales,
      prevSalesDocs,
      prevPosSales,
      todaySalesDocs,
      todayPosSales,
      openQuotesCount,
      purchaseDocs,
      expenses,
      customersCount,
      suppliersCount,
      customersAgg,
      suppliersAgg,
      products,
      bankAccounts,
      accountBalances,
      recentJournals,
      yearSalesDocs,
      yearPosSales,
      yearExpenses,
      customerPayments,
      allBranches,
      openShifts,
      pendingApprovalsCount,
      overdueInvoices,
      failedSyncCount,
      pendingSyncCount,
      unreadNotificationsCount,
      currentFiscalPeriod,
      latestBackup,
    ] = await Promise.all([
      prisma.salesDocument.findMany({
        where: {
          companyId: ctx.company.id,
          ...branchScope,
          docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE'] },
          status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
          docDate: { gte: start, lte: end },
        },
        include: {
          lines: true,
          customer: { select: { name: true, code: true } },
        },
        orderBy: { docDate: 'desc' },
      }),
      prisma.posSale.findMany({
        where: {
          companyId: ctx.company.id,
          ...branchScope,
          status: { not: 'VOIDED' },
          saleDate: { gte: start, lte: end },
        },
        include: {
          lines: true,
          payments: true,
          customer: { select: { name: true, code: true } },
        },
        orderBy: { saleDate: 'desc' },
      }),
      prisma.salesDocument.findMany({
        where: {
          companyId: ctx.company.id,
          ...branchScope,
          docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE'] },
          status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
          docDate: { gte: prevStart, lte: prevEnd },
        },
        select: { docType: true, totalBase: true, subtotalBase: true },
      }),
      prisma.posSale.findMany({
        where: {
          companyId: ctx.company.id,
          ...branchScope,
          status: { not: 'VOIDED' },
          saleDate: { gte: prevStart, lte: prevEnd },
        },
        select: { saleType: true, totalBase: true },
      }),
      prisma.salesDocument.findMany({
        where: {
          companyId: ctx.company.id,
          ...branchScope,
          docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE'] },
          status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
          docDate: { gte: todayStart, lte: todayEnd },
        },
        select: { docType: true, totalBase: true, subtotalBase: true },
      }),
      prisma.posSale.findMany({
        where: {
          companyId: ctx.company.id,
          ...branchScope,
          status: { not: 'VOIDED' },
          saleDate: { gte: todayStart, lte: todayEnd },
        },
        select: { saleType: true, totalBase: true },
      }),
      prisma.salesDocument.count({
        where: {
          companyId: ctx.company.id,
          ...branchScope,
          docType: 'QUOTATION',
          status: { in: ['DRAFT', 'SENT', 'POSTED', 'ACCEPTED'] },
        },
      }),
      canViewFinancials
        ? prisma.purchaseDocument.findMany({
            where: {
              companyId: ctx.company.id,
              ...branchScope,
              docType: { in: ['SUPPLIER_INVOICE', 'SUPPLIER_CREDIT_NOTE'] },
              status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
              docDate: { gte: start, lte: end },
            },
          })
        : Promise.resolve([]),
      canViewFinancials
        ? prisma.expense.findMany({
            where: {
              companyId: ctx.company.id,
              ...branchScope,
              status: 'POSTED',
              expenseDate: { gte: start, lte: end },
            },
          })
        : Promise.resolve([]),
      prisma.customer.count({ where: { companyId: ctx.company.id, isActive: true } }),
      prisma.supplier.count({ where: { companyId: ctx.company.id, isActive: true } }),
      canViewFinancials
        ? prisma.customer.aggregate({
            where: { companyId: ctx.company.id },
            _sum: { currentBalanceBase: true },
          })
        : Promise.resolve({ _sum: { currentBalanceBase: null } }),
      canViewFinancials
        ? prisma.supplier.aggregate({
            where: { companyId: ctx.company.id },
            _sum: { currentBalanceBase: true },
          })
        : Promise.resolve({ _sum: { currentBalanceBase: null } }),
      prisma.product.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        include: {
          stockLevels: { include: { warehouse: { select: { name: true, code: true } } } },
        },
      }),
      canViewFinancials
        ? prisma.bankAccount.findMany({
            where: { companyId: ctx.company.id, isActive: true },
          })
        : Promise.resolve([]),
      canViewFinancials
        ? getAccountBalances(ctx.company.id, { fromDate: start, toDate: end })
        : Promise.resolve([]),
      canViewFinancials
        ? prisma.journalEntry.findMany({
            where: { companyId: ctx.company.id, status: 'POSTED' },
            orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
            take: 12,
          })
        : Promise.resolve([]),
      prisma.salesDocument.findMany({
        where: {
          companyId: ctx.company.id,
          ...branchScope,
          docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE'] },
          status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
          docDate: {
            gte: new Date(activeYear, 0, 1),
            lte: new Date(activeYear, 11, 31, 23, 59, 59),
          },
        },
        select: { docType: true, docDate: true, totalBase: true, subtotalBase: true },
      }),
      prisma.posSale.findMany({
        where: {
          companyId: ctx.company.id,
          ...branchScope,
          status: { not: 'VOIDED' },
          saleDate: {
            gte: new Date(activeYear, 0, 1),
            lte: new Date(activeYear, 11, 31, 23, 59, 59),
          },
        },
        select: { saleType: true, saleDate: true, totalBase: true },
      }),
      canViewFinancials
        ? prisma.journalLine.findMany({
            where: {
              journalEntry: {
                companyId: ctx.company.id,
                status: 'POSTED',
                entryDate: {
                  gte: new Date(activeYear, 0, 1),
                  lte: new Date(activeYear, 11, 31, 23, 59, 59),
                },
              },
              account: { type: 'EXPENSE' },
            },
            include: { journalEntry: { select: { entryDate: true } } },
          })
        : Promise.resolve([]),
      prisma.customerPayment.findMany({
        where: {
          companyId: ctx.company.id,
          paymentDate: { gte: start, lte: end },
        },
        select: { paymentMethod: true, amountBase: true },
      }),
      prisma.branch.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        select: { id: true, code: true, name: true, isDefault: true },
        orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
      }),
      prisma.posShift.findMany({
        where: { companyId: ctx.company.id, ...branchScope, status: 'OPEN' },
        select: { id: true, openingFloatBase: true, totalSalesBase: true },
      }),
      prisma.approvalRequest.count({
        where: { companyId: ctx.company.id, status: 'PENDING' },
      }),
      prisma.salesDocument.findMany({
        where: {
          companyId: ctx.company.id,
          ...branchScope,
          docType: 'TAX_INVOICE',
          status: { in: ['POSTED', 'PARTIALLY_PAID'] },
          dueDate: { lt: now },
          balanceForeign: { gt: 0 },
        },
        select: { balanceForeign: true, exchangeRate: true },
      }),
      prisma.posIntegrationEvent.count({
        where: { companyId: ctx.company.id, ...branchScope, status: 'FAILED' },
      }),
      prisma.posIntegrationEvent.count({
        where: { companyId: ctx.company.id, ...branchScope, status: 'PENDING' },
      }),
      prisma.notification.count({
        where: { companyId: ctx.company.id, isRead: false },
      }),
      prisma.fiscalPeriod.findFirst({
        where: {
          companyId: ctx.company.id,
          startDate: { lte: now },
          endDate: { gte: now },
        },
        select: { name: true, status: true },
      }),
      prisma.companyBackup.findFirst({
        where: { companyId: ctx.company.id },
        orderBy: { createdAt: 'desc' },
        select: { label: true, createdAt: true },
      }),
    ]);

    // Sales & Number of Sales metrics (Invoices + POS)
    const invoiceSalesList = salesDocs.filter((d) => d.docType === 'TAX_INVOICE');
    const creditNoteList = salesDocs.filter((d) => d.docType === 'CREDIT_NOTE');
    const posSaleList = posSales.filter((s) => s.saleType === 'SALE');
    const posRefundList = posSales.filter((s) => s.saleType === 'REFUND');

    const invoiceSalesBase = round2(invoiceSalesList.reduce((s, d) => s + toNum(d.totalBase), 0));
    const creditNotesBase = round2(creditNoteList.reduce((s, d) => s + toNum(d.totalBase), 0));
    const posSalesBase = round2(posSaleList.reduce((s, d) => s + toNum(d.totalBase), 0));
    const posRefundsBase = round2(posRefundList.reduce((s, d) => s + toNum(d.totalBase), 0));

    const periodGrossSalesIncl = round2(invoiceSalesBase + posSalesBase);
    const periodReturnsIncl = round2(creditNotesBase + posRefundsBase);
    const periodNetSalesIncl = round2(periodGrossSalesIncl - periodReturnsIncl);

    const invoiceCount = invoiceSalesList.length;
    const posCount = posSaleList.length;
    const salesCount = invoiceCount + posCount;
    const returnsCount = creditNoteList.length + posRefundList.length;
    const avgSaleBase = salesCount > 0 ? round2(periodGrossSalesIncl / salesCount) : 0;

    // Previous period comparison
    const prevNetSales = round2(
      prevSalesDocs.reduce(
        (s, d) => s + (d.docType === 'CREDIT_NOTE' ? -toNum(d.totalBase) : toNum(d.totalBase)),
        0
      ) +
        prevPosSales.reduce(
          (s, d) => s + (d.saleType === 'REFUND' ? -toNum(d.totalBase) : toNum(d.totalBase)),
          0
        )
    );
    const growthPct =
      prevNetSales > 0 ? round2(((periodNetSalesIncl - prevNetSales) / prevNetSales) * 100) : null;

    // Today's sales pulse
    const todayInvoices = todaySalesDocs.filter((d) => d.docType === 'TAX_INVOICE');
    const todayCreditNotes = todaySalesDocs.filter((d) => d.docType === 'CREDIT_NOTE');
    const todayPos = todayPosSales.filter((s) => s.saleType === 'SALE');
    const todayPosRef = todayPosSales.filter((s) => s.saleType === 'REFUND');
    const todaySalesTotal = round2(
      todayInvoices.reduce((s, d) => s + toNum(d.totalBase), 0) +
        todayPos.reduce((s, d) => s + toNum(d.totalBase), 0) -
        todayCreditNotes.reduce((s, d) => s + toNum(d.totalBase), 0) -
        todayPosRef.reduce((s, d) => s + toNum(d.totalBase), 0)
    );
    const todaySalesCount = todayInvoices.length + todayPos.length;

    // Payment channel breakdown
    const payBuckets = new Map<string, { key: string; label: string; amountBase: number; count: number }>();
    for (const s of posSaleList) {
      for (const p of s.payments) {
        const b = channelBucket(p.paymentMethod);
        const cur = payBuckets.get(b.key) ?? { ...b, amountBase: 0, count: 0 };
        cur.amountBase = round2(cur.amountBase + toNum(p.amountBase));
        cur.count += 1;
        payBuckets.set(b.key, cur);
      }
    }
    for (const cp of customerPayments) {
      const b = channelBucket(cp.paymentMethod);
      const cur = payBuckets.get(b.key) ?? { ...b, amountBase: 0, count: 0 };
      cur.amountBase = round2(cur.amountBase + toNum(cp.amountBase));
      cur.count += 1;
      payBuckets.set(b.key, cur);
    }
    const payGrand = Math.max(
      1,
      Array.from(payBuckets.values()).reduce((s, b) => s + b.amountBase, 0)
    );
    const paymentBreakdown = Array.from(payBuckets.values())
      .map((b) => ({
        ...b,
        pct: round2((b.amountBase / payGrand) * 100),
      }))
      .sort((a, b) => b.amountBase - a.amountBase);

    // GL accounting totals (guarded by canViewFinancials)
    const incomeTotal = canViewFinancials
      ? round2(
          accountBalances
            .filter((a) => a.type === 'INCOME' && a.systemRole !== 'FX_GAIN_LOSS')
            .reduce((s, a) => s + a.netBalance, 0)
        )
      : periodNetSalesIncl;
    const cogsTotal = canViewFinancials
      ? round2(accountBalances.filter((a) => a.type === 'COGS').reduce((s, a) => s + a.netBalance, 0))
      : 0;
    const expenseTotal = canViewFinancials
      ? round2(accountBalances.filter((a) => a.type === 'EXPENSE').reduce((s, a) => s + a.netBalance, 0))
      : 0;
    const fxNet = canViewFinancials
      ? round2(
          accountBalances.filter((a) => a.systemRole === 'FX_GAIN_LOSS').reduce((s, a) => s + a.netBalance, 0)
        )
      : 0;

    const grossProfit = round2(incomeTotal - cogsTotal);
    const netProfit = round2(grossProfit + fxNet - expenseTotal);
    const grossMarginPct = incomeTotal > 0 ? round2((grossProfit / incomeTotal) * 100) : 0;

    const totalPurchases = round2(
      purchaseDocs.reduce(
        (s, d) => s + (d.docType === 'SUPPLIER_CREDIT_NOTE' ? -toNum(d.subtotalBase) : toNum(d.subtotalBase)),
        0
      )
    );

    const allTimeBalances = canViewFinancials ? await getAccountBalances(ctx.company.id) : [];
    const cashAndBankBalance = round2(
      allTimeBalances
        .filter((a) => a.subType === 'Cash & Bank' || a.systemRole === 'MOBILE_MONEY_CLEARING')
        .reduce((s, a) => s + a.netBalance, 0)
    );

    // Inventory valuation & low stock alerts
    let inventoryValuation = 0;
    const lowStockAlerts: {
      productId: string;
      code: string;
      name: string;
      onHand: number;
      minStockLevel: number;
      suggestedReorderQty: number;
    }[] = [];

    for (const p of products) {
      if (p.isService) continue;
      const onHand = p.stockLevels.reduce((s, l) => s + toNum(l.onHand), 0);
      if (canViewFinancials) {
        const val = p.stockLevels.reduce(
          (s, l) => s + Math.max(0, toNum(l.onHand)) * toNum(l.weightedAvgCost),
          0
        );
        inventoryValuation = round2(inventoryValuation + val);
      }
      if (onHand <= toNum(p.minStockLevel)) {
        lowStockAlerts.push({
          productId: p.id,
          code: p.code,
          name: p.name,
          onHand,
          minStockLevel: toNum(p.minStockLevel),
          suggestedReorderQty: Math.max(0, toNum(p.maxStockLevel) - onHand),
        });
      }
    }

    // Top-selling items across Invoices + POS
    const itemStats = new Map<string, { code: string; name: string; qty: number; revenue: number }>();
    for (const doc of salesDocs) {
      const sign = doc.docType === 'CREDIT_NOTE' ? -1 : 1;
      for (const l of doc.lines) {
        const key = l.itemCode;
        const curr = itemStats.get(key) ?? { code: l.itemCode, name: l.description, qty: 0, revenue: 0 };
        curr.qty += sign * toNum(l.qty);
        curr.revenue = round2(curr.revenue + sign * toNum(l.lineSubtotalForeign) * toNum(doc.exchangeRate));
        itemStats.set(key, curr);
      }
    }
    for (const sale of posSales) {
      const sign = sale.saleType === 'REFUND' ? -1 : 1;
      for (const l of sale.lines) {
        const key = l.itemCode;
        const curr = itemStats.get(key) ?? { code: l.itemCode, name: l.description, qty: 0, revenue: 0 };
        curr.qty += sign * toNum(l.qty);
        curr.revenue = round2(curr.revenue + sign * toNum(l.lineTotalForeign) * toNum(sale.exchangeRate));
        itemStats.set(key, curr);
      }
    }
    const topSellingItems = Array.from(itemStats.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 6);

    // Recent Sales feed (Combined POS + 263 Accounts)
    const recentSales = [
      ...salesDocs.slice(0, 10).map((d) => ({
        id: d.id,
        number: d.docNumber,
        date: d.docDate.toISOString(),
        party: d.customer.name,
        channel: '263 Accounts' as const,
        type: d.docType === 'CREDIT_NOTE' ? 'Credit Note' : 'Tax Invoice',
        method: 'Account / Invoice',
        amountBase: round2((d.docType === 'CREDIT_NOTE' ? -1 : 1) * toNum(d.totalBase)),
        status: d.status,
      })),
      ...posSales.slice(0, 10).map((s) => ({
        id: s.id,
        number: s.receiptNumber,
        date: s.saleDate.toISOString(),
        party: s.customer?.name ?? 'Walk-In POS Customer',
        channel: '263 POS' as const,
        type: s.saleType === 'REFUND' ? 'POS Refund' : 'POS Sale',
        method: s.payments.map((p) => p.paymentMethod).join(' + ') || 'CASH',
        amountBase: round2((s.saleType === 'REFUND' ? -1 : 1) * toNum(s.totalBase)),
        status: s.status,
      })),
    ]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 8);

    // 12-month revenue, sales count & expenses chart series
    const monthLabels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthlySeries = monthLabels.map((month, idx) => ({
      month,
      monthIndex: idx + 1,
      revenue: 0,
      expenses: 0,
      salesCount: 0,
    }));
    for (const d of yearSalesDocs) {
      const m = new Date(d.docDate).getMonth();
      const sign = d.docType === 'CREDIT_NOTE' ? -1 : 1;
      monthlySeries[m].revenue = round2(monthlySeries[m].revenue + sign * toNum(d.totalBase));
      if (d.docType === 'TAX_INVOICE') monthlySeries[m].salesCount += 1;
    }
    for (const s of yearPosSales) {
      const m = new Date(s.saleDate).getMonth();
      const sign = s.saleType === 'REFUND' ? -1 : 1;
      monthlySeries[m].revenue = round2(monthlySeries[m].revenue + sign * toNum(s.totalBase));
      if (s.saleType === 'SALE') monthlySeries[m].salesCount += 1;
    }
    for (const e of yearExpenses) {
      const m = new Date(e.journalEntry.entryDate).getMonth();
      monthlySeries[m].expenses = round2(
        monthlySeries[m].expenses + toNum(e.debitBase) - toNum(e.creditBase)
      );
    }

    const branches =
      ctx.branchAccessMode === 'RESTRICTED' &&
      ctx.role !== 'SYSTEM_ADMIN' &&
      ctx.role !== 'BUSINESS_OWNER'
        ? allBranches.filter((b) => ctx.allowedBranchIds.includes(b.id))
        : allBranches;

    const periodTaxTotal = round2(
      invoiceSalesList.reduce((s, d) => s + toNum(d.taxBase), 0) +
        posSaleList.reduce((s, p) => s + toNum(p.taxForeign) * toNum(p.exchangeRate), 0) -
        creditNoteList.reduce((s, d) => s + toNum(d.taxBase), 0) -
        posRefundList.reduce((s, p) => s + toNum(p.taxForeign) * toNum(p.exchangeRate), 0)
    );
    const periodNetSalesExcl = round2(periodNetSalesIncl - periodTaxTotal);

    const overdueInvoicesBalanceBase = round2(
      overdueInvoices.reduce((s, inv) => s + toNum(inv.balanceForeign) * toNum(inv.exchangeRate), 0)
    );

    return NextResponse.json({
      range: { start: start.toISOString(), end: end.toISOString(), period },
      selectedBranchId: branchIdParam ?? null,
      branches,
      canViewFinancials,
      operationsPulse: {
        openShiftsCount: openShifts.length,
        openShiftsSalesBase: round2(openShifts.reduce((s, sh) => s + toNum(sh.totalSalesBase), 0)),
        pendingApprovalsCount,
        overdueInvoicesCount: overdueInvoices.length,
        overdueInvoicesBalanceBase,
        failedSyncCount,
        pendingSyncCount,
        unreadNotificationsCount,
        currentFiscalPeriod: currentFiscalPeriod ?? null,
        latestBackupAt: latestBackup?.createdAt?.toISOString() ?? null,
        latestBackupLabel: latestBackup?.label ?? null,
      },
      salesSummary: {
        salesCount,
        posCount,
        invoiceCount,
        returnsCount,
        periodGrossSalesIncl,
        periodReturnsIncl,
        periodNetSalesIncl,
        periodNetSalesExcl,
        periodTaxTotal,
        posSalesBase,
        invoiceSalesBase,
        avgSaleBase,
        growthPct,
        todaySalesTotal,
        todaySalesCount,
        openQuotesCount,
      },
      paymentBreakdown,
      recentSales,
      kpis: {
        totalSales: canViewFinancials ? incomeTotal : periodNetSalesIncl,
        salesCount,
        posCount,
        invoiceCount,
        grossMarginPct,
        totalPurchases,
        grossProfit,
        netProfit,
        totalExpenses: expenseTotal,
        directExpensesCount: expenses.length,
        outstandingReceivables: round2(toNum(customersAgg._sum.currentBalanceBase)),
        outstandingPayables: round2(toNum(suppliersAgg._sum.currentBalanceBase)),
        inventoryValuation,
        lowStockCount: lowStockAlerts.length,
        customersCount,
        suppliersCount,
        cashAndBankBalance,
      },
      lowStockAlerts,
      topSellingItems,
      monthlySeries,
      bankAccounts: bankAccounts.map((b) => ({
        id: b.id,
        bankName: b.bankName,
        accountName: b.accountName,
        currencyCode: b.currencyCode,
        currentBalance: Number(b.currentBalance),
      })),
      recentTransactions: recentJournals.map((j) => ({
        id: j.id,
        entryNumber: j.entryNumber,
        entryDate: j.entryDate,
        reference: j.reference,
        description: j.description,
        sourceType: j.sourceType,
        totalDebitBase: Number(j.totalDebitBase),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
