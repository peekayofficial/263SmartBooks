import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { AccountType, PrismaClient, SystemAccountRole } from '@prisma/client';
import type { AuthContext } from '../lib/auth';
import { getDefaultPermissionsForRole, getDefaultModuleMatrixForRole } from '../lib/permissions';
import { round2 } from '../lib/money';
import {
  nextDocumentNumber,
  reserveDocumentNumberBlock,
  ensureDeviceReservedBlocks,
} from '../lib/sequence';
import { InventoryService, InventoryError } from '../lib/services/inventory-service';
import { SalesService } from '../lib/services/sales-service';
import { DocumentGeneratorService } from '../lib/services/document-generator-service';
import { EmailService } from '../lib/services/email-service';

const prisma = new PrismaClient();

async function seedIsolatedCompany(params: {
  name: string;
  slug: string;
  email: string;
  productCode: string;
}) {
  const company = await prisma.company.create({
    data: {
      name: params.name,
      tradingName: params.name,
      slug: params.slug,
      email: params.email,
      phone: '0717761048',
      address1: '10 Samora Machel Ave',
      city: 'Harare',
      country: 'Zimbabwe',
      baseCurrencyCode: 'USD',
      vatEnabled: false,
      allowNegativeStock: false,
    },
  });

  const user = await prisma.user.create({
    data: {
      username: `usr_${params.slug}`,
      email: `usr_${params.slug}@example.co.zw`,
      name: `Admin ${params.name}`,
      passwordHash: '$2a$10$testOnlyHashDoNotUseInProd0000000000000000000000',
      salesCode: 'SALES1',
    },
  });

  const branch = await prisma.branch.create({
    data: {
      companyId: company.id,
      code: 'HQ',
      name: 'Head Office',
      isDefault: true,
    },
  });

  const warehouse = await prisma.warehouse.create({
    data: {
      companyId: company.id,
      branchId: branch.id,
      code: 'MAIN',
      name: 'Main Store',
      isDefault: true,
    },
  });

  const warehouse2 = await prisma.warehouse.create({
    data: {
      companyId: company.id,
      branchId: branch.id,
      code: 'SEC',
      name: 'Secondary Store',
      isDefault: false,
    },
  });

  await prisma.currency.create({
    data: {
      companyId: company.id,
      code: 'USD',
      name: 'US Dollar',
      symbol: '$',
      isBase: true,
      isActive: true,
    },
  });

  const systemAccounts: Array<{ code: string; name: string; type: AccountType; role: SystemAccountRole }> = [
    { code: '1000', name: 'Cash on Hand', type: 'ASSET', role: 'CASH_ON_HAND' },
    { code: '1010', name: 'Main Bank', type: 'ASSET', role: 'BANK_DEFAULT' },
    { code: '1020', name: 'Mobile Money Clearing', type: 'ASSET', role: 'MOBILE_MONEY_CLEARING' },
    { code: '1100', name: 'Accounts Receivable', type: 'ASSET', role: 'DEBTORS_CONTROL' },
    { code: '1200', name: 'Inventory Asset', type: 'ASSET', role: 'INVENTORY_ASSET' },
    { code: '2000', name: 'Accounts Payable', type: 'LIABILITY', role: 'CREDITORS_CONTROL' },
    { code: '2100', name: 'VAT Output', type: 'LIABILITY', role: 'VAT_OUTPUT' },
    { code: '2110', name: 'VAT Input', type: 'ASSET', role: 'VAT_INPUT' },
    { code: '4000', name: 'Sales Revenue', type: 'INCOME', role: 'SALES_REVENUE' },
    { code: '4100', name: 'FX Gain Loss', type: 'INCOME', role: 'FX_GAIN_LOSS' },
    { code: '5000', name: 'Cost of Goods Sold', type: 'COGS', role: 'COGS' },
  ];

  await prisma.account.createMany({
    data: systemAccounts.map((a) => ({
      companyId: company.id,
      code: a.code,
      name: a.name,
      type: a.type,
      systemRole: a.role,
      currencyCode: 'USD',
    })),
  });

  const customer = await prisma.customer.create({
    data: {
      companyId: company.id,
      code: 'CUST001',
      name: `${params.name} Client`,
      email: 'client@example.co.zw',
      phone: '0772000001',
      currencyCode: 'USD',
    },
  });

  const product = await prisma.product.create({
    data: {
      companyId: company.id,
      code: params.productCode,
      name: 'Laser Banner Print',
      unit: 'Each',
      buyingPrice: 10,
      sellingPrice: 25,
      wholesalePrice: 22,
      retailPrice: 25,
      minStockLevel: 5,
      costingMethod: 'WEIGHTED_AVERAGE',
      isService: false,
    },
  });

  await prisma.$transaction((tx) =>
    InventoryService.receiveStock(tx, {
      companyId: company.id,
      productId: product.id,
      warehouseId: warehouse.id,
      qty: 50,
      unitCostBase: 10,
      movementType: 'OPENING_BALANCE',
      referenceNumber: 'OB-001',
      sourceType: 'OPENING_BALANCE',
      sourceId: 'OB-001',
      userId: user.id,
    })
  );

  const shift = await prisma.posShift.create({
    data: {
      companyId: company.id,
      branchId: branch.id,
      warehouseId: warehouse.id,
      cashierId: user.id,
      shiftNumber: `SHF-${params.slug}`,
      openingFloatBase: 100,
      status: 'OPEN',
    },
  });

  const ctx: AuthContext = {
    sessionId: `sess_${params.slug}`,
    company: {
      id: company.id,
      name: company.name,
      tradingName: company.tradingName,
      slug: company.slug,
      companyGroupKey: company.companyGroupKey,
      databaseName: company.databaseName,
      fiscalYear: company.fiscalYear,
      isCurrentFiscalYear: company.isCurrentFiscalYear,
      baseCurrencyCode: 'USD',
      vatEnabled: false,
      defaultTaxRate: 0,
      allowNegativeStock: false,
      taxNumber: company.taxNumber,
      vatNumber: company.vatNumber,
      address1: company.address1,
      city: company.city,
      country: company.country,
      phone: company.phone,
      email: company.email,
      website: company.website,
      logoUrl: company.logoUrl,
      zimraIntegrationMode: company.zimraIntegrationMode,
      fiscalYearStartMonth: company.fiscalYearStartMonth,
      planCode: company.planCode,
      planBillingCycle: company.planBillingCycle,
      planTrialEndsAt: null,
      planActivatedByLicense: company.planActivatedByLicense,
      planLicenseExpiresAt: null,
      defaultReorderLevel: company.defaultReorderLevel,
      shopJoinCode: company.shopJoinCode,
      invoiceTemplateJson: {},
      securitySettingsJson: {},
      backupScheduleJson: {},
      moneyPlanJson: {},
      taxClearanceJson: {},
      zimraConfigJson: {},
    },
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      name: user.name,
      salesCode: user.salesCode,
      mustChangePassword: false,
      emailVerifiedAt: new Date().toISOString(),
    },
    role: 'SYSTEM_ADMIN',
    customRoleId: null,
    isPlatformAdmin: false,
    permissions: getDefaultPermissionsForRole('SYSTEM_ADMIN'),
    moduleMatrix: getDefaultModuleMatrixForRole('SYSTEM_ADMIN'),
    branchAccessMode: 'ALL',
    allowedBranchIds: [branch.id],
    maxDiscountPct: 100,
    ipAddress: '127.0.0.1',
  };

  return { company, user, branch, warehouse, warehouse2, customer, product, shift, ctx };
}

describe('Neon PostgreSQL Integrated Accounting, POS, Quick Sale & Sync Suite', () => {
  const runSuffix = Date.now().toString(36);
  let fxPC!: Awaited<ReturnType<typeof seedIsolatedCompany>>;
  let fxOther!: Awaited<ReturnType<typeof seedIsolatedCompany>>;
  let createdQuoteId = '';
  let createdInvoice1Id = '';
  let createdInvoice2Id = '';
  let createdCreditNoteId = '';
  let createdPosSaleId = '';
  let createdReceiptId = '';

  beforeAll(async () => {
    fxPC = await seedIsolatedCompany({
      name: 'Print Circuit',
      slug: `pc-test-${runSuffix}`,
      email: `pc-${runSuffix}@263smartbooks.co.zw`,
      productCode: `PRD-${runSuffix}-1`,
    });
    fxOther = await seedIsolatedCompany({
      name: 'Harare Motors',
      slug: `hm-test-${runSuffix}`,
      email: `hm-${runSuffix}@263smartbooks.co.zw`,
      productCode: `PRD-${runSuffix}-2`,
    });
  }, 30_000);

  afterAll(async () => {
    const ids = [fxPC?.company.id, fxOther?.company.id].filter(Boolean) as string[];
    for (const cid of ids) {
      await prisma.emailDeliveryLog.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.documentNumberReservation.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.journalLine.deleteMany({ where: { journalEntry: { companyId: cid } } }).catch(() => {});
      await prisma.journalEntry.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.stockMovement.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.fifoLayer.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.stockLevel.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.posIntegrationEvent.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.posPayment.deleteMany({ where: { posSale: { companyId: cid } } }).catch(() => {});
      await prisma.posSaleLine.deleteMany({ where: { posSale: { companyId: cid } } }).catch(() => {});
      await prisma.posSale.updateMany({ where: { companyId: cid }, data: { originalSaleId: null } }).catch(() => {});
      await prisma.posSale.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.posShift.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.customerPaymentAllocation.deleteMany({ where: { customerPayment: { companyId: cid } } }).catch(() => {});
      await prisma.customerPayment.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.salesDocumentLine.deleteMany({ where: { salesDocument: { companyId: cid } } }).catch(() => {});
      await prisma.salesDocument.updateMany({ where: { companyId: cid }, data: { sourceDocumentId: null } }).catch(() => {});
      await prisma.salesDocument.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.documentSequence.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.syncRecord.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.registeredDevice.deleteMany({ where: { companyId: cid } }).catch(() => {});
      await prisma.company.delete({ where: { id: cid } }).catch(() => {});
    }
    const userIds = [fxPC?.user.id, fxOther?.user.id].filter(Boolean) as string[];
    if (userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  it('1 & 2. Creates PCQ00001 in Accounts and converts partially & fully into Tax Invoices (PCI00001 / PCI00002)', async () => {
    const quote = await SalesService.createDocument({
      companyId: fxPC.company.id,
      userId: fxPC.user.id,
      userName: fxPC.user.name,
      docType: 'QUOTATION',
      docDate: new Date('2027-01-02'),
      branchId: fxPC.branch.id,
      warehouseId: fxPC.warehouse.id,
      customerId: fxPC.customer.id,
      currencyCode: 'USD',
      pricingMode: 'EXCLUSIVE',
      postImmediately: false,
      lines: [
        {
          productId: fxPC.product.id,
          itemCode: fxPC.product.code,
          description: fxPC.product.name,
          qty: 10,
          unitPriceForeign: 25,
          taxRate: 0,
        },
      ],
    });
    expect(quote.docNumber).toBe('PCQ00001');
    createdQuoteId = quote.id;

    // Partial conversion (4 of 10 units) -> PCI00001 & quote status PARTIALLY_CONVERTED
    const inv1 = await SalesService.convertQuotationToInvoice({
      companyId: fxPC.company.id,
      userId: fxPC.user.id,
      userName: fxPC.user.name,
      sourceDocumentId: quote.id,
      selectedLines: [{ productId: fxPC.product.id, qty: 4 }],
    });
    expect(inv1.docNumber).toBe('PCI00001');
    expect(inv1.sourceDocumentId).toBe(quote.id);
    expect(Number(inv1.totalForeign)).toBe(100);
    createdInvoice1Id = inv1.id;

    const midQuote = await prisma.salesDocument.findUnique({
      where: { id: quote.id },
      include: { lines: true },
    });
    expect(midQuote?.status).toBe('PARTIALLY_CONVERTED');
    expect(Number(midQuote?.lines[0].invoicedQty)).toBe(4);

    // Remaining 6 units -> PCI00002 & quote status CONVERTED
    const inv2 = await SalesService.convertQuotationToInvoice({
      companyId: fxPC.company.id,
      userId: fxPC.user.id,
      userName: fxPC.user.name,
      sourceDocumentId: quote.id,
    });
    expect(inv2.docNumber).toBe('PCI00002');
    expect(Number(inv2.totalForeign)).toBe(150);
    createdInvoice2Id = inv2.id;

    const finalQuote = await prisma.salesDocument.findUnique({ where: { id: quote.id } });
    expect(finalQuote?.status).toBe('CONVERTED');

    // Stock deducted by 4 + 6 = 10 -> 40 on hand
    const avail = await InventoryService.getStockAvailability({
      companyId: fxPC.company.id,
      productId: fxPC.product.id,
    });
    expect(avail.totalOnHand).toBe(40);
  });

  it('3 & 12. Creates Credit Note PCC00001 (restock gating + partial return) against PCI00001', async () => {
    // Return 1 unit WITHOUT physical approval -> stock stays 40, customer balance reduces
    const cnNoRestock = await SalesService.createCreditNoteFromInvoice({
      companyId: fxPC.company.id,
      userId: fxPC.user.id,
      userName: fxPC.user.name,
      sourceInvoiceId: createdInvoice1Id,
      selectedLines: [{ productId: fxPC.product.id, qty: 1 }],
      goodsReceivedApproved: false,
      reason: 'Damaged unreturned item credit',
    });
    expect(cnNoRestock.docNumber).toBe('PCC00001');
    expect(cnNoRestock.sourceDocumentId).toBe(createdInvoice1Id);
    createdCreditNoteId = cnNoRestock.id;

    let avail = await InventoryService.getStockAvailability({
      companyId: fxPC.company.id,
      productId: fxPC.product.id,
    });
    expect(avail.totalOnHand).toBe(40);

    // Return 1 unit WITH physical goods received approval -> stock increases to 41
    const cnRestocked = await SalesService.createCreditNoteFromInvoice({
      companyId: fxPC.company.id,
      userId: fxPC.user.id,
      userName: fxPC.user.name,
      sourceInvoiceId: createdInvoice1Id,
      selectedLines: [{ productId: fxPC.product.id, qty: 1 }],
      goodsReceivedApproved: true,
      reason: 'Approved physical return',
    });
    expect(cnRestocked.docNumber).toBe('PCC00002');
    avail = await InventoryService.getStockAvailability({
      companyId: fxPC.company.id,
      productId: fxPC.product.id,
    });
    expect(avail.totalOnHand).toBe(41);

    // Reject over-crediting beyond original invoice total
    await expect(
      SalesService.createCreditNoteFromInvoice({
        companyId: fxPC.company.id,
        userId: fxPC.user.id,
        userName: fxPC.user.name,
        sourceInvoiceId: createdInvoice1Id,
        selectedLines: [{ productId: fxPC.product.id, qty: 4 }],
        goodsReceivedApproved: true,
      })
    ).rejects.toThrow(/exceeds remaining creditable balance/i);
  });

  it('4, 5 & 6. POS Sale and Quick Sale share central inventory and unified history with Accounts', async () => {
    const posRes = await SalesService.executeUnifiedPosOrQuickSale({
      ctx: fxPC.ctx,
      channel: 'POS',
      saleReq: {
        shiftId: fxPC.shift.id,
        customerId: fxPC.customer.id,
        currencyCode: 'USD',
        pricingMode: 'INCLUSIVE',
        overallDiscountPct: 0,
        tenderedForeign: 50,
        lines: [{ productId: fxPC.product.id, qty: 2, unitPriceForeign: 25, discountPct: 0, taxRate: 0 }],
        payments: [{ paymentMethod: 'CASH', amountForeign: 50 }],
      },
    });
    expect(posRes.sale.receiptNumber).toBe('PCI00003');
    createdPosSaleId = posRes.sale.id;

    const qsRes = await SalesService.executeUnifiedPosOrQuickSale({
      ctx: fxPC.ctx,
      channel: 'QUICK_SALE',
      saleReq: {
        shiftId: fxPC.shift.id,
        customerId: fxPC.customer.id,
        currencyCode: 'USD',
        pricingMode: 'INCLUSIVE',
        overallDiscountPct: 0,
        tenderedForeign: 25,
        lines: [{ productId: fxPC.product.id, qty: 1, unitPriceForeign: 25, discountPct: 0, taxRate: 0 }],
        payments: [{ paymentMethod: 'ECOCASH', amountForeign: 25 }],
      },
    });
    expect(qsRes.sale.receiptNumber).toBe('PCI00004');

    // Stock deducted by 2 + 1 = 3 -> 41 - 3 = 38
    const avail = await InventoryService.getStockAvailability({
      companyId: fxPC.company.id,
      productId: fxPC.product.id,
    });
    expect(avail.totalOnHand).toBe(38);

    // Unified sales history includes ACCOUNTS, POS, and QUICK_SALE
    const history = await SalesService.listUnifiedSalesHistory({ companyId: fxPC.company.id });
    const modulesSeen = new Set(history.map((h) => h.sourceModule));
    expect(modulesSeen.has('ACCOUNTS')).toBe(true);
    expect(modulesSeen.has('POS')).toBe(true);
    expect(modulesSeen.has('QUICK_SALE')).toBe(true);

    // Warehouse transfer & stock reservation helpers
    await prisma.$transaction((tx) =>
      InventoryService.reserveStock(tx, {
        companyId: fxPC.company.id,
        productId: fxPC.product.id,
        warehouseId: fxPC.warehouse.id,
        qty: 3,
      })
    );
    const afterReserve = await InventoryService.getStockAvailability({
      companyId: fxPC.company.id,
      productId: fxPC.product.id,
      warehouseId: fxPC.warehouse.id,
    });
    expect(afterReserve.totalReserved).toBe(3);
    expect(afterReserve.totalAvailable).toBe(35);

    await prisma.$transaction((tx) =>
      InventoryService.releaseStockReservation(tx, {
        companyId: fxPC.company.id,
        productId: fxPC.product.id,
        warehouseId: fxPC.warehouse.id,
        qty: 3,
      })
    );
  });

  it('7. Serializes simultaneous concurrent sales and enforces atomic stock & numbering locks', async () => {
    // 5 concurrent invoice creations -> 5 strictly unique sequential invoice numbers
    const concurrentDocs = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        SalesService.createDocument({
          companyId: fxPC.company.id,
          userId: fxPC.user.id,
          userName: fxPC.user.name,
          docType: 'TAX_INVOICE',
          docDate: new Date('2027-01-02'),
          branchId: fxPC.branch.id,
          warehouseId: fxPC.warehouse.id,
          customerId: fxPC.customer.id,
          currencyCode: 'USD',
          pricingMode: 'EXCLUSIVE',
          postImmediately: true,
          lines: [
            {
              productId: fxPC.product.id,
              itemCode: fxPC.product.code,
              description: fxPC.product.name,
              qty: 1,
              unitPriceForeign: 25,
              taxRate: 0,
            },
          ],
          notes: `Concurrent-${idx}`,
        })
      )
    );
    const nums = concurrentDocs.map((d) => d.docNumber).sort();
    expect(new Set(nums).size).toBe(5);

    // Stock now 38 - 5 = 33. Concurrent oversell (two requests of 20 units each): at least one must fail with InventoryError
    const results = await Promise.allSettled([
      SalesService.createDocument({
        companyId: fxPC.company.id,
        userId: fxPC.user.id,
        userName: fxPC.user.name,
        docType: 'TAX_INVOICE',
        docDate: new Date('2027-01-02'),
        branchId: fxPC.branch.id,
        warehouseId: fxPC.warehouse.id,
        customerId: fxPC.customer.id,
        currencyCode: 'USD',
        pricingMode: 'EXCLUSIVE',
        postImmediately: true,
        lines: [{ productId: fxPC.product.id, itemCode: fxPC.product.code, description: fxPC.product.name, qty: 20, unitPriceForeign: 25 }],
      }),
      SalesService.createDocument({
        companyId: fxPC.company.id,
        userId: fxPC.user.id,
        userName: fxPC.user.name,
        docType: 'TAX_INVOICE',
        docDate: new Date('2027-01-02'),
        branchId: fxPC.branch.id,
        warehouseId: fxPC.warehouse.id,
        customerId: fxPC.customer.id,
        currencyCode: 'USD',
        pricingMode: 'EXCLUSIVE',
        postImmediately: true,
        lines: [{ productId: fxPC.product.id, itemCode: fxPC.product.code, description: fxPC.product.name, qty: 20, unitPriceForeign: 25 }],
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(InventoryError);

    const afterAvail = await InventoryService.getStockAvailability({
      companyId: fxPC.company.id,
      productId: fxPC.product.id,
    });
    expect(afterAvail.totalOnHand).toBe(13);
  });

  it('8, 9 & 10. Reserves disjoint offline blocks across devices, syncs with reserved numbers, and prevents duplicates', async () => {
    const devA = await prisma.registeredDevice.create({
      data: {
        companyId: fxPC.company.id,
        deviceUid: `DEV-A-${runSuffix}`,
        deviceName: 'Cashier Laptop A',
        platform: 'WINDOWS',
      },
    });
    const devB = await prisma.registeredDevice.create({
      data: {
        companyId: fxPC.company.id,
        deviceUid: `DEV-B-${runSuffix}`,
        deviceName: 'Phone B',
        platform: 'ANDROID',
      },
    });

    const [blockA, blockB] = await Promise.all([
      prisma.$transaction((tx) =>
        reserveDocumentNumberBlock(tx, {
          companyId: fxPC.company.id,
          deviceId: devA.id,
          docType: 'TAX_INVOICE',
          blockSize: 5,
        })
      ),
      prisma.$transaction((tx) =>
        reserveDocumentNumberBlock(tx, {
          companyId: fxPC.company.id,
          deviceId: devB.id,
          docType: 'TAX_INVOICE',
          blockSize: 5,
        })
      ),
    ]);

    // Ranges must be strictly disjoint
    expect(blockA.endNumber < blockB.startNumber || blockB.endNumber < blockA.startNumber).toBe(true);

    // Syncing offline doc using Device A's reserved number succeeds
    const targetOfflineNum = `${blockA.prefix}${String(blockA.startNumber).padStart(blockA.padding, '0')}`;
    const offlineClientTxId = `offline_tx_${runSuffix}_1`;

    const syncedDoc = await SalesService.createDocument({
      companyId: fxPC.company.id,
      userId: fxPC.user.id,
      userName: fxPC.user.name,
      docType: 'TAX_INVOICE',
      docDate: new Date('2027-01-02'),
      branchId: fxPC.branch.id,
      warehouseId: fxPC.warehouse.id,
      customerId: fxPC.customer.id,
      currencyCode: 'USD',
      pricingMode: 'EXCLUSIVE',
      clientTxId: offlineClientTxId,
      reservedDocNumber: targetOfflineNum,
      deviceId: devA.id,
      postImmediately: true,
      lines: [{ productId: fxPC.product.id, itemCode: fxPC.product.code, description: fxPC.product.name, qty: 1, unitPriceForeign: 25 }],
    });
    expect(syncedDoc.docNumber).toBe(targetOfflineNum);

    // Duplicate retry with same clientTxId returns existing doc without second stock deduction
    const stockBeforeRetry = await InventoryService.getStockAvailability({
      companyId: fxPC.company.id,
      productId: fxPC.product.id,
    });
    const dedupedDoc = await SalesService.createDocument({
      companyId: fxPC.company.id,
      userId: fxPC.user.id,
      userName: fxPC.user.name,
      docType: 'TAX_INVOICE',
      docDate: new Date('2027-01-02'),
      branchId: fxPC.branch.id,
      warehouseId: fxPC.warehouse.id,
      customerId: fxPC.customer.id,
      currencyCode: 'USD',
      pricingMode: 'EXCLUSIVE',
      clientTxId: offlineClientTxId,
      reservedDocNumber: targetOfflineNum,
      deviceId: devA.id,
      postImmediately: true,
      lines: [{ productId: fxPC.product.id, itemCode: fxPC.product.code, description: fxPC.product.name, qty: 1, unitPriceForeign: 25 }],
    });
    expect(dedupedDoc.id).toBe(syncedDoc.id);
    const stockAfterRetry = await InventoryService.getStockAvailability({
      companyId: fxPC.company.id,
      productId: fxPC.product.id,
    });
    expect(stockAfterRetry.totalOnHand).toBe(stockBeforeRetry.totalOnHand);

    // Device B cannot steal Device A's reserved number
    const stolenSecondNum = `${blockA.prefix}${String(blockA.startNumber + 1).padStart(blockA.padding, '0')}`;
    await expect(
      prisma.$transaction((tx) =>
        nextDocumentNumber(tx, fxPC.company.id, 'TAX_INVOICE', {
          reservedDocNumber: stolenSecondNum,
          deviceId: devB.id,
        })
      )
    ).rejects.toThrow(/outside any reserved offline number block/i);

    // Ensure idempotent ensureDeviceReservedBlocks helper works
    const ensured = await prisma.$transaction((tx) =>
      ensureDeviceReservedBlocks(tx, {
        companyId: fxPC.company.id,
        deviceId: devA.id,
        docTypes: ['QUOTATION', 'SALES_RETURN'],
        minRemaining: 3,
        blockSize: 10,
      })
    );
    expect(ensured.some((r) => r.docType === 'SALES_RETURN')).toBe(true);
  });

  it('11. Handles partial receipts and updates invoice status PARTIALLY_PAID -> PAID', async () => {
    const rct1 = await SalesService.recordPaymentReceipt({
      companyId: fxPC.company.id,
      userId: fxPC.user.id,
      userName: fxPC.user.name,
      customerId: fxPC.customer.id,
      paymentDate: new Date('2027-01-02'),
      paymentMethod: 'ECOCASH',
      currencyCode: 'USD',
      amountForeign: 50,
      allocations: [{ salesDocumentId: createdInvoice2Id, amountForeign: 50 }],
    });
    createdReceiptId = rct1.id;

    let inv = await prisma.salesDocument.findUnique({ where: { id: createdInvoice2Id } });
    expect(inv?.status).toBe('PARTIALLY_PAID');
    expect(round2(Number(inv?.balanceForeign))).toBe(100);

    await SalesService.recordPaymentReceipt({
      companyId: fxPC.company.id,
      userId: fxPC.user.id,
      userName: fxPC.user.name,
      customerId: fxPC.customer.id,
      paymentDate: new Date('2027-01-02'),
      paymentMethod: 'BANK_TRANSFER',
      currencyCode: 'USD',
      amountForeign: 100,
      allocations: [{ salesDocumentId: createdInvoice2Id, amountForeign: 100 }],
    });

    inv = await prisma.salesDocument.findUnique({ where: { id: createdInvoice2Id } });
    expect(inv?.status).toBe('PAID');
    expect(round2(Number(inv?.balanceForeign))).toBe(0);
  });

  it('13. Enforces strict companyId data isolation across companies', async () => {
    const hmQuote = await SalesService.createDocument({
      companyId: fxOther.company.id,
      userId: fxOther.user.id,
      userName: fxOther.user.name,
      docType: 'QUOTATION',
      docDate: new Date('2027-01-02'),
      branchId: fxOther.branch.id,
      warehouseId: fxOther.warehouse.id,
      customerId: fxOther.customer.id,
      currencyCode: 'USD',
      pricingMode: 'EXCLUSIVE',
      postImmediately: false,
      lines: [
        {
          productId: fxOther.product.id,
          itemCode: fxOther.product.code,
          description: fxOther.product.name,
          qty: 2,
          unitPriceForeign: 50,
        },
      ],
    });
    expect(hmQuote.docNumber).toBe('HMQ00001');

    const pcHistory = await SalesService.listUnifiedSalesHistory({ companyId: fxPC.company.id });
    expect(pcHistory.some((h) => h.docNumber === 'HMQ00001')).toBe(false);
  });

  it('14 & 15. Generates A4 PDFs, Receipts, Statements, Thermal receipts & dispatches EmailService safely', async () => {
    const a4Inv = await DocumentGeneratorService.generateA4DocumentBuffer({
      companyId: fxPC.company.id,
      salesDocumentId: createdInvoice1Id,
    });
    expect(a4Inv.buffer.slice(0, 4).toString('utf8')).toBe('%PDF');
    expect(a4Inv.base64DataUri.startsWith('data:application/pdf;base64,')).toBe(true);

    const a4Pos = await DocumentGeneratorService.generateA4DocumentBuffer({
      companyId: fxPC.company.id,
      posSaleId: createdPosSaleId,
    });
    expect(a4Pos.buffer.slice(0, 4).toString('utf8')).toBe('%PDF');

    const a4Rct = await DocumentGeneratorService.generateReceiptPdfBuffer({
      companyId: fxPC.company.id,
      paymentId: createdReceiptId,
    });
    expect(a4Rct.buffer.slice(0, 4).toString('utf8')).toBe('%PDF');

    const a4Stmt = await DocumentGeneratorService.generateCustomerStatementBuffer({
      companyId: fxPC.company.id,
      customerId: fxPC.customer.id,
    });
    expect(a4Stmt.buffer.slice(0, 4).toString('utf8')).toBe('%PDF');

    const thermal = DocumentGeneratorService.formatThermalPosReceipt(
      {
        docNumber: 'PCI00003',
        docType: 'TAX_INVOICE',
        docDate: new Date('2027-01-02').toISOString(),
        currencyCode: 'USD',
        pricingMode: 'INCLUSIVE',
        subtotalForeign: 50,
        taxForeign: 0,
        totalForeign: 50,
        amountPaidForeign: 50,
        balanceForeign: 0,
        customer: { code: 'CUST001', name: 'Print Circuit Client' },
        lines: [
          {
            itemCode: fxPC.product.code,
            description: 'Laser Banner Print',
            unit: 'Each',
            qty: 2,
            unitPriceForeign: 25,
            discountPct: 0,
            taxRate: 0,
            lineSubtotalForeign: 50,
            lineTaxForeign: 0,
            lineTotalForeign: 50,
          },
        ],
      },
      { name: 'Print Circuit', address1: '10 Samora Machel', phone: '0717761048' }
    );
    expect(thermal).toContain('Powered by 263 Smart Books');
    expect(thermal).toContain('263smartbooks.co.zw | 0717761048');

    const emailRes = await EmailService.sendDocumentEmail({
      companyId: fxPC.company.id,
      toEmail: 'customer@company.co.zw',
      docType: 'TAX_INVOICE',
      entityId: createdInvoice1Id,
      sentByUserId: fxPC.user.id,
      sentByName: fxPC.user.name,
    });
    expect(emailRes.attachmentSizeBytes).toBeGreaterThan(500);
    expect(emailRes.filename).toBe('PCI00001.pdf');
    expect(JSON.stringify(emailRes)).not.toMatch(/pass|secret|smtp/i);

    const stmtEmailRes = await EmailService.sendDocumentEmail({
      companyId: fxPC.company.id,
      toEmail: 'accounts@client.com',
      docType: 'CUSTOMER_STATEMENT',
      entityId: fxPC.customer.id,
      sentByUserId: fxPC.user.id,
      sentByName: fxPC.user.name,
    });
    expect(stmtEmailRes.attachmentSizeBytes).toBeGreaterThan(500);
    expect(stmtEmailRes.filename).toMatch(/^STMT-/);

    const logs = await EmailService.listEmailDeliveryLogs(fxPC.company.id);
    expect(logs.length).toBeGreaterThanOrEqual(2);
    expect(logs[0].companyId).toBe(fxPC.company.id);

    // Confirm quote & credit note PDF generation too
    const qtPdf = await DocumentGeneratorService.generateA4DocumentBuffer({
      companyId: fxPC.company.id,
      salesDocumentId: createdQuoteId,
    });
    expect(qtPdf.buffer.slice(0, 4).toString('utf8')).toBe('%PDF');

    const cnPdf = await DocumentGeneratorService.generateA4DocumentBuffer({
      companyId: fxPC.company.id,
      salesDocumentId: createdCreditNoteId,
    });
    expect(cnPdf.buffer.slice(0, 4).toString('utf8')).toBe('%PDF');
  });
});
