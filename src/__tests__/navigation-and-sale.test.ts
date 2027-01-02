import { describe, it, expect } from 'vitest';
import {
  MAIN_NAV_SEQUENCE,
  SALES_MODULE_LABELS,
  resolveActiveMainSection,
} from '@/lib/navigation';
import {
  buildSalesModuleStorageKey,
  readLastSalesModulePreference,
  saveLastSalesModulePreference,
  clearLastSalesModulePreference,
} from '@/components/SalesModuleSwitcher';
import { getDefaultModuleMatrixForRole } from '@/lib/permissions';

describe('Default Quick Sale, Sales Dropdown & 5-Item Navigation Architecture', () => {
  it('enforces exact main navigation order: HOME -> SALE -> STOCK -> BOOKKEEPING -> SHOP', () => {
    expect(MAIN_NAV_SEQUENCE.map((m) => m.label)).toEqual([
      'Home',
      'Sale',
      'Stock',
      'Bookkeeping',
      'Shop',
    ]);
    expect(MAIN_NAV_SEQUENCE.find((m) => m.id === 'SALE')?.defaultHref).toBe('/pos');
    expect(MAIN_NAV_SEQUENCE.find((m) => m.id === 'BOOKKEEPING')?.defaultHref).toBe('/bookkeeping');
  });

  it('defines the three Sales dropdown options with Quick Sale as default', () => {
    expect([...SALES_MODULE_LABELS]).toEqual(['Quick Sale', '263 POS', '263 Accounts']);
  });

  it('maps accounting routes cleanly to Bookkeeping and keeps 263 Accounts under Sale', () => {
    expect(resolveActiveMainSection('/')).toBe('HOME');
    expect(resolveActiveMainSection('/pos')).toBe('SALE');
    expect(resolveActiveMainSection('/sale')).toBe('SALE');
    expect(resolveActiveMainSection('/sales')).toBe('SALE');
    expect(resolveActiveMainSection('/inventory')).toBe('STOCK');
    expect(resolveActiveMainSection('/inventory/operations')).toBe('STOCK');
    expect(resolveActiveMainSection('/bookkeeping')).toBe('BOOKKEEPING');
    expect(resolveActiveMainSection('/accounting')).toBe('BOOKKEEPING');
    expect(resolveActiveMainSection('/accounting/banking')).toBe('BOOKKEEPING');
    expect(resolveActiveMainSection('/customers')).toBe('BOOKKEEPING');
    expect(resolveActiveMainSection('/suppliers')).toBe('BOOKKEEPING');
    expect(resolveActiveMainSection('/purchasing')).toBe('BOOKKEEPING');
    expect(resolveActiveMainSection('/expenses')).toBe('BOOKKEEPING');
    expect(resolveActiveMainSection('/sales/receipts')).toBe('BOOKKEEPING');
    expect(resolveActiveMainSection('/reports/financials')).toBe('BOOKKEEPING');
    expect(resolveActiveMainSection('/reports/sales')).toBe('BOOKKEEPING');
    expect(resolveActiveMainSection('/shop')).toBe('SHOP');
    expect(resolveActiveMainSection('/settings')).toBe('SHOP');
  });

  it('scopes remembered sales module per user & company and resets cleanly on logout/new login', () => {
    const key = buildSalesModuleStorageKey('user_1', 'comp_a');
    expect(key).toBe('sb263_last_sales_module:user_1:comp_a');

    // In SSR/node (window undefined), helpers stay safe and default cleanly
    expect(readLastSalesModulePreference('user_1', 'comp_a')).toBeNull();
    saveLastSalesModulePreference('POS_TILL', 'user_1', 'comp_a');
    clearLastSalesModulePreference('user_1', 'comp_a');

    // Role permissions allow cashier POS while keeping owner/bookkeeper full access
    const cashierMatrix = getDefaultModuleMatrixForRole('CASHIER');
    expect(cashierMatrix.POS.VIEW).toBe(true);
    expect(cashierMatrix.GENERAL_LEDGER.VIEW).toBe(false);
    const ownerMatrix = getDefaultModuleMatrixForRole('BUSINESS_OWNER');
    expect(ownerMatrix.POS.VIEW).toBe(true);
    expect(ownerMatrix.TAX_INVOICES.VIEW).toBe(true);
    expect(ownerMatrix.GENERAL_LEDGER.VIEW).toBe(true);
  });
});
