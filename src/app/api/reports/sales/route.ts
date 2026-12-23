import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { assertBranchAccess, requireModuleAuth } from '@/lib/auth';
import { round2, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

async function gatherSalesSlice(companyId: string, from: Date, to: Date) {
  const [salesDocs, posSales, receipts] = await Promise.all([
    prisma.salesDocument.findMany({
      where: {
        companyId,
        docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE'] },
        status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
        docDate: { gte: from, lte: to },
      },
      include: {
        customer: { select: { id: true, code: true, name: true } },
        branch: { select: { id: true, code: true, name: true } },
        salesperson: { select: { id: true, name: true, salesCode: true } },
        lines: {
          include: {
            product: {
              select: {
                id: true,
                code: true,
                name: true,
                category: { select: { name: true } },
              },
            },
          },
        },
      },
      orderBy: { docDate: 'desc' },
    }),
    prisma.posSale.findMany({
      where: { companyId, saleDate: { gte: from, lte: to }, status: { not: 'VOIDED' } },
      include: {
        customer: { select: { id: true, code: true, name: true } },
        branch: { select: { id: true, code: true, name: true } },
        cashier: { select: { id: true, name: true, salesCode: true } },
        lines: {
          include: {
            product: {
              select: { id: true, code: true, name: true, category: { select: { name: true } } },
            },
          },
        },
        payments: true,
      },
      orderBy: { saleDate: 'desc' },
    }),
    prisma.customerPayment.findMany({
      where: { companyId, paymentDate: { gte: from, lte: to } },
    }),
  ]);

  return { salesDocs, posSales, receipts };
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('SALES_ANALYSIS', 'VIEW');
    const report = req.nextUrl.searchParams.get('report') ?? 'journal';
    const fromStr = req.nextUrl.searchParams.get('from') ?? '2026-01-01';
    const toStr = req.nextUrl.searchParams.get('to') ?? '2026-12-31';
    const compareFromStr = req.nextUrl.searchParams.get('compareFrom');
    const compareToStr = req.nextUrl.searchParams.get('compareTo');
    const q = req.nextUrl.searchParams.get('q')?.trim().toLowerCase() ?? '';
    const branchId = req.nextUrl.searchParams.get('branchId');

    if (branchId) {
      await assertBranchAccess(ctx, branchId);
    }

    const from = new Date(`${fromStr}T00:00:00`);
    const to = new Date(`${toStr}T23:59:59.999`);

    const { salesDocs, posSales, receipts } = await gatherSalesSlice(ctx.company.id, from, to);

    const filteredDocs = branchId ? salesDocs.filter((d) => d.branchId === branchId) : salesDocs;
    const filteredPos = branchId ? posSales.filter((p) => p.branchId === branchId) : posSales;

    let comparison = null;
    if (compareFromStr && compareToStr) {
      const cFrom = new Date(`${compareFromStr}T00:00:00`);
      const cTo = new Date(`${compareToStr}T23:59:59.999`);
      const compSlice = await gatherSalesSlice(ctx.company.id, cFrom, cTo);
      const compNetSales = round2(
        compSlice.salesDocs.reduce(
          (s, d) => s + (d.docType === 'CREDIT_NOTE' ? -toNum(d.subtotalBase) : toNum(d.subtotalBase)),
          0
        ) +
          compSlice.posSales.reduce(
            (s, p) =>
              s +
              (p.saleType === 'REFUND'
                ? -toNum(p.subtotalForeign) * toNum(p.exchangeRate)
                : toNum(p.subtotalForeign) * toNum(p.exchangeRate)),
            0
          )
      );
      const compCogs = round2(
        compSlice.salesDocs.reduce(
          (s, d) => s + (d.docType === 'CREDIT_NOTE' ? -toNum(d.cogsBase) : toNum(d.cogsBase)),
          0
        ) +
          compSlice.posSales.reduce(
            (s, p) => s + (p.saleType === 'REFUND' ? -toNum(p.cogsBase) : toNum(p.cogsBase)),
            0
          )
      );
      comparison = {
        from: compareFromStr,
        to: compareToStr,
        netSalesBase: compNetSales,
        cogsBase: compCogs,
        grossProfitBase: round2(compNetSales - compCogs),
        txCount: compSlice.salesDocs.length + compSlice.posSales.length,
      };
    }

    // Compute unified rows based on requested report type (1..10)
    type ReportRow = Record<string, string | number>;
    let columns: { key: string; label: string; align?: 'left' | 'right' }[] = [];
    let rows: ReportRow[] = [];

    if (report === 'journal' || report === 'returns') {
      columns = [
        { key: 'date', label: 'Date' },
        { key: 'docNumber', label: 'Doc #' },
        { key: 'type', label: 'Type' },
        { key: 'customer', label: 'Customer' },
        { key: 'branch', label: 'Branch' },
        { key: 'currency', label: 'Curr' },
        { key: 'exclBase', label: 'Excl (Base)', align: 'right' },
        { key: 'taxBase', label: 'VAT (Base)', align: 'right' },
        { key: 'totalBase', label: 'Total (Base)', align: 'right' },
        { key: 'cogsBase', label: 'COGS', align: 'right' },
      ];
      for (const d of filteredDocs) {
        if (report === 'returns' && d.docType !== 'CREDIT_NOTE') continue;
        const sign = d.docType === 'CREDIT_NOTE' ? -1 : 1;
        rows.push({
          date: new Date(d.docDate).toISOString().slice(0, 10),
          docNumber: d.docNumber,
          type: d.docType,
          customer: d.customer.name,
          branch: d.branch.name,
          currency: d.currencyCode,
          exclBase: round2(sign * toNum(d.subtotalBase)),
          taxBase: round2(sign * toNum(d.taxBase)),
          totalBase: round2(sign * toNum(d.totalBase)),
          cogsBase: round2(sign * toNum(d.cogsBase)),
        });
      }
      for (const p of filteredPos) {
        if (report === 'returns' && p.saleType !== 'REFUND') continue;
        const sign = p.saleType === 'REFUND' ? -1 : 1;
        const rate = toNum(p.exchangeRate);
        rows.push({
          date: new Date(p.saleDate).toISOString().slice(0, 10),
          docNumber: p.receiptNumber,
          type: `POS_${p.saleType}`,
          customer: p.customer?.name ?? 'Walk-In POS Customer',
          branch: p.branch.name,
          currency: p.currencyCode,
          exclBase: round2(sign * toNum(p.subtotalForeign) * rate),
          taxBase: round2(sign * toNum(p.taxForeign) * rate),
          totalBase: round2(sign * toNum(p.totalBase)),
          cogsBase: round2(sign * toNum(p.cogsBase)),
        });
      }
    } else if (report === 'by-item' || report === 'profitability') {
      columns = [
        { key: 'code', label: 'Item Code' },
        { key: 'name', label: 'Description' },
        { key: 'category', label: 'Category' },
        { key: 'qty', label: 'Net Qty', align: 'right' },
        { key: 'revenue', label: 'Net Sales (Excl)', align: 'right' },
        { key: 'cogs', label: 'Cost (COGS)', align: 'right' },
        { key: 'profit', label: 'Gross Profit', align: 'right' },
        { key: 'marginPct', label: 'Margin %', align: 'right' },
      ];
      const map = new Map<string, { code: string; name: string; category: string; qty: number; revenue: number; cogs: number }>();
      for (const d of filteredDocs) {
        const sign = d.docType === 'CREDIT_NOTE' ? -1 : 1;
        const rate = toNum(d.exchangeRate);
        for (const l of d.lines) {
          const cur = map.get(l.itemCode) ?? {
            code: l.itemCode,
            name: l.description,
            category: l.product?.category?.name ?? 'General',
            qty: 0,
            revenue: 0,
            cogs: 0,
          };
          cur.qty = round2(cur.qty + sign * toNum(l.qty));
          cur.revenue = round2(cur.revenue + sign * toNum(l.lineSubtotalForeign) * rate);
          cur.cogs = round2(cur.cogs + sign * toNum(l.lineCogsBase));
          map.set(l.itemCode, cur);
        }
      }
      for (const p of filteredPos) {
        const sign = p.saleType === 'REFUND' ? -1 : 1;
        const rate = toNum(p.exchangeRate);
        for (const l of p.lines) {
          const cur = map.get(l.itemCode) ?? {
            code: l.itemCode,
            name: l.description,
            category: l.product?.category?.name ?? 'General',
            qty: 0,
            revenue: 0,
            cogs: 0,
          };
          const excl = toNum(l.lineTotalForeign) / (1 + toNum(l.taxRate) / 100);
          cur.qty = round2(cur.qty + sign * toNum(l.qty));
          cur.revenue = round2(cur.revenue + sign * excl * rate);
          cur.cogs = round2(cur.cogs + sign * toNum(l.costBase));
          map.set(l.itemCode, cur);
        }
      }
      rows = Array.from(map.values()).map((r) => {
        const profit = round2(r.revenue - r.cogs);
        const marginPct = r.revenue > 0 ? round2((profit / r.revenue) * 100) : 0;
        return { ...r, profit, marginPct };
      });
    } else if (report === 'by-customer') {
      columns = [
        { key: 'code', label: 'Code' },
        { key: 'name', label: 'Customer Name' },
        { key: 'docs', label: 'Documents', align: 'right' },
        { key: 'revenue', label: 'Net Sales (Excl)', align: 'right' },
        { key: 'tax', label: 'VAT', align: 'right' },
        { key: 'total', label: 'Total (Incl)', align: 'right' },
      ];
      const map = new Map<string, { code: string; name: string; docs: number; revenue: number; tax: number; total: number }>();
      for (const d of filteredDocs) {
        const sign = d.docType === 'CREDIT_NOTE' ? -1 : 1;
        const cur = map.get(d.customer.code) ?? {
          code: d.customer.code,
          name: d.customer.name,
          docs: 0,
          revenue: 0,
          tax: 0,
          total: 0,
        };
        cur.docs += 1;
        cur.revenue = round2(cur.revenue + sign * toNum(d.subtotalBase));
        cur.tax = round2(cur.tax + sign * toNum(d.taxBase));
        cur.total = round2(cur.total + sign * toNum(d.totalBase));
        map.set(d.customer.code, cur);
      }
      for (const p of filteredPos) {
        const code = p.customer?.code ?? 'CASHUS';
        const name = p.customer?.name ?? 'Walk-In POS Customer';
        const sign = p.saleType === 'REFUND' ? -1 : 1;
        const rate = toNum(p.exchangeRate);
        const cur = map.get(code) ?? { code, name, docs: 0, revenue: 0, tax: 0, total: 0 };
        cur.docs += 1;
        cur.revenue = round2(cur.revenue + sign * toNum(p.subtotalForeign) * rate);
        cur.tax = round2(cur.tax + sign * toNum(p.taxForeign) * rate);
        cur.total = round2(cur.total + sign * toNum(p.totalBase));
        map.set(code, cur);
      }
      rows = Array.from(map.values());
    } else if (report === 'by-salesperson') {
      columns = [
        { key: 'salesCode', label: 'Sales Code' },
        { key: 'name', label: 'Salesperson' },
        { key: 'txCount', label: 'Transactions', align: 'right' },
        { key: 'revenue', label: 'Net Sales (Excl)', align: 'right' },
        { key: 'profit', label: 'Gross Profit', align: 'right' },
      ];
      const map = new Map<string, { salesCode: string; name: string; txCount: number; revenue: number; profit: number }>();
      for (const d of filteredDocs) {
        const key = d.salesCode ?? d.salesperson?.salesCode ?? 'UNASSIGNED';
        const sign = d.docType === 'CREDIT_NOTE' ? -1 : 1;
        const cur = map.get(key) ?? {
          salesCode: key,
          name: d.salesperson?.name ?? 'Unassigned',
          txCount: 0,
          revenue: 0,
          profit: 0,
        };
        cur.txCount += 1;
        cur.revenue = round2(cur.revenue + sign * toNum(d.subtotalBase));
        cur.profit = round2(cur.profit + sign * (toNum(d.subtotalBase) - toNum(d.cogsBase)));
        map.set(key, cur);
      }
      for (const p of filteredPos) {
        const key = p.salesmanCode ?? p.cashier.salesCode ?? 'POS';
        const sign = p.saleType === 'REFUND' ? -1 : 1;
        const excl = toNum(p.subtotalForeign) * toNum(p.exchangeRate);
        const cur = map.get(key) ?? {
          salesCode: key,
          name: p.salesmanName ?? p.cashier.name,
          txCount: 0,
          revenue: 0,
          profit: 0,
        };
        cur.txCount += 1;
        cur.revenue = round2(cur.revenue + sign * excl);
        cur.profit = round2(cur.profit + sign * (excl - toNum(p.cogsBase)));
        map.set(key, cur);
      }
      rows = Array.from(map.values());
    } else if (report === 'by-category') {
      columns = [
        { key: 'category', label: 'Category' },
        { key: 'qty', label: 'Units Sold', align: 'right' },
        { key: 'revenue', label: 'Net Sales (Excl)', align: 'right' },
        { key: 'cogs', label: 'COGS', align: 'right' },
        { key: 'profit', label: 'Gross Profit', align: 'right' },
      ];
      const map = new Map<string, { category: string; qty: number; revenue: number; cogs: number; profit: number }>();
      for (const d of filteredDocs) {
        const sign = d.docType === 'CREDIT_NOTE' ? -1 : 1;
        const rate = toNum(d.exchangeRate);
        for (const l of d.lines) {
          const cat = l.product?.category?.name ?? 'Services / Other';
          const cur = map.get(cat) ?? { category: cat, qty: 0, revenue: 0, cogs: 0, profit: 0 };
          const rev = sign * toNum(l.lineSubtotalForeign) * rate;
          const cg = sign * toNum(l.lineCogsBase);
          cur.qty = round2(cur.qty + sign * toNum(l.qty));
          cur.revenue = round2(cur.revenue + rev);
          cur.cogs = round2(cur.cogs + cg);
          cur.profit = round2(cur.revenue - cur.cogs);
          map.set(cat, cur);
        }
      }
      for (const p of filteredPos) {
        const sign = p.saleType === 'REFUND' ? -1 : 1;
        const rate = toNum(p.exchangeRate);
        for (const l of p.lines) {
          const cat = l.product?.category?.name ?? 'General';
          const cur = map.get(cat) ?? { category: cat, qty: 0, revenue: 0, cogs: 0, profit: 0 };
          const excl = toNum(l.lineTotalForeign) / (1 + toNum(l.taxRate) / 100);
          const rev = sign * excl * rate;
          const cg = sign * toNum(l.costBase);
          cur.qty = round2(cur.qty + sign * toNum(l.qty));
          cur.revenue = round2(cur.revenue + rev);
          cur.cogs = round2(cur.cogs + cg);
          cur.profit = round2(cur.revenue - cur.cogs);
          map.set(cat, cur);
        }
      }
      rows = Array.from(map.values());
    } else if (report === 'discounts') {
      columns = [
        { key: 'date', label: 'Date' },
        { key: 'docNumber', label: 'Doc #' },
        { key: 'channel', label: 'Channel' },
        { key: 'customer', label: 'Customer' },
        { key: 'discountPct', label: 'Discount %', align: 'right' },
        { key: 'discountBase', label: 'Discount Amount (Base)', align: 'right' },
        { key: 'netTotalBase', label: 'Net Total (Base)', align: 'right' },
      ];
      for (const d of filteredDocs) {
        const rate = toNum(d.exchangeRate);
        const lineDisc = d.lines.reduce(
          (s, l) =>
            s + toNum(l.qty) * toNum(l.unitPriceForeign) * (toNum(l.discountPct) / 100) * rate,
          0
        );
        const overallDisc = toNum(d.overallDiscountPct);
        const totalDisc = round2(lineDisc + toNum(d.discountForeign) * rate);
        if (totalDisc <= 0 && overallDisc <= 0) continue;
        rows.push({
          date: new Date(d.docDate).toISOString().slice(0, 10),
          docNumber: d.docNumber,
          channel: '263 Accounts',
          customer: d.customer.name,
          discountPct: overallDisc,
          discountBase: totalDisc,
          netTotalBase: round2(toNum(d.totalBase)),
        });
      }
      for (const p of filteredPos) {
        const rate = toNum(p.exchangeRate);
        const lineDisc = p.lines.reduce(
          (s, l) =>
            s + toNum(l.qty) * toNum(l.unitPriceForeign) * (toNum(l.discountPct) / 100) * rate,
          0
        );
        const disc = round2(lineDisc + toNum(p.discountForeign) * rate);
        if (disc <= 0) continue;
        rows.push({
          date: new Date(p.saleDate).toISOString().slice(0, 10),
          docNumber: p.receiptNumber,
          channel: '263 POS',
          customer: p.customer?.name ?? 'Walk-In POS',
          discountPct: 0,
          discountBase: disc,
          netTotalBase: round2(toNum(p.totalBase)),
        });
      }
    } else if (report === 'by-date') {
      columns = [
        { key: 'date', label: 'Date' },
        { key: 'txCount', label: 'Transactions', align: 'right' },
        { key: 'revenue', label: 'Net Sales (Excl)', align: 'right' },
        { key: 'tax', label: 'VAT', align: 'right' },
        { key: 'total', label: 'Gross Total', align: 'right' },
      ];
      const map = new Map<string, { date: string; txCount: number; revenue: number; tax: number; total: number }>();
      for (const d of filteredDocs) {
        const dt = new Date(d.docDate).toISOString().slice(0, 10);
        const sign = d.docType === 'CREDIT_NOTE' ? -1 : 1;
        const cur = map.get(dt) ?? { date: dt, txCount: 0, revenue: 0, tax: 0, total: 0 };
        cur.txCount += 1;
        cur.revenue = round2(cur.revenue + sign * toNum(d.subtotalBase));
        cur.tax = round2(cur.tax + sign * toNum(d.taxBase));
        cur.total = round2(cur.total + sign * toNum(d.totalBase));
        map.set(dt, cur);
      }
      for (const p of filteredPos) {
        const dt = new Date(p.saleDate).toISOString().slice(0, 10);
        const sign = p.saleType === 'REFUND' ? -1 : 1;
        const rate = toNum(p.exchangeRate);
        const cur = map.get(dt) ?? { date: dt, txCount: 0, revenue: 0, tax: 0, total: 0 };
        cur.txCount += 1;
        cur.revenue = round2(cur.revenue + sign * toNum(p.subtotalForeign) * rate);
        cur.tax = round2(cur.tax + sign * toNum(p.taxForeign) * rate);
        cur.total = round2(cur.total + sign * toNum(p.totalBase));
        map.set(dt, cur);
      }
      rows = Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
    } else if (report === 'by-branch') {
      columns = [
        { key: 'code', label: 'Branch Code' },
        { key: 'branch', label: 'Branch Name' },
        { key: 'txCount', label: 'Transactions', align: 'right' },
        { key: 'revenue', label: 'Net Sales (Excl)', align: 'right' },
        { key: 'profit', label: 'Gross Profit', align: 'right' },
      ];
      const map = new Map<string, { code: string; branch: string; txCount: number; revenue: number; profit: number }>();
      for (const d of filteredDocs) {
        const sign = d.docType === 'CREDIT_NOTE' ? -1 : 1;
        const cur = map.get(d.branch.code) ?? {
          code: d.branch.code,
          branch: d.branch.name,
          txCount: 0,
          revenue: 0,
          profit: 0,
        };
        cur.txCount += 1;
        cur.revenue = round2(cur.revenue + sign * toNum(d.subtotalBase));
        cur.profit = round2(cur.profit + sign * (toNum(d.subtotalBase) - toNum(d.cogsBase)));
        map.set(d.branch.code, cur);
      }
      for (const p of filteredPos) {
        const sign = p.saleType === 'REFUND' ? -1 : 1;
        const excl = toNum(p.subtotalForeign) * toNum(p.exchangeRate);
        const cur = map.get(p.branch.code) ?? {
          code: p.branch.code,
          branch: p.branch.name,
          txCount: 0,
          revenue: 0,
          profit: 0,
        };
        cur.txCount += 1;
        cur.revenue = round2(cur.revenue + sign * excl);
        cur.profit = round2(cur.profit + sign * (excl - toNum(p.cogsBase)));
        map.set(p.branch.code, cur);
      }
      rows = Array.from(map.values());
    } else if (report === 'by-payment-method') {
      columns = [
        { key: 'method', label: 'Payment Method' },
        { key: 'channel', label: 'Channel' },
        { key: 'count', label: 'Payments', align: 'right' },
        { key: 'amountBase', label: 'Amount (Base)', align: 'right' },
      ];
      const map = new Map<string, { method: string; channel: string; count: number; amountBase: number }>();
      for (const r of receipts) {
        const key = `${r.paymentMethod}_AR`;
        const cur = map.get(key) ?? {
          method: r.paymentMethod,
          channel: 'Customer Receipts',
          count: 0,
          amountBase: 0,
        };
        cur.count += 1;
        cur.amountBase = round2(cur.amountBase + toNum(r.amountBase));
        map.set(key, cur);
      }
      for (const p of filteredPos) {
        for (const pay of p.payments) {
          const key = `${pay.paymentMethod}_POS`;
          const cur = map.get(key) ?? {
            method: pay.paymentMethod,
            channel: 'POS Terminal',
            count: 0,
            amountBase: 0,
          };
          cur.count += 1;
          cur.amountBase = round2(cur.amountBase + toNum(pay.amountBase));
          map.set(key, cur);
        }
      }
      rows = Array.from(map.values());
    }

    if (q) {
      rows = rows.filter((r) =>
        Object.values(r).some((v) => String(v).toLowerCase().includes(q))
      );
    }

    const totalNetSales = round2(
      filteredDocs.reduce(
        (s, d) => s + (d.docType === 'CREDIT_NOTE' ? -toNum(d.subtotalBase) : toNum(d.subtotalBase)),
        0
      ) +
        filteredPos.reduce(
          (s, p) =>
            s +
            (p.saleType === 'REFUND'
              ? -toNum(p.subtotalForeign) * toNum(p.exchangeRate)
              : toNum(p.subtotalForeign) * toNum(p.exchangeRate)),
          0
        )
    );
    const totalCogs = round2(
      filteredDocs.reduce(
        (s, d) => s + (d.docType === 'CREDIT_NOTE' ? -toNum(d.cogsBase) : toNum(d.cogsBase)),
        0
      ) +
        filteredPos.reduce(
          (s, p) => s + (p.saleType === 'REFUND' ? -toNum(p.cogsBase) : toNum(p.cogsBase)),
          0
        )
    );

    return NextResponse.json({
      report,
      range: { from: fromStr, to: toStr },
      columns,
      rows,
      summary: {
        netSalesBase: totalNetSales,
        cogsBase: totalCogs,
        grossProfitBase: round2(totalNetSales - totalCogs),
        txCount: filteredDocs.length + filteredPos.length,
      },
      comparison,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
