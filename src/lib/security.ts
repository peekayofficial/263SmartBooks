import { UserRole } from '@prisma/client';
import { prisma } from './prisma';

export interface SecuritySettings {
  sessionTimeoutMinutes: number;
  maxLoginAttempts: number;
  lockoutMinutes: number;
  autoDailyBackup: boolean;
  requireStrongPasswords: boolean;
  enforceSingleSession: boolean;
  maxSalespersonDiscountPct: number;
  stockAdjustApprovalLimitBase: number;
}

export const DEFAULT_SECURITY_SETTINGS: SecuritySettings = {
  sessionTimeoutMinutes: 60,
  maxLoginAttempts: 5,
  lockoutMinutes: 15,
  autoDailyBackup: true,
  requireStrongPasswords: true,
  enforceSingleSession: true,
  maxSalespersonDiscountPct: 10,
  stockAdjustApprovalLimitBase: 500,
};

export function normalizeSecuritySettings(raw: unknown): SecuritySettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_SECURITY_SETTINGS;
  const obj = raw as Record<string, unknown>;
  return {
    sessionTimeoutMinutes:
      typeof obj.sessionTimeoutMinutes === 'number' && obj.sessionTimeoutMinutes >= 5
        ? obj.sessionTimeoutMinutes
        : DEFAULT_SECURITY_SETTINGS.sessionTimeoutMinutes,
    maxLoginAttempts:
      typeof obj.maxLoginAttempts === 'number' && obj.maxLoginAttempts >= 3
        ? obj.maxLoginAttempts
        : DEFAULT_SECURITY_SETTINGS.maxLoginAttempts,
    lockoutMinutes:
      typeof obj.lockoutMinutes === 'number' && obj.lockoutMinutes >= 1
        ? obj.lockoutMinutes
        : DEFAULT_SECURITY_SETTINGS.lockoutMinutes,
    autoDailyBackup:
      typeof obj.autoDailyBackup === 'boolean'
        ? obj.autoDailyBackup
        : DEFAULT_SECURITY_SETTINGS.autoDailyBackup,
    requireStrongPasswords:
      typeof obj.requireStrongPasswords === 'boolean'
        ? obj.requireStrongPasswords
        : DEFAULT_SECURITY_SETTINGS.requireStrongPasswords,
    enforceSingleSession:
      typeof obj.enforceSingleSession === 'boolean'
        ? obj.enforceSingleSession
        : DEFAULT_SECURITY_SETTINGS.enforceSingleSession,
    maxSalespersonDiscountPct:
      typeof obj.maxSalespersonDiscountPct === 'number' && obj.maxSalespersonDiscountPct >= 0
        ? obj.maxSalespersonDiscountPct
        : DEFAULT_SECURITY_SETTINGS.maxSalespersonDiscountPct,
    stockAdjustApprovalLimitBase:
      typeof obj.stockAdjustApprovalLimitBase === 'number' && obj.stockAdjustApprovalLimitBase >= 0
        ? obj.stockAdjustApprovalLimitBase
        : DEFAULT_SECURITY_SETTINGS.stockAdjustApprovalLimitBase,
  };
}

export interface PasswordValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateStrongPassword(password: string): PasswordValidationResult {
  const errors: string[] = [];
  if (password.length < 8) errors.push('Minimum 8 characters required');
  if (!/[A-Z]/.test(password)) errors.push('At least one uppercase letter required');
  if (!/[a-z]/.test(password)) errors.push('At least one lowercase letter required');
  if (!/[0-9]/.test(password)) errors.push('At least one number required');
  if (!/[^A-Za-z0-9]/.test(password)) errors.push('At least one special character required');
  return { valid: errors.length === 0, errors };
}

export const DEFAULT_APPROVAL_RULES: {
  actionType: string;
  module: string;
  label: string;
  enabled: boolean;
  thresholdBase: number;
  maxDiscountPct?: number | null;
  requiredLevel: number;
  preventSelfApproval: boolean;
  approverRoles: UserRole[];
}[] = [
  {
    actionType: 'SUPPLIER_PAYMENT',
    module: 'SUPPLIER_PAYMENTS',
    label: 'Supplier Payments (Creditor Disbursements)',
    enabled: true,
    thresholdBase: 2500,
    requiredLevel: 1,
    preventSelfApproval: true,
    approverRoles: ['SYSTEM_ADMIN', 'BUSINESS_OWNER', 'FINANCE_MANAGER', 'ACCOUNTANT'],
  },
  {
    actionType: 'CREDIT_NOTE',
    module: 'CREDIT_NOTES',
    label: 'Customer Credit Notes',
    enabled: true,
    thresholdBase: 1000,
    requiredLevel: 1,
    preventSelfApproval: true,
    approverRoles: ['SYSTEM_ADMIN', 'BUSINESS_OWNER', 'FINANCE_MANAGER', 'SALES_MANAGER', 'ACCOUNTANT'],
  },
  {
    actionType: 'CUSTOMER_REFUND',
    module: 'POS',
    label: 'Customer Refunds / POS Returns',
    enabled: true,
    thresholdBase: 500,
    requiredLevel: 1,
    preventSelfApproval: true,
    approverRoles: ['SYSTEM_ADMIN', 'BUSINESS_OWNER', 'FINANCE_MANAGER', 'SALES_MANAGER'],
  },
  {
    actionType: 'JOURNAL_ENTRY',
    module: 'JOURNALS',
    label: 'Manual General Ledger Journals',
    enabled: true,
    thresholdBase: 5000,
    requiredLevel: 1,
    preventSelfApproval: true,
    approverRoles: ['SYSTEM_ADMIN', 'BUSINESS_OWNER', 'FINANCE_MANAGER', 'ACCOUNTANT'],
  },
  {
    actionType: 'STOCK_ADJUSTMENT',
    module: 'STOCK_ADJUSTMENTS',
    label: 'Stock Adjustments & Write-Offs',
    enabled: true,
    thresholdBase: 1000,
    requiredLevel: 1,
    preventSelfApproval: true,
    approverRoles: ['SYSTEM_ADMIN', 'BUSINESS_OWNER', 'FINANCE_MANAGER', 'STOREKEEPER'],
  },
  {
    actionType: 'PURCHASE_ORDER',
    module: 'PURCHASES',
    label: 'Purchase Orders',
    enabled: true,
    thresholdBase: 5000,
    requiredLevel: 1,
    preventSelfApproval: true,
    approverRoles: ['SYSTEM_ADMIN', 'BUSINESS_OWNER', 'FINANCE_MANAGER', 'PURCHASING_OFFICER'],
  },
  {
    actionType: 'EXCESS_DISCOUNT',
    module: 'TAX_INVOICES',
    label: 'Discounts Exceeding Permitted Limit',
    enabled: true,
    thresholdBase: 0,
    maxDiscountPct: 10,
    requiredLevel: 1,
    preventSelfApproval: true,
    approverRoles: ['SYSTEM_ADMIN', 'BUSINESS_OWNER', 'FINANCE_MANAGER', 'SALES_MANAGER'],
  },
  {
    actionType: 'PRICE_CHANGE',
    module: 'INVENTORY',
    label: 'Selling Price Modifications',
    enabled: true,
    thresholdBase: 0,
    requiredLevel: 1,
    preventSelfApproval: true,
    approverRoles: ['SYSTEM_ADMIN', 'BUSINESS_OWNER', 'FINANCE_MANAGER', 'SALES_MANAGER'],
  },
  {
    actionType: 'PAYROLL_RUN',
    module: 'PAYROLL',
    label: 'Payroll Processing & Disbursement',
    enabled: true,
    thresholdBase: 10000,
    requiredLevel: 1,
    preventSelfApproval: true,
    approverRoles: ['SYSTEM_ADMIN', 'BUSINESS_OWNER', 'FINANCE_MANAGER', 'HR_PAYROLL_OFFICER'],
  },
];

export async function ensureApprovalRules(companyId: string) {
  const existing = await prisma.approvalRule.findMany({ where: { companyId } });
  const existingTypes = new Set(existing.map((r) => r.actionType));
  const missing = DEFAULT_APPROVAL_RULES.filter((r) => !existingTypes.has(r.actionType));
  if (missing.length > 0) {
    await prisma.approvalRule.createMany({
      data: missing.map((r) => ({
        companyId,
        actionType: r.actionType,
        module: r.module,
        label: r.label,
        enabled: r.enabled,
        thresholdBase: r.thresholdBase,
        maxDiscountPct: r.maxDiscountPct ?? null,
        requiredLevel: r.requiredLevel,
        preventSelfApproval: r.preventSelfApproval,
        approverRolesJson: r.approverRoles,
      })),
      skipDuplicates: true,
    });
    return prisma.approvalRule.findMany({ where: { companyId }, orderBy: { actionType: 'asc' } });
  }
  return existing.sort((a, b) => a.actionType.localeCompare(b.actionType));
}

export async function checkRequiresApproval(params: {
  companyId: string;
  actionType: string;
  amountBase?: number;
  discountPct?: number;
  userRole: UserRole;
  bypassIfApprovedRequest?: boolean;
}) {
  if (params.bypassIfApprovedRequest) return { required: false, rule: null };
  const rules = await ensureApprovalRules(params.companyId);
  const rule = rules.find((r) => r.actionType === params.actionType);
  if (!rule || !rule.enabled) return { required: false, rule: null };

  const threshold = Number(rule.thresholdBase);
  const amountExceeded =
    params.amountBase !== undefined && threshold >= 0 && params.amountBase > threshold;

  const discountExceeded =
    rule.maxDiscountPct !== null &&
    params.discountPct !== undefined &&
    params.discountPct > Number(rule.maxDiscountPct);

  // Price changes or rule with thresholdBase === 0 and not admin/owner always trigger if not self-approvable
  const isOwnerOrSuper =
    params.userRole === 'SYSTEM_ADMIN' || params.userRole === 'BUSINESS_OWNER';

  if (isOwnerOrSuper) {
    return { required: false, rule };
  }

  if (params.actionType === 'EXCESS_DISCOUNT') {
    return { required: discountExceeded, rule };
  }
  if (params.actionType === 'PRICE_CHANGE') {
    return { required: true, rule };
  }

  return { required: amountExceeded, rule };
}

export async function logSecurityEvent(params: {
  companyId?: string | null;
  userId?: string | null;
  route: string;
  severity?: 'INFO' | 'WARN' | 'ERROR' | 'SECURITY';
  message: string;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}) {
  try {
    await prisma.systemErrorLog.create({
      data: {
        companyId: params.companyId ?? null,
        userId: params.userId ?? null,
        route: params.route,
        severity: params.severity ?? 'SECURITY',
        message: params.message,
        details: (params.details ?? {}) as object,
        ipAddress: params.ipAddress ?? null,
      },
    });
  } catch {
    // Non-blocking error telemetry
  }
}
