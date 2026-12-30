import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient, AccountType, SystemAccountRole, UserRole } from '@prisma/client';
import { getDefaultPermissionsForRole } from '../src/lib/permissions';
import { postJournalEntry } from '../src/lib/accounting/ledger';
import { receiveStock } from '../src/lib/accounting/inventory';
import { createOrPostSalesDocument, postCustomerReceipt } from '../src/lib/accounting/sales-posting';
import { createOrPostPurchaseDocument } from '../src/lib/accounting/purchasing-posting';
import { calculateZimbabwePayroll, DEFAULT_ZIMBABWE_USD_TAX_BANDS } from '../src/lib/accounting/payroll';
import { round2 } from '../src/lib/money';
import { syncPrintCircuitCatalogForCompany } from '../src/lib/printcircuit-catalog';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding 263smartbooks PostgreSQL database...');

  const adminPasswordHash = await bcrypt.hash('peekay', 10);
  const passwordHash = await bcrypt.hash('Password123!', 10);

  const existingCompany = await prisma.company.findUnique({
    where: { slug: 'zambezi-hardware' },
  });
  if (existingCompany) {
    // Update primary seeded company branding to 263 Smartbooks while preserving Print Circuit A4 templates & saved quotations
    await prisma.company.update({
      where: { id: existingCompany.id },
      data: {
        name: '263 Smartbooks',
        tradingName: '263 Smartbooks',
        email: '263smartbooks@gmail.com',
      },
    });
    // Ensure demo usernames are populated and admin credentials/profile are synchronized
    const demoUsernames: [string, string][] = [
      ['263smartbooks@gmail.com', 'admin'],
      ['admin@263smartbooks.co.zw', 'admin'],
      ['accountant@263smartbooks.co.zw', 'accountant'],
      ['sales@263smartbooks.co.zw', 'sales'],
      ['cashier@263smartbooks.co.zw', 'cashier'],
      ['storekeeper@263smartbooks.co.zw', 'storekeeper'],
      ['hr@263smartbooks.co.zw', 'hr'],
    ];
    for (const [email, username] of demoUsernames) {
      await prisma.user.updateMany({
        where: { email, username: null },
        data: { username },
      });
    }
    const existingAdminUser = await prisma.user.findFirst({
      where: {
        OR: [
          { username: 'admin' },
          { email: '263smartbooks@gmail.com' },
          { email: 'admin@263smartbooks.co.zw' },
        ],
      },
    });
    const emailConflict = await prisma.user.findUnique({
      where: { email: '263smartbooks@gmail.com' },
    });
    if (existingAdminUser) {
      await prisma.user.update({
        where: { id: existingAdminUser.id },
        data: {
          username: 'admin',
          name: '263 Smartbooks Admin',
          ...(!emailConflict || emailConflict.id === existingAdminUser.id
            ? { email: '263smartbooks@gmail.com' }
            : {}),
          passwordHash: adminPasswordHash,
          failedLoginAttempts: 0,
          lockedUntil: null,
          isActive: true,
        },
      });
    }
    await prisma.employee.updateMany({
      where: {
        companyId: existingCompany.id,
        employeeNumber: 'EMP-001',
        firstName: 'Tendai',
        lastName: 'Moyo',
      },
      data: {
        firstName: '263 Smartbooks',
        lastName: 'Admin',
      },
    });
    await syncPrintCircuitCatalogForCompany(prisma, existingCompany.id, {
      updateExistingPrices: false,
    });
    console.log('Seed data already exists for zambezi-hardware. Synced 263 Smartbooks admin credentials, PrintCircuit catalogue & company profile.');
    return;
  }

  // 1. Company
  const company = await prisma.company.create({
    data: {
      name: '263 Smartbooks',
      slug: 'zambezi-hardware',
      tradingName: '263 Smartbooks',
      logoUrl: '/printcircuit-logo.png',
      address1: '61 Mendel Avondale',
      address2: '',
      city: 'Harare',
      country: 'Zimbabwe',
      phone: '+263 717 761 048',
      email: '263smartbooks@gmail.com',
      website: 'www.printcircuit.co.zw',
      taxNumber: '2000481920',
      vatNumber: '10049281',
      baseCurrencyCode: 'USD',
      fiscalYearStartMonth: 1,
      allowNegativeStock: false,
      vatEnabled: true,
      defaultTaxRate: 15.0,
      planCode: 'PREMIUM',
      planBillingCycle: 'MONTHLY',
      planActivatedByLicense: true,
      planTrialEndsAt: null,
      zimraIntegrationMode: 'ARCHITECTURAL_READY',
      invoiceTemplateJson: {
        accentColor: '#EC008C',
        secondaryColor: '#D8E4F0',
        headerStyle: 'PRINT_CIRCUIT_A4',
        documentBrandTitle: 'Print Circuit',
        showBankDetails: false,
        footerNote:
          'A 50% partial payment is required upon the delivery of the billing statement.\nThis quote is valid for 30 days from the date of acceptance.',
        bankDetailsText: 'Stanbic Bank Zimbabwe | Samora Machel Branch | Acc: 9140002819402 (USD)',
      },
    },
  });

  // 2. Branches & Warehouses
  const branchHre = await prisma.branch.create({
    data: {
      companyId: company.id,
      code: 'HRE',
      name: 'Harare Head Office',
      address: '42 Samora Machel Ave, Harare',
      phone: '+263 242 770 890',
      isDefault: true,
    },
  });

  const branchByo = await prisma.branch.create({
    data: {
      companyId: company.id,
      code: 'BYO',
      name: 'Bulawayo Branch',
      address: '18 Josiah Tongogara St, Bulawayo',
      phone: '+263 292 614 220',
      isDefault: false,
    },
  });

  const whHre = await prisma.warehouse.create({
    data: {
      companyId: company.id,
      branchId: branchHre.id,
      code: 'WH-HRE',
      name: 'Harare Main Warehouse',
      address: 'Workington, Harare',
      isDefault: true,
    },
  });

  const whByo = await prisma.warehouse.create({
    data: {
      companyId: company.id,
      branchId: branchByo.id,
      code: 'WH-BYO',
      name: 'Bulawayo Depot',
      address: 'Belmont, Bulawayo',
      isDefault: false,
    },
  });

  // 3. Users & Roles
  const seedUsers: { username: string; email: string; name: string; role: UserRole; salesCode?: string }[] = [
    { username: 'admin', email: '263smartbooks@gmail.com', name: '263 Smartbooks Admin', role: 'SYSTEM_ADMIN', salesCode: 'TM01' },
    { username: 'accountant', email: 'accountant@263smartbooks.co.zw', name: 'Rudo Chikwanda', role: 'ACCOUNTANT' },
    { username: 'sales', email: 'sales@263smartbooks.co.zw', name: 'Tatenda Ndlovu', role: 'SALES_MANAGER', salesCode: 'TN02' },
    { username: 'cashier', email: 'cashier@263smartbooks.co.zw', name: 'Chipo Mutasa', role: 'CASHIER', salesCode: 'POS1' },
    { username: 'storekeeper', email: 'storekeeper@263smartbooks.co.zw', name: 'Farai Sibanda', role: 'STOREKEEPER' },
    { username: 'hr', email: 'hr@263smartbooks.co.zw', name: 'Nyasha Dube', role: 'HR_PAYROLL_OFFICER' },
  ];

  const createdUsers: Record<string, { id: string; name: string }> = {};
  for (const u of seedUsers) {
    const user = await prisma.user.create({
      data: {
        username: u.username,
        email: u.email,
        name: u.name,
        passwordHash: u.username === 'admin' ? adminPasswordHash : passwordHash,
        salesCode: u.salesCode ?? null,
      },
    });
    await prisma.companyUser.create({
      data: {
        companyId: company.id,
        userId: user.id,
        role: u.role,
        permissions: getDefaultPermissionsForRole(u.role) as object,
        isDefault: true,
      },
    });
    createdUsers[u.role] = { id: user.id, name: user.name };
  }
  const adminUser = createdUsers['SYSTEM_ADMIN'];
  const salesUser = createdUsers['SALES_MANAGER'];
  const cashierUser = createdUsers['CASHIER'];

  // 4. Multi-Currency & Historical Exchange Rates
  const currencies = [
    { code: 'USD', name: 'US Dollar', symbol: '$', isBase: true, unitsPerBase: 1 },
    { code: 'ZIG', name: 'Zimbabwe Gold (ZiG)', symbol: 'ZiG ', isBase: false, unitsPerBase: 27.5 },
    { code: 'ZAR', name: 'South African Rand', symbol: 'R', isBase: false, unitsPerBase: 18.2 },
    { code: 'GBP', name: 'British Pound', symbol: '£', isBase: false, unitsPerBase: 0.79 },
    { code: 'EUR', name: 'Euro', symbol: '€', isBase: false, unitsPerBase: 0.92 },
  ];

  for (const cur of currencies) {
    await prisma.currency.create({
      data: {
        companyId: company.id,
        code: cur.code,
        name: cur.name,
        symbol: cur.symbol,
        isBase: cur.isBase,
      },
    });
    await prisma.exchangeRate.create({
      data: {
        companyId: company.id,
        currencyCode: cur.code,
        unitsPerBase: cur.unitsPerBase,
        rateToBase: Number((1 / cur.unitsPerBase).toFixed(8)),
        effectiveDate: new Date('2026-01-01T00:00:00Z'),
        source: 'SYSTEM',
        notes: 'Opening 2026 exchange rate',
      },
    });
    if (cur.code === 'ZIG') {
      await prisma.exchangeRate.create({
        data: {
          companyId: company.id,
          currencyCode: 'ZIG',
          unitsPerBase: 28.1,
          rateToBase: Number((1 / 28.1).toFixed(8)),
          effectiveDate: new Date('2026-12-01T00:00:00Z'),
          source: 'RBZ_MID_RATE',
          notes: 'December 2026 RBZ mid rate',
        },
      });
    }
  }

  // 5. Tax Codes
  const vat15 = await prisma.taxCode.create({
    data: {
      companyId: company.id,
      code: 'VAT15',
      name: 'Standard VAT (15%)',
      rate: 15.0,
      vatType: 'STANDARD',
      isDefault: true,
    },
  });
  const vatZero = await prisma.taxCode.create({
    data: {
      companyId: company.id,
      code: 'ZERO',
      name: 'Zero-Rated (0%)',
      rate: 0.0,
      vatType: 'ZERO_RATED',
    },
  });
  await prisma.taxCode.create({
    data: {
      companyId: company.id,
      code: 'EXEMPT',
      name: 'Exempt (0%)',
      rate: 0.0,
      vatType: 'EXEMPT',
    },
  });

  // 6. Chart of Accounts (Pastel-inspired Double-Entry Structure)
  const coaSeed: {
    code: string;
    name: string;
    type: AccountType;
    subType: string;
    systemRole: SystemAccountRole;
    isControlAccount?: boolean;
  }[] = [
    { code: '1000', name: 'Cash on Hand / Till Float', type: 'ASSET', subType: 'Cash & Bank', systemRole: 'CASH_ON_HAND' },
    { code: '1010', name: 'Stanbic Bank USD Current', type: 'ASSET', subType: 'Cash & Bank', systemRole: 'BANK_DEFAULT' },
    { code: '1020', name: 'CABS ZiG Operating Account', type: 'ASSET', subType: 'Cash & Bank', systemRole: 'NONE' },
    { code: '1030', name: 'Mobile Money Clearing (EcoCash/OneMoney/InnBucks)', type: 'ASSET', subType: 'Cash & Bank', systemRole: 'MOBILE_MONEY_CLEARING' },
    { code: '1100', name: 'Trade Debtors Control', type: 'ASSET', subType: 'Current Asset', systemRole: 'DEBTORS_CONTROL', isControlAccount: true },
    { code: '1200', name: 'Inventory Asset Control', type: 'ASSET', subType: 'Current Asset', systemRole: 'INVENTORY_ASSET', isControlAccount: true },
    { code: '1300', name: 'VAT Input Receivable', type: 'ASSET', subType: 'Tax Asset', systemRole: 'VAT_INPUT', isControlAccount: true },
    { code: '1500', name: 'Property, Plant & Equipment', type: 'ASSET', subType: 'Fixed Asset', systemRole: 'FIXED_ASSET' },
    { code: '1510', name: 'Accumulated Depreciation', type: 'ASSET', subType: 'Fixed Asset Contra', systemRole: 'ACCUM_DEPRECIATION' },
    { code: '2000', name: 'Trade Creditors Control', type: 'LIABILITY', subType: 'Current Liability', systemRole: 'CREDITORS_CONTROL', isControlAccount: true },
    { code: '2050', name: 'GRN Goods Received Accrual', type: 'LIABILITY', subType: 'Current Liability', systemRole: 'GRN_ACCRUAL', isControlAccount: true },
    { code: '2100', name: 'VAT Output Payable (ZIMRA)', type: 'LIABILITY', subType: 'Tax Liability', systemRole: 'VAT_OUTPUT', isControlAccount: true },
    { code: '2200', name: 'PAYE & AIDS Levy Payable', type: 'LIABILITY', subType: 'Payroll Liability', systemRole: 'PAYE_PAYABLE' },
    { code: '2210', name: 'NSSA Contributions Payable', type: 'LIABILITY', subType: 'Payroll Liability', systemRole: 'NSSA_PAYABLE' },
    { code: '2220', name: 'Net Salaries Payable', type: 'LIABILITY', subType: 'Payroll Liability', systemRole: 'NET_PAY_PAYABLE' },
    { code: '3000', name: 'Share Capital', type: 'EQUITY', subType: 'Equity', systemRole: 'NONE' },
    { code: '3100', name: 'Retained Earnings', type: 'EQUITY', subType: 'Equity', systemRole: 'RETAINED_EARNINGS' },
    { code: '3200', name: 'Opening Balance Equity', type: 'EQUITY', subType: 'Equity', systemRole: 'OPENING_BALANCE_EQUITY' },
    { code: '4000', name: 'Sales Revenue - Merchandise', type: 'INCOME', subType: 'Operating Revenue', systemRole: 'SALES_REVENUE' },
    { code: '4100', name: 'Foreign Exchange Gain / (Loss)', type: 'INCOME', subType: 'Other Income', systemRole: 'FX_GAIN_LOSS' },
    { code: '5000', name: 'Cost of Goods Sold', type: 'COGS', subType: 'Direct Costs', systemRole: 'COGS' },
    { code: '5100', name: 'Inventory Adjustments & Shrinkage', type: 'COGS', subType: 'Direct Costs', systemRole: 'INVENTORY_ADJUSTMENT' },
    { code: '6000', name: 'Salaries & Wages Expense', type: 'EXPENSE', subType: 'Payroll Expense', systemRole: 'SALARIES_EXPENSE' },
    { code: '6100', name: 'Rent & Premises Expense', type: 'EXPENSE', subType: 'Operating Expense', systemRole: 'NONE' },
    { code: '6200', name: 'Electricity, Water & Rates', type: 'EXPENSE', subType: 'Operating Expense', systemRole: 'NONE' },
    { code: '6300', name: 'Fuel, Logistics & Delivery', type: 'EXPENSE', subType: 'Operating Expense', systemRole: 'NONE' },
    { code: '6400', name: 'Bank Charges & POS Fees', type: 'EXPENSE', subType: 'Operating Expense', systemRole: 'NONE' },
    { code: '6500', name: 'Depreciation Expense', type: 'EXPENSE', subType: 'Operating Expense', systemRole: 'DEPRECIATION_EXPENSE' },
  ];

  const accountMap: Record<string, string> = {};
  for (const acc of coaSeed) {
    const created = await prisma.account.create({
      data: {
        companyId: company.id,
        code: acc.code,
        name: acc.name,
        type: acc.type,
        subType: acc.subType,
        systemRole: acc.systemRole,
        isControlAccount: acc.isControlAccount ?? false,
      },
    });
    accountMap[acc.code] = created.id;
  }

  // 7. Bank Accounts
  const stanbicBank = await prisma.bankAccount.create({
    data: {
      companyId: company.id,
      accountId: accountMap['1010'],
      bankName: 'Stanbic Bank Zimbabwe',
      accountName: 'Zambezi Hardware USD Main',
      accountNumber: '9140002819402',
      branchCode: '03100',
      currencyCode: 'USD',
      openingBalance: 45000,
      currentBalance: 45000,
      isDefault: true,
    },
  });
  await prisma.bankAccount.create({
    data: {
      companyId: company.id,
      accountId: accountMap['1020'],
      bankName: 'CABS Zimbabwe',
      accountName: 'Zambezi Hardware ZiG Ops',
      accountNumber: '1004920182',
      branchCode: '01001',
      currencyCode: 'ZIG',
      openingBalance: 125000,
      currentBalance: 125000,
      isDefault: false,
    },
  });

  // 8. Fiscal Periods (2026)
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  for (let m = 0; m < 12; m++) {
    const start = new Date(Date.UTC(2026, m, 1, 0, 0, 0));
    const end = new Date(Date.UTC(2026, m + 1, 0, 23, 59, 59));
    await prisma.fiscalPeriod.create({
      data: {
        companyId: company.id,
        name: `FY2026 P${String(m + 1).padStart(2, '0')} (${monthNames[m]})`,
        fiscalYear: 2026,
        periodNumber: m + 1,
        startDate: start,
        endDate: end,
        status: 'OPEN',
      },
    });
  }

  // 9. Opening Balance Journal Entry (Assets = Liabilities + Equity)
  await prisma.$transaction(async (tx) => {
    await postJournalEntry(tx, {
      companyId: company.id,
      entryDate: new Date('2026-01-02T08:00:00Z'),
      reference: 'OB-2026',
      description: 'Opening Balances as at 1 Jan 2026',
      sourceType: 'OPENING_BALANCE',
      createdById: adminUser.id,
      lines: [
        { accountId: accountMap['1000'], debitBase: 2500, creditBase: 0, description: 'Opening Till Float' },
        { accountId: accountMap['1010'], debitBase: 45000, creditBase: 0, description: 'Stanbic USD Opening' },
        { accountId: accountMap['1020'], debitBase: 4545.45, creditBase: 0, description: 'CABS ZiG Opening (125,000 ZiG)' },
        { accountId: accountMap['1500'], debitBase: 18500, creditBase: 0, description: 'Delivery Van & Warehouse Racking' },
        { accountId: accountMap['3000'], debitBase: 0, creditBase: 50000, description: 'Issued Share Capital' },
        { accountId: accountMap['3100'], debitBase: 0, creditBase: 20545.45, description: 'Retained Earnings b/f' },
      ],
    });
  }, { maxWait: 20_000, timeout: 60_000 });

  // 10. Fixed Asset
  await prisma.fixedAsset.create({
    data: {
      companyId: company.id,
      assetCode: 'FA-001',
      name: 'Isuzu NPR 400 Delivery Truck',
      category: 'Motor Vehicles',
      acquisitionDate: new Date('2026-01-02T00:00:00Z'),
      costBase: 18500,
      salvageValueBase: 2500,
      usefulLifeMonths: 60,
      depreciationMethod: 'STRAIGHT_LINE',
      accumulatedDepreciationBase: 0,
      netBookValueBase: 18500,
      assetAccountId: accountMap['1500'],
      accumDepAccountId: accountMap['1510'],
      depExpAccountId: accountMap['6500'],
    },
  });

  // 11. Categories & Inventory Products
  const catSolar = await prisma.category.create({ data: { companyId: company.id, code: 'SOLAR', name: 'Solar & Power' } });
  const catElec = await prisma.category.create({ data: { companyId: company.id, code: 'ELEC', name: 'Electrical & Cabling' } });
  const catTools = await prisma.category.create({ data: { companyId: company.id, code: 'TOOLS', name: 'Power Tools & Hardware' } });
  const catPaint = await prisma.category.create({ data: { companyId: company.id, code: 'PAINT', name: 'Paints & Coatings' } });
  const catBuild = await prisma.category.create({ data: { companyId: company.id, code: 'BUILD', name: 'Building Materials' } });

  const productSeeds = [
    { code: 'SOL-5KW', barcode: '6001234000011', name: '5kVA Hybrid Solar Inverter (48V)', categoryId: catSolar.id, unit: 'Each', buy: 420, sell: 580, wholesale: 530, min: 4, max: 40, costing: 'FIFO' as const, taxCodeId: vat15.id, taxRate: 15, hreQty: 14, byoQty: 6 },
    { code: 'SOL-550W', barcode: '6001234000028', name: '550W Monocrystalline Solar Panel', categoryId: catSolar.id, unit: 'Each', buy: 98, sell: 145, wholesale: 130, min: 15, max: 120, costing: 'FIFO' as const, taxCodeId: vat15.id, taxRate: 15, hreQty: 42, byoQty: 18 },
    { code: 'BAT-LFP5', barcode: '6001234000035', name: '5.12kWh LiFePO4 Lithium Battery', categoryId: catSolar.id, unit: 'Each', buy: 760, sell: 1050, wholesale: 960, min: 5, max: 30, costing: 'FIFO' as const, taxCodeId: vat15.id, taxRate: 15, hreQty: 3, byoQty: 2 }, // Low stock alert!
    { code: 'ELC-25MM', barcode: '6001234000042', name: '2.5mm Twin & Earth Cable (100m)', categoryId: catElec.id, unit: 'Roll', buy: 48, sell: 72, wholesale: 65, min: 10, max: 100, costing: 'WEIGHTED_AVERAGE' as const, taxCodeId: vat15.id, taxRate: 15, hreQty: 35, byoQty: 15 },
    { code: 'ELC-DB12', barcode: '6001234000059', name: '12-Way Surface Distribution Board', categoryId: catElec.id, unit: 'Each', buy: 22, sell: 36, wholesale: 32, min: 8, max: 60, costing: 'WEIGHTED_AVERAGE' as const, taxCodeId: vat15.id, taxRate: 15, hreQty: 24, byoQty: 8 },
    { code: 'TLS-GRND', barcode: '6001234000066', name: 'Makita 115mm Angle Grinder 840W', categoryId: catTools.id, unit: 'Each', buy: 54, sell: 85, wholesale: 78, min: 6, max: 50, costing: 'WEIGHTED_AVERAGE' as const, taxCodeId: vat15.id, taxRate: 15, hreQty: 18, byoQty: 6 },
    { code: 'TLS-DRIL', barcode: '6001234000073', name: 'Bosch 18V Cordless Hammer Drill', categoryId: catTools.id, unit: 'Each', buy: 112, sell: 165, wholesale: 150, min: 5, max: 30, costing: 'FIFO' as const, taxCodeId: vat15.id, taxRate: 15, hreQty: 2, byoQty: 3 }, // Low stock alert!
    { code: 'PNT-PVA20', barcode: '6001234000080', name: 'Dulux Weatherguard White 20L', categoryId: catPaint.id, unit: 'Bucket', buy: 58, sell: 88, wholesale: 80, min: 10, max: 80, costing: 'WEIGHTED_AVERAGE' as const, taxCodeId: vat15.id, taxRate: 15, hreQty: 28, byoQty: 12 },
    { code: 'BLD-CEM50', barcode: '6001234000097', name: 'PPC SureBuild Cement 42.5N 50kg', categoryId: catBuild.id, unit: 'Bag', buy: 9.2, sell: 12.5, wholesale: 11.5, min: 50, max: 500, costing: 'WEIGHTED_AVERAGE' as const, taxCodeId: vatZero.id, taxRate: 0, hreQty: 180, byoQty: 90 },
    { code: 'SVC-INST', barcode: '6001234000103', name: 'Solar System Installation & Commissioning', categoryId: catSolar.id, unit: 'Service', buy: 0, sell: 250, wholesale: 250, min: 0, max: 999, costing: 'WEIGHTED_AVERAGE' as const, taxCodeId: vat15.id, taxRate: 15, hreQty: 0, byoQty: 0, isService: true },
  ];

  const products: Record<string, { id: string; code: string; name: string; sell: number; buy: number; taxRate: number; taxCodeId: string; unit: string }> = {};
  for (const p of productSeeds) {
    const prod = await prisma.product.create({
      data: {
        companyId: company.id,
        code: p.code,
        barcode: p.barcode,
        name: p.name,
        categoryId: p.categoryId,
        unit: p.unit,
        buyingPrice: p.buy,
        sellingPrice: p.sell,
        wholesalePrice: p.wholesale,
        retailPrice: p.sell,
        minStockLevel: p.min,
        maxStockLevel: p.max,
        costingMethod: p.costing,
        taxCodeId: p.taxCodeId,
        isService: p.isService ?? false,
      },
    });
    products[p.code] = { id: prod.id, code: prod.code, name: prod.name, sell: p.sell, buy: p.buy, taxRate: p.taxRate, taxCodeId: p.taxCodeId, unit: p.unit };
  }

  // Seed opening inventory valuation + balanced GL entry
  let openingInvValue = 0;
  await prisma.$transaction(async (tx) => {
    for (const p of productSeeds) {
      if (p.isService) continue;
      const prodId = products[p.code].id;
      if (p.hreQty > 0) {
        const res = await receiveStock(tx, {
          companyId: company.id,
          productId: prodId,
          warehouseId: whHre.id,
          qty: p.hreQty,
          unitCostBase: p.buy,
          movementType: 'OPENING_BALANCE',
          referenceNumber: 'OB-STK-2026',
          sourceType: 'OPENING_BALANCE',
          sourceId: 'OB-STK-2026',
          userId: adminUser.id,
          receivedDate: new Date('2026-01-02T09:00:00Z'),
        });
        openingInvValue += res.totalCostBase;
      }
      if (p.byoQty > 0) {
        const res = await receiveStock(tx, {
          companyId: company.id,
          productId: prodId,
          warehouseId: whByo.id,
          qty: p.byoQty,
          unitCostBase: p.buy,
          movementType: 'OPENING_BALANCE',
          referenceNumber: 'OB-STK-2026',
          sourceType: 'OPENING_BALANCE',
          sourceId: 'OB-STK-2026',
          userId: adminUser.id,
          receivedDate: new Date('2026-01-02T09:00:00Z'),
        });
        openingInvValue += res.totalCostBase;
      }
    }
    openingInvValue = round2(openingInvValue);
    await postJournalEntry(tx, {
      companyId: company.id,
      entryDate: new Date('2026-01-02T09:00:00Z'),
      reference: 'OB-STK-2026',
      description: 'Opening Stock Valuation as at 1 Jan 2026',
      sourceType: 'OPENING_BALANCE',
      createdById: adminUser.id,
      lines: [
        { accountId: accountMap['1200'], debitBase: openingInvValue, creditBase: 0, description: 'Opening Inventory Valuation' },
        { accountId: accountMap['3200'], debitBase: 0, creditBase: openingInvValue, description: 'Opening Balance Equity - Stock' },
      ],
    });
  }, { maxWait: 20_000, timeout: 120_000 });

  // 12. Customers & Suppliers
  const custHarare = await prisma.customer.create({
    data: {
      companyId: company.id,
      code: 'CUST-001',
      name: 'Harare City Builders (Pvt) Ltd',
      contactName: 'Eng. Kudzai Mupfumi',
      email: 'procurement@hararebuilders.co.zw',
      phone: '+263 242 441 820',
      billingAddress: '15 Msasa Road, Msasa, Harare',
      physicalAddress: '15 Msasa Road, Msasa, Harare',
      taxNumber: '2000192831',
      vatNumber: '10029182',
      categoryName: 'Contractors',
      currencyCode: 'USD',
      creditLimit: 15000,
      paymentTermsDays: 30,
      salespersonCode: 'TN02',
    },
  });

  const custSolar = await prisma.customer.create({
    data: {
      companyId: company.id,
      code: 'CUST-002',
      name: 'Msasa Solar Solutions',
      contactName: 'Blessing Gumbo',
      email: 'orders@msasasolar.co.zw',
      phone: '+263 772 889 120',
      billingAddress: '88 Mutare Road, Harare',
      taxNumber: '2000772819',
      vatNumber: '10088192',
      categoryName: 'Wholesale',
      currencyCode: 'USD',
      creditLimit: 20000,
      paymentTermsDays: 14,
      salespersonCode: 'TM01',
    },
  });

  const custByo = await prisma.customer.create({
    data: {
      companyId: company.id,
      code: 'CUST-003',
      name: 'Matabeleland Mining Supplies',
      contactName: 'Sibusiso Ncube',
      email: 'accounts@matmining.co.zw',
      phone: '+263 292 718 400',
      billingAddress: 'Plot 12 Belmont, Bulawayo',
      taxNumber: '2000661209',
      categoryName: 'Industrial',
      currencyCode: 'ZIG',
      creditLimit: 12000,
      paymentTermsDays: 30,
      salespersonCode: 'TN02',
    },
  });

  await prisma.customer.create({
    data: {
      companyId: company.id,
      code: 'CASH-001',
      name: 'Walk-In Cash Customer',
      categoryName: 'Retail',
      currencyCode: 'USD',
      creditLimit: 0,
      paymentTermsDays: 0,
      salespersonCode: 'POS1',
    },
  });

  const supZimSteel = await prisma.supplier.create({
    data: {
      companyId: company.id,
      code: 'SUP-001',
      name: 'ZimSteel & Hardware Distributors',
      contactName: 'Munyaradzi Shumba',
      email: 'sales@zimsteel.co.zw',
      phone: '+263 242 621 300',
      address: '102 Paisley Rd, Southerton, Harare',
      taxNumber: '2000511092',
      vatNumber: '10051109',
      currencyCode: 'USD',
      paymentTermsDays: 30,
    },
  });

  const supSolarTech = await prisma.supplier.create({
    data: {
      companyId: company.id,
      code: 'SUP-002',
      name: 'SolarTech Africa Imports',
      contactName: 'Tariro Chitando',
      email: 'dispatch@solartech.co.za',
      phone: '+27 11 450 2290',
      address: 'Midrand Business Park, Johannesburg',
      taxNumber: 'ZA44910293',
      currencyCode: 'USD',
      paymentTermsDays: 30,
    },
  });

  // 13. Sample Purchasing (PO + Supplier Invoice) & Sales (Quote, Order, Invoices, Receipt)
  await prisma.$transaction(async (tx) => {
    await createOrPostPurchaseDocument(tx, {
      companyId: company.id,
      userId: adminUser.id,
      userName: adminUser.name,
      docType: 'SUPPLIER_INVOICE',
      docDate: new Date('2026-12-03T10:00:00Z'),
      dueDate: new Date('2027-01-02T10:00:00Z'),
      branchId: branchHre.id,
      warehouseId: whHre.id,
      supplierId: supSolarTech.id,
      reference: 'STA-8821',
      currencyCode: 'USD',
      pricingMode: 'EXCLUSIVE',
      postImmediately: true,
      lines: [
        {
          productId: products['SOL-5KW'].id,
          itemCode: 'SOL-5KW',
          description: products['SOL-5KW'].name,
          unit: 'Each',
          qtyOrdered: 5,
          unitCostForeign: 425,
          taxCodeId: vat15.id,
          taxRate: 15,
        },
        {
          productId: products['SOL-550W'].id,
          itemCode: 'SOL-550W',
          description: products['SOL-550W'].name,
          unit: 'Each',
          qtyOrdered: 20,
          unitCostForeign: 96,
          taxCodeId: vat15.id,
          taxRate: 15,
        },
      ],
    });

    await createOrPostPurchaseDocument(tx, {
      companyId: company.id,
      userId: adminUser.id,
      userName: adminUser.name,
      docType: 'PURCHASE_ORDER',
      docDate: new Date('2026-12-10T10:00:00Z'),
      branchId: branchHre.id,
      warehouseId: whHre.id,
      supplierId: supZimSteel.id,
      reference: 'PO-RESTOCK',
      currencyCode: 'USD',
      pricingMode: 'EXCLUSIVE',
      postImmediately: false,
      lines: [
        {
          productId: products['BAT-LFP5'].id,
          itemCode: 'BAT-LFP5',
          description: products['BAT-LFP5'].name,
          unit: 'Each',
          qtyOrdered: 10,
          unitCostForeign: 750,
          taxCodeId: vat15.id,
          taxRate: 15,
        },
      ],
    });

    // Invoice 1 (Paid partially)
    const inv1 = await createOrPostSalesDocument(tx, {
      companyId: company.id,
      userId: salesUser.id,
      userName: salesUser.name,
      docType: 'TAX_INVOICE',
      docDate: new Date('2026-12-05T11:00:00Z'),
      dueDate: new Date('2027-01-04T11:00:00Z'),
      branchId: branchHre.id,
      warehouseId: whHre.id,
      customerId: custSolar.id,
      salespersonId: salesUser.id,
      salesCode: 'TM01',
      reference: 'PO-MS-901',
      currencyCode: 'USD',
      pricingMode: 'EXCLUSIVE',
      postImmediately: true,
      lines: [
        {
          productId: products['SOL-5KW'].id,
          itemCode: 'SOL-5KW',
          description: products['SOL-5KW'].name,
          qty: 3,
          unitPriceForeign: 560,
          taxCodeId: vat15.id,
          taxRate: 15,
        },
        {
          productId: products['SOL-550W'].id,
          itemCode: 'SOL-550W',
          description: products['SOL-550W'].name,
          qty: 12,
          unitPriceForeign: 140,
          taxCodeId: vat15.id,
          taxRate: 15,
        },
        {
          productId: products['SVC-INST'].id,
          itemCode: 'SVC-INST',
          description: products['SVC-INST'].name,
          qty: 2,
          unitPriceForeign: 250,
          taxCodeId: vat15.id,
          taxRate: 15,
        },
      ],
    });

    await postCustomerReceipt(tx, {
      companyId: company.id,
      userId: adminUser.id,
      userName: adminUser.name,
      customerId: custSolar.id,
      paymentDate: new Date('2026-12-08T14:00:00Z'),
      bankAccountId: stanbicBank.id,
      paymentMethod: 'BANK_TRANSFER',
      reference: 'EFT-MS-2201',
      currencyCode: 'USD',
      amountForeign: 2500,
      allocations: [{ salesDocumentId: inv1.id, amountForeign: 2500 }],
    });

    // Invoice 2 (Harare City Builders)
    await createOrPostSalesDocument(tx, {
      companyId: company.id,
      userId: salesUser.id,
      userName: salesUser.name,
      docType: 'TAX_INVOICE',
      docDate: new Date('2026-12-11T09:30:00Z'),
      dueDate: new Date('2027-01-10T09:30:00Z'),
      branchId: branchHre.id,
      warehouseId: whHre.id,
      customerId: custHarare.id,
      salespersonId: salesUser.id,
      salesCode: 'TN02',
      reference: 'LPO-HCB-441',
      currencyCode: 'USD',
      pricingMode: 'EXCLUSIVE',
      postImmediately: true,
      lines: [
        {
          productId: products['BLD-CEM50'].id,
          itemCode: 'BLD-CEM50',
          description: products['BLD-CEM50'].name,
          qty: 60,
          unitPriceForeign: 12.5,
          taxCodeId: vatZero.id,
          taxRate: 0,
        },
        {
          productId: products['PNT-PVA20'].id,
          itemCode: 'PNT-PVA20',
          description: products['PNT-PVA20'].name,
          qty: 8,
          unitPriceForeign: 88,
          taxCodeId: vat15.id,
          taxRate: 15,
        },
        {
          productId: products['ELC-25MM'].id,
          itemCode: 'ELC-25MM',
          description: products['ELC-25MM'].name,
          qty: 6,
          unitPriceForeign: 72,
          taxCodeId: vat15.id,
          taxRate: 15,
        },
      ],
    });

    // Invoice 3 (ZiG Multi-Currency Invoice in Bulawayo)
    await createOrPostSalesDocument(tx, {
      companyId: company.id,
      userId: salesUser.id,
      userName: salesUser.name,
      docType: 'TAX_INVOICE',
      docDate: new Date('2026-12-12T10:15:00Z'),
      dueDate: new Date('2027-01-11T10:15:00Z'),
      branchId: branchByo.id,
      warehouseId: whByo.id,
      customerId: custByo.id,
      salespersonId: salesUser.id,
      salesCode: 'TN02',
      currencyCode: 'ZIG',
      pricingMode: 'INCLUSIVE',
      postImmediately: true,
      lines: [
        {
          productId: products['TLS-GRND'].id,
          itemCode: 'TLS-GRND',
          description: products['TLS-GRND'].name,
          qty: 3,
          unitPriceForeign: 2748.5,
          taxCodeId: vat15.id,
          taxRate: 15,
        },
        {
          productId: products['ELC-DB12'].id,
          itemCode: 'ELC-DB12',
          description: products['ELC-DB12'].name,
          qty: 4,
          unitPriceForeign: 1164.0,
          taxCodeId: vat15.id,
          taxRate: 15,
        },
      ],
    });

    // Active Quotation
    await createOrPostSalesDocument(tx, {
      companyId: company.id,
      userId: salesUser.id,
      userName: salesUser.name,
      docType: 'QUOTATION',
      docDate: new Date('2026-12-14T15:00:00Z'),
      expiryDate: new Date('2026-12-28T15:00:00Z'),
      branchId: branchHre.id,
      warehouseId: whHre.id,
      customerId: custHarare.id,
      salespersonId: salesUser.id,
      salesCode: 'TN02',
      currencyCode: 'USD',
      pricingMode: 'EXCLUSIVE',
      postImmediately: false,
      notes: 'Valid for 14 days. Delivery included within Harare.',
      lines: [
        {
          productId: products['SOL-5KW'].id,
          itemCode: 'SOL-5KW',
          description: products['SOL-5KW'].name,
          qty: 2,
          unitPriceForeign: 580,
          taxCodeId: vat15.id,
          taxRate: 15,
        },
        {
          productId: products['BAT-LFP5'].id,
          itemCode: 'BAT-LFP5',
          description: products['BAT-LFP5'].name,
          qty: 2,
          unitPriceForeign: 1050,
          taxCodeId: vat15.id,
          taxRate: 15,
        },
      ],
    });

    // Operating Expense (Rent)
    const rentJe = await postJournalEntry(tx, {
      companyId: company.id,
      entryDate: new Date('2026-12-01T09:00:00Z'),
      reference: 'EXP-00001',
      description: 'December 2026 Warehouse & Showroom Rent',
      sourceType: 'EXPENSE',
      createdById: adminUser.id,
      lines: [
        { accountId: accountMap['6100'], debitBase: 1400, creditBase: 0, description: 'Harare Showroom & Warehouse Rent' },
        { accountId: accountMap['1010'], debitBase: 0, creditBase: 1400, description: 'Paid via Stanbic Bank USD' },
      ],
    });
    await tx.expense.create({
      data: {
        companyId: company.id,
        expenseNumber: 'EXP-00001',
        expenseDate: new Date('2026-12-01T09:00:00Z'),
        branchId: branchHre.id,
        accountId: accountMap['6100'],
        bankAccountId: stanbicBank.id,
        payee: 'Mashonaland Holdings Ltd',
        description: 'December 2026 Warehouse & Showroom Rent',
        currencyCode: 'USD',
        exchangeRate: 1,
        subtotal: 1400,
        taxAmount: 0,
        totalAmount: 1400,
        baseTotal: 1400,
        paymentMethod: 'BANK_TRANSFER',
        journalEntryId: rentJe.id,
        createdById: adminUser.id,
      },
    });
    await tx.bankAccount.update({
      where: { id: stanbicBank.id },
      data: { currentBalance: { decrement: 1400 } },
    });

    // Open a POS Shift for Cashier
    await tx.posShift.create({
      data: {
        companyId: company.id,
        shiftNumber: 'SHF-00001',
        branchId: branchHre.id,
        warehouseId: whHre.id,
        cashierId: cashierUser.id,
        openingFloatBase: 250,
        expectedCashBase: 250,
        status: 'OPEN',
        notes: 'Morning Shift Till 1',
      },
    });
  }, { maxWait: 20_000, timeout: 120_000 });

  // 14. Payroll Statutory Config + Employees + Sample Payroll Run
  await prisma.payrollStatutoryConfig.create({
    data: {
      companyId: company.id,
      name: 'Zimbabwe ZIMRA PAYE (USD) + 3% AIDS Levy + NSSA 4.5%',
      nssaEmployeeRate: 0.045,
      nssaEmployerRate: 0.045,
      nssaMonthlyCeilingBase: 700,
      aidsLevyRate: 0.03,
      necRate: 0.0,
      taxBandsJson: DEFAULT_ZIMBABWE_USD_TAX_BANDS as unknown as object,
    },
  });

  const empSeeds = [
    { num: 'EMP-001', first: 'Percival', last: 'Kufamusarira', dept: 'Management', title: 'Managing Director', basic: 2400, housing: 350, transport: 200 },
    { num: 'EMP-002', first: 'Rudo', last: 'Chikwanda', dept: 'Finance', title: 'Senior Accountant', basic: 1600, housing: 250, transport: 150 },
    { num: 'EMP-003', first: 'Tatenda', last: 'Ndlovu', dept: 'Sales', title: 'Sales Manager', basic: 1200, housing: 200, transport: 150 },
    { num: 'EMP-004', first: 'Chipo', last: 'Mutasa', dept: 'Retail POS', title: 'Head Cashier', basic: 650, housing: 100, transport: 80 },
  ];

  const createdEmps: Awaited<ReturnType<typeof prisma.employee.create>>[] = [];
  for (const e of empSeeds) {
    const emp = await prisma.employee.create({
      data: {
        companyId: company.id,
        employeeNumber: e.num,
        firstName: e.first,
        lastName: e.last,
        department: e.dept,
        jobTitle: e.title,
        branchId: branchHre.id,
        employmentDate: new Date('2025-02-01T00:00:00Z'),
        payFrequency: 'MONTHLY',
        basicSalaryBase: e.basic,
        housingAllowanceBase: e.housing,
        transportAllowanceBase: e.transport,
        currencyCode: 'USD',
      },
    });
    createdEmps.push(emp);
  }

  // Create & post November 2026 Payroll Run
  await prisma.$transaction(async (tx) => {
    let totalGross = 0;
    let totalPaye = 0;
    let totalAids = 0;
    let totalNssaEmp = 0;
    let totalNssaEmpr = 0;
    let totalNet = 0;

    const slipData = createdEmps.map((emp) => {
      const allowances = Number(emp.housingAllowanceBase) + Number(emp.transportAllowanceBase);
      const calc = calculateZimbabwePayroll({
        payFrequency: 'MONTHLY',
        basicSalary: Number(emp.basicSalaryBase),
        allowances,
        bonus: 0,
        overtime: 0,
        commission: 0,
        loanDeduction: 0,
        otherDeduction: 0,
        statutory: {
          nssaEmployeeRate: 0.045,
          nssaEmployerRate: 0.045,
          nssaMonthlyCeilingBase: 700,
          aidsLevyRate: 0.03,
          necRate: 0,
          taxBands: DEFAULT_ZIMBABWE_USD_TAX_BANDS,
        },
      });
      totalGross = round2(totalGross + calc.grossPay);
      totalPaye = round2(totalPaye + calc.paye);
      totalAids = round2(totalAids + calc.aidsLevy);
      totalNssaEmp = round2(totalNssaEmp + calc.nssaEmployee);
      totalNssaEmpr = round2(totalNssaEmpr + calc.nssaEmployer);
      totalNet = round2(totalNet + calc.netPay);
      return {
        employeeId: emp.id,
        basicSalary: Number(emp.basicSalaryBase),
        allowances,
        bonus: 0,
        overtime: 0,
        commission: 0,
        grossPay: calc.grossPay,
        taxableIncome: calc.taxableIncome,
        paye: calc.paye,
        aidsLevy: calc.aidsLevy,
        nssaEmployee: calc.nssaEmployee,
        nssaEmployer: calc.nssaEmployer,
        loanDeduction: 0,
        otherDeduction: 0,
        totalDeductions: calc.totalDeductions,
        netPay: calc.netPay,
      };
    });

    const payeAndAids = round2(totalPaye + totalAids);
    const totalNssa = round2(totalNssaEmp + totalNssaEmpr);
    const totalSalariesExpense = round2(totalGross + totalNssaEmpr);

    const payrollJe = await postJournalEntry(tx, {
      companyId: company.id,
      entryDate: new Date('2026-11-30T17:00:00Z'),
      reference: 'PRL-00001',
      description: 'November 2026 Monthly Payroll Journal',
      sourceType: 'PAYROLL',
      createdById: adminUser.id,
      lines: [
        { accountId: accountMap['6000'], debitBase: totalSalariesExpense, creditBase: 0, description: 'Gross Salaries & Employer NSSA' },
        { accountId: accountMap['2200'], debitBase: 0, creditBase: payeAndAids, description: 'ZIMRA PAYE + 3% AIDS Levy' },
        { accountId: accountMap['2210'], debitBase: 0, creditBase: totalNssa, description: 'NSSA Employee + Employer' },
        { accountId: accountMap['2220'], debitBase: 0, creditBase: totalNet, description: 'Net Salaries Payable' },
      ],
    });

    await tx.payrollRun.create({
      data: {
        companyId: company.id,
        runNumber: 'PRL-00001',
        payFrequency: 'MONTHLY',
        periodStart: new Date('2026-11-01T00:00:00Z'),
        periodEnd: new Date('2026-11-30T23:59:59Z'),
        payDate: new Date('2026-11-30T00:00:00Z'),
        status: 'POSTED',
        totalGrossBase: totalGross,
        totalPayeBase: totalPaye,
        totalAidsLevyBase: totalAids,
        totalNssaEmployeeBase: totalNssaEmp,
        totalNssaEmployerBase: totalNssaEmpr,
        totalOtherDeductionsBase: 0,
        totalNetPayBase: totalNet,
        journalEntryId: payrollJe.id,
        createdById: adminUser.id,
        postedAt: new Date('2026-11-30T17:00:00Z'),
        payslips: {
          create: slipData,
        },
      },
    });
  }, { maxWait: 20_000, timeout: 60_000 });

  // 15. Budgets for 2026 (Sales & Rent)
  for (let m = 1; m <= 12; m++) {
    await prisma.budget.create({
      data: {
        companyId: company.id,
        name: '2026 Annual Operating Budget',
        fiscalYear: 2026,
        accountId: accountMap['4000'],
        month: m,
        budgetAmountBase: 12000,
      },
    });
    await prisma.budget.create({
      data: {
        companyId: company.id,
        name: '2026 Annual Operating Budget',
        fiscalYear: 2026,
        accountId: accountMap['6100'],
        month: m,
        budgetAmountBase: 1400,
      },
    });
  }

  // Also populate all 86 www.printcircuit.co.zw products/prices + CV Making & Plagiarism Checking
  await syncPrintCircuitCatalogForCompany(prisma, company.id, { updateExistingPrices: true });

  console.log('Seed completed successfully! Company:', company.name);
}

main()
  .catch((e) => {
    console.error('Seed error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
