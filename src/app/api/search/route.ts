import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getAuthContext, hasModulePermission } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { toNum } from '@/lib/money';

export interface GlobalSearchHit {
  id: string;
  kind: 'PRODUCT' | 'CUSTOMER' | 'SALES_DOC' | 'POS_SALE' | 'SUPPLIER' | 'JOURNAL';
  title: string;
  subtitle: string;
  badge: string;
  amountBase?: number;
  href: string;
}

/**
 * RBAC-enforced global search across products, customers, invoices/quotes, POS receipts,
 * suppliers, and GL journals, scoped strictly to the authenticated company and permitted branches.
 */
export async function GET(req: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const q = (req.nextUrl.searchParams.get('q') ?? '').trim();
    if (q.length < 2) {
      return NextResponse.json({ query: q, results: [] });
    }

    const branchScope =
      ctx.branchAccessMode === 'RESTRICTED' &&
      ctx.role !== 'SYSTEM_ADMIN' &&
      ctx.role !== 'BUSINESS_OWNER'
        ? { branchId: { in: ctx.allowedBranchIds } }
        : {};

    const canProducts = hasModulePermission(ctx, 'INVENTORY', 'VIEW');
    const canCustomers = hasModulePermission(ctx, 'CUSTOMER_ACCOUNTS', 'VIEW');
    const canSalesDocs =
      hasModulePermission(ctx, 'TAX_INVOICES', 'VIEW') ||
      hasModulePermission(ctx, 'QUOTATIONS', 'VIEW');
    const canPos = ctx.permissions.canAccessPos || hasModulePermission(ctx, 'POS', 'VIEW');
    const canSuppliers = hasModulePermission(ctx, 'SUPPLIER_ACCOUNTS', 'VIEW');
    const canJournals =
      ctx.permissions.canViewFinancialReports ||
      hasModulePermission(ctx, 'GENERAL_LEDGER', 'VIEW') ||
      hasModulePermission(ctx, 'JOURNALS', 'VIEW');

    const [products, customers, salesDocs, posSales, suppliers, journals] = await Promise.all([
      canProducts
        ? prisma.product.findMany({
            where: {
              companyId: ctx.company.id,
              isActive: true,
              OR: [
                { code: { contains: q, mode: 'insensitive' } },
                { barcode: { contains: q, mode: 'insensitive' } },
                { name: { contains: q, mode: 'insensitive' } },
              ],
            },
            select: {
              id: true,
              code: true,
              name: true,
              sellingPrice: true,
              stockLevels: { select: { onHand: true } },
            },
            take: 5,
          })
        : Promise.resolve([]),
      canCustomers
        ? prisma.customer.findMany({
            where: {
              companyId: ctx.company.id,
              isActive: true,
              OR: [
                { code: { contains: q, mode: 'insensitive' } },
                { name: { contains: q, mode: 'insensitive' } },
                { phone: { contains: q, mode: 'insensitive' } },
                { email: { contains: q, mode: 'insensitive' } },
              ],
            },
            select: { id: true, code: true, name: true, currentBalanceBase: true, phone: true },
            take: 5,
          })
        : Promise.resolve([]),
      canSalesDocs
        ? prisma.salesDocument.findMany({
            where: {
              companyId: ctx.company.id,
              ...branchScope,
              OR: [
                { docNumber: { contains: q, mode: 'insensitive' } },
                { reference: { contains: q, mode: 'insensitive' } },
                { customer: { name: { contains: q, mode: 'insensitive' } } },
              ],
            },
            select: {
              id: true,
              docNumber: true,
              docType: true,
              status: true,
              totalBase: true,
              customer: { select: { name: true } },
            },
            orderBy: { docDate: 'desc' },
            take: 5,
          })
        : Promise.resolve([]),
      canPos
        ? prisma.posSale.findMany({
            where: {
              companyId: ctx.company.id,
              ...branchScope,
              OR: [
                { receiptNumber: { contains: q, mode: 'insensitive' } },
                { salesmanName: { contains: q, mode: 'insensitive' } },
                { customer: { name: { contains: q, mode: 'insensitive' } } },
              ],
            },
            select: {
              id: true,
              receiptNumber: true,
              saleType: true,
              totalBase: true,
              customer: { select: { name: true } },
            },
            orderBy: { saleDate: 'desc' },
            take: 5,
          })
        : Promise.resolve([]),
      canSuppliers
        ? prisma.supplier.findMany({
            where: {
              companyId: ctx.company.id,
              isActive: true,
              OR: [
                { code: { contains: q, mode: 'insensitive' } },
                { name: { contains: q, mode: 'insensitive' } },
              ],
            },
            select: { id: true, code: true, name: true, currentBalanceBase: true },
            take: 4,
          })
        : Promise.resolve([]),
      canJournals
        ? prisma.journalEntry.findMany({
            where: {
              companyId: ctx.company.id,
              OR: [
                { entryNumber: { contains: q, mode: 'insensitive' } },
                { reference: { contains: q, mode: 'insensitive' } },
                { description: { contains: q, mode: 'insensitive' } },
              ],
            },
            select: { id: true, entryNumber: true, description: true, totalDebitBase: true },
            orderBy: { entryDate: 'desc' },
            take: 4,
          })
        : Promise.resolve([]),
    ]);

    const results: GlobalSearchHit[] = [
      ...salesDocs.map((d) => ({
        id: d.id,
        kind: 'SALES_DOC' as const,
        title: `${d.docNumber} — ${d.customer.name}`,
        subtitle: `${d.docType.replaceAll('_', ' ')} • ${d.status}`,
        badge: '263 Accounts',
        amountBase: toNum(d.totalBase),
        href: `/sales`,
      })),
      ...posSales.map((s) => ({
        id: s.id,
        kind: 'POS_SALE' as const,
        title: `${s.receiptNumber} — ${s.customer?.name ?? 'Walk-In POS'}`,
        subtitle: s.saleType === 'REFUND' ? 'POS Refund' : 'POS Sale',
        badge: '263 POS',
        amountBase: toNum(s.totalBase),
        href: `/pos`,
      })),
      ...customers.map((c) => ({
        id: c.id,
        kind: 'CUSTOMER' as const,
        title: `${c.code} — ${c.name}`,
        subtitle: c.phone ? `Customer • ${c.phone}` : 'Customer Account',
        badge: 'Customer',
        amountBase: toNum(c.currentBalanceBase),
        href: `/customers`,
      })),
      ...products.map((p) => {
        const qty = p.stockLevels.reduce((sum, s) => sum + toNum(s.onHand), 0);
        return {
          id: p.id,
          kind: 'PRODUCT' as const,
          title: `${p.code} — ${p.name}`,
          subtitle: `Stock on hand: ${qty}`,
          badge: 'Inventory',
          amountBase: toNum(p.sellingPrice),
          href: `/inventory`,
        };
      }),
      ...suppliers.map((s) => ({
        id: s.id,
        kind: 'SUPPLIER' as const,
        title: `${s.code} — ${s.name}`,
        subtitle: 'Supplier Account',
        badge: 'Supplier',
        amountBase: toNum(s.currentBalanceBase),
        href: `/suppliers`,
      })),
      ...journals.map((j) => ({
        id: j.id,
        kind: 'JOURNAL' as const,
        title: `${j.entryNumber} — ${j.description}`,
        subtitle: 'Posted / Draft Journal',
        badge: 'GL Journal',
        amountBase: toNum(j.totalDebitBase),
        href: `/accounting`,
      })),
    ];

    return NextResponse.json({ query: q, results: results.slice(0, 15) });
  } catch (err) {
    return handleApiError(err);
  }
}
