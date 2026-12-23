import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { assertBranchAccess, requireModuleAuth } from '@/lib/auth';
import { round2, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('FINANCIAL_REPORTS', 'VIEW', {
      allowReadOnlyLookup: ctxAllowsOpsReport(req),
    });
    const report = req.nextUrl.searchParams.get('report') ?? 'daily-sales';
    const fromStr = req.nextUrl.searchParams.get('from') ?? new Date().toISOString().slice(0, 10);
    const toStr = req.nextUrl.searchParams.get('to') ?? fromStr;
    const branchId = req.nextUrl.searchParams.get('branchId') || null;
    const q = req.nextUrl.searchParams.get('q')?.trim().toLowerCase() ?? '';

    if (branchId) {
      await assertBranchAccess(ctx, branchId);
    }

    const from = new Date(`${fromStr}T00:00:00.000Z`);
    const to = new Date(`${toStr}T23:59:59.999Z`);

    type Col = { key: string; label: string; align?: 'left' | 'right' };
    type Row = Record<string, string | number>;
    let columns: Col[] = [];
    let rows: Row[] = [];
    let summary: Record<string, number | string> = {};

    if (report === 'daily-sales' || report === 'daily-profit') {
      const [posSales, salesDocs] = await Promise.all([
        prisma.posSale.findMany({
          where: {
            companyId: ctx.company.id,
            saleDate: { gte: from, lte: to },
            status: { not: 'VOIDED' },
            ...(branchId ? { branchId } : {}),
          },
          include: {
            branch: { select: { name: true } },
            cashier: { select: { name: true } },
            customer: { select: { name: true } },
          },
          orderBy: { saleDate: 'desc' },
        }),
        prisma.salesDocument.findMany({
          where: {
            companyId: ctx.company.id,
            docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE'] },
            status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
            docDate: { gte: from, lte: to },
            ...(branchId ? { branchId } : {}),
          },
          include: {
            branch: { select: { name: true } },
            salesperson: { select: { name: true } },
            customer: { select: { name: true } },
          },
          orderBy: { docDate: 'desc' },
        }),
      ]);

      columns = [
        { key: 'time', label: 'Date / Time' },
        { key: 'docNumber', label: 'Doc #' },
        { key: 'channel', label: 'Channel' },
        { key: 'branch', label: 'Branch' },
        { key: 'party', label: 'Customer' },
        { key: 'operator', label: 'Operator' },
        { key: 'exclBase', label: 'Excl (Base)', align: 'right' },
        { key: 'vatBase', label: 'VAT (Base)', align: 'right' },
        { key: 'totalBase', label: 'Total (Base)', align: 'right' },
        { key: 'cogsBase', label: 'COGS', align: 'right' },
        { key: 'profitBase', label: 'Gross Profit', align: 'right' },
      ];

      for (const p of posSales) {
        const sign = p.saleType === 'REFUND' ? -1 : 1;
        const rate = toNum(p.exchangeRate);
        const excl = round2(sign * toNum(p.subtotalForeign) * rate);
        const vat = round2(sign * toNum(p.taxForeign) * rate);
        const tot = round2(sign * toNum(p.totalBase));
        const cogs = round2(sign * toNum(p.cogsBase));
        rows.push({
          time: p.saleDate.toISOString().replace('T', ' ').slice(0, 16),
          docNumber: p.receiptNumber,
          channel: `263 POS (${p.saleType})`,
          branch: p.branch.name,
          party: p.customer?.name ?? 'Walk-In POS',
          operator: p.salesmanName ? `${p.cashier.name} / ${p.salesmanName}` : p.cashier.name,
          exclBase: excl,
          vatBase: vat,
          totalBase: tot,
          cogsBase: cogs,
          profitBase: round2(excl - cogs),
        });
      }
      for (const d of salesDocs) {
        const sign = d.docType === 'CREDIT_NOTE' ? -1 : 1;
        const excl = round2(sign * toNum(d.subtotalBase));
        const vat = round2(sign * toNum(d.taxBase));
        const tot = round2(sign * toNum(d.totalBase));
        const cogs = round2(sign * toNum(d.cogsBase));
        rows.push({
          time: d.docDate.toISOString().slice(0, 10),
          docNumber: d.docNumber,
          channel: `263 Accounts (${d.docType})`,
          branch: d.branch.name,
          party: d.customer.name,
          operator: d.salesperson?.name ?? 'System',
          exclBase: excl,
          vatBase: vat,
          totalBase: tot,
          cogsBase: cogs,
          profitBase: round2(excl - cogs),
        });
      }

      const netSales = round2(rows.reduce((s, r) => s + Number(r.exclBase), 0));
      const totalCogs = round2(rows.reduce((s, r) => s + Number(r.cogsBase), 0));
      const grossProfit = round2(netSales - totalCogs);
      summary = {
        netSalesBase: netSales,
        cogsBase: totalCogs,
        grossProfitBase: grossProfit,
        txCount: rows.length,
      };
    } else if (report === 'daily-payments') {
      const [posPayments, receipts] = await Promise.all([
        prisma.posPayment.findMany({
          where: {
            posSale: {
              companyId: ctx.company.id,
              saleDate: { gte: from, lte: to },
              status: { not: 'VOIDED' },
              ...(branchId ? { branchId } : {}),
            },
          },
          include: {
            posSale: {
              include: { branch: { select: { name: true } }, customer: { select: { name: true } } },
            },
          },
          orderBy: { posSale: { saleDate: 'desc' } },
        }),
        prisma.customerPayment.findMany({
          where: {
            companyId: ctx.company.id,
            paymentDate: { gte: from, lte: to },
          },
          include: { customer: { select: { name: true } } },
          orderBy: { paymentDate: 'desc' },
        }),
      ]);

      columns = [
        { key: 'date', label: 'Date' },
        { key: 'ref', label: 'Receipt / Invoice #' },
        { key: 'channel', label: 'Channel' },
        { key: 'method', label: 'Payment Method' },
        { key: 'customer', label: 'Customer' },
        { key: 'currency', label: 'Curr' },
        { key: 'amountBase', label: 'Amount (Base)', align: 'right' },
      ];

      for (const pp of posPayments) {
        const sign = pp.posSale.saleType === 'REFUND' ? -1 : 1;
        rows.push({
          date: pp.posSale.saleDate.toISOString().slice(0, 16).replace('T', ' '),
          ref: pp.posSale.receiptNumber,
          channel: '263 POS',
          method: pp.paymentMethod,
          customer: pp.posSale.customer?.name ?? 'Walk-In POS',
          currency: pp.posSale.currencyCode,
          amountBase: round2(sign * toNum(pp.amountBase)),
        });
      }
      for (const r of receipts) {
        rows.push({
          date: r.paymentDate.toISOString().slice(0, 10),
          ref: r.receiptNumber,
          channel: 'AR Receipt',
          method: r.paymentMethod,
          customer: r.customer.name,
          currency: r.currencyCode,
          amountBase: round2(toNum(r.amountBase)),
        });
      }
      summary = {
        totalCollectedBase: round2(rows.reduce((s, r) => s + Number(r.amountBase), 0)),
        txCount: rows.length,
      };
    } else if (report === 'daily-cashup') {
      const shifts = await prisma.posShift.findMany({
        where: {
          companyId: ctx.company.id,
          openedAt: { gte: from, lte: to },
          ...(branchId ? { branchId } : {}),
        },
        include: {
          branch: { select: { name: true } },
          cashier: { select: { name: true } },
        },
        orderBy: { openedAt: 'desc' },
      });

      columns = [
        { key: 'shiftNumber', label: 'Shift #' },
        { key: 'branch', label: 'Branch' },
        { key: 'cashier', label: 'Cashier' },
        { key: 'status', label: 'Status' },
        { key: 'openingFloat', label: 'Open Float', align: 'right' },
        { key: 'paidOut', label: 'Paid Out', align: 'right' },
        { key: 'expectedCash', label: 'Expected Cash', align: 'right' },
        { key: 'countedCash', label: 'Counted Cash', align: 'right' },
        { key: 'variance', label: 'Short / Over', align: 'right' },
        { key: 'supervisor', label: 'Supervisor Sign-Off' },
      ];

      rows = shifts.map((s) => ({
        shiftNumber: s.shiftNumber,
        branch: s.branch.name,
        cashier: s.cashier.name,
        status: s.status,
        openingFloat: round2(toNum(s.openingFloatBase)),
        paidOut: round2(toNum(s.cashPaidOutBase)),
        expectedCash: round2(toNum(s.expectedCashBase)),
        countedCash: s.countedCashBase !== null ? round2(toNum(s.countedCashBase)) : '-',
        variance: s.cashVarianceBase !== null ? round2(toNum(s.cashVarianceBase)) : '-',
        supervisor: s.supervisorApprovedByName
          ? `${s.supervisorApprovedByName} (${s.supervisorApprovedAt?.toISOString().slice(0, 10)})`
          : 'Pending',
      }));
      summary = {
        totalShifts: shifts.length,
        totalSalesBase: round2(shifts.reduce((s, sh) => s + toNum(sh.totalSalesBase), 0)),
        totalPaidOutBase: round2(shifts.reduce((s, sh) => s + toNum(sh.cashPaidOutBase), 0)),
      };
    } else if (report === 'daily-cashiers') {
      const sales = await prisma.posSale.findMany({
        where: {
          companyId: ctx.company.id,
          saleDate: { gte: from, lte: to },
          status: { not: 'VOIDED' },
          ...(branchId ? { branchId } : {}),
        },
        include: { cashier: { select: { id: true, name: true, salesCode: true } } },
      });
      columns = [
        { key: 'cashier', label: 'Cashier' },
        { key: 'salesCount', label: 'Sales Count', align: 'right' },
        { key: 'refundsCount', label: 'Refunds Count', align: 'right' },
        { key: 'grossSalesBase', label: 'Gross Sales', align: 'right' },
        { key: 'refundsBase', label: 'Refunds', align: 'right' },
        { key: 'netSalesBase', label: 'Net Sales (Base)', align: 'right' },
        { key: 'profitBase', label: 'Gross Profit', align: 'right' },
      ];
      const byCashier = new Map<
        string,
        { cashier: string; salesCount: number; refundsCount: number; grossSalesBase: number; refundsBase: number; netSalesBase: number; profitBase: number }
      >();
      for (const s of sales) {
        const cur = byCashier.get(s.cashier.id) ?? {
          cashier: s.cashier.name,
          salesCount: 0,
          refundsCount: 0,
          grossSalesBase: 0,
          refundsBase: 0,
          netSalesBase: 0,
          profitBase: 0,
        };
        const amt = toNum(s.totalBase);
        const excl = toNum(s.subtotalForeign) * toNum(s.exchangeRate);
        const cogs = toNum(s.cogsBase);
        if (s.saleType === 'REFUND') {
          cur.refundsCount += 1;
          cur.refundsBase = round2(cur.refundsBase + amt);
          cur.netSalesBase = round2(cur.netSalesBase - amt);
          cur.profitBase = round2(cur.profitBase - (excl - cogs));
        } else {
          cur.salesCount += 1;
          cur.grossSalesBase = round2(cur.grossSalesBase + amt);
          cur.netSalesBase = round2(cur.netSalesBase + amt);
          cur.profitBase = round2(cur.profitBase + (excl - cogs));
        }
        byCashier.set(s.cashier.id, cur);
      }
      rows = Array.from(byCashier.values());
      summary = {
        cashiersActive: rows.length,
        netSalesBase: round2(rows.reduce((s, r) => s + Number(r.netSalesBase), 0)),
      };
    } else if (report === 'daily-expenses') {
      const expenses = await prisma.expense.findMany({
        where: {
          companyId: ctx.company.id,
          expenseDate: { gte: from, lte: to },
          ...(branchId ? { branchId } : {}),
        },
        include: {
          glAccount: { select: { code: true, name: true } },
          branch: { select: { name: true } },
        },
        orderBy: { expenseDate: 'desc' },
      });
      columns = [
        { key: 'date', label: 'Date' },
        { key: 'expenseNumber', label: 'Expense #' },
        { key: 'branch', label: 'Branch' },
        { key: 'payee', label: 'Payee' },
        { key: 'account', label: 'GL Account' },
        { key: 'method', label: 'Method' },
        { key: 'baseTotal', label: 'Total (Base)', align: 'right' },
      ];
      rows = expenses.map((e) => ({
        date: e.expenseDate.toISOString().slice(0, 10),
        expenseNumber: e.expenseNumber,
        branch: e.branch?.name ?? 'Head Office',
        payee: e.payee,
        account: `${e.glAccount.code} ${e.glAccount.name}`,
        method: e.paymentMethod,
        baseTotal: round2(toNum(e.baseTotal)),
      }));
      summary = {
        totalExpensesBase: round2(rows.reduce((s, r) => s + Number(r.baseTotal), 0)),
        count: rows.length,
      };
    } else if (
      [
        'stock-on-hand',
        'stock-valuation',
        'low-stock',
        'out-of-stock',
        'damaged-stock',
        'slow-moving',
      ].includes(report)
    ) {
      const [products, salesQty30d] = await Promise.all([
        prisma.product.findMany({
          where: { companyId: ctx.company.id, isActive: true, isService: false },
          include: {
            category: { select: { name: true } },
            stockLevels: {
              include: { warehouse: { select: { name: true, branchId: true } } },
            },
          },
          orderBy: { code: 'asc' },
        }),
        prisma.stockMovement.groupBy({
          by: ['productId'],
          where: {
            companyId: ctx.company.id,
            movementType: { in: ['POS_OUT', 'SALE_OUT'] },
            createdAt: { gte: new Date(Date.now() - 1000 * 60 * 60 * 24 * 30) },
          },
          _sum: { qtyChange: true },
        }),
      ]);

      const soldMap = new Map(
        salesQty30d.map((g) => [g.productId, Math.abs(toNum(g._sum.qtyChange))])
      );

      columns = [
        { key: 'code', label: 'Code' },
        { key: 'name', label: 'Item Description' },
        { key: 'category', label: 'Category' },
        { key: 'onHand', label: 'On Hand', align: 'right' },
        { key: 'minLevel', label: 'Min Level', align: 'right' },
        { key: 'damaged', label: 'Damaged', align: 'right' },
        { key: 'sold30d', label: 'Sold (30d)', align: 'right' },
        { key: 'valuation', label: 'Valuation (Base)', align: 'right' },
      ];

      for (const p of products) {
        const scopedLevels = branchId
          ? p.stockLevels.filter((l) => l.warehouse.branchId === branchId)
          : p.stockLevels;
        const onHand = round2(scopedLevels.reduce((s, l) => s + toNum(l.onHand), 0));
        const damaged = round2(scopedLevels.reduce((s, l) => s + toNum(l.damaged), 0));
        const minLevel = round2(toNum(p.minStockLevel));
        const sold30d = round2(soldMap.get(p.id) ?? 0);
        const valuation = round2(
          scopedLevels.reduce((s, l) => s + Math.max(0, toNum(l.onHand)) * toNum(l.weightedAvgCost), 0)
        );

        if (report === 'low-stock' && (onHand <= 0 || onHand > minLevel)) continue;
        if (report === 'out-of-stock' && onHand > 0) continue;
        if (report === 'damaged-stock' && damaged <= 0) continue;
        if (report === 'slow-moving' && (onHand <= 0 || sold30d > 2)) continue;

        rows.push({
          code: p.code,
          name: p.name,
          category: p.category?.name ?? 'General',
          onHand,
          minLevel,
          damaged,
          sold30d,
          valuation,
        });
      }
      summary = {
        itemCount: rows.length,
        totalUnits: round2(rows.reduce((s, r) => s + Number(r.onHand), 0)),
        totalValuationBase: round2(rows.reduce((s, r) => s + Number(r.valuation), 0)),
      };
    } else if (
      ['daily-stock-movement', 'stock-movement', 'stock-adjustments', 'stock-transfers'].includes(report)
    ) {
      const typesFilter =
        report === 'stock-adjustments'
          ? ['ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'WRITE_OFF_OUT', 'DAMAGED_OUT', 'STOCK_TAKE_VAR']
          : report === 'stock-transfers'
          ? ['TRANSFER_IN', 'TRANSFER_OUT']
          : undefined;

      const movements = await prisma.stockMovement.findMany({
        where: {
          companyId: ctx.company.id,
          createdAt: { gte: from, lte: to },
          ...(typesFilter ? { movementType: { in: typesFilter as never[] } } : {}),
          ...(branchId ? { warehouse: { branchId } } : {}),
        },
        include: {
          product: { select: { code: true, name: true } },
          warehouse: { select: { code: true, name: true } },
          user: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 300,
      });

      columns = [
        { key: 'date', label: 'Date' },
        { key: 'ref', label: 'Reference' },
        { key: 'type', label: 'Type' },
        { key: 'warehouse', label: 'Warehouse' },
        { key: 'item', label: 'Item' },
        { key: 'qtyChange', label: 'Qty Change', align: 'right' },
        { key: 'balanceAfter', label: 'Balance', align: 'right' },
        { key: 'totalCost', label: 'Cost (Base)', align: 'right' },
        { key: 'user', label: 'Operator' },
      ];
      rows = movements.map((m) => ({
        date: m.createdAt.toISOString().slice(0, 16).replace('T', ' '),
        ref: m.referenceNumber,
        type: m.movementType,
        warehouse: m.warehouse.code,
        item: `${m.product.code} ${m.product.name}`,
        qtyChange: round2(toNum(m.qtyChange)),
        balanceAfter: round2(toNum(m.balanceAfter)),
        totalCost: round2(toNum(m.totalCostBase)),
        user: m.user?.name ?? 'System',
      }));
      summary = {
        movementCount: rows.length,
        totalCostBase: round2(rows.reduce((s, r) => s + Number(r.totalCost), 0)),
      };
    } else if (report === 'debtor-ageing') {
      const openInvoices = await prisma.salesDocument.findMany({
        where: {
          companyId: ctx.company.id,
          docType: 'TAX_INVOICE',
          status: { in: ['POSTED', 'PARTIALLY_PAID'] },
          balanceForeign: { gt: 0 },
          ...(branchId ? { branchId } : {}),
        },
        include: { customer: { select: { id: true, code: true, name: true, creditLimit: true } } },
      });

      const now = to;
      const byCust = new Map<
        string,
        { code: string; name: string; current: number; d30: number; d60: number; d90Plus: number; total: number }
      >();

      for (const inv of openInvoices) {
        const balBase = round2(toNum(inv.balanceForeign) * toNum(inv.exchangeRate));
        const ageDays = Math.floor(
          (now.getTime() - inv.docDate.getTime()) / (1000 * 60 * 60 * 24)
        );
        const cur = byCust.get(inv.customer.id) ?? {
          code: inv.customer.code,
          name: inv.customer.name,
          current: 0,
          d30: 0,
          d60: 0,
          d90Plus: 0,
          total: 0,
        };
        if (ageDays <= 30) cur.current = round2(cur.current + balBase);
        else if (ageDays <= 60) cur.d30 = round2(cur.d30 + balBase);
        else if (ageDays <= 90) cur.d60 = round2(cur.d60 + balBase);
        else cur.d90Plus = round2(cur.d90Plus + balBase);
        cur.total = round2(cur.total + balBase);
        byCust.set(inv.customer.id, cur);
      }

      columns = [
        { key: 'code', label: 'Code' },
        { key: 'name', label: 'Customer Name' },
        { key: 'current', label: '0-30 Days', align: 'right' },
        { key: 'd30', label: '31-60 Days', align: 'right' },
        { key: 'd60', label: '61-90 Days', align: 'right' },
        { key: 'd90Plus', label: '90+ Days', align: 'right' },
        { key: 'total', label: 'Total Outstanding', align: 'right' },
      ];
      rows = Array.from(byCust.values());
      summary = {
        debtorsCount: rows.length,
        totalReceivablesBase: round2(rows.reduce((s, r) => s + Number(r.total), 0)),
      };
    } else if (report === 'creditor-ageing') {
      const openBills = await prisma.purchaseDocument.findMany({
        where: {
          companyId: ctx.company.id,
          docType: 'SUPPLIER_INVOICE',
          status: { in: ['POSTED', 'PARTIALLY_PAID'] },
          balanceForeign: { gt: 0 },
          ...(branchId ? { branchId } : {}),
        },
        include: { supplier: { select: { id: true, code: true, name: true } } },
      });

      const now = to;
      const bySup = new Map<
        string,
        { code: string; name: string; current: number; d30: number; d60: number; d90Plus: number; total: number }
      >();

      for (const bill of openBills) {
        const balBase = round2(toNum(bill.balanceForeign) * toNum(bill.exchangeRate));
        const ageDays = Math.floor((now.getTime() - bill.docDate.getTime()) / (1000 * 60 * 60 * 24));
        const cur = bySup.get(bill.supplier.id) ?? {
          code: bill.supplier.code,
          name: bill.supplier.name,
          current: 0,
          d30: 0,
          d60: 0,
          d90Plus: 0,
          total: 0,
        };
        if (ageDays <= 30) cur.current = round2(cur.current + balBase);
        else if (ageDays <= 60) cur.d30 = round2(cur.d30 + balBase);
        else if (ageDays <= 90) cur.d60 = round2(cur.d60 + balBase);
        else cur.d90Plus = round2(cur.d90Plus + balBase);
        cur.total = round2(cur.total + balBase);
        bySup.set(bill.supplier.id, cur);
      }

      columns = [
        { key: 'code', label: 'Code' },
        { key: 'name', label: 'Supplier Name' },
        { key: 'current', label: '0-30 Days', align: 'right' },
        { key: 'd30', label: '31-60 Days', align: 'right' },
        { key: 'd60', label: '61-90 Days', align: 'right' },
        { key: 'd90Plus', label: '90+ Days', align: 'right' },
        { key: 'total', label: 'Total Payable', align: 'right' },
      ];
      rows = Array.from(bySup.values());
      summary = {
        creditorsCount: rows.length,
        totalPayablesBase: round2(rows.reduce((s, r) => s + Number(r.total), 0)),
      };
    } else if (report === 'purchase-journal') {
      const bills = await prisma.purchaseDocument.findMany({
        where: {
          companyId: ctx.company.id,
          docDate: { gte: from, lte: to },
          docType: { in: ['SUPPLIER_INVOICE', 'SUPPLIER_CREDIT_NOTE', 'GOODS_RECEIVED_NOTE'] },
          status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID', 'RECEIVED'] },
          ...(branchId ? { branchId } : {}),
        },
        include: { supplier: { select: { code: true, name: true } } },
        orderBy: { docDate: 'desc' },
      });
      columns = [
        { key: 'date', label: 'Date' },
        { key: 'docNumber', label: 'Doc #' },
        { key: 'docType', label: 'Type' },
        { key: 'supplier', label: 'Supplier' },
        { key: 'currency', label: 'Currency' },
        { key: 'subtotalBase', label: 'Excl (Base)', align: 'right' },
        { key: 'taxBase', label: 'Input VAT', align: 'right' },
        { key: 'totalBase', label: 'Total (Base)', align: 'right' },
      ];
      rows = bills.map((b) => {
        const sign = b.docType === 'SUPPLIER_CREDIT_NOTE' ? -1 : 1;
        return {
          date: b.docDate.toISOString().slice(0, 10),
          docNumber: b.docNumber,
          docType: b.docType,
          supplier: `${b.supplier.code} ${b.supplier.name}`,
          currency: b.currencyCode,
          subtotalBase: round2(sign * toNum(b.subtotalBase)),
          taxBase: round2(sign * toNum(b.taxBase)),
          totalBase: round2(sign * toNum(b.totalBase)),
        };
      });
      summary = {
        documentsCount: rows.length,
        totalPurchasesBase: round2(rows.reduce((s, r) => s + Number(r.totalBase), 0)),
      };
    } else if (report === 'purchases-by-supplier') {
      const bills = await prisma.purchaseDocument.findMany({
        where: {
          companyId: ctx.company.id,
          docDate: { gte: from, lte: to },
          docType: { in: ['SUPPLIER_INVOICE', 'SUPPLIER_CREDIT_NOTE'] },
          status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
          ...(branchId ? { branchId } : {}),
        },
        include: { supplier: { select: { id: true, code: true, name: true } } },
      });
      const map = new Map<string, { code: string; name: string; docs: number; subtotalBase: number; vatBase: number; totalBase: number }>();
      for (const b of bills) {
        const sign = b.docType === 'SUPPLIER_CREDIT_NOTE' ? -1 : 1;
        const cur = map.get(b.supplier.id) ?? { code: b.supplier.code, name: b.supplier.name, docs: 0, subtotalBase: 0, vatBase: 0, totalBase: 0 };
        cur.docs += 1;
        cur.subtotalBase = round2(cur.subtotalBase + sign * toNum(b.subtotalBase));
        cur.vatBase = round2(cur.vatBase + sign * toNum(b.taxBase));
        cur.totalBase = round2(cur.totalBase + sign * toNum(b.totalBase));
        map.set(b.supplier.id, cur);
      }
      columns = [
        { key: 'code', label: 'Code' },
        { key: 'name', label: 'Supplier' },
        { key: 'docs', label: 'Documents', align: 'right' },
        { key: 'subtotalBase', label: 'Net (Base)', align: 'right' },
        { key: 'vatBase', label: 'Input VAT', align: 'right' },
        { key: 'totalBase', label: 'Total (Base)', align: 'right' },
      ];
      rows = Array.from(map.values());
      summary = {
        suppliersCount: rows.length,
        totalPurchasesBase: round2(rows.reduce((s, r) => s + Number(r.totalBase), 0)),
      };
    }

    if (q) {
      rows = rows.filter((r) =>
        Object.values(r).some((v) => String(v).toLowerCase().includes(q))
      );
    }

    return NextResponse.json({ report, range: { from: fromStr, to: toStr }, columns, rows, summary });
  } catch (err) {
    return handleApiError(err);
  }
}

function ctxAllowsOpsReport(req: NextRequest): boolean {
  const r = req.nextUrl.searchParams.get('report') ?? '';
  return [
    'stock-on-hand',
    'low-stock',
    'out-of-stock',
    'stock-movement',
    'daily-stock-movement',
  ].includes(r);
}
