import { NextRequest, NextResponse } from 'next/server';
import {
  CostingMethod,
  DevicePlatform,
  PaymentMethod,
  PricingMode,
  Prisma,
  PurchaseDocType,
  SalesDocType,
  SyncRecordStatus,
} from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import {
  assertBranchAccess,
  AuthError,
  getAuthContext,
  getRequestMetadata,
  hasModulePermission,
} from '@/lib/auth';
import type { ModuleKey } from '@/lib/permissions';
import { handleApiError } from '@/lib/api-utils';
import { executePosSaleWithIntegration, posSalePayloadSchema } from '@/lib/accounting/pos-integration';
import { createOrPostSalesDocument, postCustomerReceipt } from '@/lib/accounting/sales-posting';
import { createOrPostPurchaseDocument } from '@/lib/accounting/purchasing-posting';
import { InventoryError, issueStock, receiveStock } from '@/lib/accounting/inventory';
import { getSystemAccount, postJournalEntry } from '@/lib/accounting/ledger';
import { ensureDeviceReservedBlocks, nextDocumentNumber, peekNextDocumentNumbers } from '@/lib/sequence';
import { recordAudit } from '@/lib/audit';
import { createNotification, notifyDailySalesUpdate } from '@/lib/security';
import { round2, toNum } from '@/lib/money';

function salesModuleForDocType(docType: SalesDocType): ModuleKey {
  switch (docType) {
    case 'QUOTATION':
    case 'PROFORMA':
      return 'QUOTATIONS';
    case 'SALES_ORDER':
      return 'SALES_ORDERS';
    case 'CREDIT_NOTE':
      return 'CREDIT_NOTES';
    default:
      return 'TAX_INVOICES';
  }
}

export async function GET(req: NextRequest) {
  try {
    const rawCtx = await getAuthContext();
    if (!rawCtx) {
      throw new AuthError('Authentication required.', 401);
    }
    const ctx = rawCtx;
    const meta = await getRequestMetadata();
    const deviceUid = req.nextUrl.searchParams.get('deviceUid') || meta.deviceUid || null;

    let numberReservations: Awaited<ReturnType<typeof ensureDeviceReservedBlocks>> = [];
    if (deviceUid) {
      const device = await prisma.registeredDevice.upsert({
        where: {
          companyId_deviceUid: {
            companyId: ctx.company.id,
            deviceUid,
          },
        },
        create: {
          companyId: ctx.company.id,
          deviceUid,
          deviceName: `Terminal ${deviceUid.slice(-6).toUpperCase()}`,
          platform: 'WEB',
          status: 'ACTIVE',
          lastIpAddress: meta.ipAddress,
          lastSyncAt: new Date(),
        },
        update: {
          lastIpAddress: meta.ipAddress,
          lastSyncAt: new Date(),
        },
      });
      if (device.status === 'ACTIVE') {
        numberReservations = await prisma.$transaction((tx) =>
          ensureDeviceReservedBlocks(tx, {
            companyId: ctx.company.id,
            deviceId: device.id,
            docTypes: ['QUOTATION', 'TAX_INVOICE', 'CREDIT_NOTE', 'SALES_RETURN', 'SALES_ORDER', 'DELIVERY_NOTE'],
            minRemaining: 5,
            blockSize: 20,
          })
        );
      }
    }

    const branchScope =
      ctx.branchAccessMode === 'RESTRICTED' &&
      ctx.role !== 'SYSTEM_ADMIN' &&
      ctx.role !== 'BUSINESS_OWNER'
        ? { branchId: { in: ctx.allowedBranchIds } }
        : {};

    const [
      company,
      branches,
      warehouses,
      currencies,
      exchangeRates,
      taxCodes,
      bankAccounts,
      categories,
      products,
      customers,
      suppliers,
      salesDocuments,
      posSales,
      posShifts,
      customerPayments,
      purchaseDocuments,
      accounts,
      journalAggregates,
      fiscalYears,
      devices,
      syncRecords,
      latestBackup,
      nextDocumentNumbers,
      revokedUsersRows,
    ] = await Promise.all([
      prisma.company.findUnique({
        where: { id: ctx.company.id },
        select: {
          id: true,
          name: true,
          databaseName: true,
          companyGroupKey: true,
          fiscalYear: true,
          isCurrentFiscalYear: true,
          tradingName: true,
          email: true,
          phone: true,
          address1: true,
          city: true,
          country: true,
          taxNumber: true,
          vatNumber: true,
          baseCurrencyCode: true,
          allowNegativeStock: true,
          invoiceTemplateJson: true,
          salesmanSettingsJson: true,
          backupScheduleJson: true,
        },
      }),
      prisma.branch.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        orderBy: { name: 'asc' },
      }),
      prisma.warehouse.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        orderBy: { name: 'asc' },
      }),
      prisma.currency.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        orderBy: { code: 'asc' },
      }),
      prisma.exchangeRate.findMany({
        where: { companyId: ctx.company.id },
        orderBy: { effectiveDate: 'desc' },
        take: 100,
      }),
      prisma.taxCode.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        orderBy: { code: 'asc' },
      }),
      prisma.bankAccount.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        orderBy: { bankName: 'asc' },
      }),
      prisma.category.findMany({
        where: { companyId: ctx.company.id },
        orderBy: { name: 'asc' },
      }),
      prisma.product.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        include: {
          category: { select: { id: true, name: true } },
          stockLevels: {
            include: { warehouse: { select: { id: true, code: true, name: true } } },
          },
        },
        orderBy: { name: 'asc' },
      }),
      prisma.customer.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        orderBy: { name: 'asc' },
      }),
      prisma.supplier.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        orderBy: { name: 'asc' },
      }),
      prisma.salesDocument.findMany({
        where: { companyId: ctx.company.id, ...branchScope },
        include: {
          customer: { select: { id: true, code: true, name: true, phone: true, vatNumber: true, taxNumber: true, billingAddress: true } },
          branch: { select: { id: true, code: true, name: true } },
          warehouse: { select: { id: true, code: true, name: true } },
          lines: { orderBy: { lineNumber: 'asc' } },
        },
        orderBy: { docDate: 'desc' },
        take: 300,
      }),
      prisma.posSale.findMany({
        where: { companyId: ctx.company.id, ...branchScope },
        include: {
          customer: { select: { id: true, code: true, name: true } },
          branch: { select: { id: true, code: true, name: true } },
          warehouse: { select: { id: true, code: true, name: true } },
          lines: true,
          payments: true,
        },
        orderBy: { saleDate: 'desc' },
        take: 250,
      }),
      prisma.posShift.findMany({
        where: { companyId: ctx.company.id, status: 'OPEN', ...branchScope },
        orderBy: { openedAt: 'desc' },
      }),
      prisma.customerPayment.findMany({
        where: { companyId: ctx.company.id },
        include: { customer: { select: { id: true, code: true, name: true } } },
        orderBy: { paymentDate: 'desc' },
        take: 200,
      }),
      prisma.purchaseDocument.findMany({
        where: { companyId: ctx.company.id, ...branchScope },
        include: {
          supplier: { select: { id: true, code: true, name: true } },
          lines: { orderBy: { lineNumber: 'asc' } },
        },
        orderBy: { docDate: 'desc' },
        take: 200,
      }),
      prisma.account.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        orderBy: { code: 'asc' },
      }),
      prisma.journalLine.groupBy({
        by: ['accountId'],
        where: {
          journalEntry: { companyId: ctx.company.id, status: 'POSTED' },
        },
        _sum: { debitBase: true, creditBase: true },
      }),
      prisma.company.findMany({
        where: ctx.company.companyGroupKey
          ? { companyGroupKey: ctx.company.companyGroupKey }
          : { id: ctx.company.id },
        select: {
          id: true,
          name: true,
          databaseName: true,
          fiscalYear: true,
          isCurrentFiscalYear: true,
          fiscalYearStartMonth: true,
          createdAt: true,
        },
        orderBy: [{ isCurrentFiscalYear: 'desc' }, { fiscalYear: 'desc' }],
      }),
      prisma.registeredDevice.findMany({
        where: { companyId: ctx.company.id },
        include: { assignedUser: { select: { id: true, name: true, username: true } } },
        orderBy: [{ status: 'asc' }, { lastSyncAt: 'desc' }],
      }),
      prisma.syncRecord.findMany({
        where: { companyId: ctx.company.id },
        include: { device: { select: { id: true, deviceName: true, platform: true, deviceUid: true } } },
        orderBy: { createdAt: 'desc' },
        take: 150,
      }),
      prisma.companyBackup.findFirst({
        where: { companyId: ctx.company.id },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          version: true,
          label: true,
          databaseName: true,
          fiscalYear: true,
          backupScope: true,
          checksumSha256: true,
          sizeBytes: true,
          createdByName: true,
          createdAt: true,
          restoredAt: true,
        },
      }),
      peekNextDocumentNumbers(ctx.company.id, ['QUOTATION', 'TAX_INVOICE', 'CREDIT_NOTE', 'SALES_RETURN', 'SALES_ORDER', 'DELIVERY_NOTE']),
      prisma.companyUser.findMany({
        where: {
          companyId: ctx.company.id,
          user: {
            OR: [
              { isActive: false },
              { loginEnabled: false },
              { mustChangePassword: true },
              { suspendedUntil: { gt: new Date() } },
              { lockedUntil: { gt: new Date() } },
            ],
          },
        },
        select: { userId: true },
      }),
    ]);

    const balanceMap = new Map(
      journalAggregates.map((a) => [
        a.accountId,
        round2(toNum(a._sum.debitBase) - toNum(a._sum.creditBase)),
      ])
    );

    const serializedProducts = products.map((p) => {
      const levels = p.stockLevels.map((l) => ({
        id: l.id,
        warehouseId: l.warehouseId,
        warehouseName: l.warehouse.name,
        warehouseCode: l.warehouse.code,
        onHand: Number(l.onHand),
        reserved: Number(l.reserved),
        damaged: Number(l.damaged),
        weightedAvgCost: Number(l.weightedAvgCost),
      }));
      const totalOnHand = round2(levels.reduce((s, l) => s + l.onHand, 0));
      const totalValuation = round2(
        levels.reduce((s, l) => s + Math.max(0, l.onHand) * l.weightedAvgCost, 0)
      );
      return {
        id: p.id,
        code: p.code,
        barcode: p.barcode,
        name: p.name,
        description: p.description,
        categoryId: p.categoryId,
        categoryName: p.category?.name ?? null,
        subcategory: p.subcategory,
        unit: p.unit,
        buyingPrice: Number(p.buyingPrice),
        sellingPrice: Number(p.sellingPrice),
        wholesalePrice: Number(p.wholesalePrice),
        retailPrice: Number(p.retailPrice),
        minStockLevel: Number(p.minStockLevel),
        maxStockLevel: Number(p.maxStockLevel),
        costingMethod: p.costingMethod,
        taxCodeId: p.taxCodeId,
        isService: p.isService,
        stockLevels: levels,
        totalOnHand,
        totalAvailable: totalOnHand,
        totalValuation,
      };
    });

    const serializedAccounts = accounts.map((acc) => {
      const rawNet = balanceMap.get(acc.id) ?? 0;
      const normalDebit = acc.type === 'ASSET' || acc.type === 'EXPENSE';
      return {
        id: acc.id,
        code: acc.code,
        name: acc.name,
        type: acc.type,
        subType: acc.subType,
        systemRole: acc.systemRole,
        currencyCode: acc.currencyCode,
        balanceBase: normalDebit ? rawNet : round2(-rawNet),
        debitTotal: rawNet > 0 ? rawNet : 0,
        creditTotal: rawNet < 0 ? round2(-rawNet) : 0,
      };
    });

    return NextResponse.json({
      syncedAt: new Date().toISOString(),
      company,
      branches,
      warehouses,
      currencies: currencies.map((c) => ({
        ...c,
        exchangeRates: exchangeRates
          .filter((r) => r.currencyCode === c.code)
          .slice(0, 5)
          .map((r) => ({
            id: r.id,
            rateToBase: Number(r.rateToBase),
            effectiveDate: r.effectiveDate,
          })),
      })),
      taxCodes: taxCodes.map((t) => ({ ...t, rate: Number(t.rate) })),
      bankAccounts: bankAccounts.map((b) => ({
        ...b,
        openingBalance: Number(b.openingBalance),
        currentBalance: Number(b.currentBalance),
      })),
      categories,
      products: serializedProducts,
      customers: customers.map((c) => ({
        ...c,
        creditLimit: Number(c.creditLimit),
        currentBalance: Number(c.currentBalanceBase),
      })),
      suppliers: suppliers.map((s) => ({
        ...s,
        currentBalance: Number(s.currentBalanceBase),
      })),
      salesDocuments: salesDocuments.map((d) => ({
        ...d,
        exchangeRate: Number(d.exchangeRate),
        overallDiscountPct: Number(d.overallDiscountPct),
        subtotalForeign: Number(d.subtotalForeign),
        discountForeign: Number(d.discountForeign),
        taxForeign: Number(d.taxForeign),
        totalForeign: Number(d.totalForeign),
        amountPaidForeign: Number(d.amountPaidForeign),
        balanceForeign: Number(d.balanceForeign),
        subtotalBase: Number(d.subtotalBase),
        taxBase: Number(d.taxBase),
        totalBase: Number(d.totalBase),
        cogsBase: Number(d.cogsBase),
        lines: d.lines.map((l) => ({
          ...l,
          qty: Number(l.qty),
          unitPriceForeign: Number(l.unitPriceForeign),
          discountPct: Number(l.discountPct),
          taxRate: Number(l.taxRate),
          lineSubtotalForeign: Number(l.lineSubtotalForeign),
          lineTaxForeign: Number(l.lineTaxForeign),
          lineTotalForeign: Number(l.lineTotalForeign),
          costPriceBase: Number(l.costPriceBase),
          lineCogsBase: Number(l.lineCogsBase),
        })),
      })),
      posSales: posSales.map((p) => ({
        ...p,
        exchangeRate: Number(p.exchangeRate),
        subtotalForeign: Number(p.subtotalForeign),
        discountForeign: Number(p.discountForeign),
        taxForeign: Number(p.taxForeign),
        totalForeign: Number(p.totalForeign),
        totalBase: Number(p.totalBase),
        tenderedForeign: Number(p.tenderedForeign),
        changeForeign: Number(p.changeForeign),
        lines: p.lines.map((l) => ({
          ...l,
          qty: Number(l.qty),
          unitPriceForeign: Number(l.unitPriceForeign),
          discountPct: Number(l.discountPct),
          taxRate: Number(l.taxRate),
          lineTotalForeign: Number(l.lineTotalForeign),
          costBase: Number(l.costBase),
        })),
        payments: p.payments.map((pay) => ({
          ...pay,
          amountForeign: Number(pay.amountForeign),
          amountBase: Number(pay.amountBase),
        })),
      })),
      posShifts: posShifts.map((sh) => ({
        ...sh,
        openingFloatBase: Number(sh.openingFloatBase),
        expectedCashBase: Number(sh.expectedCashBase),
      })),
      customerPayments: customerPayments.map((pay) => ({
        ...pay,
        exchangeRate: Number(pay.exchangeRate),
        amountForeign: Number(pay.amountForeign),
        amountBase: Number(pay.amountBase),
        unallocatedBase: Number(pay.unallocatedBase),
      })),
      purchaseDocuments: purchaseDocuments.map((pd) => ({
        ...pd,
        exchangeRate: Number(pd.exchangeRate),
        subtotalForeign: Number(pd.subtotalForeign),
        taxForeign: Number(pd.taxForeign),
        totalForeign: Number(pd.totalForeign),
        amountPaidForeign: Number(pd.amountPaidForeign),
        balanceForeign: Number(pd.balanceForeign),
        totalBase: Number(pd.totalBase),
        lines: pd.lines.map((l) => ({
          ...l,
          qtyOrdered: Number(l.qtyOrdered),
          qtyReceived: Number(l.qtyReceived),
          unitCostForeign: Number(l.unitCostForeign),
          discountPct: Number(l.discountPct),
          taxRate: Number(l.taxRate),
          lineSubtotalForeign: Number(l.lineSubtotalForeign),
          lineTaxForeign: Number(l.lineTaxForeign),
          lineTotalForeign: Number(l.lineTotalForeign),
        })),
      })),
      accounts: serializedAccounts,
      fiscalYears,
      devices,
      syncRecords,
      latestBackup,
      nextDocumentNumbers,
      numberReservations,
      revokedOfflineUserIds: revokedUsersRows.map((r) => r.userId),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const syncItemSchema = z.object({
  clientTxId: z.string().min(4),
  localTempId: z.string().optional().nullable(),
  entityType: z.enum([
    'POS_SALE',
    'SALES_DOC',
    'RECEIPT',
    'CUSTOMER',
    'SUPPLIER',
    'PURCHASE_DOC',
    'INVENTORY_OP',
    'PRODUCT',
  ]),
  action: z.string().default('CREATE'),
  provisionalNumber: z.string().optional().nullable(),
  payload: z.record(z.string(), z.unknown()),
  clientCreatedAt: z.string().optional().nullable(),
});

const syncPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('SYNC_BATCH'),
    deviceUid: z.string().min(4),
    deviceName: z.string().optional(),
    platform: z.nativeEnum(DevicePlatform).optional(),
    records: z.array(syncItemSchema).max(100),
  }),
  z.object({
    action: z.literal('RETRY_RECORD'),
    syncRecordId: z.string(),
    forceAllowNegativeStock: z.boolean().optional().default(false),
  }),
  z.object({
    action: z.literal('RESOLVE_CONFLICT'),
    syncRecordId: z.string(),
    resolutionAction: z.enum(['OVERRIDE_NEGATIVE_STOCK', 'DISCARD_WITH_AUDIT']),
    notes: z.string().optional(),
  }),
  z.object({
    action: z.literal('RESERVE_NUMBER_BLOCK'),
    deviceUid: z.string().min(4),
    deviceName: z.string().optional(),
    platform: z.nativeEnum(DevicePlatform).optional(),
    docTypes: z
      .array(z.string())
      .default(['QUOTATION', 'TAX_INVOICE', 'CREDIT_NOTE', 'SALES_RETURN', 'SALES_ORDER', 'DELIVERY_NOTE']),
    blockSize: z.number().int().min(5).max(200).optional().default(20),
  }),
]);

async function processSingleSyncItem(
  ctx: NonNullable<Awaited<ReturnType<typeof getAuthContext>>>,
  deviceId: string | null,
  item: z.infer<typeof syncItemSchema>,
  idMap: Map<string, string>,
  forceAllowNegativeStock = false
): Promise<{
  clientTxId: string;
  entityType: string;
  status: 'SYNCED' | 'DUPLICATE_SKIPPED' | 'CONFLICT' | 'FAILED';
  serverEntityId?: string | null;
  serverDocNumber?: string | null;
  localTempId?: string | null;
  message?: string;
}> {
  const existingRecord = await prisma.syncRecord.findUnique({
    where: {
      companyId_clientTxId: { companyId: ctx.company.id, clientTxId: item.clientTxId },
    },
  });

  if (existingRecord && existingRecord.status === 'SYNCED') {
    if (item.localTempId && existingRecord.serverEntityId) {
      idMap.set(item.localTempId, existingRecord.serverEntityId);
    }
    return {
      clientTxId: item.clientTxId,
      entityType: item.entityType,
      status: 'DUPLICATE_SKIPPED',
      serverEntityId: existingRecord.serverEntityId,
      serverDocNumber: existingRecord.serverDocNumber,
      localTempId: item.localTempId,
      message: 'Already synchronised on central server (duplicate prevented).',
    };
  }

  const resolveId = (val: unknown): string | undefined => {
    if (typeof val !== 'string' || !val) return undefined;
    return idMap.get(val) ?? val;
  };

  let serverEntityId: string | null = null;
  let serverDocNumber: string | null = null;

  try {
    switch (item.entityType) {
      case 'CUSTOMER': {
        if (!hasModulePermission(ctx, 'CUSTOMER_ACCOUNTS', 'CREATE')) {
          throw new AuthError('Permission denied: cannot sync customer records.', 403);
        }
        const p = item.payload as {
          code?: string;
          name?: string;
          contactName?: string | null;
          email?: string | null;
          phone?: string | null;
          mobile?: string | null;
          billingAddress?: string | null;
          physicalAddress?: string | null;
          taxNumber?: string | null;
          vatNumber?: string | null;
          priceLevel?: 'RETAIL' | 'WHOLESALE';
          currencyCode?: string;
          creditLimit?: number;
          paymentTermsDays?: number;
        };
        const code = String(p.code ?? '').toUpperCase().trim();
        const name = String(p.name ?? '').trim();
        if (!code || !name) throw new Error('Customer code and name are required.');

        const existingCustomer = await prisma.customer.findUnique({
          where: { companyId_code: { companyId: ctx.company.id, code } },
        });
        if (existingCustomer) {
          if (existingCustomer.name.trim().toLowerCase() !== name.toLowerCase()) {
            await prisma.syncRecord.upsert({
              where: { companyId_clientTxId: { companyId: ctx.company.id, clientTxId: item.clientTxId } },
              create: {
                companyId: ctx.company.id,
                deviceId,
                clientTxId: item.clientTxId,
                entityType: item.entityType,
                action: item.action,
                status: 'CONFLICT',
                payloadJson: item.payload as Prisma.InputJsonValue,
                conflictDetailsJson: {
                  type: 'DUPLICATE_CUSTOMER_CODE',
                  existingId: existingCustomer.id,
                  existingName: existingCustomer.name,
                  incomingName: name,
                },
                errorMessage: `Customer code ${code} already exists for "${existingCustomer.name}".`,
                clientCreatedAt: item.clientCreatedAt ? new Date(item.clientCreatedAt) : null,
              },
              update: {
                status: 'CONFLICT',
                attempts: { increment: 1 },
                errorMessage: `Customer code ${code} already exists for "${existingCustomer.name}".`,
              },
            });
            return {
              clientTxId: item.clientTxId,
              entityType: item.entityType,
              status: 'CONFLICT',
              message: `Customer code ${code} conflicts with existing "${existingCustomer.name}".`,
            };
          }
          serverEntityId = existingCustomer.id;
          serverDocNumber = existingCustomer.code;
        } else {
          const created = await prisma.customer.create({
            data: {
              companyId: ctx.company.id,
              code,
              name,
              contactName: p.contactName ?? null,
              email: p.email ?? null,
              phone: p.phone ?? null,
              mobile: p.mobile ?? null,
              billingAddress: p.billingAddress ?? null,
              physicalAddress: p.physicalAddress ?? null,
              taxNumber: p.taxNumber ?? null,
              vatNumber: p.vatNumber ?? null,
              priceLevel: p.priceLevel === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL',
              currencyCode: p.currencyCode || ctx.company.baseCurrencyCode,
              creditLimit: p.creditLimit ?? 0,
              paymentTermsDays: p.paymentTermsDays ?? 30,
            },
          });
          serverEntityId = created.id;
          serverDocNumber = created.code;
        }
        break;
      }

      case 'SUPPLIER': {
        if (!hasModulePermission(ctx, 'SUPPLIER_ACCOUNTS', 'CREATE')) {
          throw new AuthError('Permission denied: cannot sync supplier records.', 403);
        }
        const p = item.payload as {
          code?: string;
          name?: string;
          email?: string | null;
          phone?: string | null;
          address?: string | null;
          taxNumber?: string | null;
          vatNumber?: string | null;
          currencyCode?: string;
          paymentTermsDays?: number;
        };
        const code = String(p.code ?? '').toUpperCase().trim();
        const name = String(p.name ?? '').trim();
        if (!code || !name) throw new Error('Supplier code and name are required.');

        const existingSup = await prisma.supplier.findUnique({
          where: { companyId_code: { companyId: ctx.company.id, code } },
        });
        if (existingSup) {
          if (existingSup.name.trim().toLowerCase() !== name.toLowerCase()) {
            await prisma.syncRecord.upsert({
              where: { companyId_clientTxId: { companyId: ctx.company.id, clientTxId: item.clientTxId } },
              create: {
                companyId: ctx.company.id,
                deviceId,
                clientTxId: item.clientTxId,
                entityType: item.entityType,
                action: item.action,
                status: 'CONFLICT',
                payloadJson: item.payload as Prisma.InputJsonValue,
                conflictDetailsJson: {
                  type: 'DUPLICATE_SUPPLIER_CODE',
                  existingId: existingSup.id,
                  existingName: existingSup.name,
                },
                errorMessage: `Supplier code ${code} already exists for "${existingSup.name}".`,
                clientCreatedAt: item.clientCreatedAt ? new Date(item.clientCreatedAt) : null,
              },
              update: {
                status: 'CONFLICT',
                attempts: { increment: 1 },
              },
            });
            return {
              clientTxId: item.clientTxId,
              entityType: item.entityType,
              status: 'CONFLICT',
              message: `Supplier code ${code} conflicts with "${existingSup.name}".`,
            };
          }
          serverEntityId = existingSup.id;
          serverDocNumber = existingSup.code;
        } else {
          const created = await prisma.supplier.create({
            data: {
              companyId: ctx.company.id,
              code,
              name,
              email: p.email ?? null,
              phone: p.phone ?? null,
              address: p.address ?? null,
              taxNumber: p.taxNumber ?? null,
              vatNumber: p.vatNumber ?? null,
              currencyCode: p.currencyCode || ctx.company.baseCurrencyCode,
              paymentTermsDays: p.paymentTermsDays ?? 30,
            },
          });
          serverEntityId = created.id;
          serverDocNumber = created.code;
        }
        break;
      }

      case 'PRODUCT': {
        if (!hasModulePermission(ctx, 'INVENTORY', 'CREATE')) {
          throw new AuthError('Permission denied: cannot sync inventory products.', 403);
        }
        const p = item.payload as {
          code?: string;
          barcode?: string | null;
          name?: string;
          description?: string | null;
          unit?: string;
          buyingPrice?: number;
          sellingPrice?: number;
          wholesalePrice?: number;
          retailPrice?: number;
          minStockLevel?: number;
          maxStockLevel?: number;
          costingMethod?: CostingMethod;
          isService?: boolean;
          openingQty?: number;
          warehouseId?: string;
        };
        const code = String(p.code ?? '').toUpperCase().trim();
        const name = String(p.name ?? '').trim();
        if (!code || !name) throw new Error('Product code and name are required.');

        const existingProd = await prisma.product.findUnique({
          where: { companyId_code: { companyId: ctx.company.id, code } },
        });
        if (existingProd) {
          serverEntityId = existingProd.id;
          serverDocNumber = existingProd.code;
        } else {
          const created = await prisma.$transaction(async (tx) => {
            const prod = await tx.product.create({
              data: {
                companyId: ctx.company.id,
                code,
                barcode: p.barcode ?? null,
                name,
                description: p.description ?? null,
                unit: p.unit || 'Each',
                buyingPrice: p.buyingPrice ?? 0,
                sellingPrice: p.sellingPrice ?? 0,
                wholesalePrice: p.wholesalePrice ?? p.sellingPrice ?? 0,
                retailPrice: p.retailPrice ?? p.sellingPrice ?? 0,
                minStockLevel: p.minStockLevel ?? 5,
                maxStockLevel: p.maxStockLevel ?? 200,
                costingMethod: p.costingMethod ?? 'WEIGHTED_AVERAGE',
                isService: Boolean(p.isService),
              },
            });
            if ((p.openingQty ?? 0) > 0 && p.warehouseId && !p.isService) {
              await receiveStock(tx, {
                companyId: ctx.company.id,
                productId: prod.id,
                warehouseId: p.warehouseId,
                qty: Number(p.openingQty),
                unitCostBase: Number(p.buyingPrice ?? 0),
                movementType: 'OPENING_BALANCE',
                referenceNumber: `OPEN-${prod.code}`,
                sourceType: 'PRODUCT_OPENING',
                sourceId: prod.id,
                userId: ctx.user.id,
              });
            }
            return prod;
          });
          serverEntityId = created.id;
          serverDocNumber = created.code;
        }
        break;
      }

      case 'SALES_DOC': {
        const raw = item.payload as Record<string, unknown>;
        const docType = (raw.docType as SalesDocType) || 'TAX_INVOICE';
        const mod = salesModuleForDocType(docType);
        if (!hasModulePermission(ctx, mod, 'CREATE')) {
          throw new AuthError(`Permission denied: cannot create ${docType}.`, 403);
        }
        await assertBranchAccess(ctx, String(raw.branchId || ''));

        const lines = Array.isArray(raw.lines)
          ? raw.lines.map((l: Record<string, unknown>) => ({
              productId: resolveId(l.productId) ?? null,
              itemCode: String(l.itemCode ?? ''),
              description: String(l.description ?? ''),
              unit: String(l.unit ?? 'Each'),
              qty: Number(l.qty ?? 1),
              unitPriceForeign: Number(l.unitPriceForeign ?? 0),
              discountPct: Number(l.discountPct ?? 0),
              taxCodeId: l.taxCodeId ? String(l.taxCodeId) : null,
              taxRate: Number(l.taxRate ?? 0),
              warehouseId: l.warehouseId ? String(l.warehouseId) : null,
            }))
          : [];

        const doc = await prisma.$transaction((tx) =>
          createOrPostSalesDocument(tx, {
            companyId: ctx.company.id,
            userId: ctx.user.id,
            userName: ctx.user.name,
            docType,
            docDate: raw.docDate ? new Date(String(raw.docDate)) : new Date(),
            dueDate: raw.dueDate ? new Date(String(raw.dueDate)) : null,
            expiryDate: raw.expiryDate ? new Date(String(raw.expiryDate)) : null,
            branchId: String(raw.branchId),
            warehouseId: String(raw.warehouseId),
            customerId: resolveId(raw.customerId) || String(raw.customerId),
            salespersonId: ctx.user.id,
            salesCode: raw.salesCode ? String(raw.salesCode) : ctx.user.salesCode,
            reference: raw.reference ? String(raw.reference) : null,
            clientTxId: item.clientTxId,
            reservedDocNumber:
              item.provisionalNumber && !item.provisionalNumber.startsWith('OFF')
                ? item.provisionalNumber
                : typeof raw.reservedDocNumber === 'string'
                  ? raw.reservedDocNumber
                  : null,
            deviceId,
            sourceDocumentId: resolveId(raw.sourceDocumentId) ?? null,
            reason: raw.reason ? String(raw.reason) : null,
            currencyCode: String(raw.currencyCode || ctx.company.baseCurrencyCode),
            overrideExchangeRate:
              typeof raw.overrideExchangeRate === 'number' ? raw.overrideExchangeRate : null,
            pricingMode: (raw.pricingMode as PricingMode) || 'EXCLUSIVE',
            overallDiscountPct: Number(raw.overallDiscountPct ?? 0),
            restockItems: raw.restockItems === undefined ? true : Boolean(raw.restockItems),
            notes: raw.notes ? String(raw.notes) : null,
            terms: raw.terms ? String(raw.terms) : null,
            customerSnapshotJson:
              (raw.customerSnapshotJson as Record<string, string | null> | null) ?? null,
            postImmediately: raw.postImmediately === undefined ? true : Boolean(raw.postImmediately),
            allowNegativeStockOverride: forceAllowNegativeStock,
            lines,
            immediatePayment:
              (raw.immediatePayment as {
                paymentMethod: PaymentMethod;
                bankAccountId?: string | null;
                amountForeign: number;
                reference?: string;
              } | null) ?? null,
          })
        );
        serverEntityId = doc.id;
        serverDocNumber = doc.docNumber;
        break;
      }

      case 'POS_SALE': {
        if (!hasModulePermission(ctx, 'POS', 'CREATE')) {
          throw new AuthError('Permission denied: cannot sync POS sales.', 403);
        }
        const parsed = posSalePayloadSchema.parse({
          ...item.payload,
          clientTxId: item.clientTxId,
          customerId: resolveId(item.payload.customerId) ?? null,
          lines: Array.isArray(item.payload.lines)
            ? item.payload.lines.map((l: Record<string, unknown>) => ({
                ...l,
                productId: resolveId(l.productId) || String(l.productId),
              }))
            : [],
        });

        // Ensure shift exists and is open; if offline shift closed, attach to cashier's active shift
        let targetShift = await prisma.posShift.findFirst({
          where: { id: parsed.shiftId, companyId: ctx.company.id },
        });
        if (!targetShift || targetShift.status !== 'OPEN') {
          const fallbackShift = await prisma.posShift.findFirst({
            where: { companyId: ctx.company.id, status: 'OPEN' },
            orderBy: { openedAt: 'desc' },
          });
          if (!fallbackShift) {
            throw new InventoryError(
              'No open POS shift available on the server to receive offline POS sale.'
            );
          }
          targetShift = fallbackShift;
        }

        const result = await executePosSaleWithIntegration({
          ctx,
          saleReq: {
            ...parsed,
            shiftId: targetShift.id,
            clientTxId: item.clientTxId,
            requestedDocNumber:
              item.provisionalNumber && !item.provisionalNumber.startsWith('OFF')
                ? item.provisionalNumber
                : parsed.requestedDocNumber ?? null,
            deviceId,
          },
        });
        serverEntityId = result.sale.id;
        serverDocNumber = result.sale.receiptNumber;
        break;
      }

      case 'RECEIPT': {
        if (!hasModulePermission(ctx, 'RECEIPTS', 'POST')) {
          throw new AuthError('Permission denied: cannot sync customer receipts.', 403);
        }
        const raw = item.payload as Record<string, unknown>;
        const payment = await prisma.$transaction((tx) =>
          postCustomerReceipt(tx, {
            companyId: ctx.company.id,
            userId: ctx.user.id,
            userName: ctx.user.name,
            customerId: resolveId(raw.customerId) || String(raw.customerId),
            paymentDate: raw.paymentDate ? new Date(String(raw.paymentDate)) : new Date(),
            bankAccountId: raw.bankAccountId ? String(raw.bankAccountId) : null,
            paymentMethod: (raw.paymentMethod as PaymentMethod) || 'CASH',
            reference: raw.reference ? String(raw.reference) : null,
            currencyCode: String(raw.currencyCode || ctx.company.baseCurrencyCode),
            overrideExchangeRate:
              typeof raw.overrideExchangeRate === 'number' ? raw.overrideExchangeRate : null,
            amountForeign: Number(raw.amountForeign),
            notes: raw.notes ? String(raw.notes) : null,
            allocations: Array.isArray(raw.allocations)
              ? raw.allocations.map((a: Record<string, unknown>) => ({
                  salesDocumentId: resolveId(a.salesDocumentId) || String(a.salesDocumentId),
                  amountForeign: Number(a.amountForeign),
                }))
              : undefined,
          })
        );
        serverEntityId = payment.id;
        serverDocNumber = payment.receiptNumber;
        break;
      }

      case 'PURCHASE_DOC': {
        const raw = item.payload as Record<string, unknown>;
        const docType = (raw.docType as PurchaseDocType) || 'SUPPLIER_INVOICE';
        const mod = docType === 'SUPPLIER_INVOICE' ? 'SUPPLIER_INVOICES' : 'PURCHASES';
        if (!hasModulePermission(ctx, mod, 'CREATE')) {
          throw new AuthError(`Permission denied: cannot sync ${docType}.`, 403);
        }
        await assertBranchAccess(ctx, String(raw.branchId || ''));
        const doc = await prisma.$transaction((tx) =>
          createOrPostPurchaseDocument(tx, {
            companyId: ctx.company.id,
            userId: ctx.user.id,
            userName: ctx.user.name,
            docType,
            docDate: raw.docDate ? new Date(String(raw.docDate)) : new Date(),
            dueDate: raw.dueDate ? new Date(String(raw.dueDate)) : null,
            branchId: String(raw.branchId),
            warehouseId: String(raw.warehouseId),
            supplierId: resolveId(raw.supplierId) || String(raw.supplierId),
            reference: raw.reference ? String(raw.reference) : null,
            sourceDocumentId: resolveId(raw.sourceDocumentId) ?? null,
            currencyCode: String(raw.currencyCode || ctx.company.baseCurrencyCode),
            overrideExchangeRate:
              typeof raw.overrideExchangeRate === 'number' ? raw.overrideExchangeRate : null,
            pricingMode: (raw.pricingMode as PricingMode) || 'EXCLUSIVE',
            notes: raw.notes ? String(raw.notes) : null,
            postImmediately: raw.postImmediately === undefined ? true : Boolean(raw.postImmediately),
            lines: Array.isArray(raw.lines)
              ? raw.lines.map((l: Record<string, unknown>) => ({
                  productId: resolveId(l.productId) ?? null,
                  itemCode: String(l.itemCode ?? ''),
                  description: String(l.description ?? ''),
                  unit: String(l.unit ?? 'Each'),
                  qtyOrdered: Number(l.qtyOrdered ?? 1),
                  unitCostForeign: Number(l.unitCostForeign ?? 0),
                  discountPct: Number(l.discountPct ?? 0),
                  taxCodeId: l.taxCodeId ? String(l.taxCodeId) : null,
                  taxRate: Number(l.taxRate ?? 0),
                }))
              : [],
          })
        );
        serverEntityId = doc.id;
        serverDocNumber = doc.docNumber;
        break;
      }

      case 'INVENTORY_OP': {
        if (!hasModulePermission(ctx, 'STOCK_ADJUSTMENTS', 'CREATE')) {
          throw new AuthError('Permission denied: cannot sync stock adjustments.', 403);
        }
        const raw = item.payload as {
          operationType: 'ADJUSTMENT' | 'TRANSFER' | 'STOCK_TAKE' | 'WRITE_OFF';
          opDate?: string;
          fromWarehouseId: string;
          toWarehouseId?: string | null;
          reason: string;
          lines: { productId: string; qty: number; unitCostBase?: number; isDamaged?: boolean }[];
        };
        const op = await prisma.$transaction(async (tx) => {
          const seqKey = `STOCK_${raw.operationType}`;
          const docNumber = await nextDocumentNumber(tx, ctx.company.id, seqKey);
          const opDate = raw.opDate ? new Date(raw.opDate) : new Date();
          let netValuationChange = 0;
          const opLines: {
            productId: string;
            systemQty: number;
            qtyChange: number;
            unitCostBase: number;
            totalCostBase: number;
            isDamaged: boolean;
          }[] = [];

          for (const line of raw.lines ?? []) {
            const productId = resolveId(line.productId) || line.productId;
            const product = await tx.product.findFirst({
              where: { id: productId, companyId: ctx.company.id },
            });
            if (!product || product.isService) continue;

            const level = await tx.stockLevel.findUnique({
              where: {
                productId_warehouseId: {
                  productId,
                  warehouseId: raw.fromWarehouseId,
                },
              },
            });
            const systemQty = level ? toNum(level.onHand) : 0;
            const defaultCost =
              level && toNum(level.weightedAvgCost) > 0
                ? toNum(level.weightedAvgCost)
                : toNum(product.buyingPrice);

            if (raw.operationType === 'TRANSFER' && raw.toWarehouseId) {
              const qty = Math.abs(line.qty);
              if (qty <= 0) continue;
              const issued = await issueStock(tx, {
                companyId: ctx.company.id,
                productId,
                warehouseId: raw.fromWarehouseId,
                qty,
                movementType: 'TRANSFER_OUT',
                referenceNumber: docNumber,
                sourceType: 'STOCK_TRANSFER',
                sourceId: docNumber,
                notes: raw.reason,
                userId: ctx.user.id,
              });
              await receiveStock(tx, {
                companyId: ctx.company.id,
                productId,
                warehouseId: raw.toWarehouseId,
                qty,
                unitCostBase: issued.unitCostBase,
                movementType: 'TRANSFER_IN',
                referenceNumber: docNumber,
                sourceType: 'STOCK_TRANSFER',
                sourceId: docNumber,
                notes: raw.reason,
                userId: ctx.user.id,
                receivedDate: opDate,
              });
              opLines.push({
                productId,
                systemQty,
                qtyChange: qty,
                unitCostBase: issued.unitCostBase,
                totalCostBase: issued.totalCostBase,
                isDamaged: false,
              });
            } else if (raw.operationType === 'WRITE_OFF') {
              const qty = Math.abs(line.qty);
              if (qty <= 0) continue;
              const issued = await issueStock(tx, {
                companyId: ctx.company.id,
                productId,
                warehouseId: raw.fromWarehouseId,
                qty,
                movementType: line.isDamaged ? 'DAMAGED_OUT' : 'WRITE_OFF_OUT',
                referenceNumber: docNumber,
                sourceType: 'STOCK_WRITE_OFF',
                sourceId: docNumber,
                notes: raw.reason,
                userId: ctx.user.id,
                isDamaged: Boolean(line.isDamaged),
              });
              netValuationChange = round2(netValuationChange - issued.totalCostBase);
              opLines.push({
                productId,
                systemQty,
                qtyChange: -qty,
                unitCostBase: issued.unitCostBase,
                totalCostBase: issued.totalCostBase,
                isDamaged: Boolean(line.isDamaged),
              });
            } else {
              const delta =
                raw.operationType === 'STOCK_TAKE' ? line.qty - systemQty : line.qty;
              if (Math.abs(delta) < 0.0001) continue;
              if (delta > 0) {
                const unitCost = line.unitCostBase ?? defaultCost;
                const rec = await receiveStock(tx, {
                  companyId: ctx.company.id,
                  productId,
                  warehouseId: raw.fromWarehouseId,
                  qty: delta,
                  unitCostBase: unitCost,
                  movementType: raw.operationType === 'STOCK_TAKE' ? 'STOCK_TAKE_VAR' : 'ADJUSTMENT_IN',
                  referenceNumber: docNumber,
                  sourceType: raw.operationType,
                  sourceId: docNumber,
                  notes: raw.reason,
                  userId: ctx.user.id,
                  receivedDate: opDate,
                });
                netValuationChange = round2(netValuationChange + rec.totalCostBase);
                opLines.push({
                  productId,
                  systemQty,
                  qtyChange: delta,
                  unitCostBase: unitCost,
                  totalCostBase: rec.totalCostBase,
                  isDamaged: false,
                });
              } else {
                const issued = await issueStock(tx, {
                  companyId: ctx.company.id,
                  productId,
                  warehouseId: raw.fromWarehouseId,
                  qty: Math.abs(delta),
                  movementType: raw.operationType === 'STOCK_TAKE' ? 'STOCK_TAKE_VAR' : 'ADJUSTMENT_OUT',
                  referenceNumber: docNumber,
                  sourceType: raw.operationType,
                  sourceId: docNumber,
                  notes: raw.reason,
                  userId: ctx.user.id,
                });
                netValuationChange = round2(netValuationChange - issued.totalCostBase);
                opLines.push({
                  productId,
                  systemQty,
                  qtyChange: delta,
                  unitCostBase: issued.unitCostBase,
                  totalCostBase: issued.totalCostBase,
                  isDamaged: false,
                });
              }
            }
          }

          let journalEntryId: string | null = null;
          if (Math.abs(netValuationChange) >= 0.01) {
            const invAcc = await getSystemAccount(tx, ctx.company.id, 'INVENTORY_ASSET');
            const adjAcc = await getSystemAccount(tx, ctx.company.id, 'INVENTORY_ADJUSTMENT');
            const absVal = Math.abs(netValuationChange);
            const je = await postJournalEntry(tx, {
              companyId: ctx.company.id,
              entryDate: opDate,
              reference: docNumber,
              description: `${raw.operationType} ${docNumber}: ${raw.reason}`,
              sourceType: raw.operationType === 'WRITE_OFF' ? 'STOCK_WRITE_OFF' : 'STOCK_ADJUSTMENT',
              sourceId: docNumber,
              createdById: ctx.user.id,
              lines:
                netValuationChange > 0
                  ? [
                      { accountId: invAcc.id, debitBase: absVal, creditBase: 0, description: raw.reason },
                      { accountId: adjAcc.id, debitBase: 0, creditBase: absVal, description: raw.reason },
                    ]
                  : [
                      { accountId: adjAcc.id, debitBase: absVal, creditBase: 0, description: raw.reason },
                      { accountId: invAcc.id, debitBase: 0, creditBase: absVal, description: raw.reason },
                    ],
            });
            journalEntryId = je.id;
          }

          return tx.stockOperation.create({
            data: {
              companyId: ctx.company.id,
              docNumber,
              operationType: raw.operationType,
              opDate,
              fromWarehouseId: raw.fromWarehouseId,
              toWarehouseId: raw.toWarehouseId ?? null,
              reason: raw.reason,
              journalEntryId,
              createdById: ctx.user.id,
              lines: { create: opLines },
            },
          });
        });
        serverEntityId = op.id;
        serverDocNumber = op.docNumber;
        break;
      }
    }

    if (item.localTempId && serverEntityId) {
      idMap.set(item.localTempId, serverEntityId);
    }

    await prisma.syncRecord.upsert({
      where: { companyId_clientTxId: { companyId: ctx.company.id, clientTxId: item.clientTxId } },
      create: {
        companyId: ctx.company.id,
        deviceId,
        clientTxId: item.clientTxId,
        entityType: item.entityType,
        action: item.action,
        status: 'SYNCED',
        serverEntityId,
        serverDocNumber,
        payloadJson: item.payload as Prisma.InputJsonValue,
        clientCreatedAt: item.clientCreatedAt ? new Date(item.clientCreatedAt) : null,
        syncedAt: new Date(),
      },
      update: {
        deviceId,
        status: 'SYNCED',
        serverEntityId,
        serverDocNumber,
        errorMessage: null,
        conflictDetailsJson: Prisma.JsonNull,
        attempts: { increment: 1 },
        syncedAt: new Date(),
      },
    });

    return {
      clientTxId: item.clientTxId,
      entityType: item.entityType,
      status: 'SYNCED',
      serverEntityId,
      serverDocNumber,
      localTempId: item.localTempId,
      message: `Synchronised (${serverDocNumber ?? serverEntityId ?? 'OK'})`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Synchronisation error';
    const isConflict =
      err instanceof InventoryError ||
      message.toLowerCase().includes('insufficient stock') ||
      message.toLowerCase().includes('credit limit exceeded') ||
      message.toLowerCase().includes('closed financial period') ||
      message.toLowerCase().includes('open pos shift') ||
      message.toLowerCase().includes('unique constraint');

    const status: SyncRecordStatus = isConflict ? 'CONFLICT' : 'FAILED';

    await prisma.syncRecord.upsert({
      where: { companyId_clientTxId: { companyId: ctx.company.id, clientTxId: item.clientTxId } },
      create: {
        companyId: ctx.company.id,
        deviceId,
        clientTxId: item.clientTxId,
        entityType: item.entityType,
        action: item.action,
        status,
        payloadJson: item.payload as Prisma.InputJsonValue,
        conflictDetailsJson: isConflict
          ? {
              type: err instanceof InventoryError ? 'STOCK_OR_PERIOD_CONFLICT' : 'DATA_CONFLICT',
              message,
              clientCreatedAt: item.clientCreatedAt ?? null,
            }
          : Prisma.JsonNull,
        errorMessage: message,
        clientCreatedAt: item.clientCreatedAt ? new Date(item.clientCreatedAt) : null,
      },
      update: {
        status,
        errorMessage: message,
        attempts: { increment: 1 },
        conflictDetailsJson: isConflict
          ? {
              type: err instanceof InventoryError ? 'STOCK_OR_PERIOD_CONFLICT' : 'DATA_CONFLICT',
              message,
            }
          : Prisma.JsonNull,
      },
    });

    return {
      clientTxId: item.clientTxId,
      entityType: item.entityType,
      status,
      localTempId: item.localTempId,
      message,
    };
  }
}

export async function POST(req: NextRequest) {
  try {
    const rawCtx = await getAuthContext();
    if (!rawCtx) {
      throw new AuthError('Authentication required.', 401);
    }
    const ctx = rawCtx;
    const meta = await getRequestMetadata();
    const body = syncPostSchema.parse(await req.json());

    if (body.action === 'SYNC_BATCH') {
      const device = await prisma.registeredDevice.upsert({
        where: {
          companyId_deviceUid: {
            companyId: ctx.company.id,
            deviceUid: body.deviceUid,
          },
        },
        create: {
          companyId: ctx.company.id,
          deviceUid: body.deviceUid,
          deviceName: body.deviceName?.trim() || 'Offline Terminal',
          platform: body.platform ?? 'WEB',
          status: 'ACTIVE',
          lastIpAddress: meta.ipAddress,
          lastSyncAt: new Date(),
          lastSyncStatus: 'SYNCING',
        },
        update: {
          lastIpAddress: meta.ipAddress,
          ...(body.deviceName?.trim() ? { deviceName: body.deviceName.trim() } : {}),
        },
      });

      if (device.status === 'REVOKED') {
        return NextResponse.json(
          { error: 'This device has been revoked by an administrator. Offline sync is blocked.' },
          { status: 403 }
        );
      }

      const idMap = new Map<string, string>();
      const results = [];
      let salesChanged = false;

      for (const record of body.records) {
        const res = await processSingleSyncItem(ctx, device.id, record, idMap);
        results.push(res);
        if (
          res.status === 'SYNCED' &&
          (record.entityType === 'POS_SALE' || record.entityType === 'SALES_DOC')
        ) {
          salesChanged = true;
        }
      }

      const syncedCount = results.filter((r) => r.status === 'SYNCED').length;
      const duplicateCount = results.filter((r) => r.status === 'DUPLICATE_SKIPPED').length;
      const conflictCount = results.filter((r) => r.status === 'CONFLICT').length;
      const failedCount = results.filter((r) => r.status === 'FAILED').length;

      await prisma.registeredDevice.update({
        where: { id: device.id },
        data: {
          lastSyncAt: new Date(),
          pendingCountReported: conflictCount + failedCount,
          lastSyncStatus:
            conflictCount > 0
              ? `CONFLICT (${conflictCount})`
              : failedCount > 0
                ? `PARTIAL_ERROR (${failedCount})`
                : `SYNCED (${syncedCount})`,
        },
      });

      if (syncedCount > 0 || conflictCount > 0) {
        await recordAudit({
          companyId: ctx.company.id,
          userId: ctx.user.id,
          userName: ctx.user.name,
          action: 'OFFLINE_SYNC_BATCH',
          entityType: 'RegisteredDevice',
          entityId: device.id,
          reference: device.deviceName,
          ipAddress: meta.ipAddress,
          details: { syncedCount, duplicateCount, conflictCount, failedCount },
        });
      }

      if (conflictCount > 0) {
        await createNotification({
          companyId: ctx.company.id,
          category: 'FAILED_TRANSACTION',
          severity: 'WARN',
          title: `Offline Sync Conflict (${conflictCount} record${conflictCount === 1 ? '' : 's'})`,
          message: `Device ${device.deviceName} detected ${conflictCount} sync conflict(s) (e.g. concurrent stock shortage or duplicate code). Open Sync & Devices to review without losing transactions.`,
          dedupeKey: `SYNC_CONFLICT:${device.id}:${new Date().toISOString().slice(0, 13)}`,
        });
      }

      if (salesChanged) {
        await notifyDailySalesUpdate(ctx.company.id, ctx.company.baseCurrencyCode);
      }

      return NextResponse.json({
        results,
        idMap: Object.fromEntries(idMap.entries()),
        summary: { syncedCount, duplicateCount, conflictCount, failedCount },
      });
    }

    if (body.action === 'RESERVE_NUMBER_BLOCK') {
      const device = await prisma.registeredDevice.upsert({
        where: {
          companyId_deviceUid: {
            companyId: ctx.company.id,
            deviceUid: body.deviceUid,
          },
        },
        create: {
          companyId: ctx.company.id,
          deviceUid: body.deviceUid,
          deviceName: body.deviceName?.trim() || 'Offline Terminal',
          platform: body.platform ?? 'WEB',
          status: 'ACTIVE',
          lastIpAddress: meta.ipAddress,
          lastSyncAt: new Date(),
        },
        update: {
          lastIpAddress: meta.ipAddress,
          ...(body.deviceName?.trim() ? { deviceName: body.deviceName.trim() } : {}),
        },
      });
      if (device.status === 'REVOKED') {
        return NextResponse.json(
          { error: 'This device has been revoked by an administrator.' },
          { status: 403 }
        );
      }
      const reservations = await prisma.$transaction((tx) =>
        ensureDeviceReservedBlocks(tx, {
          companyId: ctx.company.id,
          deviceId: device.id,
          docTypes: body.docTypes,
          minRemaining: body.blockSize,
          blockSize: body.blockSize,
        })
      );
      return NextResponse.json({ reservations });
    }

    if (body.action === 'RETRY_RECORD') {
      const rec = await prisma.syncRecord.findFirst({
        where: { id: body.syncRecordId, companyId: ctx.company.id },
      });
      if (!rec) {
        return NextResponse.json({ error: 'Sync record not found.' }, { status: 404 });
      }
      if (body.forceAllowNegativeStock && !ctx.permissions.canAllowNegativeStock) {
        return NextResponse.json(
          { error: 'Permission denied: negative stock override requires administrator approval.' },
          { status: 403 }
        );
      }
      const res = await processSingleSyncItem(
        ctx,
        rec.deviceId,
        {
          clientTxId: rec.clientTxId,
          entityType: rec.entityType as z.infer<typeof syncItemSchema>['entityType'],
          action: rec.action,
          payload: rec.payloadJson as Record<string, unknown>,
          clientCreatedAt: rec.clientCreatedAt?.toISOString() ?? null,
        },
        new Map(),
        Boolean(body.forceAllowNegativeStock)
      );
      return NextResponse.json({ result: res });
    }

    // RESOLVE_CONFLICT
    if (ctx.role !== 'SYSTEM_ADMIN' && ctx.role !== 'BUSINESS_OWNER' && ctx.role !== 'FINANCE_MANAGER') {
      return NextResponse.json(
        { error: 'Only administrators or finance managers can resolve sync conflicts.' },
        { status: 403 }
      );
    }

    const rec = await prisma.syncRecord.findFirst({
      where: { id: body.syncRecordId, companyId: ctx.company.id },
    });
    if (!rec) {
      return NextResponse.json({ error: 'Sync record not found.' }, { status: 404 });
    }

    if (body.resolutionAction === 'OVERRIDE_NEGATIVE_STOCK') {
      const res = await processSingleSyncItem(
        ctx,
        rec.deviceId,
        {
          clientTxId: rec.clientTxId,
          entityType: rec.entityType as z.infer<typeof syncItemSchema>['entityType'],
          action: rec.action,
          payload: rec.payloadJson as Record<string, unknown>,
          clientCreatedAt: rec.clientCreatedAt?.toISOString() ?? null,
        },
        new Map(),
        true
      );
      await prisma.syncRecord.update({
        where: { id: rec.id },
        data: { resolutionAction: `OVERRIDE_NEGATIVE_STOCK by ${ctx.user.name}` },
      });
      return NextResponse.json({ result: res });
    }

    const discarded = await prisma.syncRecord.update({
      where: { id: rec.id },
      data: {
        status: 'FAILED',
        resolutionAction: `DISCARD_WITH_AUDIT by ${ctx.user.name}${body.notes ? `: ${body.notes}` : ''}`,
      },
    });
    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      userName: ctx.user.name,
      action: 'RESOLVE_SYNC_CONFLICT_DISCARD',
      entityType: 'SyncRecord',
      entityId: rec.id,
      reference: rec.clientTxId,
      ipAddress: meta.ipAddress,
      details: { notes: body.notes ?? null, entityType: rec.entityType },
    });

    return NextResponse.json({ record: discarded });
  } catch (err) {
    return handleApiError(err);
  }
}
