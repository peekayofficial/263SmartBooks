export type PlanCode = 'FREE' | 'BASIC' | 'BUSINESS' | 'PREMIUM';
export type BillingCycle = 'MONTHLY' | 'YEARLY';

export interface PlanDefinition {
  code: PlanCode;
  name: string;
  tagline: string;
  badge?: string;
  monthlyPriceUsd: number;
  yearlyPriceUsd: number;
  limits: {
    products: number | null; // null = Unlimited
    people: number | null;
    shops: number | null;
    salesPerMonth: number | null;
    quotesPerMonth: number | null;
    currenciesAtOnce: number | null;
    expensesPerMonth: number | null;
    cashbookEntriesPerMonth: number | null;
    recordsKeptLabel: string;
  };
  includedEveryPlan: string[];
  features: {
    receiptPrinting: boolean;
    logoOnQuotesAndInvoices: boolean;
    invoicesAndWhoHasPaid: boolean;
    receiptPhotosOnExpenses: boolean;
    billsRecordedForYou: boolean;
    spendingAlerts: boolean;
    monthStatement: boolean;
    spreadsheetImport: boolean;
    creditCustomers: boolean;
    zimraFiscalisation: boolean;
    suppliersAndOrders: boolean;
    staffSalesTillAndAttendance: boolean;
    extraCashBooksAndLoans: boolean;
    reportsScope: string;
    salesAndProfitReport: boolean;
    stockValueReport: boolean;
    topSellersAndSlowMoving: boolean;
    profitByProduct: boolean;
    filesForAccountant: boolean;
  };
}

export const SUPPORT_CONTACT = {
  helplineDisplay: '0717761048',
  helplineIntl: '+263717761048',
  whatsappUrl:
    'https://wa.me/263717761048?text=Hello%20263%20Smart%20Books%20Support%2C%20I%20would%20like%20assistance.',
  whatsappGroupUrl:
    'https://chat.whatsapp.com/IvdFi3ioiNpKbwvyDDeEck?s=cl&p=a&iam=2',
  email: 'percivalkufamusarira1@gmail.com',
};

export const EVERY_PLAN_INCLUDES = [
  'Working offline (PWA + local IndexedDB)',
  'Barcodes & quick item search',
  'Backup & restore (.sb263bak.json)',
  'Help from us (0717761048 · percivalkufamusarira1@gmail.com)',
];

export const PLAN_CATALOG: Record<PlanCode, PlanDefinition> = {
  FREE: {
    code: 'FREE',
    name: 'Free',
    tagline: 'Just starting out. 10 products · 1 person · 1 shop.',
    monthlyPriceUsd: 0,
    yearlyPriceUsd: 0,
    limits: {
      products: 10,
      people: 1,
      shops: 1,
      salesPerMonth: 200,
      quotesPerMonth: 3,
      currenciesAtOnce: 1,
      expensesPerMonth: 100,
      cashbookEntriesPerMonth: 50,
      recordsKeptLabel: '6 months',
    },
    includedEveryPlan: EVERY_PLAN_INCLUDES,
    features: {
      receiptPrinting: false,
      logoOnQuotesAndInvoices: false,
      invoicesAndWhoHasPaid: false,
      receiptPhotosOnExpenses: false,
      billsRecordedForYou: false,
      spendingAlerts: false,
      monthStatement: false,
      spreadsheetImport: false,
      creditCustomers: false,
      zimraFiscalisation: false,
      suppliersAndOrders: false,
      staffSalesTillAndAttendance: false,
      extraCashBooksAndLoans: false,
      reportsScope: 'Today only',
      salesAndProfitReport: false,
      stockValueReport: false,
      topSellersAndSlowMoving: false,
      profitByProduct: false,
      filesForAccountant: false,
    },
  },
  BASIC: {
    code: 'BASIC',
    name: 'Basic',
    tagline: 'You run the shop alone. See what you really made and print receipts. 60 products · 1 person · 1 shop.',
    monthlyPriceUsd: 1.5,
    yearlyPriceUsd: 18,
    limits: {
      products: 60,
      people: 1,
      shops: 1,
      salesPerMonth: null,
      quotesPerMonth: null,
      currenciesAtOnce: 2,
      expensesPerMonth: null,
      cashbookEntriesPerMonth: null,
      recordsKeptLabel: '2 years',
    },
    includedEveryPlan: EVERY_PLAN_INCLUDES,
    features: {
      receiptPrinting: true,
      logoOnQuotesAndInvoices: true,
      invoicesAndWhoHasPaid: true,
      receiptPhotosOnExpenses: false,
      billsRecordedForYou: false,
      spendingAlerts: true,
      monthStatement: true,
      spreadsheetImport: true,
      creditCustomers: false,
      zimraFiscalisation: false,
      suppliersAndOrders: false,
      staffSalesTillAndAttendance: false,
      extraCashBooksAndLoans: false,
      reportsScope: 'This month & custom dates',
      salesAndProfitReport: true,
      stockValueReport: true,
      topSellersAndSlowMoving: false,
      profitByProduct: false,
      filesForAccountant: false,
    },
  },
  BUSINESS: {
    code: 'BUSINESS',
    name: 'Business',
    badge: 'Best for most shops',
    tagline: 'For a shop with staff, credit customers or ZIMRA receipts. 550 products · 3 people · 1 shop.',
    monthlyPriceUsd: 4.5,
    yearlyPriceUsd: 45,
    limits: {
      products: 550,
      people: 3,
      shops: 1,
      salesPerMonth: null,
      quotesPerMonth: null,
      currenciesAtOnce: 6,
      expensesPerMonth: null,
      cashbookEntriesPerMonth: null,
      recordsKeptLabel: '5 years',
    },
    includedEveryPlan: EVERY_PLAN_INCLUDES,
    features: {
      receiptPrinting: true,
      logoOnQuotesAndInvoices: true,
      invoicesAndWhoHasPaid: true,
      receiptPhotosOnExpenses: true,
      billsRecordedForYou: true,
      spendingAlerts: true,
      monthStatement: true,
      spreadsheetImport: true,
      creditCustomers: true,
      zimraFiscalisation: true,
      suppliersAndOrders: true,
      staffSalesTillAndAttendance: true,
      extraCashBooksAndLoans: true,
      reportsScope: 'All historical dates & periods',
      salesAndProfitReport: true,
      stockValueReport: true,
      topSellersAndSlowMoving: false,
      profitByProduct: false,
      filesForAccountant: true,
    },
  },
  PREMIUM: {
    code: 'PREMIUM',
    name: 'Premium',
    badge: 'Everything Unlimited',
    tagline: 'See what makes you money: top sellers, slow stock & profit on every product. Unlimited products, people & shops.',
    monthlyPriceUsd: 9.5,
    yearlyPriceUsd: 95,
    limits: {
      products: null,
      people: null,
      shops: null,
      salesPerMonth: null,
      quotesPerMonth: null,
      currenciesAtOnce: null,
      expensesPerMonth: null,
      cashbookEntriesPerMonth: null,
      recordsKeptLabel: 'Unlimited',
    },
    includedEveryPlan: EVERY_PLAN_INCLUDES,
    features: {
      receiptPrinting: true,
      logoOnQuotesAndInvoices: true,
      invoicesAndWhoHasPaid: true,
      receiptPhotosOnExpenses: true,
      billsRecordedForYou: true,
      spendingAlerts: true,
      monthStatement: true,
      spreadsheetImport: true,
      creditCustomers: true,
      zimraFiscalisation: true,
      suppliersAndOrders: true,
      staffSalesTillAndAttendance: true,
      extraCashBooksAndLoans: true,
      reportsScope: 'All years & consolidated reports',
      salesAndProfitReport: true,
      stockValueReport: true,
      topSellersAndSlowMoving: true,
      profitByProduct: true,
      filesForAccountant: true,
    },
  },
};

export const FIRST_TIME_TRIAL_DAYS = 30;
export const DEFAULT_LICENSE_PIN_LENGTH = 18;

export function generateLicensePinCode(digits: number = DEFAULT_LICENSE_PIN_LENGTH): string {
  // Cryptographically strong 18-digit numeric license PIN (or requested digit length)
  const cryptoMod =
    typeof globalThis !== 'undefined' && globalThis.crypto ? globalThis.crypto : null;
  let out = '';
  if (cryptoMod && typeof cryptoMod.getRandomValues === 'function') {
    const bytes = new Uint8Array(digits);
    cryptoMod.getRandomValues(bytes);
    for (let i = 0; i < digits; i += 1) {
      out += String(bytes[i] % 10);
    }
    return out;
  }
  for (let i = 0; i < digits; i += 1) {
    out += String(Math.floor(Math.random() * 10));
  }
  return out;
}

export function generate24DigitLicenseCode(): string {
  return generateLicensePinCode(DEFAULT_LICENSE_PIN_LENGTH);
}

export function normalizeLicenseCode(raw: string): string {
  return raw.replace(/[\s-]+/g, '').trim();
}

export function normalize24DigitCode(raw: string): string {
  return normalizeLicenseCode(raw);
}

export function isValidLicenseCode(raw: string): boolean {
  const clean = normalizeLicenseCode(raw);
  // Accept new 18-digit PINs as well as legacy 24-digit PINs
  return /^\d{18}$/.test(clean) || /^\d{24}$/.test(clean);
}

export function isValid24DigitCode(raw: string): boolean {
  return isValidLicenseCode(raw);
}

export function formatLicenseCode(raw: string): string {
  const clean = normalizeLicenseCode(raw);
  if (clean.length <= 18) {
    return clean.replace(/(\d{6})(?=\d)/g, '$1-');
  }
  return clean.replace(/(\d{4})(?=\d)/g, '$1-');
}

export function format24DigitCode(raw: string): string {
  return formatLicenseCode(raw);
}

export interface EffectivePlanState {
  plan: PlanDefinition;
  billingCycle: BillingCycle;
  isOnTrial: boolean;
  trialDaysLeft: number;
  trialEndsAt: string | null;
  activatedByLicense: boolean;
  licenseExpiresAt: string | null;
  licenseDaysLeft: number;
  expiringWithinFiveDays: boolean;
  stackedPaidAfterTrial: boolean;
  trialOrLicenseExpired: boolean;
}

export function resolveEffectivePlanState(company: {
  planCode?: string | null;
  planBillingCycle?: string | null;
  planTrialEndsAt?: Date | string | null;
  planActivatedByLicense?: boolean | null;
  planLicenseExpiresAt?: Date | string | null;
}): EffectivePlanState {
  const now = new Date();
  const billingCycle = (company.planBillingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY') as BillingCycle;
  const trialDate = company.planTrialEndsAt ? new Date(company.planTrialEndsAt) : null;
  const licenseExpDate = company.planLicenseExpiresAt
    ? new Date(company.planLicenseExpiresAt)
    : null;
  const activatedByLicense = Boolean(company.planActivatedByLicense);
  const trialStillActive = Boolean(trialDate && trialDate > now);

  let effectiveCode = (company.planCode || 'PREMIUM').toUpperCase() as PlanCode;
  if (!PLAN_CATALOG[effectiveCode]) effectiveCode = 'PREMIUM';

  let trialOrLicenseExpired = false;
  if (effectiveCode !== 'FREE') {
    if (activatedByLicense) {
      if (licenseExpDate && licenseExpDate <= now && !trialStillActive) {
        effectiveCode = 'FREE';
        trialOrLicenseExpired = true;
      }
    } else if (trialDate && trialDate <= now) {
      effectiveCode = 'FREE';
      trialOrLicenseExpired = true;
    }
  }

  // If user subscribed during active 30-day free trial, they complete the remaining Premium trial first
  // and their paid plan sits ready after trialEndsAt.
  const isOnTrial = Boolean(trialStillActive && (effectiveCode === 'PREMIUM' || activatedByLicense));
  const trialDaysLeft = isOnTrial && trialDate
    ? Math.max(0, Math.ceil((trialDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)))
    : 0;
  const licenseDaysLeft =
    activatedByLicense && licenseExpDate && licenseExpDate > now
      ? Math.max(0, Math.ceil((licenseExpDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)))
      : 0;
  const expiringWithinFiveDays = Boolean(
    (activatedByLicense && licenseDaysLeft > 0 && licenseDaysLeft <= 5) ||
      (isOnTrial && !activatedByLicense && trialDaysLeft > 0 && trialDaysLeft <= 5)
  );

  return {
    plan: isOnTrial ? getPlanDefinition('PREMIUM') : getPlanDefinition(effectiveCode),
    billingCycle,
    isOnTrial,
    trialDaysLeft,
    trialEndsAt: trialDate ? trialDate.toISOString() : null,
    activatedByLicense,
    licenseExpiresAt: licenseExpDate ? licenseExpDate.toISOString() : null,
    licenseDaysLeft,
    expiringWithinFiveDays,
    stackedPaidAfterTrial: Boolean(isOnTrial && activatedByLicense && licenseDaysLeft > trialDaysLeft),
    trialOrLicenseExpired,
  };
}

export function getPlanDefinition(code?: string | null): PlanDefinition {
  const normalized = (code || 'PREMIUM').toUpperCase() as PlanCode;
  return PLAN_CATALOG[normalized] ?? PLAN_CATALOG.PREMIUM;
}
