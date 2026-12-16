import type { UserRole } from '@prisma/client';

export interface PermissionSet {
  canCreateInvoice: boolean;
  canEditInvoice: boolean;
  canDeleteTransaction: boolean;
  canChangePrices: boolean;
  canChangeExchangeRates: boolean;
  canAdjustStock: boolean;
  canAccessPayroll: boolean;
  canViewFinancialReports: boolean;
  canProcessCreditNotes: boolean;
  canApproveTransactions: boolean;
  canAllowNegativeStock: boolean;
  canManageSettings: boolean;
  canManageUsers: boolean;
  canAccessPos: boolean;
  canPostJournals: boolean;
}

export const ALL_PERMISSION_KEYS: (keyof PermissionSet)[] = [
  'canCreateInvoice',
  'canEditInvoice',
  'canDeleteTransaction',
  'canChangePrices',
  'canChangeExchangeRates',
  'canAdjustStock',
  'canAccessPayroll',
  'canViewFinancialReports',
  'canProcessCreditNotes',
  'canApproveTransactions',
  'canAllowNegativeStock',
  'canManageSettings',
  'canManageUsers',
  'canAccessPos',
  'canPostJournals',
];

export const ROLE_LABELS: Record<UserRole, string> = {
  SYSTEM_ADMIN: 'System Administrator',
  BUSINESS_OWNER: 'Business Owner',
  ACCOUNTANT: 'Accountant',
  SALES_MANAGER: 'Sales Manager',
  SALESPERSON: 'Salesperson',
  CASHIER: 'Cashier',
  STOREKEEPER: 'Storekeeper',
  HR_PAYROLL_OFFICER: 'HR / Payroll Officer',
  AUDITOR: 'Auditor',
};

export function getDefaultPermissionsForRole(role: UserRole): PermissionSet {
  const base: PermissionSet = {
    canCreateInvoice: false,
    canEditInvoice: false,
    canDeleteTransaction: false,
    canChangePrices: false,
    canChangeExchangeRates: false,
    canAdjustStock: false,
    canAccessPayroll: false,
    canViewFinancialReports: false,
    canProcessCreditNotes: false,
    canApproveTransactions: false,
    canAllowNegativeStock: false,
    canManageSettings: false,
    canManageUsers: false,
    canAccessPos: false,
    canPostJournals: false,
  };

  switch (role) {
    case 'SYSTEM_ADMIN':
    case 'BUSINESS_OWNER':
      return {
        canCreateInvoice: true,
        canEditInvoice: true,
        canDeleteTransaction: true,
        canChangePrices: true,
        canChangeExchangeRates: true,
        canAdjustStock: true,
        canAccessPayroll: true,
        canViewFinancialReports: true,
        canProcessCreditNotes: true,
        canApproveTransactions: true,
        canAllowNegativeStock: true,
        canManageSettings: true,
        canManageUsers: true,
        canAccessPos: true,
        canPostJournals: true,
      };
    case 'ACCOUNTANT':
      return {
        ...base,
        canCreateInvoice: true,
        canEditInvoice: true,
        canChangeExchangeRates: true,
        canAdjustStock: true,
        canAccessPayroll: true,
        canViewFinancialReports: true,
        canProcessCreditNotes: true,
        canApproveTransactions: true,
        canPostJournals: true,
      };
    case 'SALES_MANAGER':
      return {
        ...base,
        canCreateInvoice: true,
        canEditInvoice: true,
        canChangePrices: true,
        canViewFinancialReports: true,
        canProcessCreditNotes: true,
        canApproveTransactions: true,
        canAccessPos: true,
      };
    case 'SALESPERSON':
      return {
        ...base,
        canCreateInvoice: true,
        canEditInvoice: true,
        canAccessPos: true,
      };
    case 'CASHIER':
      return {
        ...base,
        canCreateInvoice: true,
        canAccessPos: true,
      };
    case 'STOREKEEPER':
      return {
        ...base,
        canAdjustStock: true,
      };
    case 'HR_PAYROLL_OFFICER':
      return {
        ...base,
        canAccessPayroll: true,
      };
    case 'AUDITOR':
      return {
        ...base,
        canViewFinancialReports: true,
      };
  }
}

export function normalizePermissions(raw: unknown, role: UserRole): PermissionSet {
  const defaults = getDefaultPermissionsForRole(role);
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;
  const merged = { ...defaults };
  for (const key of ALL_PERMISSION_KEYS) {
    if (typeof obj[key] === 'boolean') {
      merged[key] = obj[key] as boolean;
    }
  }
  return merged;
}
