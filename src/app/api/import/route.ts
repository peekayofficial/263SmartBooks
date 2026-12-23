import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function POST(req: NextRequest) {
  try {
    const raw = (await req.json()) as {
      entity: 'PRODUCTS' | 'CUSTOMERS';
      rows: Record<string, string | number>[];
    };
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
      for (const r of body.rows) {
        const code = String(r.code ?? '').trim().toUpperCase();
        const name = String(r.name ?? '').trim();
        if (!code || !name) continue;
        await prisma.product.upsert({
          where: { companyId_code: { companyId: ctx.company.id, code } },
          update: {
            name,
            barcode: r.barcode ? String(r.barcode) : undefined,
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
            unit: String(r.unit ?? 'Each'),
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
      entityType: body.entity,
      entityId: 'BULK_IMPORT',
      details: { imported },
    });

    return NextResponse.json({ imported });
  } catch (err) {
    return handleApiError(err);
  }
}
