'use client';

import { getOfflineSnapshotData } from './sync-client';

interface SnapDoc {
  docNumber: string;
  docType: string;
  docDate: string;
  currencyCode: string;
  totalForeign: number;
  totalBase?: number;
  taxBase?: number;
  subtotalBase?: number;
  cogsBase?: number;
  status: string;
  customer?: { code: string; name: string };
  salesCode?: string | null;
  branch?: { name: string };
  lines?: {
    itemCode?: string;
    description?: string;
    qty?: number;
    lineTotalForeign?: number;
    lineCogsBase?: number;
  }[];
}

interface SnapPos {
  receiptNumber: string;
  saleDate: string;
  currencyCode: string;
  totalBase?: number;
  totalForeign: number;
  salesmanCode?: string | null;
  branch?: { name: string };
  customer?: { code: string; name: string } | null;
  payments?: { paymentMethod: string; amountBase?: number; amountForeign: number }[];
  lines?: {
    itemCode?: string;
    description?: string;
    qty?: number;
    lineTotalForeign?: number;
    costBase?: number;
  }[];
}

export async function computeOfflineSalesReport(
  companyId: string,
  report: string,
  from: string,
  to: string,
  q: string
): Promise<{
  columns: { key: string; label: string; align?: 'left' | 'right' }[];
  rows: Record<string, string | number>[];
  totals: Record<string, number>;
  comparison: null;
  offlineSource: true;
} | null> {
  const snap = await getOfflineSnapshotData(companyId);
  if (!snap) return null;

  const docs = ((snap.salesDocuments ?? []) as SnapDoc[]).filter((d) => {
    const dt = String(d.docDate || '').slice(0, 10);
    if (from && dt < from) return false;
    if (to && dt > to) return false;
    return d.docType === 'TAX_INVOICE' || d.docType === 'CREDIT_NOTE';
  });

  const posSales = ((snap.posSales ?? []) as SnapPos[]).filter((p) => {
    const dt = String(p.saleDate || '').slice(0, 10);
    if (from && dt < from) return false;
    if (to && dt > to) return false;
    return true;
  });

  const products = (snap.products ?? []) as {
    code: string;
    name: string;
    totalOnHand: number;
    minStockLevel: number;
    totalValuation: number;
    buyingPrice: number;
    sellingPrice: number;
  }[];

  const searchLower = q.trim().toLowerCase();

  if (report === 'stock-on-hand' || report === 'low-stock' || report === 'out-of-stock') {
    const filtered = products.filter((p) => {
      if (report === 'low-stock' && p.totalOnHand > p.minStockLevel) return false;
      if (report === 'out-of-stock' && p.totalOnHand > 0) return false;
      if (
        searchLower &&
        !p.code.toLowerCase().includes(searchLower) &&
        !p.name.toLowerCase().includes(searchLower)
      ) {
        return false;
      }
      return true;
    });
    return {
      columns: [
        { key: 'code', label: 'Item Code' },
        { key: 'name', label: 'Description' },
        { key: 'onHand', label: 'On Hand', align: 'right' },
        { key: 'minStock', label: 'Min Level', align: 'right' },
        { key: 'valuation', label: 'Valuation', align: 'right' },
      ],
      rows: filtered.map((p) => ({
        code: p.code,
        name: p.name,
        onHand: Number(p.totalOnHand),
        minStock: Number(p.minStockLevel),
        valuation: Number(p.totalValuation.toFixed(2)),
      })),
      totals: {
        valuation: Number(filtered.reduce((s, p) => s + p.totalValuation, 0).toFixed(2)),
      },
      comparison: null,
      offlineSource: true,
    };
  }

  const journalRows: Record<string, string | number>[] = [
    ...docs.map((d) => ({
      docNumber: d.docNumber,
      date: String(d.docDate || '').slice(0, 10),
      type: d.docType,
      customer: d.customer?.name || 'Walk-In',
      currency: d.currencyCode,
      total: Number(d.totalBase ?? d.totalForeign),
    })),
    ...posSales.map((p) => ({
      docNumber: p.receiptNumber,
      date: String(p.saleDate || '').slice(0, 10),
      type: 'POS_SALE',
      customer: p.customer?.name || 'Walk-In POS Customer',
      currency: p.currencyCode,
      total: Number(p.totalBase ?? p.totalForeign),
    })),
  ].filter((r) =>
    searchLower
      ? String(r.docNumber).toLowerCase().includes(searchLower) ||
        String(r.customer).toLowerCase().includes(searchLower)
      : true
  );

  return {
    columns: [
      { key: 'docNumber', label: 'Doc #' },
      { key: 'date', label: 'Date' },
      { key: 'type', label: 'Type' },
      { key: 'customer', label: 'Customer' },
      { key: 'currency', label: 'Curr' },
      { key: 'total', label: 'Total', align: 'right' },
    ],
    rows: journalRows,
    totals: {
      total: Number(journalRows.reduce((s, r) => s + Number(r.total || 0), 0).toFixed(2)),
    },
    comparison: null,
    offlineSource: true,
  };
}

export async function computeOfflineFinancials(companyId: string) {
  const snap = await getOfflineSnapshotData(companyId);
  if (!snap || !Array.isArray(snap.accounts)) return null;

  const accounts = snap.accounts as {
    code: string;
    name: string;
    type: string;
    subType?: string | null;
    balanceBase: number;
    debitTotal: number;
    creditTotal: number;
  }[];

  const tbRows = accounts.map((a) => ({
    code: a.code,
    name: a.name,
    type: a.type,
    debit: Number(a.debitTotal ?? 0),
    credit: Number(a.creditTotal ?? 0),
  }));

  const debitSum = Number(tbRows.reduce((s, r) => s + r.debit, 0).toFixed(2));
  const creditSum = Number(tbRows.reduce((s, r) => s + r.credit, 0).toFixed(2));

  const incomeAccounts = accounts
    .filter((a) => a.type === 'REVENUE')
    .map((a) => ({ code: a.code, name: a.name, netBalance: a.balanceBase }));
  const cogsAccounts = accounts
    .filter((a) => a.type === 'EXPENSE' && (a.subType === 'COGS' || a.code.startsWith('5')))
    .map((a) => ({ code: a.code, name: a.name, netBalance: a.balanceBase }));
  const expenseAccounts = accounts
    .filter((a) => a.type === 'EXPENSE' && a.subType !== 'COGS' && !a.code.startsWith('5'))
    .map((a) => ({ code: a.code, name: a.name, netBalance: a.balanceBase }));

  const totalRevenue = Number(incomeAccounts.reduce((s, a) => s + a.netBalance, 0).toFixed(2));
  const totalCogs = Number(cogsAccounts.reduce((s, a) => s + a.netBalance, 0).toFixed(2));
  const grossProfit = Number((totalRevenue - totalCogs).toFixed(2));
  const totalExpenses = Number(expenseAccounts.reduce((s, a) => s + a.netBalance, 0).toFixed(2));
  const netProfit = Number((grossProfit - totalExpenses).toFixed(2));

  const assetAccounts = accounts
    .filter((a) => a.type === 'ASSET')
    .map((a) => ({ code: a.code, name: a.name, netBalance: a.balanceBase }));
  const liabilityAccounts = accounts
    .filter((a) => a.type === 'LIABILITY')
    .map((a) => ({ code: a.code, name: a.name, netBalance: a.balanceBase }));
  const equityAccounts = accounts
    .filter((a) => a.type === 'EQUITY')
    .map((a) => ({ code: a.code, name: a.name, netBalance: a.balanceBase }));

  const totalAssets = Number(assetAccounts.reduce((s, a) => s + a.netBalance, 0).toFixed(2));
  const totalLiabilities = Number(liabilityAccounts.reduce((s, a) => s + a.netBalance, 0).toFixed(2));
  const totalEquity = Number(
    (equityAccounts.reduce((s, a) => s + a.netBalance, 0) + netProfit).toFixed(2)
  );

  return {
    trialBalance: { rows: tbRows, totals: { debit: debitSum, credit: creditSum } },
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
      currentYearEarnings: netProfit,
      totalAssets,
      totalLiabilities,
      totalEquity,
      totalLiabilitiesAndEquity: Number((totalLiabilities + totalEquity).toFixed(2)),
    },
    cashFlow: {
      operatingProfit: netProfit,
      receivablesChange: 0,
      inventoryChange: 0,
      payablesChange: 0,
      netCashChange: netProfit,
      cashAccounts: accounts
        .filter((a) => a.type === 'ASSET' && /cash|bank/i.test(a.name))
        .map((a) => ({ code: a.code, name: a.name, netBalance: a.balanceBase })),
    },
    vatReport: {
      vatOutputTotal: 0,
      vatInputTotal: 0,
      netVatPayable: 0,
      zimraNotice: 'Offline cached financial view — reconnect for full VAT audit drilldown.',
      salesVatLines: [],
      purchaseVatLines: [],
    },
  };
}
