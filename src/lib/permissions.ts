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

export const ALL_MODULES = [
  { key: 'GENERAL_LEDGER', label: 'General Ledger' },
  { key: 'CHART_OF_ACCOUNTS', label: 'Chart of Accounts' },
  { key: 'CUSTOMER_ACCOUNTS', label: 'Customer Accounts' },
  { key: 'SUPPLIER_ACCOUNTS', label: 'Supplier Accounts' },
  { key: 'QUOTATIONS', label: 'Quotations' },
  { key: 'SALES_ORDERS', label: 'Sales Orders' },
  { key: 'TAX_INVOICES', label: 'Tax Invoices' },
  { key: 'CREDIT_NOTES', label: 'Credit Notes' },
  { key: 'RECEIPTS', label: 'Receipts' },
  { key: 'POS', label: 'Point of Sale (POS)' },
  { key: 'SUPPLIER_INVOICES', label: 'Supplier Invoices' },
  { key: 'SUPPLIER_PAYMENTS', label: 'Supplier Payments' },
  { key: 'PURCHASES', label: 'Purchases' },
  { key: 'INVENTORY', label: 'Inventory' },
  { key: 'STOCK_ADJUSTMENTS', label: 'Stock Adjustments' },
  { key: 'STOCK_TRANSFERS', label: 'Stock Transfers' },
  { key: 'BANKING', label: 'Banking' },
  { key: 'BANK_RECONCILIATION', label: 'Bank Reconciliation' },
  { key: 'JOURNALS', label: 'Journals' },
  { key: 'PAYROLL', label: 'Payroll' },
  { key: 'TAX_MANAGEMENT', label: 'Tax Management' },
  { key: 'FINANCIAL_REPORTS', label: 'Financial Reports' },
  { key: 'SALES_ANALYSIS', label: 'Sales Analysis' },
  { key: 'SYSTEM_SETTINGS', label: 'System Settings' },
  { key: 'USER_MANAGEMENT', label: 'User Management' },
  { key: 'COMPANY_MANAGEMENT', label: 'Company Management' },
] as const;

export type ModuleKey = (typeof ALL_MODULES)[number]['key'];

export const ALL_OPERATIONS = [
  { key: 'VIEW', label: 'View' },
  { key: 'CREATE', label: 'Create' },
  { key: 'EDIT', label: 'Edit' },
  { key: 'DELETE', label: 'Delete' },
  { key: 'APPROVE', label: 'Approve' },
  { key: 'REJECT', label: 'Reject' },
  { key: 'POST', label: 'Post' },
  { key: 'REVERSE', label: 'Reverse' },
  { key: 'EXPORT', label: 'Export' },
  { key: 'PRINT', label: 'Print' },
  { key: 'CONFIGURE', label: 'Configure' },
] as const;

export type OperationKey = (typeof ALL_OPERATIONS)[number]['key'];

export type ModuleOperationsMap = Record<OperationKey, boolean>;
export type ModulePermissionMatrix = Record<ModuleKey, ModuleOperationsMap>;

export const ROLE_LABELS: Record<UserRole, string> = {
  SYSTEM_ADMIN: 'Super Administrator',
  BUSINESS_OWNER: 'Company Administrator',
  FINANCE_MANAGER: 'Finance Manager',
  ACCOUNTANT: 'Accountant',
  SALES_MANAGER: 'Sales Manager',
  SALESPERSON: 'Salesperson',
  CASHIER: 'Cashier',
  STOREKEEPER: 'Inventory Manager',
  PURCHASING_OFFICER: 'Purchasing Officer',
  HR_PAYROLL_OFFICER: 'Payroll Officer',
  AUDITOR: 'Auditor',
  READ_ONLY_USER: 'Read-Only User',
};

function emptyOps(): ModuleOperationsMap {
  return {
    VIEW: false,
    CREATE: false,
    EDIT: false,
    DELETE: false,
    APPROVE: false,
    REJECT: false,
    POST: false,
    REVERSE: false,
    EXPORT: false,
    PRINT: false,
    CONFIGURE: false,
  };
}

function allOps(): ModuleOperationsMap {
  return {
    VIEW: true,
    CREATE: true,
    EDIT: true,
    DELETE: true,
    APPROVE: true,
    REJECT: true,
    POST: true,
    REVERSE: true,
    EXPORT: true,
    PRINT: true,
    CONFIGURE: true,
  };
}

function buildMatrix(fill: () => ModuleOperationsMap): ModulePermissionMatrix {
  const matrix = {} as ModulePermissionMatrix;
  for (const m of ALL_MODULES) {
    matrix[m.key] = fill();
  }
  return matrix;
}

function grant(
  matrix: ModulePermissionMatrix,
  modules: ModuleKey[],
  ops: OperationKey[]
) {
  for (const mod of modules) {
    for (const op of ops) {
      matrix[mod][op] = true;
    }
  }
}

export function getDefaultModuleMatrixForRole(role: UserRole): ModulePermissionMatrix {
  if (role === 'SYSTEM_ADMIN' || role === 'BUSINESS_OWNER') {
    return buildMatrix(allOps);
  }

  const matrix = buildMatrix(emptyOps);

  if (role === 'FINANCE_MANAGER') {
    const allModules = ALL_MODULES.map((m) => m.key);
    grant(matrix, allModules, ['VIEW', 'EXPORT', 'PRINT']);
    grant(
      matrix,
      [
        'GENERAL_LEDGER',
        'CHART_OF_ACCOUNTS',
        'CUSTOMER_ACCOUNTS',
        'SUPPLIER_ACCOUNTS',
        'QUOTATIONS',
        'SALES_ORDERS',
        'TAX_INVOICES',
        'CREDIT_NOTES',
        'RECEIPTS',
        'SUPPLIER_INVOICES',
        'SUPPLIER_PAYMENTS',
        'PURCHASES',
        'BANKING',
        'BANK_RECONCILIATION',
        'JOURNALS',
        'TAX_MANAGEMENT',
        'FINANCIAL_REPORTS',
        'SALES_ANALYSIS',
      ],
      ['CREATE', 'EDIT', 'APPROVE', 'REJECT', 'POST', 'REVERSE', 'CONFIGURE']
    );
    grant(matrix, ['PAYROLL', 'INVENTORY', 'STOCK_ADJUSTMENTS'], ['APPROVE', 'REJECT', 'POST']);
    grant(matrix, ['SYSTEM_SETTINGS'], ['CONFIGURE']);
    return matrix;
  }

  if (role === 'ACCOUNTANT') {
    grant(
      matrix,
      [
        'GENERAL_LEDGER',
        'CHART_OF_ACCOUNTS',
        'CUSTOMER_ACCOUNTS',
        'SUPPLIER_ACCOUNTS',
        'QUOTATIONS',
        'SALES_ORDERS',
        'TAX_INVOICES',
        'CREDIT_NOTES',
        'RECEIPTS',
        'SUPPLIER_INVOICES',
        'SUPPLIER_PAYMENTS',
        'PURCHASES',
        'INVENTORY',
        'STOCK_ADJUSTMENTS',
        'STOCK_TRANSFERS',
        'BANKING',
        'BANK_RECONCILIATION',
        'JOURNALS',
        'PAYROLL',
        'TAX_MANAGEMENT',
        'FINANCIAL_REPORTS',
        'SALES_ANALYSIS',
      ],
      ['VIEW', 'EXPORT', 'PRINT']
    );
    grant(
      matrix,
      [
        'GENERAL_LEDGER',
        'CHART_OF_ACCOUNTS',
        'CUSTOMER_ACCOUNTS',
        'SUPPLIER_ACCOUNTS',
        'TAX_INVOICES',
        'CREDIT_NOTES',
        'RECEIPTS',
        'SUPPLIER_INVOICES',
        'SUPPLIER_PAYMENTS',
        'BANKING',
        'BANK_RECONCILIATION',
        'JOURNALS',
        'TAX_MANAGEMENT',
        'PAYROLL',
      ],
      ['CREATE', 'EDIT', 'POST', 'REVERSE']
    );
    grant(matrix, ['CREDIT_NOTES', 'JOURNALS', 'SUPPLIER_PAYMENTS'], ['APPROVE', 'REJECT']);
    return matrix;
  }

  if (role === 'SALES_MANAGER') {
    grant(
      matrix,
      ['CUSTOMER_ACCOUNTS', 'QUOTATIONS', 'SALES_ORDERS', 'TAX_INVOICES', 'CREDIT_NOTES', 'RECEIPTS', 'POS', 'SALES_ANALYSIS'],
      ['VIEW', 'CREATE', 'EDIT', 'APPROVE', 'REJECT', 'POST', 'EXPORT', 'PRINT']
    );
    grant(matrix, ['INVENTORY', 'FINANCIAL_REPORTS'], ['VIEW', 'EXPORT', 'PRINT']);
    grant(matrix, ['INVENTORY'], ['EDIT']); // price updates with approval check
    return matrix;
  }

  if (role === 'SALESPERSON') {
    grant(matrix, ['CUSTOMER_ACCOUNTS', 'QUOTATIONS', 'SALES_ORDERS', 'POS'], ['VIEW', 'CREATE', 'EDIT', 'PRINT']);
    grant(matrix, ['TAX_INVOICES'], ['VIEW', 'CREATE', 'POST', 'PRINT']); // cannot edit or delete posted invoices
    grant(matrix, ['RECEIPTS'], ['VIEW', 'CREATE', 'POST', 'PRINT']);
    grant(matrix, ['INVENTORY'], ['VIEW']);
    return matrix;
  }

  if (role === 'CASHIER') {
    grant(matrix, ['POS', 'QUOTATIONS', 'TAX_INVOICES', 'RECEIPTS'], ['VIEW', 'CREATE', 'POST', 'PRINT']);
    grant(matrix, ['CUSTOMER_ACCOUNTS'], ['VIEW', 'CREATE']);
    grant(matrix, ['INVENTORY'], ['VIEW']);
    return matrix;
  }

  if (role === 'STOREKEEPER') {
    grant(
      matrix,
      ['INVENTORY', 'STOCK_ADJUSTMENTS', 'STOCK_TRANSFERS', 'PURCHASES', 'SUPPLIER_ACCOUNTS'],
      ['VIEW', 'CREATE', 'EDIT', 'POST', 'EXPORT', 'PRINT']
    );
    return matrix;
  }

  if (role === 'PURCHASING_OFFICER') {
    grant(
      matrix,
      ['SUPPLIER_ACCOUNTS', 'PURCHASES', 'SUPPLIER_INVOICES', 'SUPPLIER_PAYMENTS'],
      ['VIEW', 'CREATE', 'EDIT', 'POST', 'EXPORT', 'PRINT']
    );
    grant(matrix, ['INVENTORY'], ['VIEW', 'CREATE']);
    return matrix;
  }

  if (role === 'HR_PAYROLL_OFFICER') {
    grant(matrix, ['PAYROLL'], ['VIEW', 'CREATE', 'EDIT', 'POST', 'EXPORT', 'PRINT', 'CONFIGURE']);
    return matrix;
  }

  if (role === 'AUDITOR') {
    const viewModules = ALL_MODULES.map((m) => m.key);
    grant(matrix, viewModules, ['VIEW', 'EXPORT', 'PRINT']);
    return matrix;
  }

  // READ_ONLY_USER
  grant(
    matrix,
    [
      'CUSTOMER_ACCOUNTS',
      'SUPPLIER_ACCOUNTS',
      'QUOTATIONS',
      'SALES_ORDERS',
      'TAX_INVOICES',
      'RECEIPTS',
      'INVENTORY',
      'FINANCIAL_REPORTS',
      'SALES_ANALYSIS',
    ],
    ['VIEW']
  );
  return matrix;
}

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
    case 'FINANCE_MANAGER':
      return {
        ...base,
        canCreateInvoice: true,
        canEditInvoice: true,
        canChangePrices: true,
        canChangeExchangeRates: true,
        canAdjustStock: true,
        canAccessPayroll: true,
        canViewFinancialReports: true,
        canProcessCreditNotes: true,
        canApproveTransactions: true,
        canManageSettings: true,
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
    case 'PURCHASING_OFFICER':
      return {
        ...base,
        canPostJournals: true,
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
    case 'READ_ONLY_USER':
      return base;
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

export function normalizeModuleMatrix(raw: unknown, role: UserRole): ModulePermissionMatrix {
  const defaults = getDefaultModuleMatrixForRole(role);
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;
  const out = {} as ModulePermissionMatrix;
  for (const m of ALL_MODULES) {
    const rawOps = obj[m.key] as Record<string, unknown> | undefined;
    const ops = { ...defaults[m.key] };
    if (rawOps && typeof rawOps === 'object') {
      for (const op of ALL_OPERATIONS) {
        if (typeof rawOps[op.key] === 'boolean') {
          ops[op.key] = rawOps[op.key] as boolean;
        }
      }
    }
    out[m.key] = ops;
  }
  return out;
}

export function deriveLegacyPermissionsFromMatrix(matrix: ModulePermissionMatrix): PermissionSet {
  return {
    canCreateInvoice: matrix.TAX_INVOICES.CREATE || matrix.QUOTATIONS.CREATE,
    canEditInvoice: matrix.TAX_INVOICES.EDIT || matrix.QUOTATIONS.EDIT,
    canDeleteTransaction: matrix.TAX_INVOICES.DELETE || matrix.JOURNALS.DELETE,
    canChangePrices: matrix.INVENTORY.EDIT && matrix.INVENTORY.CONFIGURE,
    canChangeExchangeRates: matrix.TAX_MANAGEMENT.CONFIGURE || matrix.SYSTEM_SETTINGS.CONFIGURE,
    canAdjustStock: matrix.STOCK_ADJUSTMENTS.CREATE || matrix.STOCK_ADJUSTMENTS.POST,
    canAccessPayroll: matrix.PAYROLL.VIEW,
    canViewFinancialReports: matrix.FINANCIAL_REPORTS.VIEW || matrix.SALES_ANALYSIS.VIEW,
    canProcessCreditNotes: matrix.CREDIT_NOTES.CREATE || matrix.CREDIT_NOTES.POST,
    canApproveTransactions:
      matrix.SUPPLIER_PAYMENTS.APPROVE ||
      matrix.CREDIT_NOTES.APPROVE ||
      matrix.JOURNALS.APPROVE ||
      matrix.STOCK_ADJUSTMENTS.APPROVE ||
      matrix.PAYROLL.APPROVE,
    canAllowNegativeStock: matrix.STOCK_ADJUSTMENTS.CONFIGURE,
    canManageSettings: matrix.SYSTEM_SETTINGS.CONFIGURE || matrix.COMPANY_MANAGEMENT.CONFIGURE,
    canManageUsers: matrix.USER_MANAGEMENT.CONFIGURE || matrix.USER_MANAGEMENT.CREATE,
    canAccessPos: matrix.POS.VIEW || matrix.POS.CREATE,
    canPostJournals: matrix.JOURNALS.POST || matrix.GENERAL_LEDGER.POST,
  };
}
