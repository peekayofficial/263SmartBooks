import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { CostingMethod } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { hasModulePermission, requireModuleAuth } from '@/lib/auth';
import { checkRequiresApproval } from '@/lib/security';
import { recordAudit } from '@/lib/audit';
import { round2, toNum } from '@/lib/money';
import { resolveEffectivePlanState } from '@/lib/plans';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('INVENTORY', 'VIEW', { allowReadOnlyLookup: true });
    const canReadLookup =
      hasModulePermission(ctx, 'INVENTORY', 'VIEW') ||
      hasModulePermission(ctx, 'POS', 'VIEW') ||
      hasModulePermission(ctx, 'QUOTATIONS', 'VIEW') ||
      hasModulePermission(ctx, 'TAX_INVOICES', 'VIEW') ||
      hasModulePermission(ctx, 'PURCHASES', 'VIEW');
    if (!canReadLookup) {
      return NextResponse.json({ error: 'Access denied: Inventory.' }, { status: 403 });
    }
    const canViewCosts =
      hasModulePermission(ctx, 'INVENTORY', 'EXPORT') ||
      hasModulePermission(ctx, 'INVENTORY', 'CONFIGURE') ||
      hasModulePermission(ctx, 'FINANCIAL_REPORTS', 'VIEW') ||
      hasModulePermission(ctx, 'PURCHASES', 'VIEW') ||
      ctx.permissions.canAdjustStock ||
      ctx.permissions.canViewFinancialReports;
    const q = req.nextUrl.searchParams.get('q')?.trim();
    const warehouseId = req.nextUrl.searchParams.get('warehouseId');
    const categoryId = req.nextUrl.searchParams.get('categoryId');
    const includeInactive = req.nextUrl.searchParams.get('includeInactive') === '1';

    const [products, categories, warehouses] = await Promise.all([
      prisma.product.findMany({
        where: {
          companyId: ctx.company.id,
          ...(!includeInactive ? { isActive: true } : {}),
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
      const totalValuation = canViewCosts
        ? round2(
            p.stockLevels.reduce(
              (s, l) => s + Math.max(0, toNum(l.onHand)) * toNum(l.weightedAvgCost),
              0
            )
          )
        : 0;
      const isLowStock = !p.isService && p.isActive && totalOnHand <= toNum(p.minStockLevel);
      const suggestedReorderQty = isLowStock
        ? Math.max(0, toNum(p.maxStockLevel) - totalOnHand)
        : 0;

      return {
        ...p,
        buyingPrice: canViewCosts ? Number(p.buyingPrice) : 0,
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
          weightedAvgCost: canViewCosts ? Number(l.weightedAvgCost) : 0,
        })),
        priceHistory: p.priceHistory.map((h) => ({
          ...h,
          oldBuyingPrice: canViewCosts ? Number(h.oldBuyingPrice) : 0,
          newBuyingPrice: canViewCosts ? Number(h.newBuyingPrice) : 0,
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
  subcategory: z.string().optional().nullable(),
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
  openingQty: z.number().min(0).optional(),
  warehouseId: z.string().optional().nullable(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('INVENTORY', 'CREATE');
    const body = createProductSchema.parse(await req.json());

    const effectiveState = resolveEffectivePlanState(ctx.company);
    const plan = effectiveState.plan;
    if (plan.limits.products !== null) {
      const currentCount = await prisma.product.count({
        where: { companyId: ctx.company.id, isActive: true },
      });
      if (currentCount >= plan.limits.products) {
        return NextResponse.json(
          {
            error: `Your ${plan.name} plan allows up to ${plan.limits.products} products. Upgrade with an 18-digit licence PIN in Plans.`,
          },
          { status: 403 }
        );
      }
    }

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
        subcategory: body.subcategory?.trim() || null,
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

    if (!body.isService && (body.openingQty ?? 0) > 0) {
      const targetWh = body.warehouseId
        ? await prisma.warehouse.findFirst({
            where: { id: body.warehouseId, companyId: ctx.company.id },
          })
        : await prisma.warehouse.findFirst({
            where: { companyId: ctx.company.id, isActive: true },
            orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
          });
      if (targetWh) {
        const qty = Number(body.openingQty);
        await prisma.stockLevel.upsert({
          where: { productId_warehouseId: { productId: product.id, warehouseId: targetWh.id } },
          update: {
            onHand: { increment: qty },
            weightedAvgCost: body.buyingPrice,
          },
          create: {
            companyId: ctx.company.id,
            warehouseId: targetWh.id,
            productId: product.id,
            onHand: qty,
            weightedAvgCost: body.buyingPrice,
          },
        });
      }
    }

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
  subcategory: z.string().optional().nullable(),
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
  isService: z.boolean().optional(),
  isActive: z.boolean().optional(),
  priceChangeReason: z.string().optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('INVENTORY', 'EDIT');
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

    if (priceChanging) {
      const priceApproval = await checkRequiresApproval({
        companyId: ctx.company.id,
        actionType: 'PRICE_CHANGE',
        amountBase: body.sellingPrice ?? toNum(existing.sellingPrice),
        userRole: ctx.role,
      });
      if (priceApproval.required) {
        const approval = await prisma.approvalRequest.create({
          data: {
            companyId: ctx.company.id,
            module: 'INVENTORY',
            actionType: 'PRICE_CHANGE',
            entityType: 'Product',
            entityId: existing.id,
            reference: existing.code,
            amountBase: body.sellingPrice ?? toNum(existing.sellingPrice),
            summary: `Price change on ${existing.code}: ${toNum(existing.sellingPrice)} -> ${body.sellingPrice ?? toNum(existing.sellingPrice)}`,
            payloadJson: {
              ...body,
              changedByName: ctx.user.name,
            } as object,
            requestedById: ctx.user.id,
            requestedByName: ctx.user.name,
          },
        });
        return NextResponse.json({ pendingApproval: true, approvalRequest: approval }, { status: 202 });
      }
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
          subcategory: body.subcategory !== undefined ? body.subcategory : undefined,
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
          isService: body.isService,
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
    return handleApiError(err, '/api/inventory/products');
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('INVENTORY', 'DELETE');
    const id = req.nextUrl.searchParams.get('id')?.trim();
    if (!id) {
      return NextResponse.json({ error: 'Product ID is required.' }, { status: 400 });
    }

    const existing = await prisma.product.findFirst({
      where: { id, companyId: ctx.company.id },
      include: {
        _count: {
          select: {
            salesLines: true,
            purchaseLines: true,
            posLines: true,
          },
        },
      },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Product not found.' }, { status: 404 });
    }

    const usedInTransactions =
      existing._count.salesLines + existing._count.purchaseLines + existing._count.posLines > 0;

    if (usedInTransactions) {
      await prisma.product.update({
        where: { id: existing.id },
        data: { isActive: false },
      });
    } else {
      await prisma.$transaction(async (tx) => {
        await tx.stockLevel.deleteMany({ where: { productId: existing.id } });
        await tx.fifoLayer.deleteMany({ where: { productId: existing.id } });
        await tx.stockMovement.deleteMany({ where: { productId: existing.id } });
        await tx.stockOperationLine.deleteMany({ where: { productId: existing.id } });
        await tx.productPriceHistory.deleteMany({ where: { productId: existing.id } });
        await tx.product.delete({ where: { id: existing.id } });
      });
    }

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      module: 'INVENTORY',
      action: usedInTransactions ? 'ARCHIVE_PRODUCT' : 'DELETE_PRODUCT',
      entityType: 'Product',
      entityId: existing.id,
      reference: existing.code,
      details: { name: existing.name, hardDeleted: !usedInTransactions },
    });

    return NextResponse.json({
      deleted: true,
      hardDeleted: !usedInTransactions,
      archived: usedInTransactions,
    });
  } catch (err) {
    return handleApiError(err, '/api/inventory/products');
  }
}
