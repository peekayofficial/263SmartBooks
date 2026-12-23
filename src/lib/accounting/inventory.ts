import { Prisma, StockMovementType } from '@prisma/client';
import { round2, round4, toNum } from '@/lib/money';

export class InventoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InventoryError';
  }
}

export interface StockInParams {
  companyId: string;
  productId: string;
  warehouseId: string;
  qty: number;
  unitCostBase: number;
  movementType: StockMovementType;
  referenceNumber: string;
  sourceType: string;
  sourceId: string;
  notes?: string;
  userId?: string | null;
  receivedDate?: Date;
}

export interface StockOutParams {
  companyId: string;
  productId: string;
  warehouseId: string;
  qty: number;
  movementType: StockMovementType;
  referenceNumber: string;
  sourceType: string;
  sourceId: string;
  notes?: string;
  userId?: string | null;
  allowNegative?: boolean;
  isDamaged?: boolean;
}

/**
 * Adds inventory into a warehouse: updates StockLevel weighted average cost,
 * appends a FIFO cost layer, and records an immutable StockMovement audit row.
 */
export async function receiveStock(
  tx: Prisma.TransactionClient,
  params: StockInParams
): Promise<{ totalCostBase: number; newOnHand: number }> {
  const qty = round4(params.qty);
  if (qty <= 0) {
    throw new InventoryError('Receive quantity must be positive.');
  }

  const product = await tx.product.findUnique({
    where: { id: params.productId },
  });
  if (!product || product.companyId !== params.companyId) {
    throw new InventoryError('Product not found.');
  }
  if (product.isService) {
    return { totalCostBase: 0, newOnHand: 0 };
  }

  const unitCost = round4(Math.max(0, params.unitCostBase));
  const totalCost = round2(qty * unitCost);

  const existing = await tx.stockLevel.findUnique({
    where: {
      productId_warehouseId: {
        productId: params.productId,
        warehouseId: params.warehouseId,
      },
    },
  });

  const currentQty = existing ? toNum(existing.onHand) : 0;
  const currentAvg = existing ? toNum(existing.weightedAvgCost) : unitCost;
  const newQty = round4(currentQty + qty);

  // Recalculate weighted average cost when positive stock exists
  const currentValuation = Math.max(0, currentQty) * currentAvg;
  const newAvgCost =
    newQty > 0 ? round4((currentValuation + totalCost) / newQty) : unitCost;

  if (existing) {
    await tx.stockLevel.update({
      where: { id: existing.id },
      data: {
        onHand: newQty,
        weightedAvgCost: newAvgCost,
      },
    });
  } else {
    await tx.stockLevel.create({
      data: {
        companyId: params.companyId,
        productId: params.productId,
        warehouseId: params.warehouseId,
        onHand: newQty,
        reserved: 0,
        damaged: 0,
        weightedAvgCost: newAvgCost,
      },
    });
  }

  // Always create a FIFO layer so FIFO and WAC switches or audits remain accurate
  await tx.fifoLayer.create({
    data: {
      companyId: params.companyId,
      productId: params.productId,
      warehouseId: params.warehouseId,
      receivedDate: params.receivedDate ?? new Date(),
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      unitCostBase: unitCost,
      originalQty: qty,
      remainingQty: qty,
    },
  });

  await tx.stockMovement.create({
    data: {
      companyId: params.companyId,
      productId: params.productId,
      warehouseId: params.warehouseId,
      movementType: params.movementType,
      qtyChange: qty,
      unitCostBase: unitCost,
      totalCostBase: totalCost,
      balanceAfter: newQty,
      referenceNumber: params.referenceNumber,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      notes: params.notes ?? null,
      userId: params.userId ?? null,
    },
  });

  return { totalCostBase: totalCost, newOnHand: newQty };
}

/**
 * Issues inventory out of a warehouse using the product's configured costing method
 * (FIFO or WEIGHTED_AVERAGE). Enforces negative stock protection unless explicitly authorised.
 */
export async function issueStock(
  tx: Prisma.TransactionClient,
  params: StockOutParams
): Promise<{ unitCostBase: number; totalCostBase: number; newOnHand: number }> {
  const qty = round4(params.qty);
  if (qty <= 0) {
    throw new InventoryError('Issue quantity must be positive.');
  }

  const product = await tx.product.findUnique({
    where: { id: params.productId },
  });
  if (!product || product.companyId !== params.companyId) {
    throw new InventoryError('Product not found.');
  }
  if (product.isService) {
    return { unitCostBase: 0, totalCostBase: 0, newOnHand: 0 };
  }

  // Acquire row-level lock on StockLevel inside the active transaction to prevent simultaneous overselling
  await tx.$executeRaw`SELECT id FROM "StockLevel" WHERE "productId" = ${params.productId} AND "warehouseId" = ${params.warehouseId} FOR UPDATE`;

  let level = await tx.stockLevel.findUnique({
    where: {
      productId_warehouseId: {
        productId: params.productId,
        warehouseId: params.warehouseId,
      },
    },
  });

  const currentOnHand = level ? toNum(level.onHand) : 0;
  const available = level ? round4(currentOnHand - toNum(level.reserved)) : 0;

  if (!params.allowNegative && currentOnHand < qty) {
    throw new InventoryError(
      `Insufficient stock for ${product.code} (${product.name}): requested ${qty}, available ${available} (on hand ${currentOnHand}).`
    );
  }

  const fallbackCost =
    level && toNum(level.weightedAvgCost) > 0
      ? toNum(level.weightedAvgCost)
      : toNum(product.buyingPrice);

  let totalCostBase = 0;

  if (product.costingMethod === 'FIFO') {
    let remainingToConsume = qty;
    const layers = await tx.fifoLayer.findMany({
      where: {
        productId: params.productId,
        warehouseId: params.warehouseId,
        remainingQty: { gt: 0 },
      },
      orderBy: [{ receivedDate: 'asc' }, { createdAt: 'asc' }],
    });

    for (const layer of layers) {
      if (remainingToConsume <= 0) break;
      const layerAvail = toNum(layer.remainingQty);
      const take = round4(Math.min(layerAvail, remainingToConsume));
      totalCostBase += take * toNum(layer.unitCostBase);
      remainingToConsume = round4(remainingToConsume - take);
      await tx.fifoLayer.update({
        where: { id: layer.id },
        data: { remainingQty: round4(layerAvail - take) },
      });
    }

    if (remainingToConsume > 0) {
      // Negative stock authorised fallback
      totalCostBase += remainingToConsume * fallbackCost;
    }
    totalCostBase = round2(totalCostBase);
  } else {
    totalCostBase = round2(qty * fallbackCost);
    // Also consume FIFO layers proportionally to keep layers aligned if costing switches
    let remainingToConsume = qty;
    const layers = await tx.fifoLayer.findMany({
      where: {
        productId: params.productId,
        warehouseId: params.warehouseId,
        remainingQty: { gt: 0 },
      },
      orderBy: [{ receivedDate: 'asc' }, { createdAt: 'asc' }],
    });
    for (const layer of layers) {
      if (remainingToConsume <= 0) break;
      const layerAvail = toNum(layer.remainingQty);
      const take = round4(Math.min(layerAvail, remainingToConsume));
      remainingToConsume = round4(remainingToConsume - take);
      await tx.fifoLayer.update({
        where: { id: layer.id },
        data: { remainingQty: round4(layerAvail - take) },
      });
    }
  }

  const unitCostBase = round4(qty > 0 ? totalCostBase / qty : fallbackCost);
  const newOnHand = round4(currentOnHand - qty);

  if (level) {
    level = await tx.stockLevel.update({
      where: { id: level.id },
      data: {
        onHand: newOnHand,
        ...(params.isDamaged ? { damaged: { increment: qty } } : {}),
      },
    });
  } else {
    level = await tx.stockLevel.create({
      data: {
        companyId: params.companyId,
        productId: params.productId,
        warehouseId: params.warehouseId,
        onHand: newOnHand,
        reserved: 0,
        damaged: params.isDamaged ? qty : 0,
        weightedAvgCost: fallbackCost,
      },
    });
  }

  await tx.stockMovement.create({
    data: {
      companyId: params.companyId,
      productId: params.productId,
      warehouseId: params.warehouseId,
      movementType: params.movementType,
      qtyChange: -qty,
      unitCostBase,
      totalCostBase,
      balanceAfter: newOnHand,
      referenceNumber: params.referenceNumber,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      notes: params.notes ?? null,
      userId: params.userId ?? null,
    },
  });

  return { unitCostBase, totalCostBase, newOnHand };
}
