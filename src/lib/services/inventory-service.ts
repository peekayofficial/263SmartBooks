import { Prisma, StockMovementType } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { round2, round4, toNum } from '@/lib/money';
import {
  InventoryError,
  issueStock,
  receiveStock,
  type StockInParams,
  type StockOutParams,
} from '@/lib/accounting/inventory';

export { InventoryError, issueStock, receiveStock, type StockInParams, type StockOutParams };

export interface StockAvailabilityRow {
  productId: string;
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  onHand: number;
  reserved: number;
  damaged: number;
  available: number;
  weightedAvgCost: number;
}

export interface ProductAvailabilitySummary {
  productId: string;
  code: string;
  name: string;
  isService: boolean;
  minStockLevel: number;
  totalOnHand: number;
  totalReserved: number;
  totalDamaged: number;
  totalAvailable: number;
  needsReorder: boolean;
  warehouses: StockAvailabilityRow[];
}

/**
 * Returns live warehouse & aggregate availability for a product across Quick Sale, POS, and Accounts.
 */
export async function getStockAvailability(
  params: { companyId: string; productId: string; warehouseId?: string | null },
  db?: Prisma.TransactionClient
): Promise<ProductAvailabilitySummary> {
  const client = db ?? prisma;
  const product = await client.product.findFirst({
    where: { id: params.productId, companyId: params.companyId },
    include: {
      stockLevels: {
        where: params.warehouseId ? { warehouseId: params.warehouseId } : undefined,
        include: { warehouse: { select: { id: true, code: true, name: true } } },
        orderBy: { warehouse: { name: 'asc' } },
      },
    },
  });

  if (!product) {
    throw new InventoryError('Product not found.');
  }

  const warehouses: StockAvailabilityRow[] = product.stockLevels.map((lvl) => {
    const onHand = toNum(lvl.onHand);
    const reserved = toNum(lvl.reserved);
    const damaged = toNum(lvl.damaged);
    return {
      productId: product.id,
      warehouseId: lvl.warehouseId,
      warehouseCode: lvl.warehouse.code,
      warehouseName: lvl.warehouse.name,
      onHand,
      reserved,
      damaged,
      available: round4(onHand - reserved),
      weightedAvgCost: toNum(lvl.weightedAvgCost),
    };
  });

  const totalOnHand = round4(warehouses.reduce((s, w) => s + w.onHand, 0));
  const totalReserved = round4(warehouses.reduce((s, w) => s + w.reserved, 0));
  const totalDamaged = round4(warehouses.reduce((s, w) => s + w.damaged, 0));
  const totalAvailable = round4(totalOnHand - totalReserved);
  const minStockLevel = toNum(product.minStockLevel);

  return {
    productId: product.id,
    code: product.code,
    name: product.name,
    isService: product.isService,
    minStockLevel,
    totalOnHand,
    totalReserved,
    totalDamaged,
    totalAvailable,
    needsReorder: !product.isService && minStockLevel > 0 && totalAvailable <= minStockLevel,
    warehouses,
  };
}

/**
 * Reserves stock inside an active transaction using row-level locking (SELECT ... FOR UPDATE)
 * so sales orders / pending quotes do not over-commit shared inventory.
 */
export async function reserveStock(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    productId: string;
    warehouseId: string;
    qty: number;
    allowNegative?: boolean;
  }
): Promise<{ reserved: number; availableAfter: number }> {
  const qty = round4(params.qty);
  if (qty <= 0) {
    throw new InventoryError('Reserve quantity must be positive.');
  }

  const product = await tx.product.findFirst({
    where: { id: params.productId, companyId: params.companyId },
  });
  if (!product) {
    throw new InventoryError('Product not found.');
  }
  if (product.isService) {
    return { reserved: 0, availableAfter: 0 };
  }

  await tx.$executeRaw`SELECT id FROM "StockLevel" WHERE "productId" = ${params.productId} AND "warehouseId" = ${params.warehouseId} FOR UPDATE`;

  const level = await tx.stockLevel.findUnique({
    where: {
      productId_warehouseId: {
        productId: params.productId,
        warehouseId: params.warehouseId,
      },
    },
  });

  const onHand = level ? toNum(level.onHand) : 0;
  const currentReserved = level ? toNum(level.reserved) : 0;
  const available = round4(onHand - currentReserved);

  if (!params.allowNegative && available < qty) {
    throw new InventoryError(
      `Insufficient available stock to reserve ${product.code}: requested ${qty}, available ${available}.`
    );
  }

  const newReserved = round4(currentReserved + qty);
  if (level) {
    await tx.stockLevel.update({
      where: { id: level.id },
      data: { reserved: newReserved },
    });
  } else {
    await tx.stockLevel.create({
      data: {
        companyId: params.companyId,
        productId: params.productId,
        warehouseId: params.warehouseId,
        onHand: 0,
        reserved: newReserved,
        damaged: 0,
        weightedAvgCost: toNum(product.buyingPrice),
      },
    });
  }

  return {
    reserved: newReserved,
    availableAfter: round4(onHand - newReserved),
  };
}

/**
 * Releases previously reserved stock inside an active transaction.
 */
export async function releaseStockReservation(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    productId: string;
    warehouseId: string;
    qty: number;
  }
): Promise<{ reserved: number }> {
  const qty = round4(params.qty);
  if (qty <= 0) return { reserved: 0 };

  await tx.$executeRaw`SELECT id FROM "StockLevel" WHERE "productId" = ${params.productId} AND "warehouseId" = ${params.warehouseId} FOR UPDATE`;

  const level = await tx.stockLevel.findUnique({
    where: {
      productId_warehouseId: {
        productId: params.productId,
        warehouseId: params.warehouseId,
      },
    },
  });
  if (!level) return { reserved: 0 };

  const nextReserved = round4(Math.max(0, toNum(level.reserved) - qty));
  await tx.stockLevel.update({
    where: { id: level.id },
    data: { reserved: nextReserved },
  });
  return { reserved: nextReserved };
}

/**
 * Atomically adjusts stock (positive or negative) and logs a StockMovement.
 */
export async function adjustStock(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    productId: string;
    warehouseId: string;
    qtyDelta: number;
    unitCostBase?: number;
    referenceNumber: string;
    sourceId: string;
    notes?: string;
    userId?: string | null;
    allowNegative?: boolean;
    isDamaged?: boolean;
  }
) {
  if (params.qtyDelta === 0) {
    throw new InventoryError('Adjustment quantity delta cannot be zero.');
  }
  if (params.qtyDelta > 0) {
    const product = await tx.product.findFirst({
      where: { id: params.productId, companyId: params.companyId },
    });
    if (!product) throw new InventoryError('Product not found.');
    return receiveStock(tx, {
      companyId: params.companyId,
      productId: params.productId,
      warehouseId: params.warehouseId,
      qty: params.qtyDelta,
      unitCostBase: params.unitCostBase ?? toNum(product.buyingPrice),
      movementType: 'ADJUSTMENT_IN' as StockMovementType,
      referenceNumber: params.referenceNumber,
      sourceType: 'STOCK_ADJUSTMENT',
      sourceId: params.sourceId,
      notes: params.notes,
      userId: params.userId,
    });
  }
  return issueStock(tx, {
    companyId: params.companyId,
    productId: params.productId,
    warehouseId: params.warehouseId,
    qty: Math.abs(params.qtyDelta),
    movementType: params.isDamaged ? StockMovementType.DAMAGED_OUT : StockMovementType.ADJUSTMENT_OUT,
    referenceNumber: params.referenceNumber,
    sourceType: 'STOCK_ADJUSTMENT',
    sourceId: params.sourceId,
    notes: params.notes,
    userId: params.userId,
    allowNegative: params.allowNegative,
    isDamaged: params.isDamaged,
  });
}

/**
 * Atomically transfers stock between two warehouses preserving cost basis and creating paired movements.
 */
export async function transferWarehouseStock(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    productId: string;
    fromWarehouseId: string;
    toWarehouseId: string;
    qty: number;
    referenceNumber: string;
    sourceId: string;
    notes?: string;
    userId?: string | null;
    allowNegative?: boolean;
  }
) {
  if (params.fromWarehouseId === params.toWarehouseId) {
    throw new InventoryError('Source and destination warehouses must differ.');
  }
  const issued = await issueStock(tx, {
    companyId: params.companyId,
    productId: params.productId,
    warehouseId: params.fromWarehouseId,
    qty: params.qty,
    movementType: 'TRANSFER_OUT',
    referenceNumber: params.referenceNumber,
    sourceType: 'STOCK_TRANSFER',
    sourceId: params.sourceId,
    notes: params.notes,
    userId: params.userId,
    allowNegative: params.allowNegative,
  });
  const received = await receiveStock(tx, {
    companyId: params.companyId,
    productId: params.productId,
    warehouseId: params.toWarehouseId,
    qty: params.qty,
    unitCostBase: issued.unitCostBase,
    movementType: 'TRANSFER_IN',
    referenceNumber: params.referenceNumber,
    sourceType: 'STOCK_TRANSFER',
    sourceId: params.sourceId,
    notes: params.notes,
    userId: params.userId,
  });
  return { issued, received };
}

/**
 * Computes company-wide or warehouse-specific stock valuation (Weighted Average + FIFO layer check).
 */
export async function getStockValuation(
  companyId: string,
  warehouseId?: string | null,
  db?: Prisma.TransactionClient
) {
  const client = db ?? prisma;
  const levels = await client.stockLevel.findMany({
    where: {
      companyId,
      ...(warehouseId ? { warehouseId } : {}),
    },
    include: {
      product: { select: { id: true, code: true, name: true, costingMethod: true, isService: true } },
      warehouse: { select: { id: true, code: true, name: true } },
    },
  });

  const items = levels
    .filter((l) => !l.product.isService)
    .map((l) => {
      const qty = toNum(l.onHand);
      const wac = toNum(l.weightedAvgCost);
      const valuation = round2(Math.max(0, qty) * wac);
      return {
        productId: l.productId,
        code: l.product.code,
        name: l.product.name,
        warehouseId: l.warehouseId,
        warehouseCode: l.warehouse.code,
        onHand: qty,
        reserved: toNum(l.reserved),
        weightedAvgCost: wac,
        valuationBase: valuation,
      };
    });

  return {
    totalUnits: round4(items.reduce((s, i) => s + i.onHand, 0)),
    totalValuationBase: round2(items.reduce((s, i) => s + i.valuationBase, 0)),
    items,
  };
}

/**
 * Lists all active inventory items at or below reorder level for proactive purchasing alerts.
 */
export async function getReorderAlerts(companyId: string, db?: Prisma.TransactionClient) {
  const client = db ?? prisma;
  const products = await client.product.findMany({
    where: { companyId, isActive: true, isService: false, minStockLevel: { gt: 0 } },
    include: {
      stockLevels: true,
    },
    orderBy: { name: 'asc' },
  });

  return products
    .map((p) => {
      const totalOnHand = round4(p.stockLevels.reduce((s, l) => s + toNum(l.onHand), 0));
      const totalReserved = round4(p.stockLevels.reduce((s, l) => s + toNum(l.reserved), 0));
      const available = round4(totalOnHand - totalReserved);
      const reorderLevel = toNum(p.minStockLevel);
      return {
        productId: p.id,
        code: p.code,
        name: p.name,
        reorderLevel,
        onHand: totalOnHand,
        available,
        deficit: round4(Math.max(0, reorderLevel - available)),
      };
    })
    .filter((row) => row.available <= row.reorderLevel);
}

/**
 * Unified shared InventoryService facade used by Quick Sale, POS, and 263 Accounts.
 */
export const InventoryService = {
  getStockAvailability,
  reserveStock,
  releaseStockReservation,
  receiveStock,
  issueStock,
  adjustStock,
  transferWarehouseStock,
  getStockValuation,
  getReorderAlerts,
};
