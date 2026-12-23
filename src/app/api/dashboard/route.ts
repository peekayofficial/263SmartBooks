import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { assertBranchAccess, requireModuleAuth } from '@/lib/auth';
import { getAccountBalances } from '@/lib/accounting/ledger';
import { round2, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

function resolvePeriodRange(period: string, fromParam?: string | null, toParam?: string | null) {
  const now = new Date();
  let start = new Date(now.getFullYear(), now.getMonth(), 1);
  let end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);

  if (period === 'today') {
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  } else if (period === 'week') {
    const day = now.getDay();
    const diff = now.getDate() - day + (day === 0 ? -6 : 1);
    start = new Date(now.getFullYear(), now.getMonth(), diff, 0, 0, 0);
    end = new Date(now.getFullYear(), now.getMonth(), diff + 6, 23, 59, 59, 999);
  } else if (period === 'quarter') {
    const q = Math.floor(now.getMonth() / 3);
    start = new Date(now.getFullYear(), q * 3, 1, 0, 0, 0);
    end = new Date(now.getFullYear(), q * 3 + 3, 0, 23, 59, 59, 999);
  } else if (period === 'year') {
    start = new Date(now.getFullYear(), 0, 1, 0, 0, 0);
    end = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
  } else if (period === 'custom' && fromParam && toParam) {
    start = new Date(`${fromParam}T00:00:00`);
    end = new Date(`${toParam}T23:59:59.999`);
  }

  return { start, end };
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('FINANCIAL_REPORTS', 'VIEW', {
      allowReadOnlyLookup: true,
    });
    const period = req.nextUrl.searchParams.get('period') ?? 'month';
    const fromParam = req.nextUrl.searchParams.get('from');
    const toParam = req.nextUrl.searchParams.get('to');
    const branchIdParam = req.nextUrl.searchParams.get('branchId');
    if (branchIdParam) await assertBranchAccess(ctx, branchIdParam);
    const { start, end } = resolvePeriodRange(period, fromParam, toParam);

    const [
      salesDocs,
      posSales,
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
    ] = await Promise.all([
      prisma.salesDocument.findMany({
        where: {
          companyId: ctx.company.id,
          docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE'] },
          status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
          docDate: { gte: start, lte: end },
        },
        include: {
          lines: true,
          customer: { select: { name: true, code: true } },
        },
      }),
      prisma.posSale.findMany({
        where: {
          companyId: ctx.company.id,
          status: { not: 'VOIDED' },
          saleDate: { gte: start, lte: end },
        },
        include: { lines: true },
      }),
      prisma.purchaseDocument.findMany({
        where: {
          companyId: ctx.company.id,
          docType: { in: ['SUPPLIER_INVOICE', 'SUPPLIER_CREDIT_NOTE'] },
          status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
          docDate: { gte: start, lte: end },
        },
      }),
      prisma.expense.findMany({
        where: {
          companyId: ctx.company.id,
          status: 'POSTED',
          expenseDate: { gte: start, lte: end },
        },
      }),
      prisma.customer.count({ where: { companyId: ctx.company.id, isActive: true } }),
      prisma.supplier.count({ where: { companyId: ctx.company.id, isActive: true } }),
      prisma.customer.aggregate({
        where: { companyId: ctx.company.id },
        _sum: { currentBalanceBase: true },
      }),
      prisma.supplier.aggregate({
        where: { companyId: ctx.company.id },
        _sum: { currentBalanceBase: true },
      }),
      prisma.product.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        include: {
          stockLevels: { include: { warehouse: { select: { name: true, code: true } } } },
        },
      }),
      prisma.bankAccount.findMany({
        where: { companyId: ctx.company.id, isActive: true },
      }),
      getAccountBalances(ctx.company.id, { fromDate: start, toDate: end }),
      prisma.journalEntry.findMany({
        where: { companyId: ctx.company.id, status: 'POSTED' },
        orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
        take: 12,
      }),
      prisma.salesDocument.findMany({
        where: {
          companyId: ctx.company.id,
          docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE'] },
          status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
          docDate: {
            gte: new Date(start.getFullYear(), 0, 1),
            lte: new Date(start.getFullYear(), 11, 31, 23, 59, 59),
          },
        },
        select: { docType: true, docDate: true, subtotalBase: true },
      }),
      prisma.posSale.findMany({
        where: {
          companyId: ctx.company.id,
          status: { not: 'VOIDED' },
          saleDate: {
            gte: new Date(start.getFullYear(), 0, 1),
            lte: new Date(start.getFullYear(), 11, 31, 23, 59, 59),
          },
        },
        select: { saleType: true, saleDate: true, totalBase: true },
      }),
      prisma.journalLine.findMany({
        where: {
          journalEntry: {
            companyId: ctx.company.id,
            status: 'POSTED',
            entryDate: {
              gte: new Date(start.getFullYear(), 0, 1),
              lte: new Date(start.getFullYear(), 11, 31, 23, 59, 59),
            },
          },
          account: { type: 'EXPENSE' },
        },
        include: { journalEntry: { select: { entryDate: true } } },
      }),
    ]);

    // Totals from GL account balances for the selected period (authoritative accounting figures)
    const incomeTotal = round2(
      accountBalances.filter((a) => a.type === 'INCOME' && a.systemRole !== 'FX_GAIN_LOSS').reduce((s, a) => s + a.netBalance, 0)
    );
    const cogsTotal = round2(
      accountBalances.filter((a) => a.type === 'COGS').reduce((s, a) => s + a.netBalance, 0)
    );
    const expenseTotal = round2(
      accountBalances.filter((a) => a.type === 'EXPENSE').reduce((s, a) => s + a.netBalance, 0)
    );
    const fxNet = round2(
      accountBalances.filter((a) => a.systemRole === 'FX_GAIN_LOSS').reduce((s, a) => s + a.netBalance, 0)
    );

    const grossProfit = round2(incomeTotal - cogsTotal);
    const netProfit = round2(grossProfit + fxNet - expenseTotal);

    const totalPurchases = round2(
      purchaseDocs.reduce(
        (s, d) => s + (d.docType === 'SUPPLIER_CREDIT_NOTE' ? -toNum(d.subtotalBase) : toNum(d.subtotalBase)),
        0
      )
    );

    // Cash & bank balance (all-time GL balances for Cash & Bank accounts)
    const allTimeBalances = await getAccountBalances(ctx.company.id);
    const cashAndBankBalance = round2(
      allTimeBalances
        .filter((a) => a.subType === 'Cash & Bank')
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
      const val = p.stockLevels.reduce(
        (s, l) => s + Math.max(0, toNum(l.onHand)) * toNum(l.weightedAvgCost),
        0
      );
      inventoryValuation = round2(inventoryValuation + val);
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

    // 12-month revenue & expenses chart series
    const monthLabels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthlySeries = monthLabels.map((month, idx) => ({
      month,
      monthIndex: idx + 1,
      revenue: 0,
      expenses: 0,
    }));
    for (const d of yearSalesDocs) {
      const m = new Date(d.docDate).getMonth();
      const sign = d.docType === 'CREDIT_NOTE' ? -1 : 1;
      monthlySeries[m].revenue = round2(monthlySeries[m].revenue + sign * toNum(d.subtotalBase));
    }
    for (const s of yearPosSales) {
      const m = new Date(s.saleDate).getMonth();
      const sign = s.saleType === 'REFUND' ? -1 : 1;
      monthlySeries[m].revenue = round2(monthlySeries[m].revenue + sign * toNum(s.totalBase));
    }
    for (const e of yearExpenses) {
      const m = new Date(e.journalEntry.entryDate).getMonth();
      monthlySeries[m].expenses = round2(
        monthlySeries[m].expenses + toNum(e.debitBase) - toNum(e.creditBase)
      );
    }

    return NextResponse.json({
      range: { start: start.toISOString(), end: end.toISOString(), period },
      kpis: {
        totalSales: incomeTotal,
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
