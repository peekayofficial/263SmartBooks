import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { syncPrintCircuitCatalogForCompany } from '@/lib/printcircuit-catalog';
import { handleApiError } from '@/lib/api-utils';

export async function POST(req: NextRequest) {
  try {
    const raw = (await req.json()) as {
      action?: string;
      updatePrices?: boolean;
      entity?: 'PRODUCTS' | 'CUSTOMERS';
      rows?: Record<string, string | number | boolean | null | undefined>[];
    };

    if (raw?.action === 'SYNC_PRINTCIRCUIT_CATALOG') {
      const ctx = await requireModuleAuth('INVENTORY', 'CREATE');
      if (
        !ctx.isPlatformAdmin &&
        ctx.role !== 'SYSTEM_ADMIN' &&
        ctx.role !== 'BUSINESS_OWNER'
      ) {
        return NextResponse.json(
          { error: 'Only Admin or Business Owner can load the PrintCircuit catalogue.' },
          { status: 403 }
        );
      }
      const summary = await syncPrintCircuitCatalogForCompany(prisma, ctx.company.id, {
        updateExistingPrices: raw.updatePrices ?? true,
      });
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        userName: ctx.user.name,
        action: 'SYNC_PRINTCIRCUIT_CATALOG',
        entityType: 'Product',
        entityId: 'PRINTCIRCUIT_CATALOG',
        details: summary,
      });
      return NextResponse.json({ synced: true, ...summary });
    }

    const ctx = await requireModuleAuth(
      raw?.entity === 'CUSTOMERS' ? 'CUSTOMER_ACCOUNTS' : 'INVENTORY',
      'CREATE'
    );
    const body = raw;

    if (!Array.isArray(body.rows) || body.rows.length === 0) {
      return NextResponse.json({ error: 'No rows provided for import.' }, { status: 400 });
    }

    let imported = 0;

    if (body.entity === 'PRODUCTS') {
      const defaultTax = await prisma.taxCode.findFirst({
        where: { companyId: ctx.company.id, isActive: true },
        orderBy: [{ isDefault: 'desc' }, { code: 'asc' }],
        select: { id: true },
      });
      const catCache = new Map<string, string>();
      for (const r of body.rows) {
        const code = String(r.code ?? '').trim().toUpperCase();
        const name = String(r.name ?? '').trim();
        if (!code || !name) continue;

        let categoryId: string | undefined;
        const catName = r.categoryName ? String(r.categoryName).trim() : '';
        const catCode = r.categoryCode
          ? String(r.categoryCode).trim().toUpperCase().slice(0, 12)
          : catName
          ? catName.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 8)
          : '';
        if (catCode && catName) {
          if (catCache.has(catCode)) {
            categoryId = catCache.get(catCode);
          } else {
            const cat = await prisma.category.upsert({
              where: {
                companyId_code_type: {
                  companyId: ctx.company.id,
                  code: catCode,
                  type: 'INVENTORY',
                },
              },
              update: { name: catName },
              create: {
                companyId: ctx.company.id,
                code: catCode,
                name: catName,
                type: 'INVENTORY',
              },
              select: { id: true },
            });
            catCache.set(catCode, cat.id);
            categoryId = cat.id;
          }
        }

        const isService =
          r.isService === true || String(r.isService ?? '').toLowerCase() === 'true';

        await prisma.product.upsert({
          where: { companyId_code: { companyId: ctx.company.id, code } },
          update: {
            name,
            barcode: r.barcode ? String(r.barcode) : undefined,
            description: r.description ? String(r.description) : undefined,
            categoryId,
            subcategory: r.subcategory ? String(r.subcategory) : undefined,
            unit: r.unit ? String(r.unit) : undefined,
            imageUrl: r.imageUrl ? String(r.imageUrl) : undefined,
            isService: r.isService !== undefined ? isService : undefined,
            buyingPrice: Number(r.buyingPrice ?? 0),
            sellingPrice: Number(r.sellingPrice ?? 0),
            wholesalePrice: Number(r.wholesalePrice ?? r.sellingPrice ?? 0),
            retailPrice: Number(r.retailPrice ?? r.sellingPrice ?? 0),
          },
          create: {
            companyId: ctx.company.id,
            code,
            name,
            barcode: r.barcode ? String(r.barcode) : null,
            description: r.description ? String(r.description) : null,
            categoryId: categoryId ?? null,
            subcategory: r.subcategory ? String(r.subcategory) : null,
            unit: String(r.unit ?? 'Each'),
            taxCodeId: defaultTax?.id ?? null,
            imageUrl: r.imageUrl ? String(r.imageUrl) : null,
            isService,
            buyingPrice: Number(r.buyingPrice ?? 0),
            sellingPrice: Number(r.sellingPrice ?? 0),
            wholesalePrice: Number(r.wholesalePrice ?? r.sellingPrice ?? 0),
            retailPrice: Number(r.retailPrice ?? r.sellingPrice ?? 0),
          },
        });
        imported++;
      }
    } else if (body.entity === 'CUSTOMERS') {
      for (const r of body.rows) {
        const code = String(r.code ?? '').trim().toUpperCase();
        const name = String(r.name ?? '').trim();
        if (!code || !name) continue;
        await prisma.customer.upsert({
          where: { companyId_code: { companyId: ctx.company.id, code } },
          update: {
            name,
            email: r.email ? String(r.email) : undefined,
            phone: r.phone ? String(r.phone) : undefined,
            taxNumber: r.taxNumber ? String(r.taxNumber) : undefined,
          },
          create: {
            companyId: ctx.company.id,
            code,
            name,
            email: r.email ? String(r.email) : null,
            phone: r.phone ? String(r.phone) : null,
            taxNumber: r.taxNumber ? String(r.taxNumber) : null,
            currencyCode: String(r.currencyCode ?? 'USD'),
            creditLimit: Number(r.creditLimit ?? 0),
          },
        });
        imported++;
      }
    }

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      userName: ctx.user.name,
      action: `IMPORT_${body.entity}`,
      entityType: body.entity ?? 'UNKNOWN',
      entityId: 'BULK_IMPORT',
      details: { imported },
    });

    return NextResponse.json({ imported });
  } catch (err) {
    return handleApiError(err);
  }
}
