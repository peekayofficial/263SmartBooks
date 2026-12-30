import { UserRole } from '@prisma/client';
import { prisma } from './prisma';
import { resolveEffectivePlanState, SUPPORT_CONTACT } from './plans';
import { sendAppEmail } from './mailer';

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
  sessionTimeoutMinutes: 720,
  maxLoginAttempts: 5,
  lockoutMinutes: 15,
  autoDailyBackup: true,
  requireStrongPasswords: true,
  enforceSingleSession: false,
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

export async function getNotificationSetting(companyId: string) {
  let setting = await prisma.notificationSetting.findUnique({ where: { companyId } });
  if (!setting) {
    setting = await prisma.notificationSetting.create({ data: { companyId } });
  }
  return setting;
}

export async function createNotification(params: {
  companyId: string;
  branchId?: string | null;
  category: string;
  severity?: 'INFO' | 'WARN' | 'CRITICAL';
  title: string;
  message: string;
  entityType?: string | null;
  entityId?: string | null;
  dedupeKey?: string | null;
  reopenUnreadOnChange?: boolean;
}) {
  try {
    if (params.dedupeKey) {
      const existing = await prisma.notification.findUnique({
        where: { companyId_dedupeKey: { companyId: params.companyId, dedupeKey: params.dedupeKey } },
        select: { id: true, title: true, message: true },
      });
      const changed =
        !existing || existing.title !== params.title || existing.message !== params.message;
      await prisma.notification.upsert({
        where: { companyId_dedupeKey: { companyId: params.companyId, dedupeKey: params.dedupeKey } },
        update: {
          title: params.title,
          message: params.message,
          severity: params.severity ?? 'INFO',
          ...(params.reopenUnreadOnChange && changed ? { isRead: false } : {}),
        },
        create: {
          companyId: params.companyId,
          branchId: params.branchId ?? null,
          category: params.category,
          severity: params.severity ?? 'INFO',
          title: params.title,
          message: params.message,
          entityType: params.entityType ?? null,
          entityId: params.entityId ?? null,
          dedupeKey: params.dedupeKey,
        },
      });
      return;
    }
    await prisma.notification.create({
      data: {
        companyId: params.companyId,
        branchId: params.branchId ?? null,
        category: params.category,
        severity: params.severity ?? 'INFO',
        title: params.title,
        message: params.message,
        entityType: params.entityType ?? null,
        entityId: params.entityId ?? null,
      },
    });
  } catch {
    // Non-blocking notification
  }
}

export async function notifyDailySalesUpdate(companyId: string, currencyCode?: string) {
  try {
    const shiftMs = 120 * 60_000; // Default Harare CAT UTC+2 business day
    const localNow = new Date(Date.now() + shiftMs);
    const todayKey = localNow.toISOString().slice(0, 10);
    const start = new Date(Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate(), 0, 0, 0) - shiftMs);
    const end = new Date(Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate(), 23, 59, 59, 999) - shiftMs);

    const [comp, posSales, salesDocs] = await Promise.all([
      currencyCode
        ? Promise.resolve({ baseCurrencyCode: currencyCode })
        : prisma.company.findUnique({ where: { id: companyId }, select: { baseCurrencyCode: true } }),
      prisma.posSale.findMany({
        where: { companyId, saleDate: { gte: start, lte: end }, status: { not: 'VOIDED' } },
        select: { saleType: true, totalBase: true },
      }),
      prisma.salesDocument.findMany({
        where: {
          companyId,
          docType: { in: ['TAX_INVOICE', 'CREDIT_NOTE'] },
          status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
          docDate: { gte: start, lte: end },
        },
        select: { docType: true, totalBase: true },
      }),
    ]);

    const curr = comp?.baseCurrencyCode ?? 'USD';
    const posNet = posSales.reduce(
      (s, p) => s + (p.saleType === 'REFUND' ? -Number(p.totalBase) : Number(p.totalBase)),
      0
    );
    const accNet = salesDocs.reduce(
      (s, d) => s + (d.docType === 'CREDIT_NOTE' ? -Number(d.totalBase) : Number(d.totalBase)),
      0
    );
    const total = posNet + accNet;
    const posCount = posSales.filter((p) => p.saleType === 'SALE').length;
    const invCount = salesDocs.filter((d) => d.docType === 'TAX_INVOICE').length;
    const txCount = posCount + invCount;

    if (txCount === 0) {
      await createNotification({
        companyId,
        category: 'DAILY_SUMMARY',
        severity: 'INFO',
        title: `Day-End Sales Report (${todayKey}) — No sales today`,
        message: `No sales today (${curr} 0.00 across 263 POS and 263 Accounts).`,
        entityType: 'DailySales',
        dedupeKey: `DAILY_SUMMARY:${todayKey}`,
      });
      return;
    }

    await createNotification({
      companyId,
      category: 'DAILY_SUMMARY',
      severity: 'INFO',
      title: `Daily Sales Update (${todayKey}) — ${curr} ${total.toFixed(2)}`,
      message: `${txCount} sale(s) today (${posCount} POS: ${curr} ${posNet.toFixed(2)}, ${invCount} Accounts: ${curr} ${accNet.toFixed(2)}).`,
      entityType: 'DailySales',
      dedupeKey: `DAILY_SUMMARY:${todayKey}`,
      reopenUnreadOnChange: true,
    });
  } catch {
    // Non-blocking daily sales notification
  }
}

export async function checkPlanExpiryWarning(companyId: string) {
  try {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: {
        id: true,
        name: true,
        tradingName: true,
        email: true,
        planCode: true,
        planBillingCycle: true,
        planTrialEndsAt: true,
        planActivatedByLicense: true,
        planLicenseExpiresAt: true,
      },
    });
    if (!company) return;
    const eff = resolveEffectivePlanState(company);
    if (!eff.expiringWithinFiveDays) return;

    const todayKey = new Date().toISOString().slice(0, 10);
    const daysLeft = eff.activatedByLicense ? eff.licenseDaysLeft : eff.trialDaysLeft;
    const label = eff.activatedByLicense
      ? `${eff.plan.name} Licence`
      : '30-Day Free Premium Trial';
    const dedupeKey = `PLAN_EXPIRY_5D:${companyId}:${todayKey}`;

    const existing = await prisma.notification.findFirst({
      where: { companyId, dedupeKey },
      select: { id: true },
    });
    if (!existing) {
      const msg = `Your ${label} for ${company.tradingName || company.name} expires in ${daysLeft} day(s). Send POP to ${SUPPORT_CONTACT.helplineDisplay} (${SUPPORT_CONTACT.email}) to get an 18-digit renewal PIN.`;
      await createNotification({
        companyId,
        category: 'SYSTEM_ERROR',
        severity: 'WARN',
        title: `Plan Expiring in ${daysLeft} Day(s) — Renewal Reminder`,
        message: msg,
        entityType: 'Company',
        entityId: companyId,
        dedupeKey,
      });
      if (company.email) {
        await sendAppEmail({
          to: company.email,
          subject: `263 Smart Books Reminder: ${label} expires in ${daysLeft} day(s)`,
          text: msg,
          companyId,
          action: 'LICENSE_EXPIRY_5DAY_EMAIL',
        });
      }
    }
  } catch {
    // Non-blocking expiry warning
  }
}

const ALERT_EVAL_COOLDOWN_MS = 120_000;
const globalAlertCooldown = globalThis as unknown as {
  sb263AlertEvalAt?: Map<string, number>;
};
const lastAlertEvalByCompany =
  globalAlertCooldown.sb263AlertEvalAt ?? new Map<string, number>();
if (!globalAlertCooldown.sb263AlertEvalAt) {
  globalAlertCooldown.sb263AlertEvalAt = lastAlertEvalByCompany;
}

export async function evaluateOperationalAlerts(
  companyId: string,
  options?: { force?: boolean }
) {
  const now = Date.now();
  const lastRun = lastAlertEvalByCompany.get(companyId) ?? 0;
  if (!options?.force && now - lastRun < ALERT_EVAL_COOLDOWN_MS) {
    return;
  }
  lastAlertEvalByCompany.set(companyId, now);

  const setting = await getNotificationSetting(companyId);
  const todayKey = new Date().toISOString().slice(0, 10);

  await notifyDailySalesUpdate(companyId);
  await checkPlanExpiryWarning(companyId);

  if (setting.enableLowStock || setting.enableOutOfStock) {
    const products = await prisma.product.findMany({
      where: { companyId, isActive: true, isService: false },
      include: { stockLevels: true },
    });
    for (const p of products) {
      const onHand = p.stockLevels.reduce((s, l) => s + Number(l.onHand), 0);
      const min = Number(p.minStockLevel);
      if (onHand <= 0 && setting.enableOutOfStock) {
        await createNotification({
          companyId,
          category: 'OUT_OF_STOCK',
          severity: 'CRITICAL',
          title: `Out of Stock: ${p.code}`,
          message: `${p.name} has 0 ${p.unit} remaining across warehouses.`,
          entityType: 'Product',
          entityId: p.id,
          dedupeKey: `OUT_OF_STOCK:${p.id}:${todayKey}`,
        });
      } else if (onHand > 0 && onHand <= min && setting.enableLowStock) {
        await createNotification({
          companyId,
          category: 'LOW_STOCK',
          severity: 'WARN',
          title: `Low Stock Alert: ${p.code}`,
          message: `${p.name} is at ${onHand} ${p.unit} (reorder min ${min}).`,
          entityType: 'Product',
          entityId: p.id,
          dedupeKey: `LOW_STOCK:${p.id}:${todayKey}`,
        });
      }
    }
  }

  if (setting.enableUnclosedShift) {
    const cutoff = new Date(Date.now() - 1000 * 60 * 60 * 14); // Open > 14h
    const staleShifts = await prisma.posShift.findMany({
      where: { companyId, status: 'OPEN', openedAt: { lt: cutoff } },
      include: { cashier: { select: { name: true } } },
    });
    for (const sh of staleShifts) {
      await createNotification({
        companyId,
        branchId: sh.branchId,
        category: 'UNCLOSED_SHIFT',
        severity: 'WARN',
        title: `Unclosed POS Shift: ${sh.shiftNumber}`,
        message: `Shift opened by ${sh.cashier.name} on ${sh.openedAt.toISOString().slice(0, 10)} is still OPEN.`,
        entityType: 'PosShift',
        entityId: sh.id,
        dedupeKey: `UNCLOSED_SHIFT:${sh.id}:${todayKey}`,
      });
    }
  }

  // Throttled 6-hour Neon storage threshold check (silent when < 60%, alerts/auto-clean at >= 60-95%)
  try {
    const { maybeEvaluateStorageThresholds } = await import('@/lib/storage-manager');
    await maybeEvaluateStorageThresholds(companyId);
  } catch {
    // Non-blocking storage check
  }

  if (setting.enableApprovals) {
    const pendingCount = await prisma.approvalRequest.count({
      where: { companyId, status: 'PENDING' },
    });
    if (pendingCount > 0) {
      await createNotification({
        companyId,
        category: 'UNAPPROVED_TX',
        severity: 'WARN',
        title: `${pendingCount} Pending Approval Request(s)`,
        message: `There are ${pendingCount} financial/inventory approval requests awaiting manager review.`,
        entityType: 'ApprovalRequest',
        dedupeKey: `PENDING_APPROVALS:${pendingCount}:${todayKey}`,
      });
    }
  }
}
