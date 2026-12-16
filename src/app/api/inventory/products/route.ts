import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { CostingMethod } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { round2, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth();
    const q = req.nextUrl.searchParams.get('q')?.trim();
    const warehouseId = req.nextUrl.searchParams.get('warehouseId');
    const categoryId = req.nextUrl.searchParams.get('categoryId');

    const [products, categories, warehouses] = await Promise.all([
      prisma.product.findMany({
        where: {
          companyId: ctx.company.id,
          ...(categoryId ? { categoryId } : {}),
          ...(q
            ? {
                OR: [
                  { code: { contains: q, mode: 'insensitive' } },
                  { barcode: { contains: q, mode: 'insensitive' } },
                  { name: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        include: {
          category: { select: { id: true, code: true, name: true } },
          taxCode: { select: { id: true, code: true, name: true, rate: true } },
          stockLevels: {
            ...(warehouseId ? { where: { warehouseId } } : {}),
            include: { warehouse: { select: { id: true, code: true, name: true } } },
          },
          priceHistory: { orderBy: { createdAt: 'desc' }, take: 5 },
        },
        orderBy: { code: 'asc' },
      }),
      prisma.category.findMany({
        where: { companyId: ctx.company.id, type: 'INVENTORY' },
        orderBy: { name: 'asc' },
      }),
      prisma.warehouse.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
      }),
    ]);

    const enriched = products.map((p) => {
      const totalOnHand = p.stockLevels.reduce((s, l) => s + toNum(l.onHand), 0);
      const totalReserved = p.stockLevels.reduce((s, l) => s + toNum(l.reserved), 0);
      const totalDamaged = p.stockLevels.reduce((s, l) => s + toNum(l.damaged), 0);
      const totalAvailable = totalOnHand - totalReserved;
      const totalValuation = round2(
        p.stockLevels.reduce(
          (s, l) => s + Math.max(0, toNum(l.onHand)) * toNum(l.weightedAvgCost),
          0
        )
      );
      const isLowStock = !p.isService && p.isActive && totalOnHand <= toNum(p.minStockLevel);
      const suggestedReorderQty = isLowStock
        ? Math.max(0, toNum(p.maxStockLevel) - totalOnHand)
        : 0;

      return {
        ...p,
        buyingPrice: Number(p.buyingPrice),
        sellingPrice: Number(p.sellingPrice),
        wholesalePrice: Number(p.wholesalePrice),
        retailPrice: Number(p.retailPrice),
        minStockLevel: Number(p.minStockLevel),
        maxStockLevel: Number(p.maxStockLevel),
        taxCode: p.taxCode ? { ...p.taxCode, rate: Number(p.taxCode.rate) } : null,
        stockLevels: p.stockLevels.map((l) => ({
          ...l,
          onHand: Number(l.onHand),
          reserved: Number(l.reserved),
          damaged: Number(l.damaged),
          weightedAvgCost: Number(l.weightedAvgCost),
        })),
        priceHistory: p.priceHistory.map((h) => ({
          ...h,
          oldBuyingPrice: Number(h.oldBuyingPrice),
          newBuyingPrice: Number(h.newBuyingPrice),
          oldSellingPrice: Number(h.oldSellingPrice),
          newSellingPrice: Number(h.newSellingPrice),
        })),
        totalOnHand,
        totalReserved,
        totalAvailable,
        totalDamaged,
        totalValuation,
        isLowStock,
        suggestedReorderQty,
      };
    });

    return NextResponse.json({ products: enriched, categories, warehouses });
  } catch (err) {
    return handleApiError(err);
  }
}

const createProductSchema = z.object({
  code: z.string().min(2),
  barcode: z.string().optional().nullable(),
  name: z.string().min(2),
  description: z.string().optional().nullable(),
  categoryId: z.string().optional().nullable(),
  newCategoryName: z.string().optional().nullable(),
  unit: z.string().default('Each'),
  buyingPrice: z.number().min(0),
  sellingPrice: z.number().min(0),
  wholesalePrice: z.number().min(0).optional(),
  retailPrice: z.number().min(0).optional(),
  minStockLevel: z.number().min(0).default(5),
  maxStockLevel: z.number().min(0).default(200),
  costingMethod: z.nativeEnum(CostingMethod).default('WEIGHTED_AVERAGE'),
  taxCodeId: z.string().optional().nullable(),
  imageUrl: z.string().optional().nullable(),
  isService: z.boolean().default(false),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth('canAdjustStock');
    const body = createProductSchema.parse(await req.json());

    let categoryId = body.categoryId ?? null;
    if (!categoryId && body.newCategoryName?.trim()) {
      const cat = await prisma.category.create({
        data: {
          companyId: ctx.company.id,
          code: body.newCategoryName.trim().toUpperCase().slice(0, 8),
          name: body.newCategoryName.trim(),
          type: 'INVENTORY',
        },
      });
      categoryId = cat.id;
    }

    const product = await prisma.product.create({
      data: {
        companyId: ctx.company.id,
        code: body.code.toUpperCase().trim(),
        barcode: body.barcode?.trim() || null,
        name: body.name.trim(),
        description: body.description ?? null,
        categoryId,
        unit: body.unit,
        buyingPrice: body.buyingPrice,
        sellingPrice: body.sellingPrice,
        wholesalePrice: body.wholesalePrice ?? body.sellingPrice,
        retailPrice: body.retailPrice ?? body.sellingPrice,
        minStockLevel: body.minStockLevel,
        maxStockLevel: body.maxStockLevel,
        costingMethod: body.costingMethod,
        taxCodeId: body.taxCodeId ?? null,
        imageUrl: body.imageUrl ?? null,
        isService: body.isService,
      },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      userName: ctx.user.name,
      action: 'CREATE_PRODUCT',
      entityType: 'Product',
      entityId: product.id,
      reference: product.code,
      details: { name: product.name, sellingPrice: body.sellingPrice },
    });

    return NextResponse.json({ product }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

const updateProductSchema = z.object({
  id: z.string(),
  name: z.string().min(2).optional(),
  barcode: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  categoryId: z.string().optional().nullable(),
  unit: z.string().optional(),
  buyingPrice: z.number().min(0).optional(),
  sellingPrice: z.number().min(0).optional(),
  wholesalePrice: z.number().min(0).optional(),
  retailPrice: z.number().min(0).optional(),
  minStockLevel: z.number().min(0).optional(),
  maxStockLevel: z.number().min(0).optional(),
  costingMethod: z.nativeEnum(CostingMethod).optional(),
  taxCodeId: z.string().optional().nullable(),
  imageUrl: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
  priceChangeReason: z.string().optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth();
    const body = updateProductSchema.parse(await req.json());

    const existing = await prisma.product.findFirst({
      where: { id: body.id, companyId: ctx.company.id },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Product not found.' }, { status: 404 });
    }

    const priceChanging =
      (body.sellingPrice !== undefined && body.sellingPrice !== toNum(existing.sellingPrice)) ||
      (body.buyingPrice !== undefined && body.buyingPrice !== toNum(existing.buyingPrice)) ||
      (body.wholesalePrice !== undefined && body.wholesalePrice !== toNum(existing.wholesalePrice));

    if (priceChanging && !ctx.permissions.canChangePrices) {
      return NextResponse.json(
        { error: 'Permission denied: cannot change product prices.' },
        { status: 403 }
      );
    }

    if (body.isActive === false && !ctx.permissions.canDeleteTransaction && !ctx.permissions.canAdjustStock) {
      return NextResponse.json(
        { error: 'Permission denied: cannot deactivate products.' },
        { status: 403 }
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (priceChanging) {
        await tx.productPriceHistory.create({
          data: {
            productId: existing.id,
            oldBuyingPrice: existing.buyingPrice,
            newBuyingPrice: body.buyingPrice ?? existing.buyingPrice,
            oldSellingPrice: existing.sellingPrice,
            newSellingPrice: body.sellingPrice ?? existing.sellingPrice,
            changedByName: ctx.user.name,
            reason: body.priceChangeReason ?? 'Manual price update',
          },
        });
      }
      return tx.product.update({
        where: { id: existing.id },
        data: {
          name: body.name,
          barcode: body.barcode,
          description: body.description,
          categoryId: body.categoryId,
          unit: body.unit,
          buyingPrice: body.buyingPrice,
          sellingPrice: body.sellingPrice,
          wholesalePrice: body.wholesalePrice,
          retailPrice: body.retailPrice,
          minStockLevel: body.minStockLevel,
          maxStockLevel: body.maxStockLevel,
          costingMethod: body.costingMethod,
          taxCodeId: body.taxCodeId,
          imageUrl: body.imageUrl,
          isActive: body.isActive,
        },
      });
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      userName: ctx.user.name,
      action: 'UPDATE_PRODUCT',
      entityType: 'Product',
      entityId: updated.id,
      reference: updated.code,
      details: { priceChanging, isActive: updated.isActive },
    });

    return NextResponse.json({ product: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
