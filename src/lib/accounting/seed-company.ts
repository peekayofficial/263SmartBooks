import { AccountType, Prisma, SystemAccountRole } from '@prisma/client';
import { defaultPrefixForCompanyDoc } from '@/lib/sequence';
import { seedDefaultTermsForCompany } from '@/lib/services/terms-service';

export interface ProvisionCompanyOptions {
  companyName?: string;
  branchName?: string;
  branchCode?: string;
  baseCurrencyCode: string;
  fiscalYearStartMonth?: number;
  skipSampleProduct?: boolean;
}

export interface SampleProductSpec {
  code: string;
  name: string;
  categoryCode: string;
  categoryName: string;
  unit: string;
  buyingPrice: number;
  sellingPrice: number;
  openingQty: number;
  isService: boolean;
  description: string;
}

const BUSINESS_SAMPLE_RULES: { keywords: RegExp; product: SampleProductSpec }[] = [
  {
    keywords: /\b(print|graphic|design|brand|sign|banner|press|copy|stationer|card|media|studio)\b/i,
    product: {
      code: 'SAMPLE-01',
      name: 'Business Cards (100 Pack)',
      categoryCode: 'PRINTING',
      categoryName: 'Printing',
      unit: 'Pack',
      buyingPrice: 5,
      sellingPrice: 15,
      openingQty: 0,
      isService: true,
      description: 'Sample printing product (deletable anytime in Inventory).',
    },
  },
  {
    keywords: /\b(web|software|tech|digital|it|app|dev|compute|cyber|internet)\b/i,
    product: {
      code: 'SAMPLE-01',
      name: 'Business Website Setup',
      categoryCode: 'WEBDEV',
      categoryName: 'Web Development',
      unit: 'Service',
      buyingPrice: 0,
      sellingPrice: 150,
      openingQty: 0,
      isService: true,
      description: 'Sample digital service (deletable anytime in Inventory).',
    },
  },
  {
    keywords: /\b(solar|electr|hardware|build|plumb|paint|steel|cement|tool|timber|construct|roof)\b/i,
    product: {
      code: 'SAMPLE-01',
      name: 'LED Floodlight 50W',
      categoryCode: 'HARDWARE',
      categoryName: 'Hardware & Electrical',
      unit: 'Each',
      buyingPrice: 10,
      sellingPrice: 18,
      openingQty: 20,
      isService: false,
      description: 'Sample hardware item (deletable anytime in Inventory).',
    },
  },
  {
    keywords: /\b(salon|hair|beauty|barber|spa|nail|cosmetic|makeup)\b/i,
    product: {
      code: 'SAMPLE-01',
      name: 'Hair Styling Service',
      categoryCode: 'SALON',
      categoryName: 'Salon & Beauty',
      unit: 'Service',
      buyingPrice: 0,
      sellingPrice: 15,
      openingQty: 0,
      isService: true,
      description: 'Sample salon service (deletable anytime in Inventory).',
    },
  },
  {
    keywords: /\b(pharm|clinic|health|med|dental|chemist|optom|vet|hospital|care)\b/i,
    product: {
      code: 'SAMPLE-01',
      name: 'First Aid Kit Standard',
      categoryCode: 'HEALTH',
      categoryName: 'Health & Pharmacy',
      unit: 'Box',
      buyingPrice: 8,
      sellingPrice: 15,
      openingQty: 12,
      isService: false,
      description: 'Sample health product (deletable anytime in Inventory).',
    },
  },
  {
    keywords: /\b(bak|bread|cake|cafe|coffee|restaur|kitchen|grill|cater|food|pizza|chicken|butcher|meat)\b/i,
    product: {
      code: 'SAMPLE-01',
      name: 'Lunch Meal Pack',
      categoryCode: 'FOOD',
      categoryName: 'Food & Beverages',
      unit: 'Pack',
      buyingPrice: 2.5,
      sellingPrice: 5,
      openingQty: 25,
      isService: false,
      description: 'Sample food item (deletable anytime in Inventory).',
    },
  },
  {
    keywords: /\b(fashion|cloth|boutique|apparel|shoe|wear|tailor|garment|dress)\b/i,
    product: {
      code: 'SAMPLE-01',
      name: 'Cotton T-Shirt',
      categoryCode: 'APPAREL',
      categoryName: 'Clothing & Apparel',
      unit: 'Each',
      buyingPrice: 5,
      sellingPrice: 12,
      openingQty: 20,
      isService: false,
      description: 'Sample apparel item (deletable anytime in Inventory).',
    },
  },
  {
    keywords: /\b(auto|motor|car|spare|garage|tyre|tire|panel|mechanic|transport)\b/i,
    product: {
      code: 'SAMPLE-01',
      name: 'Engine Oil 5W-30 (5L)',
      categoryCode: 'AUTO',
      categoryName: 'Auto Spares',
      unit: 'Bottle',
      buyingPrice: 16,
      sellingPrice: 28,
      openingQty: 12,
      isService: false,
      description: 'Sample automotive product (deletable anytime in Inventory).',
    },
  },
  {
    keywords: /\b(farm|agro|poultry|feed|seed|vet|agric|garden|nursery)\b/i,
    product: {
      code: 'SAMPLE-01',
      name: 'Layers Mash Feed 50kg',
      categoryCode: 'AGRO',
      categoryName: 'Agro & Poultry',
      unit: 'Bag',
      buyingPrice: 15,
      sellingPrice: 22,
      openingQty: 15,
      isService: false,
      description: 'Sample agro product (deletable anytime in Inventory).',
    },
  },
  {
    keywords: /\b(book|school|college|academy|tuition|learn|library)\b/i,
    product: {
      code: 'SAMPLE-01',
      name: 'Counter Exercise Book A4',
      categoryCode: 'BOOKS',
      categoryName: 'Books & Stationery',
      unit: 'Each',
      buyingPrice: 1.2,
      sellingPrice: 2.5,
      openingQty: 40,
      isService: false,
      description: 'Sample stationery item (deletable anytime in Inventory).',
    },
  },
];

export const DEFAULT_FALLBACK_SAMPLE_PRODUCT: SampleProductSpec = {
  code: 'SAMPLE-01',
  name: 'Water Bottle',
  categoryCode: 'GENERAL',
  categoryName: 'General',
  unit: 'Bottle',
  buyingPrice: 0.5,
  sellingPrice: 1.0,
  openingQty: 24,
  isService: false,
  description: 'Default sample product (deletable anytime in Inventory).',
};

export function pickSampleProductForBusiness(companyName?: string | null): SampleProductSpec {
  const clean = (companyName || '').trim();
  for (const rule of BUSINESS_SAMPLE_RULES) {
    if (rule.keywords.test(clean)) {
      return rule.product;
    }
  }
  return DEFAULT_FALLBACK_SAMPLE_PRODUCT;
}

export async function seedStarterSampleProduct(
  tx: Prisma.TransactionClient,
  companyId: string,
  options: { companyName?: string | null; warehouseId?: string | null; taxCodeId?: string | null }
) {
  const existingCount = await tx.product.count({ where: { companyId } });
  if (existingCount > 0) return null;

  const spec = pickSampleProductForBusiness(options.companyName);
  const warehouseId =
    options.warehouseId ??
    (
      await tx.warehouse.findFirst({
        where: { companyId },
        orderBy: { isDefault: 'desc' },
        select: { id: true },
      })
    )?.id ??
    null;
  const taxCodeId =
    options.taxCodeId ??
    (
      await tx.taxCode.findFirst({
        where: { companyId },
        orderBy: [{ isDefault: 'desc' }, { code: 'asc' }],
        select: { id: true },
      })
    )?.id ??
    null;

  const cat = await tx.category.upsert({
    where: {
      companyId_code_type: {
        companyId,
        code: spec.categoryCode,
        type: 'INVENTORY',
      },
    },
    update: { name: spec.categoryName },
    create: {
      companyId,
      code: spec.categoryCode,
      name: spec.categoryName,
      type: 'INVENTORY',
    },
    select: { id: true },
  });

  const prod = await tx.product.create({
    data: {
      companyId,
      code: spec.code,
      name: spec.name,
      description: spec.description,
      categoryId: cat.id,
      subcategory: spec.categoryName,
      unit: spec.unit,
      buyingPrice: spec.buyingPrice,
      sellingPrice: spec.sellingPrice,
      wholesalePrice: spec.sellingPrice,
      retailPrice: spec.sellingPrice,
      minStockLevel: spec.isService ? 0 : 5,
      maxStockLevel: 500,
      costingMethod: 'WEIGHTED_AVERAGE',
      taxCodeId,
      isService: spec.isService,
      isActive: true,
    },
  });

  if (!spec.isService && spec.openingQty > 0 && warehouseId) {
    await tx.stockLevel.upsert({
      where: { productId_warehouseId: { productId: prod.id, warehouseId } },
      update: { onHand: spec.openingQty, weightedAvgCost: spec.buyingPrice },
      create: {
        companyId,
        warehouseId,
        productId: prod.id,
        onHand: spec.openingQty,
        weightedAvgCost: spec.buyingPrice,
      },
    });
  }

  return prod;
}

/**
 * Provision default branch, warehouse, currencies, tax codes, Chart of Accounts,
 * bank account, open fiscal period, document sequences, and walk-in cash customer
 * for a newly created company/shop.
 */
export async function provisionCompanyDefaults(
  tx: Prisma.TransactionClient,
  companyId: string,
  options: ProvisionCompanyOptions
): Promise<void> {
  const baseCurr = options.baseCurrencyCode || 'USD';
  const branch = await tx.branch.create({
    data: {
      companyId,
      code: options.branchCode || 'HQ',
      name: options.branchName || 'Head Office',
      isDefault: true,
    },
  });

  const warehouse = await tx.warehouse.create({
    data: {
      companyId,
      branchId: branch.id,
      code: 'MAIN',
      name: 'Main Warehouse',
      isDefault: true,
    },
  });

  const currencySeeds = [
    { code: 'USD', name: 'US Dollar', symbol: '$', rate: 1 },
    { code: 'ZIG', name: 'Zimbabwe Gold (ZiG)', symbol: 'ZiG ', rate: 28.1 },
    { code: 'ZAR', name: 'South African Rand', symbol: 'R', rate: 18.2 },
    { code: 'GBP', name: 'British Pound', symbol: '£', rate: 0.79 },
    { code: 'EUR', name: 'Euro', symbol: '€', rate: 0.92 },
  ];

  for (const cur of currencySeeds) {
    await tx.currency.create({
      data: {
        companyId,
        code: cur.code,
        name: cur.name,
        symbol: cur.symbol,
        isBase: cur.code === baseCurr,
      },
    });
    await tx.exchangeRate.create({
      data: {
        companyId,
        currencyCode: cur.code,
        unitsPerBase: cur.code === baseCurr ? 1 : cur.rate,
        rateToBase: cur.code === baseCurr ? 1 : Number((1 / cur.rate).toFixed(8)),
        effectiveDate: new Date('2026-01-01T00:00:00Z'),
        source: 'SYSTEM',
      },
    });
  }

  await tx.taxCode.createMany({
    data: [
      {
        companyId,
        code: 'VAT15',
        name: 'Standard VAT (15%)',
        rate: 15.0,
        vatType: 'STANDARD',
        isDefault: true,
      },
      {
        companyId,
        code: 'ZERO',
        name: 'Zero-Rated (0%)',
        rate: 0.0,
        vatType: 'ZERO_RATED',
      },
    ],
  });

  const coaSeed: {
    code: string;
    name: string;
    type: AccountType;
    role: SystemAccountRole;
    isControl?: boolean;
  }[] = [
    { code: '1000', name: 'Cash on Hand', type: 'ASSET', role: 'CASH_ON_HAND' },
    { code: '1010', name: 'Operating Bank Account', type: 'ASSET', role: 'BANK_DEFAULT' },
    {
      code: '1030',
      name: 'Mobile Money Clearing (EcoCash/OneMoney/InnBucks)',
      type: 'ASSET',
      role: 'MOBILE_MONEY_CLEARING',
    },
    { code: '1100', name: 'Debtors Control (AR)', type: 'ASSET', role: 'DEBTORS_CONTROL', isControl: true },
    { code: '1200', name: 'Inventory Asset', type: 'ASSET', role: 'INVENTORY_ASSET', isControl: true },
    { code: '1510', name: 'Accumulated Depreciation', type: 'ASSET', role: 'ACCUM_DEPRECIATION', isControl: true },
    { code: '2000', name: 'Creditors Control (AP)', type: 'LIABILITY', role: 'CREDITORS_CONTROL', isControl: true },
    { code: '2050', name: 'GRN Accrual Suspense', type: 'LIABILITY', role: 'GRN_ACCRUAL', isControl: true },
    { code: '2100', name: 'VAT Output Payable', type: 'LIABILITY', role: 'VAT_OUTPUT', isControl: true },
    { code: '2110', name: 'VAT Input Claimable', type: 'ASSET', role: 'VAT_INPUT', isControl: true },
    { code: '2200', name: 'PAYE Payable', type: 'LIABILITY', role: 'PAYE_PAYABLE', isControl: true },
    { code: '2210', name: 'NSSA Payable', type: 'LIABILITY', role: 'NSSA_PAYABLE', isControl: true },
    { code: '2220', name: 'Net Salaries Payable', type: 'LIABILITY', role: 'NET_PAY_PAYABLE', isControl: true },
    { code: '3000', name: 'Owner Capital & Retained Earnings', type: 'EQUITY', role: 'RETAINED_EARNINGS' },
    { code: '4000', name: 'Sales Revenue', type: 'INCOME', role: 'SALES_REVENUE' },
    { code: '5000', name: 'Cost of Goods Sold', type: 'COGS', role: 'COGS' },
    { code: '5100', name: 'Inventory Adjustments & Shrinkage', type: 'COGS', role: 'INVENTORY_ADJUSTMENT' },
    { code: '6000', name: 'Operating Expenses', type: 'EXPENSE', role: 'NONE' },
    { code: '6100', name: 'Salaries & Wages Expense', type: 'EXPENSE', role: 'SALARIES_EXPENSE' },
    { code: '6300', name: 'Depreciation Expense', type: 'EXPENSE', role: 'DEPRECIATION_EXPENSE' },
    { code: '7100', name: 'Foreign Exchange Gain / Loss', type: 'EXPENSE', role: 'FX_GAIN_LOSS' },
  ];

  let bankGlId = '';
  for (const acc of coaSeed) {
    const createdAcc = await tx.account.create({
      data: {
        companyId,
        code: acc.code,
        name: acc.name,
        type: acc.type,
        systemRole: acc.role,
        currencyCode: baseCurr,
        isControlAccount: acc.isControl ?? false,
      },
    });
    if (acc.code === '1010') bankGlId = createdAcc.id;
  }

  await tx.bankAccount.create({
    data: {
      companyId,
      accountId: bankGlId,
      bankName: 'Primary Operating Bank',
      accountName: `${options.companyName || 'Shop'} Current`,
      accountNumber: '000100001',
      currencyCode: baseCurr,
      isDefault: true,
    },
  });

  const yr = new Date().getFullYear();
  await tx.fiscalPeriod.create({
    data: {
      companyId,
      name: `FY ${yr}`,
      fiscalYear: yr,
      periodNumber: 1,
      startDate: new Date(`${yr}-01-01T00:00:00Z`),
      endDate: new Date(`${yr}-12-31T23:59:59Z`),
      status: 'OPEN',
    },
  });

  const compTitle = options.companyName || 'Smart Books';
  const docSeqs = [
    ['QUOTATION', defaultPrefixForCompanyDoc(compTitle, 'QUOTATION')],
    ['SALES_ORDER', 'SO'],
    ['TAX_INVOICE', defaultPrefixForCompanyDoc(compTitle, 'TAX_INVOICE')],
    ['CREDIT_NOTE', defaultPrefixForCompanyDoc(compTitle, 'CREDIT_NOTE')],
    ['DELIVERY_NOTE', 'DN'],
    ['CUSTOMER_RECEIPT', 'REC'],
    ['PURCHASE_ORDER', 'PO'],
    ['GOODS_RECEIVED_NOTE', 'GRN'],
    ['SUPPLIER_INVOICE', 'PINV'],
    ['SUPPLIER_PAYMENT', 'PAY'],
    ['POS_RECEIPT', 'POS'],
    ['POS_SHIFT', 'SHF'],
    ['EXPENSE', 'EXP'],
    ['JOURNAL', 'JNL'],
  ];

  await tx.documentSequence.createMany({
    data: docSeqs.map(([docType, prefix]) => ({
      companyId,
      docType,
      prefix,
      nextNumber: 1,
      padding: 5,
    })),
  });

  await tx.customer.create({
    data: {
      companyId,
      code: 'CASH',
      name: 'Cash Customer (Walk-In)',
      currencyCode: baseCurr,
      paymentTermsDays: 0,
    },
  });

  await seedDefaultTermsForCompany(tx, companyId);

  if (!options.skipSampleProduct) {
    await seedStarterSampleProduct(tx, companyId, {
      companyName: options.companyName,
      warehouseId: warehouse.id,
    });
  }
}
