import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';
import { toNum } from '@/lib/money';

type ExportEntity =
  | 'PRODUCTS'
  | 'CUSTOMERS'
  | 'SUPPLIERS'
  | 'SALES_DOCUMENTS'
  | 'POS_SALES'
  | 'ALL';

function csvCell(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCsv(headers: string[], rows: Record<string, unknown>[]): string {
  const headLine = headers.map((h) => csvCell(h)).join(',');
  const bodyLines = rows.map((row) =>
    headers.map((h) => csvCell(row[h])).join(',')
  );
  return `\uFEFF${[headLine, ...bodyLines].join('\r\n')}`;
}

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const entity = (sp.get('entity') || 'PRODUCTS').toUpperCase() as ExportEntity;
    const format = (sp.get('format') || 'JSON').toUpperCase();

    const ctx = await requireModuleAuth(
      entity === 'CUSTOMERS'
        ? 'CUSTOMER_ACCOUNTS'
        : entity === 'SUPPLIERS'
          ? 'SUPPLIER_ACCOUNTS'
          : entity === 'SALES_DOCUMENTS'
            ? 'TAX_INVOICES'
            : entity === 'POS_SALES'
              ? 'POS'
              : 'COMPANY_MANAGEMENT',
      'VIEW',
      { allowReadOnlyLookup: true }
    );

    const companyId = ctx.company.id;
    const companySlug = ctx.company.slug || '263smartbooks';
    const stamp = new Date().toISOString().slice(0, 10);

    const result: Record<string, Record<string, unknown>[]> = {};

    if (entity === 'PRODUCTS' || entity === 'ALL') {
      const prods = await prisma.product.findMany({
        where: { companyId },
        include: {
          category: { select: { code: true, name: true } },
          stockLevels: true,
        },
        orderBy: { code: 'asc' },
      });
      result.products = prods.map((p) => ({
        code: p.code,
        barcode: p.barcode ?? '',
        name: p.name,
        description: p.description ?? '',
        categoryCode: p.category?.code ?? '',
        categoryName: p.category?.name ?? '',
        subcategory: p.subcategory ?? '',
        unit: p.unit,
        isService: p.isService,
        buyingPrice: toNum(p.buyingPrice),
        sellingPrice: toNum(p.sellingPrice),
        wholesalePrice: toNum(p.wholesalePrice),
        retailPrice: toNum(p.retailPrice),
        minStockLevel: toNum(p.minStockLevel),
        qtyOnHand: p.stockLevels.reduce((s, l) => s + toNum(l.onHand), 0),
        isActive: p.isActive,
      }));
    }

    if (entity === 'CUSTOMERS' || entity === 'ALL') {
      const customers = await prisma.customer.findMany({
        where: { companyId },
        orderBy: { code: 'asc' },
      });
      result.customers = customers.map((c) => ({
        code: c.code,
        name: c.name,
        email: c.email ?? '',
        phone: c.phone ?? '',
        taxNumber: c.taxNumber ?? '',
        vatNumber: c.vatNumber ?? '',
        billingAddress: c.billingAddress ?? '',
        currencyCode: c.currencyCode,
        creditLimit: toNum(c.creditLimit),
        paymentTermsDays: c.paymentTermsDays,
        priceLevel: c.priceLevel,
      }));
    }

    if (entity === 'SUPPLIERS' || entity === 'ALL') {
      const suppliers = await prisma.supplier.findMany({
        where: { companyId },
        orderBy: { code: 'asc' },
      });
      result.suppliers = suppliers.map((s) => ({
        code: s.code,
        name: s.name,
        email: s.email ?? '',
        phone: s.phone ?? '',
        taxNumber: s.taxNumber ?? '',
        vatNumber: s.vatNumber ?? '',
        address: s.address ?? '',
        currencyCode: s.currencyCode,
        paymentTermsDays: s.paymentTermsDays,
      }));
    }

    if (entity === 'SALES_DOCUMENTS' || entity === 'ALL') {
      const docs = await prisma.salesDocument.findMany({
        where: { companyId },
        include: { customer: { select: { code: true, name: true } } },
        orderBy: { docDate: 'desc' },
        take: 1000,
      });
      result.salesDocuments = docs.map((d) => ({
        docNumber: d.docNumber,
        docType: d.docType,
        status: d.status,
        docDate: d.docDate.toISOString().slice(0, 10),
        customerCode: d.customer.code,
        customerName: d.customer.name,
        currencyCode: d.currencyCode,
        subtotalForeign: toNum(d.subtotalForeign),
        taxForeign: toNum(d.taxForeign),
        totalForeign: toNum(d.totalForeign),
        amountPaidForeign: toNum(d.amountPaidForeign),
        balanceForeign: toNum(d.balanceForeign),
        reference: d.reference ?? '',
      }));
    }

    if (entity === 'POS_SALES' || entity === 'ALL') {
      const posSales = await prisma.posSale.findMany({
        where: { companyId },
        include: {
          customer: { select: { code: true, name: true } },
          payments: true,
        },
        orderBy: { saleDate: 'desc' },
        take: 1000,
      });
      result.posSales = posSales.map((p) => ({
        receiptNumber: p.receiptNumber,
        saleType: p.saleType,
        saleDate: p.saleDate.toISOString(),
        customerCode: p.customer?.code ?? 'CASH',
        customerName: p.customer?.name ?? 'Cash Walk-In Customer',
        currencyCode: p.currencyCode,
        subtotalForeign: toNum(p.subtotalForeign),
        taxForeign: toNum(p.taxForeign),
        totalForeign: toNum(p.totalForeign),
        payments: p.payments
          .map((m) => `${m.paymentMethod}:${toNum(m.amountForeign).toFixed(2)}`)
          .join(' | '),
        status: p.status,
      }));
    }

    await recordAudit({
      companyId,
      userId: ctx.user.id,
      userName: ctx.user.name,
      ipAddress: ctx.ipAddress,
      module: 'COMPANY_MANAGEMENT',
      action: `EXPORT_${entity}_${format}`,
      entityType: entity,
      entityId: companyId,
      details: {
        counts: Object.fromEntries(
          Object.entries(result).map(([k, v]) => [k, v.length])
        ),
      },
    });

    if (format === 'CSV' && entity !== 'ALL') {
      const keyMap: Record<Exclude<ExportEntity, 'ALL'>, keyof typeof result> = {
        PRODUCTS: 'products',
        CUSTOMERS: 'customers',
        SUPPLIERS: 'suppliers',
        SALES_DOCUMENTS: 'salesDocuments',
        POS_SALES: 'posSales',
      };
      const rows = result[keyMap[entity]] ?? [];
      const headers =
        rows.length > 0
          ? Object.keys(rows[0])
          : entity === 'PRODUCTS'
            ? ['code', 'name', 'unit', 'buyingPrice', 'sellingPrice']
            : entity === 'CUSTOMERS'
              ? ['code', 'name', 'email', 'phone', 'currencyCode']
              : entity === 'SUPPLIERS'
                ? ['code', 'name', 'email', 'phone', 'currencyCode']
                : ['docNumber', 'docType', 'docDate', 'totalForeign'];
      const csv = toCsv(headers, rows);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${companySlug}-${entity.toLowerCase()}-${stamp}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    return NextResponse.json({
      exportedAt: new Date().toISOString(),
      company: {
        id: ctx.company.id,
        name: ctx.company.tradingName || ctx.company.name,
        databaseName: ctx.company.databaseName,
        fiscalYear: ctx.company.fiscalYear,
        baseCurrencyCode: ctx.company.baseCurrencyCode,
      },
      entity,
      ...result,
    });
  } catch (err) {
    return handleApiError(err, '/api/export');
  }
}
