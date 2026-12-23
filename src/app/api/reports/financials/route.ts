import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { getAccountBalances } from '@/lib/accounting/ledger';
import { round2, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('FINANCIAL_REPORTS', 'VIEW');
    const fromStr = req.nextUrl.searchParams.get('from') ?? '2026-01-01';
    const toStr = req.nextUrl.searchParams.get('to') ?? '2026-12-31';

    const fromDate = new Date(`${fromStr}T00:00:00`);
    const toDate = new Date(`${toStr}T23:59:59.999`);

    const [periodBalances, asOfBalances, salesVatDocs, purchaseVatDocs] = await Promise.all([
      getAccountBalances(ctx.company.id, { fromDate, toDate }),
      getAccountBalances(ctx.company.id, { toDate }),
      prisma.salesDocument.findMany({
        where: {
          companyId: ctx.company.id,
          docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE'] },
          status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
          docDate: { gte: fromDate, lte: toDate },
        },
        include: { customer: { select: { name: true, vatNumber: true, taxNumber: true } } },
        orderBy: { docDate: 'asc' },
      }),
      prisma.purchaseDocument.findMany({
        where: {
          companyId: ctx.company.id,
          docType: { in: ['SUPPLIER_INVOICE', 'SUPPLIER_CREDIT_NOTE'] },
          status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
          docDate: { gte: fromDate, lte: toDate },
        },
        include: { supplier: { select: { name: true, vatNumber: true, taxNumber: true } } },
        orderBy: { docDate: 'asc' },
      }),
    ]);

    // 1. Trial Balance (as of toDate)
    const trialBalance = asOfBalances
      .filter((a) => a.totalDebit > 0 || a.totalCredit > 0)
      .map((a) => {
        const isDebitNormal = a.type === 'ASSET' || a.type === 'COGS' || a.type === 'EXPENSE';
        const debitBalance = isDebitNormal ? Math.max(0, a.netBalance) : Math.max(0, -a.netBalance);
        const creditBalance = !isDebitNormal ? Math.max(0, a.netBalance) : Math.max(0, -a.netBalance);
        return {
          id: a.id,
          code: a.code,
          name: a.name,
          type: a.type,
          debit: round2(debitBalance),
          credit: round2(creditBalance),
        };
      });
    const tbTotals = {
      debit: round2(trialBalance.reduce((s, r) => s + r.debit, 0)),
      credit: round2(trialBalance.reduce((s, r) => s + r.credit, 0)),
    };

    // 2. Income Statement (P&L for period)
    const incomeAccounts = periodBalances.filter((a) => a.type === 'INCOME' && a.netBalance !== 0);
    const cogsAccounts = periodBalances.filter((a) => a.type === 'COGS' && a.netBalance !== 0);
    const expenseAccounts = periodBalances.filter((a) => a.type === 'EXPENSE' && a.netBalance !== 0);

    const totalRevenue = round2(incomeAccounts.reduce((s, a) => s + a.netBalance, 0));
    const totalCogs = round2(cogsAccounts.reduce((s, a) => s + a.netBalance, 0));
    const grossProfit = round2(totalRevenue - totalCogs);
    const totalExpenses = round2(expenseAccounts.reduce((s, a) => s + a.netBalance, 0));
    const netProfit = round2(grossProfit - totalExpenses);

    // 3. Balance Sheet (as of toDate, including YTD Current Earnings)
    const ytdIncome = round2(
      asOfBalances.filter((a) => a.type === 'INCOME').reduce((s, a) => s + a.netBalance, 0)
    );
    const ytdCogs = round2(
      asOfBalances.filter((a) => a.type === 'COGS').reduce((s, a) => s + a.netBalance, 0)
    );
    const ytdExpenses = round2(
      asOfBalances.filter((a) => a.type === 'EXPENSE').reduce((s, a) => s + a.netBalance, 0)
    );
    const currentYearEarnings = round2(ytdIncome - ytdCogs - ytdExpenses);

    const assetAccounts = asOfBalances.filter((a) => a.type === 'ASSET' && a.netBalance !== 0);
    const liabilityAccounts = asOfBalances.filter((a) => a.type === 'LIABILITY' && a.netBalance !== 0);
    const equityAccounts = asOfBalances.filter((a) => a.type === 'EQUITY' && a.netBalance !== 0);

    const totalAssets = round2(assetAccounts.reduce((s, a) => s + a.netBalance, 0));
    const totalLiabilities = round2(liabilityAccounts.reduce((s, a) => s + a.netBalance, 0));
    const totalEquity = round2(
      equityAccounts.reduce((s, a) => s + a.netBalance, 0) + currentYearEarnings
    );

    // 4. Cash Flow Statement (Indirect / Direct Cash & Bank Summary for period)
    const cashAccounts = periodBalances.filter((a) => a.subType === 'Cash & Bank');
    const netCashChange = round2(cashAccounts.reduce((s, a) => s + a.netBalance, 0));
    const workingCapitalReceivablesChange = round2(
      periodBalances.filter((a) => a.systemRole === 'DEBTORS_CONTROL').reduce((s, a) => s + a.netBalance, 0)
    );
    const workingCapitalInventoryChange = round2(
      periodBalances.filter((a) => a.systemRole === 'INVENTORY_ASSET').reduce((s, a) => s + a.netBalance, 0)
    );
    const workingCapitalPayablesChange = round2(
      periodBalances.filter((a) => a.systemRole === 'CREDITORS_CONTROL').reduce((s, a) => s + a.netBalance, 0)
    );

    // 5. VAT Report (Output vs Input)
    const vatOutputTotal = round2(
      salesVatDocs.reduce(
        (s, d) => s + (d.docType === 'CREDIT_NOTE' ? -toNum(d.taxBase) : toNum(d.taxBase)),
        0
      ) +
        round2(
          periodBalances
            .filter((a) => a.systemRole === 'VAT_OUTPUT')
            .reduce((s, a) => s + a.netBalance, 0) -
            salesVatDocs.reduce(
              (s, d) => s + (d.docType === 'CREDIT_NOTE' ? -toNum(d.taxBase) : toNum(d.taxBase)),
              0
            )
        )
    );
    const vatInputTotal = round2(
      periodBalances.filter((a) => a.systemRole === 'VAT_INPUT').reduce((s, a) => s + a.netBalance, 0)
    );

    return NextResponse.json({
      range: { from: fromStr, to: toStr },
      trialBalance: { rows: trialBalance, totals: tbTotals },
      incomeStatement: {
        incomeAccounts,
        cogsAccounts,
        expenseAccounts,
        totalRevenue,
        totalCogs,
        grossProfit,
        totalExpenses,
        netProfit,
      },
      balanceSheet: {
        assetAccounts,
        liabilityAccounts,
        equityAccounts,
        currentYearEarnings,
        totalAssets,
        totalLiabilities,
        totalEquity,
        totalLiabilitiesAndEquity: round2(totalLiabilities + totalEquity),
      },
      cashFlow: {
        operatingProfit: netProfit,
        receivablesChange: -workingCapitalReceivablesChange,
        inventoryChange: -workingCapitalInventoryChange,
        payablesChange: workingCapitalPayablesChange,
        netCashChange,
        cashAccounts,
      },
      vatReport: {
        vatOutputTotal,
        vatInputTotal,
        netVatPayable: round2(vatOutputTotal - vatInputTotal),
        zimraNotice:
          'Architectural ZIMRA FDMS readiness enabled. This system is NOT ZIMRA-certified until official fiscalisation device credentials and ZIMRA approval are completed.',
        salesVatLines: salesVatDocs.map((d) => ({
          docNumber: d.docNumber,
          docType: d.docType,
          docDate: d.docDate,
          party: d.customer.name,
          vatNumber: d.customer.vatNumber ?? d.customer.taxNumber ?? '-',
          exclBase: toNum(d.subtotalBase),
          vatBase: toNum(d.taxBase),
          totalBase: toNum(d.totalBase),
        })),
        purchaseVatLines: purchaseVatDocs.map((d) => ({
          docNumber: d.docNumber,
          docType: d.docType,
          docDate: d.docDate,
          party: d.supplier.name,
          vatNumber: d.supplier.vatNumber ?? d.supplier.taxNumber ?? '-',
          exclBase: toNum(d.subtotalBase),
          vatBase: toNum(d.taxBase),
          totalBase: toNum(d.totalBase),
        })),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
