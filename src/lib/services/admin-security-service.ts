import crypto from 'node:crypto';
import { Prisma, UserRole } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import {
  AuthContext,
  AuthError,
  checkIsPlatformAdmin,
  detectHashAlgorithm,
  hasModulePermission,
  hashPassword,
  verifyPassword,
} from '@/lib/auth';
import { generateSecureToken, sha256Hex } from '@/lib/crypto';
import {
  deriveLegacyPermissionsFromMatrix,
  getDefaultModuleMatrixForRole,
  getDefaultPermissionsForRole,
  normalizeModuleMatrix,
  normalizePermissions,
} from '@/lib/permissions';
import { validateStrongPassword } from '@/lib/security';
import { sendAppEmail } from '@/lib/mailer';
import { recordAudit } from '@/lib/audit';

export type UserCompanyAccess = Prisma.CompanyUserGetPayload<{
  include: { company: true; customRole: true };
}>;

const SENSITIVE_AUDIT_KEYS = new Set([
  'password',
  'newpassword',
  'currentpassword',
  'temppassword',
  'temporarypassword',
  'temporarypasswordonce',
  'passwordhash',
  'token',
  'resettoken',
  'tokenhash',
  'credentialvaultencrypted',
]);

function sanitizeAuditDetails(raw: Record<string, unknown> | undefined | null): Prisma.InputJsonValue | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (SENSITIVE_AUDIT_KEYS.has(k.toLowerCase())) continue;
    clean[k] = v;
  }
  return clean as Prisma.InputJsonValue;
}

export function generateTemporaryPassword(length = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*?';
  const all = upper + lower + digits + symbols;

  const chars = [
    upper[crypto.randomInt(upper.length)],
    lower[crypto.randomInt(lower.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];
  while (chars.length < length) {
    chars.push(all[crypto.randomInt(all.length)]);
  }
  // Fisher-Yates shuffle using CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

export async function ensurePasswordNotReused(params: {
  userId: string;
  candidatePassword: string;
  currentPasswordHash?: string | null;
  historyCount?: number;
}) {
  const limit = Math.max(1, Math.min(10, params.historyCount ?? 5));
  if (
    params.currentPasswordHash &&
    (await verifyPassword(params.candidatePassword, params.currentPasswordHash))
  ) {
    throw new AuthError(
      'New password cannot match your current password. Please choose a different password.',
      400
    );
  }

  const recentHashes = await prisma.passwordHistory.findMany({
    where: { userId: params.userId },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: { passwordHash: true },
  });

  for (const h of recentHashes) {
    if (await verifyPassword(params.candidatePassword, h.passwordHash)) {
      throw new AuthError(
        `You cannot reuse any of your last ${limit} passwords. Please choose a new unique password.`,
        400
      );
    }
  }
}

export async function recordPasswordHistoryEntry(
  tx: Prisma.TransactionClient,
  params: {
    userId: string;
    passwordHash: string;
    changedByUserId?: string | null;
    changeReason?: string | null;
  }
) {
  return tx.passwordHistory.create({
    data: {
      userId: params.userId,
      passwordHash: params.passwordHash,
      algorithm: detectHashAlgorithm(params.passwordHash),
      changedByUserId: params.changedByUserId ?? null,
      changeReason: params.changeReason ?? null,
    },
  });
}

export async function recordLoginAttempt(params: {
  userId?: string | null;
  companyId?: string | null;
  identifier?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  deviceUid?: string | null;
  success: boolean;
  failureReason?: string | null;
}) {
  try {
    await prisma.loginAttempt.create({
      data: {
        userId: params.userId ?? null,
        companyId: params.companyId ?? null,
        identifier: params.identifier?.slice(0, 140) ?? null,
        ipAddress: params.ipAddress ?? null,
        userAgent: params.userAgent?.slice(0, 250) ?? null,
        deviceUid: params.deviceUid ?? null,
        success: params.success,
        failureReason: params.failureReason?.slice(0, 250) ?? null,
      },
    });
  } catch {
    // Non-blocking audit telemetry
  }
}

export async function recordSecurityAudit(
  params: {
    actorUserId?: string | null;
    actorName: string;
    actorRole: string;
    targetUserId?: string | null;
    targetUsername?: string | null;
    companyId?: string | null;
    companyName?: string | null;
    action: string;
    result?: 'SUCCESS' | 'DENIED' | 'FAILED';
    ipAddress?: string | null;
    userAgent?: string | null;
    deviceUid?: string | null;
    details?: Record<string, unknown>;
    sessionId?: string | null;
  },
  tx?: Prisma.TransactionClient
) {
  const client = tx ?? prisma;
  const cleanDetails = sanitizeAuditDetails(params.details);

  await client.securityAuditLog.create({
    data: {
      actorUserId: params.actorUserId ?? null,
      actorName: params.actorName,
      actorRole: params.actorRole,
      targetUserId: params.targetUserId ?? null,
      targetUsername: params.targetUsername ?? null,
      companyId: params.companyId ?? null,
      companyName: params.companyName ?? null,
      action: params.action,
      result: params.result ?? 'SUCCESS',
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent?.slice(0, 250) ?? null,
      deviceUid: params.deviceUid ?? null,
      detailsJson: cleanDetails,
    },
  });

  if (params.companyId) {
    await recordAudit(
      {
        companyId: params.companyId,
        userId: params.actorUserId ?? undefined,
        userName: params.actorName,
        sessionId: params.sessionId ?? undefined,
        ipAddress: params.ipAddress ?? undefined,
        module: 'SECURITY',
        action: params.action,
        entityType: 'User',
        entityId: params.targetUserId ?? params.companyId,
        reference: params.targetUsername ?? params.companyName ?? undefined,
        details: (cleanDetails as Record<string, unknown> | undefined) ?? undefined,
      },
      tx
    );
  }
}

export function isCompanyAdminContext(ctx: AuthContext): boolean {
  return (
    ctx.isPlatformAdmin ||
    ctx.role === 'SYSTEM_ADMIN' ||
    ctx.role === 'BUSINESS_OWNER' ||
    hasModulePermission(ctx, 'USER_MANAGEMENT', 'EDIT') ||
    hasModulePermission(ctx, 'USER_MANAGEMENT', 'CONFIGURE')
  );
}

/**
 * Enforces strict server-side RBAC + multi-company tenant boundaries.
 * - Platform Super Admin can act across all companies & all non-restricted accounts.
 * - Company Admin can ONLY act inside `ctx.company.id` and never across other companies or on PlatformAdmins.
 */
async function assertManageableUserScope(
  ctx: AuthContext,
  targetUserId: string,
  options: { requireGlobalUserIsolationForCompanyAdmin?: boolean; actionName: string }
) {
  if (!isCompanyAdminContext(ctx)) {
    await recordSecurityAudit({
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      actorRole: ctx.role,
      targetUserId,
      companyId: ctx.company.id,
      companyName: ctx.company.tradingName || ctx.company.name,
      action: options.actionName,
      result: 'DENIED',
      ipAddress: ctx.ipAddress,
      deviceUid: ctx.deviceUid,
      details: { reason: 'Insufficient administrator role' },
    });
    throw new AuthError('Administrator permissions are required.', 403);
  }

  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    include: {
      platformAdmin: { select: { id: true, isActive: true, role: true } },
      companyUsers: {
        include: {
          company: { select: { id: true, name: true, tradingName: true } },
        },
      },
    },
  });
  if (!target) {
    throw new AuthError('Target user account not found.', 404);
  }

  if (ctx.isPlatformAdmin) {
    return target;
  }

  const targetIsPlatAdmin = checkIsPlatformAdmin({
    username: target.username,
    email: target.email,
    platformAdminActive: Boolean(target.platformAdmin?.isActive),
  });
  if (targetIsPlatAdmin) {
    await recordSecurityAudit({
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      actorRole: ctx.role,
      targetUserId: target.id,
      targetUsername: target.username ?? target.email,
      companyId: ctx.company.id,
      companyName: ctx.company.tradingName || ctx.company.name,
      action: options.actionName,
      result: 'DENIED',
      ipAddress: ctx.ipAddress,
      deviceUid: ctx.deviceUid,
      details: { reason: 'Company Admin cannot modify a Platform Super Administrator' },
    });
    throw new AuthError('Only a Platform Super Administrator can manage Super Admin accounts.', 403);
  }

  const inSameCompany = target.companyUsers.some((cu) => cu.companyId === ctx.company.id);
  if (!inSameCompany) {
    await recordSecurityAudit({
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      actorRole: ctx.role,
      targetUserId: target.id,
      targetUsername: target.username ?? target.email,
      companyId: ctx.company.id,
      companyName: ctx.company.tradingName || ctx.company.name,
      action: options.actionName,
      result: 'DENIED',
      ipAddress: ctx.ipAddress,
      deviceUid: ctx.deviceUid,
      details: { reason: 'Cross-company user management blocked' },
    });
    throw new AuthError(
      'Access denied: Company Administrators cannot access or modify users from other companies.',
      403
    );
  }

  if (
    options.requireGlobalUserIsolationForCompanyAdmin &&
    target.companyUsers.some((cu) => cu.companyId !== ctx.company.id)
  ) {
    await recordSecurityAudit({
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      actorRole: ctx.role,
      targetUserId: target.id,
      targetUsername: target.username ?? target.email,
      companyId: ctx.company.id,
      companyName: ctx.company.tradingName || ctx.company.name,
      action: options.actionName,
      result: 'DENIED',
      ipAddress: ctx.ipAddress,
      deviceUid: ctx.deviceUid,
      details: { reason: 'Multi-company global credential reset requires Super Admin' },
    });
    throw new AuthError(
      'This user has access to multiple companies. Contact the Platform Super Administrator for global password or suspension changes.',
      403
    );
  }

  return target;
}

/**
 * Returns dashboard summary metrics + filtered searchable user list (NEVER exposing passwords/hashes/tokens).
 */
export async function listCentralAdminUsers(
  ctx: AuthContext,
  filters?: {
    q?: string | null;
    companyId?: string | null;
    status?: 'ALL' | 'ACTIVE' | 'SUSPENDED' | 'LOCKED' | 'INACTIVE' | 'RESET_REQUIRED' | string | null;
    limit?: number;
  }
) {
  if (!isCompanyAdminContext(ctx)) {
    throw new AuthError('Administrator permissions are required.', 403);
  }

  const now = new Date();
  const q = filters?.q?.trim() || '';
  const requestedCompanyId = filters?.companyId?.trim() || null;

  if (!ctx.isPlatformAdmin && requestedCompanyId && requestedCompanyId !== ctx.company.id) {
    await recordSecurityAudit({
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      actorRole: ctx.role,
      companyId: ctx.company.id,
      action: 'VIEW_OTHER_COMPANY_USERS',
      result: 'DENIED',
      ipAddress: ctx.ipAddress,
      details: { requestedCompanyId },
    });
    throw new AuthError(
      'Access denied: Company Administrators can only view users within their own company.',
      403
    );
  }

  const scopedCompanyId = ctx.isPlatformAdmin ? requestedCompanyId : ctx.company.id;

  const userWhere: Prisma.UserWhereInput = {
    ...(scopedCompanyId ? { companyUsers: { some: { companyId: scopedCompanyId } } } : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { username: { contains: q, mode: 'insensitive' } },
            { email: { contains: q, mode: 'insensitive' } },
            { phone: { contains: q, mode: 'insensitive' } },
            {
              companyUsers: {
                some: {
                  company: {
                    OR: [
                      { name: { contains: q, mode: 'insensitive' } },
                      { tradingName: { contains: q, mode: 'insensitive' } },
                    ],
                  },
                },
              },
            },
          ],
        }
      : {}),
  };

  const statusFilter = (filters?.status || 'ALL').toUpperCase();
  if (statusFilter === 'ACTIVE') {
    userWhere.isActive = true;
    userWhere.loginEnabled = true;
  } else if (statusFilter === 'INACTIVE') {
    userWhere.OR = [...(userWhere.OR ?? []), { isActive: false }, { loginEnabled: false }];
  } else if (statusFilter === 'LOCKED') {
    userWhere.lockedUntil = { gt: now };
  } else if (statusFilter === 'SUSPENDED') {
    userWhere.suspendedUntil = { gt: now };
  } else if (statusFilter === 'RESET_REQUIRED') {
    userWhere.mustChangePassword = true;
  }

  const take = Math.min(250, Math.max(10, filters?.limit ?? 100));

  const [
    usersRaw,
    companiesList,
    totalCompanies,
    totalUsers,
    activeUsers,
    suspendedUsers,
    lockedAccounts,
    pendingResets,
    activeSessionsCount,
    recentAdminActions,
  ] = await Promise.all([
    prisma.user.findMany({
      where: userWhere,
      select: {
        id: true,
        username: true,
        email: true,
        phone: true,
        name: true,
        salesCode: true,
        isActive: true,
        loginEnabled: true,
        failedLoginAttempts: true,
        lockedUntil: true,
        suspendedUntil: true,
        suspensionReason: true,
        passwordChangedAt: true,
        mustChangePassword: true,
        allowConcurrentSessions: true,
        lastLoginAt: true,
        emailVerifiedAt: true,
        createdAt: true,
        platformAdmin: { select: { id: true, role: true, isActive: true } },
        companyUsers: {
          where: ctx.isPlatformAdmin ? undefined : { companyId: ctx.company.id },
          include: {
            company: { select: { id: true, name: true, tradingName: true, isSuspended: true } },
            customRole: { select: { id: true, name: true } },
          },
          orderBy: { isDefault: 'desc' },
        },
        sessions: {
          where: {
            ...(ctx.isPlatformAdmin ? {} : { companyId: ctx.company.id }),
            revokedAt: null,
            expiresAt: { gt: now },
          },
          select: { id: true, lastActivityAt: true },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
      take,
    }),
    ctx.isPlatformAdmin
      ? prisma.company.findMany({
          select: { id: true, name: true, tradingName: true, isSuspended: true, fiscalYear: true },
          orderBy: [{ name: 'asc' }],
          take: 250,
        })
      : prisma.company.findMany({
          where: { id: ctx.company.id },
          select: { id: true, name: true, tradingName: true, isSuspended: true, fiscalYear: true },
        }),
    ctx.isPlatformAdmin ? prisma.company.count() : Promise.resolve(1),
    prisma.user.count({
      where: scopedCompanyId ? { companyUsers: { some: { companyId: scopedCompanyId } } } : undefined,
    }),
    prisma.user.count({
      where: {
        isActive: true,
        loginEnabled: true,
        ...(scopedCompanyId ? { companyUsers: { some: { companyId: scopedCompanyId } } } : {}),
      },
    }),
    prisma.user.count({
      where: {
        suspendedUntil: { gt: now },
        ...(scopedCompanyId ? { companyUsers: { some: { companyId: scopedCompanyId } } } : {}),
      },
    }),
    prisma.user.count({
      where: {
        lockedUntil: { gt: now },
        ...(scopedCompanyId ? { companyUsers: { some: { companyId: scopedCompanyId } } } : {}),
      },
    }),
    prisma.passwordResetToken.count({
      where: {
        usedAt: null,
        expiresAt: { gt: now },
        ...(scopedCompanyId ? { user: { companyUsers: { some: { companyId: scopedCompanyId } } } } : {}),
      },
    }),
    prisma.userSession.count({
      where: {
        revokedAt: null,
        expiresAt: { gt: now },
        ...(scopedCompanyId ? { companyId: scopedCompanyId } : {}),
      },
    }),
    prisma.securityAuditLog.findMany({
      where: ctx.isPlatformAdmin
        ? scopedCompanyId
          ? { companyId: scopedCompanyId }
          : undefined
        : { companyId: ctx.company.id },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
  ]);

  return {
    scope: ctx.isPlatformAdmin ? 'SUPER_ADMIN_PLATFORM' : 'COMPANY_ADMIN',
    metrics: {
      totalCompanies,
      totalUsers,
      activeUsers,
      suspendedUsers,
      lockedAccounts,
      passwordResetRequests: pendingResets,
      activeSessionsCount,
    },
    companies: companiesList.map((c) => ({
      id: c.id,
      name: c.tradingName || c.name,
      legalName: c.name,
      isSuspended: c.isSuspended,
      fiscalYear: c.fiscalYear,
    })),
    users: usersRaw.map((u) => ({
      id: u.id,
      username: u.username,
      email: u.email,
      phone: u.phone,
      name: u.name,
      salesCode: u.salesCode,
      isActive: u.isActive,
      loginEnabled: u.loginEnabled,
      isPlatformAdmin: checkIsPlatformAdmin({
        username: u.username,
        email: u.email,
        platformAdminActive: Boolean(u.platformAdmin?.isActive),
      }),
      failedLoginAttempts: u.failedLoginAttempts,
      lockedUntil: u.lockedUntil?.toISOString() ?? null,
      suspendedUntil: u.suspendedUntil?.toISOString() ?? null,
      suspensionReason: u.suspensionReason,
      passwordChangedAt: u.passwordChangedAt?.toISOString() ?? null,
      mustChangePassword: u.mustChangePassword,
      allowConcurrentSessions: u.allowConcurrentSessions,
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      emailVerified: Boolean(u.emailVerifiedAt),
      activeSessionsCount: u.sessions.length,
      companyAccess: u.companyUsers.map((cu) => ({
        membershipId: cu.id,
        companyId: cu.companyId,
        companyName: cu.company.tradingName || cu.company.name,
        role: cu.role,
        customRoleId: cu.customRoleId,
        customRoleName: cu.customRole?.name ?? null,
        branchAccessMode: cu.branchAccessMode,
        maxDiscountPct: Number(cu.maxDiscountPct),
        isDefault: cu.isDefault,
      })),
    })),
    recentAdminActions,
  };
}

/**
 * Creates a user (or attaches an existing global user identity to one or more companies)
 * using Argon2id password hashing and initial PasswordHistory tracking.
 */
export async function createCentralManagedUser(
  ctx: AuthContext,
  input: {
    name: string;
    username: string;
    email?: string | null;
    phone?: string | null;
    password?: string | null;
    generateTempPassword?: boolean;
    mustChangePassword?: boolean;
    companyId?: string;
    role?: UserRole;
    salesCode?: string | null;
    branchAccessMode?: 'ALL' | 'RESTRICTED';
    allowedBranchIds?: string[];
    maxDiscountPct?: number;
    companyAccesses?: Array<{
      companyId: string;
      role: UserRole;
      branchAccessMode?: 'ALL' | 'RESTRICTED';
      allowedBranchIds?: string[];
      maxDiscountPct?: number;
      isDefault?: boolean;
    }>;
  }
) {
  if (!isCompanyAdminContext(ctx)) {
    throw new AuthError('Administrator permissions required to create users.', 403);
  }

  const targetCompanyId = input.companyId || ctx.company.id;
  if (!ctx.isPlatformAdmin && targetCompanyId !== ctx.company.id) {
    throw new AuthError('Company Administrators can only create users within their own company.', 403);
  }

  if (
    !ctx.isPlatformAdmin &&
    input.companyAccesses &&
    input.companyAccesses.some((a) => a.companyId !== ctx.company.id)
  ) {
    throw new AuthError('Only the Platform Super Administrator can assign multi-company access.', 403);
  }

  const accesses =
    input.companyAccesses && input.companyAccesses.length > 0
      ? input.companyAccesses
      : [
          {
            companyId: targetCompanyId,
            role: input.role ?? UserRole.SALESPERSON,
            branchAccessMode: input.branchAccessMode ?? 'ALL',
            allowedBranchIds: input.allowedBranchIds ?? [],
            maxDiscountPct: input.maxDiscountPct ?? 100,
            isDefault: true,
          },
        ];

  const username = input.username.toLowerCase().trim();
  const normalizedEmail = (
    input.email?.trim() || `${username}@263smartbooks.local`
  )
    .toLowerCase()
    .trim();

  const existingUser = await prisma.user.findFirst({
    where: { OR: [{ email: normalizedEmail }, { username }] },
    include: { companyUsers: true },
  });

  // If user already exists globally, attach company access without creating duplicate login identities
  if (existingUser) {
    if (!ctx.isPlatformAdmin) {
      throw new AuthError(
        'A user with this username or email already exists on the platform. Multi-company identity linking requires Platform Super Administrator approval.',
        409
      );
    }

    const createdMemberships = [];
    for (const acc of accesses) {
      const already = existingUser.companyUsers.find((cu) => cu.companyId === acc.companyId);
      if (already) continue;
      const matrix = getDefaultModuleMatrixForRole(acc.role);
      const perms = deriveLegacyPermissionsFromMatrix(matrix);
      const m = await prisma.companyUser.create({
        data: {
          companyId: acc.companyId,
          userId: existingUser.id,
          role: acc.role,
          permissions: perms as object,
          moduleMatrixJson: matrix as object,
          branchAccessMode: acc.branchAccessMode ?? 'ALL',
          allowedBranchIdsJson: (acc.allowedBranchIds ?? []) as object,
          maxDiscountPct: acc.maxDiscountPct ?? 100,
          isDefault: Boolean(acc.isDefault),
        },
      });
      createdMemberships.push(m);
    }

    await recordSecurityAudit({
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      actorRole: ctx.isPlatformAdmin ? 'SUPER_ADMIN' : ctx.role,
      targetUserId: existingUser.id,
      targetUsername: existingUser.username ?? existingUser.email,
      companyId: accesses[0]?.companyId ?? ctx.company.id,
      action: 'ATTACH_MULTI_COMPANY_ACCESS',
      ipAddress: ctx.ipAddress,
      deviceUid: ctx.deviceUid,
      details: { companiesAdded: createdMemberships.map((m) => m.companyId) },
    });

    return {
      user: {
        id: existingUser.id,
        username: existingUser.username,
        email: existingUser.email,
        name: existingUser.name,
        phone: existingUser.phone,
        isActive: existingUser.isActive,
        mustChangePassword: existingUser.mustChangePassword,
      },
      attachedExistingIdentity: true,
      temporaryPasswordOnce: null,
    };
  }

  const shouldUseTemp = Boolean(input.generateTempPassword) || !input.password;
  const plainPassword = shouldUseTemp
    ? generateTemporaryPassword()
    : String(input.password);

  const strength = validateStrongPassword(plainPassword);
  if (!strength.valid) {
    throw new AuthError(`Weak password: ${strength.errors.join(', ')}`, 400);
  }

  const passwordHash = await hashPassword(plainPassword);
  const mustChange = input.mustChangePassword ?? shouldUseTemp;

  const createdUser = await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: {
        username,
        email: normalizedEmail,
        phone: input.phone?.trim() || null,
        name: input.name.trim(),
        passwordHash,
        salesCode: input.salesCode || null,
        isActive: true,
        loginEnabled: true,
        mustChangePassword: mustChange,
        passwordChangedAt: new Date(),
        emailVerifiedAt: new Date(),
      },
    });

    await recordPasswordHistoryEntry(tx, {
      userId: u.id,
      passwordHash,
      changedByUserId: ctx.user.id,
      changeReason: shouldUseTemp ? 'CREATED_WITH_TEMP_PASSWORD' : 'CREATED_BY_ADMIN',
    });

    for (const acc of accesses) {
      const matrix = getDefaultModuleMatrixForRole(acc.role);
      const perms = getDefaultPermissionsForRole(acc.role);
      await tx.companyUser.create({
        data: {
          companyId: acc.companyId,
          userId: u.id,
          role: acc.role,
          permissions: perms as object,
          moduleMatrixJson: matrix as object,
          branchAccessMode: acc.branchAccessMode ?? 'ALL',
          allowedBranchIdsJson: (acc.allowedBranchIds ?? []) as object,
          maxDiscountPct: acc.maxDiscountPct ?? 100,
          isDefault: Boolean(acc.isDefault),
        },
      });
    }

    await recordSecurityAudit(
      {
        actorUserId: ctx.user.id,
        actorName: ctx.user.name,
        actorRole: ctx.isPlatformAdmin ? 'SUPER_ADMIN' : ctx.role,
        targetUserId: u.id,
        targetUsername: u.username ?? u.email,
        companyId: accesses[0]?.companyId ?? ctx.company.id,
        action: 'ADMIN_CREATE_USER',
        ipAddress: ctx.ipAddress,
        deviceUid: ctx.deviceUid,
        details: {
          role: accesses[0]?.role ?? UserRole.SALESPERSON,
          companiesAssigned: accesses.map((a) => a.companyId),
          mustChangePassword: mustChange,
        },
      },
      tx
    );

    return u;
  });

  return {
    user: {
      id: createdUser.id,
      username: createdUser.username,
      email: createdUser.email,
      name: createdUser.name,
      phone: createdUser.phone,
      isActive: createdUser.isActive,
      mustChangePassword: createdUser.mustChangePassword,
    },
    attachedExistingIdentity: false,
    temporaryPasswordOnce: shouldUseTemp ? plainPassword : null,
  };
}

/**
 * Edits user profile, login access, lockout/suspension state, and company role assignments.
 */
export async function updateCentralManagedUser(
  ctx: AuthContext,
  targetUserId: string,
  patch: {
    name?: string;
    username?: string;
    email?: string;
    phone?: string | null;
    salesCode?: string | null;
    loginEnabled?: boolean;
    allowConcurrentSessions?: boolean;
    unlockAccount?: boolean;
    suspendDays?: number;
    suspensionReason?: string | null;
    companyId?: string;
    role?: UserRole;
    revokeCompanyId?: string;
    branchAccessMode?: 'ALL' | 'RESTRICTED';
    allowedBranchIds?: string[];
    maxDiscountPct?: number;
  }
) {
  const target = await assertManageableUserScope(ctx, targetUserId, {
    requireGlobalUserIsolationForCompanyAdmin:
      typeof patch.loginEnabled === 'boolean' ||
      typeof patch.suspendDays === 'number' ||
      Boolean(patch.unlockAccount),
    actionName: 'ADMIN_UPDATE_USER',
  });

  const userUpdate: Prisma.UserUpdateInput = {};
  if (patch.name) userUpdate.name = patch.name.trim();
  if (patch.phone !== undefined) userUpdate.phone = patch.phone?.trim() || null;
  if (patch.salesCode !== undefined) userUpdate.salesCode = patch.salesCode || null;
  if (typeof patch.allowConcurrentSessions === 'boolean') {
    userUpdate.allowConcurrentSessions = patch.allowConcurrentSessions;
  }
  if (typeof patch.loginEnabled === 'boolean') {
    userUpdate.loginEnabled = patch.loginEnabled;
  }
  if (patch.unlockAccount) {
    userUpdate.failedLoginAttempts = 0;
    userUpdate.lockedUntil = null;
    userUpdate.suspendedUntil = null;
    userUpdate.suspensionReason = null;
  }
  if (typeof patch.suspendDays === 'number') {
    if (patch.suspendDays <= 0) {
      userUpdate.suspendedUntil = null;
      userUpdate.suspensionReason = null;
    } else {
      userUpdate.suspendedUntil = new Date(Date.now() + patch.suspendDays * 24 * 60 * 60 * 1000);
      userUpdate.suspensionReason = patch.suspensionReason?.trim() || 'Suspended by administrator';
    }
  }
  if (patch.username) {
    const cleanUser = patch.username.toLowerCase().trim();
    const dup = await prisma.user.findFirst({
      where: { username: cleanUser, NOT: { id: target.id } },
    });
    if (dup) throw new AuthError('Username already in use.', 409);
    userUpdate.username = cleanUser;
  }
  if (patch.email) {
    const cleanEmail = patch.email.toLowerCase().trim();
    const dup = await prisma.user.findFirst({
      where: { email: cleanEmail, NOT: { id: target.id } },
    });
    if (dup) throw new AuthError('Email already in use.', 409);
    userUpdate.email = cleanEmail;
  }

  const targetCompanyId = patch.companyId || ctx.company.id;
  if (!ctx.isPlatformAdmin && targetCompanyId !== ctx.company.id) {
    throw new AuthError('Company Administrators cannot modify roles in another company.', 403);
  }
  if (patch.revokeCompanyId && !ctx.isPlatformAdmin && patch.revokeCompanyId !== ctx.company.id) {
    throw new AuthError('Company Administrators cannot revoke access from another company.', 403);
  }

  await prisma.$transaction(async (tx) => {
    if (Object.keys(userUpdate).length > 0) {
      await tx.user.update({ where: { id: target.id }, data: userUpdate });
    }

    if (patch.loginEnabled === false || (typeof patch.suspendDays === 'number' && patch.suspendDays > 0)) {
      await tx.userSession.updateMany({
        where: {
          userId: target.id,
          revokedAt: null,
          ...(ctx.isPlatformAdmin ? {} : { companyId: ctx.company.id }),
        },
        data: {
          revokedAt: new Date(),
          revokedReason: patch.suspensionReason || 'Account login disabled or suspended by administrator',
        },
      });
    }

    if (patch.revokeCompanyId) {
      await tx.companyUser.deleteMany({
        where: { companyId: patch.revokeCompanyId, userId: target.id },
      });
      await tx.userSession.updateMany({
        where: { companyId: patch.revokeCompanyId, userId: target.id, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'Company access revoked by administrator' },
      });
    } else if (patch.role || patch.branchAccessMode || patch.maxDiscountPct !== undefined || patch.allowedBranchIds) {
      const existingCu = await tx.companyUser.findUnique({
        where: { companyId_userId: { companyId: targetCompanyId, userId: target.id } },
      });
      if (existingCu) {
        const nextRole = patch.role ?? existingCu.role;
        const matrix = patch.role
          ? getDefaultModuleMatrixForRole(nextRole)
          : normalizeModuleMatrix(existingCu.moduleMatrixJson, nextRole);
        const perms = patch.role
          ? getDefaultPermissionsForRole(nextRole)
          : normalizePermissions(existingCu.permissions, nextRole);
        await tx.companyUser.update({
          where: { id: existingCu.id },
          data: {
            role: nextRole,
            permissions: perms as object,
            moduleMatrixJson: matrix as object,
            branchAccessMode: patch.branchAccessMode ?? existingCu.branchAccessMode,
            ...(patch.allowedBranchIds ? { allowedBranchIdsJson: patch.allowedBranchIds as object } : {}),
            ...(patch.maxDiscountPct !== undefined ? { maxDiscountPct: patch.maxDiscountPct } : {}),
          },
        });
      } else if (patch.role && ctx.isPlatformAdmin) {
        const matrix = getDefaultModuleMatrixForRole(patch.role);
        const perms = getDefaultPermissionsForRole(patch.role);
        await tx.companyUser.create({
          data: {
            companyId: targetCompanyId,
            userId: target.id,
            role: patch.role,
            permissions: perms as object,
            moduleMatrixJson: matrix as object,
            branchAccessMode: patch.branchAccessMode ?? 'ALL',
            allowedBranchIdsJson: (patch.allowedBranchIds ?? []) as object,
            maxDiscountPct: patch.maxDiscountPct ?? 100,
          },
        });
      }
    }

    await recordSecurityAudit(
      {
        actorUserId: ctx.user.id,
        actorName: ctx.user.name,
        actorRole: ctx.isPlatformAdmin ? 'SUPER_ADMIN' : ctx.role,
        targetUserId: target.id,
        targetUsername: target.username ?? target.email,
        companyId: targetCompanyId,
        action: patch.revokeCompanyId
          ? 'ADMIN_REVOKE_COMPANY_ACCESS'
          : typeof patch.suspendDays === 'number' && patch.suspendDays > 0
            ? 'ADMIN_SUSPEND_USER'
            : patch.unlockAccount
              ? 'ADMIN_UNLOCK_USER'
              : 'ADMIN_UPDATE_USER',
        ipAddress: ctx.ipAddress,
        deviceUid: ctx.deviceUid,
        details: {
          role: patch.role ?? null,
          loginEnabled: patch.loginEnabled ?? null,
          suspendDays: patch.suspendDays ?? null,
          unlocked: Boolean(patch.unlockAccount),
          revokedCompanyId: patch.revokeCompanyId ?? null,
        },
      },
      tx
    );
  });

  return { ok: true };
}

/**
 * Initiates an administrator-controlled password reset:
 * - TEMP_PASSWORD: hashes with Argon2id, enforces PasswordHistory, sets mustChangePassword = true,
 *   revokes ALL existing sessions immediately, and returns temporaryPasswordOnce ONCE.
 * - RESET_LINK: creates single-use PasswordResetToken (hashed at rest, configurable expiry),
 *   emails link to user, and optionally revokes sessions.
 */
export async function adminResetUserPassword(
  ctx: AuthContext,
  targetUserId: string,
  options?: {
    mode?: 'TEMP_PASSWORD' | 'RESET_LINK';
    customTemporaryPassword?: string | null;
    forceChangeOnLogin?: boolean;
    revokeSessions?: boolean;
    expiryMinutes?: number;
    originUrl?: string;
    sendEmail?: boolean;
  }
) {
  const target = await assertManageableUserScope(ctx, targetUserId, {
    requireGlobalUserIsolationForCompanyAdmin: true,
    actionName: 'ADMIN_RESET_PASSWORD',
  });

  const mode = options?.mode ?? 'TEMP_PASSWORD';
  const revokeSessions = options?.revokeSessions ?? true;
  const primaryCompanyId =
    target.companyUsers.find((cu) => cu.companyId === ctx.company.id)?.companyId ??
    target.companyUsers[0]?.companyId ??
    ctx.company.id;
  const primaryCompanyName =
    target.companyUsers.find((cu) => cu.companyId === primaryCompanyId)?.company.tradingName ||
    target.companyUsers.find((cu) => cu.companyId === primaryCompanyId)?.company.name ||
    ctx.company.name;

  if (mode === 'RESET_LINK') {
    const rawToken = generateSecureToken(24);
    const tokenHash = sha256Hex(rawToken);
    const expiryMinutes = Math.max(5, Math.min(1440, options?.expiryMinutes ?? 30));
    const expiresAt = new Date(Date.now() + expiryMinutes * 60_000);

    await prisma.$transaction(async (tx) => {
      // Invalidate any prior unused reset tokens for this user
      await tx.passwordResetToken.updateMany({
        where: { userId: target.id, usedAt: null },
        data: { usedAt: new Date() },
      });

      await tx.passwordResetToken.create({
        data: {
          userId: target.id,
          tokenHash,
          expiresAt,
          requestedById: ctx.user.id,
          issuedByAdminId: ctx.user.id,
          deliveryMethod: 'ADMIN_LINK',
        },
      });

      if (revokeSessions) {
        await tx.userSession.updateMany({
          where: { userId: target.id, revokedAt: null },
          data: { revokedAt: new Date(), revokedReason: 'Administrator issued password reset link' },
        });
      }

      if (options?.forceChangeOnLogin) {
        await tx.user.update({
          where: { id: target.id },
          data: { mustChangePassword: true },
        });
      }

      await recordSecurityAudit(
        {
          actorUserId: ctx.user.id,
          actorName: ctx.user.name,
          actorRole: ctx.isPlatformAdmin ? 'SUPER_ADMIN' : ctx.role,
          targetUserId: target.id,
          targetUsername: target.username ?? target.email,
          companyId: primaryCompanyId,
          companyName: primaryCompanyName,
          action: 'ADMIN_ISSUE_RESET_LINK',
          ipAddress: ctx.ipAddress,
          deviceUid: ctx.deviceUid,
          details: { expiryMinutes, sessionsRevoked: revokeSessions },
        },
        tx
      );
    });

    const baseOrigin = (options?.originUrl || 'https://www.263smartbooks.co.zw').replace(/\/$/, '');
    const resetUrl = `${baseOrigin}/login?resetToken=${encodeURIComponent(rawToken)}`;

    let emailed = false;
    if ((options?.sendEmail ?? true) && target.email) {
      const mailRes = await sendAppEmail({
        to: target.email,
        subject: '263 Smart Books — Administrator Password Reset',
        text: [
          `Hello ${target.name},`,
          '',
          `An administrator (${ctx.user.name}) has initiated a password reset for your 263 Smart Books account.`,
          `Click the secure reset link (valid for ${expiryMinutes} minutes):`,
          resetUrl,
          '',
          `Or enter Reset Token: ${rawToken}`,
        ].join('\n'),
        companyId: primaryCompanyId,
        userId: ctx.user.id,
        userName: ctx.user.name,
        action: 'ADMIN_PASSWORD_RESET_EMAIL',
      });
      emailed = mailRes.dispatched;
    }

    return {
      ok: true,
      mode: 'RESET_LINK' as const,
      expiresAt: expiresAt.toISOString(),
      emailed,
      sessionsRevoked: revokeSessions,
      resetTokenOnce: rawToken,
      resetUrlOnce: resetUrl,
    };
  }

  // TEMP_PASSWORD mode
  const tempPassword = options?.customTemporaryPassword?.trim() || generateTemporaryPassword();
  const check = validateStrongPassword(tempPassword);
  if (!check.valid) {
    throw new AuthError(`Temporary password is too weak: ${check.errors.join(', ')}`, 400);
  }

  await ensurePasswordNotReused({
    userId: target.id,
    candidatePassword: tempPassword,
    currentPasswordHash: target.passwordHash,
  });

  const passwordHash = await hashPassword(tempPassword);
  const forceChange = options?.forceChangeOnLogin ?? true;
  const now = new Date();

  const revokedResult = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: target.id },
      data: {
        passwordHash,
        credentialVaultEncrypted: null,
        passwordChangedAt: now,
        mustChangePassword: forceChange,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    await recordPasswordHistoryEntry(tx, {
      userId: target.id,
      passwordHash,
      changedByUserId: ctx.user.id,
      changeReason: ctx.isPlatformAdmin ? 'SUPER_ADMIN_TEMP_RESET' : 'COMPANY_ADMIN_TEMP_RESET',
    });

    // Clear outstanding reset tokens
    await tx.passwordResetToken.updateMany({
      where: { userId: target.id, usedAt: null },
      data: { usedAt: now },
    });

    const revoked = revokeSessions
      ? await tx.userSession.updateMany({
          where: { userId: target.id, revokedAt: null },
          data: {
            revokedAt: now,
            revokedReason: `Password reset by ${ctx.isPlatformAdmin ? 'Super Administrator' : 'Company Administrator'}`,
          },
        })
      : { count: 0 };

    await recordSecurityAudit(
      {
        actorUserId: ctx.user.id,
        actorName: ctx.user.name,
        actorRole: ctx.isPlatformAdmin ? 'SUPER_ADMIN' : ctx.role,
        targetUserId: target.id,
        targetUsername: target.username ?? target.email,
        companyId: primaryCompanyId,
        companyName: primaryCompanyName,
        action: ctx.isPlatformAdmin ? 'SUPER_ADMIN_RESET_PASSWORD' : 'COMPANY_ADMIN_RESET_PASSWORD',
        ipAddress: ctx.ipAddress,
        deviceUid: ctx.deviceUid,
        details: {
          mode: 'TEMP_PASSWORD',
          mustChangePassword: forceChange,
          sessionsRevoked: revoked.count,
        },
      },
      tx
    );

    return revoked.count;
  });

  if (options?.sendEmail && target.email) {
    await sendAppEmail({
      to: target.email,
      subject: '263 Smart Books — Temporary Password Issued',
      text: [
        `Hello ${target.name},`,
        '',
        `An administrator (${ctx.user.name}) reset your 263 Smart Books password.`,
        'Please sign in with the temporary password provided by your administrator. You will be required to set a new personal password immediately upon signing in.',
      ].join('\n'),
      companyId: primaryCompanyId,
      userId: ctx.user.id,
      userName: ctx.user.name,
      action: 'ADMIN_PASSWORD_RESET_NOTICE',
    });
  }

  return {
    ok: true,
    mode: 'TEMP_PASSWORD' as const,
    temporaryPasswordOnce: tempPassword,
    mustChangePassword: forceChange,
    sessionsRevoked: revokedResult,
    notice: 'Temporary password displayed once only and is not retrievable later.',
  };
}

export async function forceUserPasswordChange(
  ctx: AuthContext,
  targetUserId: string,
  options?: { revokeSessions?: boolean }
) {
  const target = await assertManageableUserScope(ctx, targetUserId, {
    requireGlobalUserIsolationForCompanyAdmin: true,
    actionName: 'ADMIN_FORCE_PASSWORD_CHANGE',
  });
  const revokeSessions = options?.revokeSessions ?? true;
  const primaryCompanyId =
    target.companyUsers.find((cu) => cu.companyId === ctx.company.id)?.companyId ??
    target.companyUsers[0]?.companyId ??
    ctx.company.id;

  const revokedCount = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: target.id },
      data: { mustChangePassword: true },
    });

    const revoked = revokeSessions
      ? await tx.userSession.updateMany({
          where: { userId: target.id, revokedAt: null },
          data: {
            revokedAt: new Date(),
            revokedReason: 'Forced password change required by administrator',
          },
        })
      : { count: 0 };

    await recordSecurityAudit(
      {
        actorUserId: ctx.user.id,
        actorName: ctx.user.name,
        actorRole: ctx.isPlatformAdmin ? 'SUPER_ADMIN' : ctx.role,
        targetUserId: target.id,
        targetUsername: target.username ?? target.email,
        companyId: primaryCompanyId,
        action: 'ADMIN_FORCE_PASSWORD_CHANGE',
        ipAddress: ctx.ipAddress,
        deviceUid: ctx.deviceUid,
        details: { sessionsRevoked: revoked.count },
      },
      tx
    );

    return revoked.count;
  });

  return { ok: true, mustChangePassword: true, sessionsRevoked: revokedCount };
}

export async function activateOrDeactivateUser(
  ctx: AuthContext,
  targetUserId: string,
  activate: boolean,
  options?: { suspendDays?: number; reason?: string | null }
) {
  const actionName = activate ? 'ADMIN_ACTIVATE_USER' : 'ADMIN_DEACTIVATE_USER';
  const target = await assertManageableUserScope(ctx, targetUserId, {
    requireGlobalUserIsolationForCompanyAdmin: true,
    actionName,
  });

  if (!activate && target.id === ctx.user.id) {
    throw new AuthError('You cannot deactivate your own currently active administrator account.', 400);
  }

  const primaryCompanyId =
    target.companyUsers.find((cu) => cu.companyId === ctx.company.id)?.companyId ??
    target.companyUsers[0]?.companyId ??
    ctx.company.id;

  const revokedCount = await prisma.$transaction(async (tx) => {
    if (activate) {
      await tx.user.update({
        where: { id: target.id },
        data: {
          isActive: true,
          loginEnabled: true,
          failedLoginAttempts: 0,
          lockedUntil: null,
          suspendedUntil: null,
          suspensionReason: null,
        },
      });
    } else {
      const suspendUntil =
        options?.suspendDays && options.suspendDays > 0
          ? new Date(Date.now() + options.suspendDays * 24 * 60 * 60 * 1000)
          : null;
      await tx.user.update({
        where: { id: target.id },
        data: {
          isActive: suspendUntil ? true : false,
          loginEnabled: suspendUntil ? true : false,
          suspendedUntil: suspendUntil,
          suspensionReason: options?.reason?.trim() || 'Deactivated by administrator',
        },
      });
    }

    const revoked = !activate
      ? await tx.userSession.updateMany({
          where: { userId: target.id, revokedAt: null },
          data: {
            revokedAt: new Date(),
            revokedReason: options?.reason?.trim() || 'Account deactivated/suspended by administrator',
          },
        })
      : { count: 0 };

    await recordSecurityAudit(
      {
        actorUserId: ctx.user.id,
        actorName: ctx.user.name,
        actorRole: ctx.isPlatformAdmin ? 'SUPER_ADMIN' : ctx.role,
        targetUserId: target.id,
        targetUsername: target.username ?? target.email,
        companyId: primaryCompanyId,
        action: actionName,
        ipAddress: ctx.ipAddress,
        deviceUid: ctx.deviceUid,
        details: {
          activate,
          suspendDays: options?.suspendDays ?? null,
          reason: options?.reason ?? null,
          sessionsRevoked: revoked.count,
        },
      },
      tx
    );

    return revoked.count;
  });

  return {
    ok: true,
    isActive: activate || Boolean(options?.suspendDays && options.suspendDays > 0),
    sessionsRevoked: revokedCount,
  };
}

export async function revokeAllUserSessions(
  ctx: AuthContext,
  targetUserId: string,
  reason?: string | null
) {
  const target = await assertManageableUserScope(ctx, targetUserId, {
    requireGlobalUserIsolationForCompanyAdmin: false,
    actionName: 'ADMIN_REVOKE_SESSIONS',
  });

  const primaryCompanyId =
    target.companyUsers.find((cu) => cu.companyId === ctx.company.id)?.companyId ??
    target.companyUsers[0]?.companyId ??
    ctx.company.id;

  const now = new Date();
  const revokedCount = await prisma.$transaction(async (tx) => {
    const res = await tx.userSession.updateMany({
      where: {
        userId: target.id,
        revokedAt: null,
        ...(ctx.isPlatformAdmin ? {} : { companyId: ctx.company.id }),
      },
      data: {
        revokedAt: now,
        revokedReason: reason?.trim() || `Sessions terminated by ${ctx.user.name}`,
      },
    });

    await recordSecurityAudit(
      {
        actorUserId: ctx.user.id,
        actorName: ctx.user.name,
        actorRole: ctx.isPlatformAdmin ? 'SUPER_ADMIN' : ctx.role,
        targetUserId: target.id,
        targetUsername: target.username ?? target.email,
        companyId: primaryCompanyId,
        action: 'ADMIN_REVOKE_SESSIONS',
        ipAddress: ctx.ipAddress,
        deviceUid: ctx.deviceUid,
        details: {
          sessionsRevoked: res.count,
          reason: reason?.trim() || null,
          scope: ctx.isPlatformAdmin ? 'PLATFORM' : 'COMPANY',
        },
      },
      tx
    );

    return res.count;
  });

  return { ok: true, sessionsRevoked: revokedCount };
}

export async function getUserSecurityHistory(ctx: AuthContext, targetUserId: string) {
  const target = await assertManageableUserScope(ctx, targetUserId, {
    requireGlobalUserIsolationForCompanyAdmin: false,
    actionName: 'ADMIN_VIEW_SECURITY_HISTORY',
  });

  const companyFilter = ctx.isPlatformAdmin ? undefined : ctx.company.id;

  const [auditLogs, loginAttempts, resetTokens, passwordChanges, sessions] = await Promise.all([
    prisma.securityAuditLog.findMany({
      where: {
        OR: [{ targetUserId: target.id }, { actorUserId: target.id }],
        ...(companyFilter ? { companyId: companyFilter } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 60,
    }),
    prisma.loginAttempt.findMany({
      where: {
        userId: target.id,
        ...(companyFilter ? { companyId: companyFilter } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 40,
    }),
    prisma.passwordResetToken.findMany({
      where: { userId: target.id },
      select: {
        id: true,
        expiresAt: true,
        usedAt: true,
        requestedById: true,
        issuedByAdminId: true,
        deliveryMethod: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
    }),
    prisma.passwordHistory.findMany({
      where: { userId: target.id },
      select: {
        id: true,
        algorithm: true,
        changedByUserId: true,
        changeReason: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
    prisma.userSession.findMany({
      where: {
        userId: target.id,
        ...(companyFilter ? { companyId: companyFilter } : {}),
      },
      select: {
        id: true,
        companyId: true,
        deviceUid: true,
        ipAddress: true,
        userAgent: true,
        lastActivityAt: true,
        expiresAt: true,
        revokedAt: true,
        revokedReason: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
    }),
  ]);

  return {
    user: {
      id: target.id,
      username: target.username,
      email: target.email,
      phone: target.phone,
      name: target.name,
      isActive: target.isActive,
      loginEnabled: target.loginEnabled,
      mustChangePassword: target.mustChangePassword,
      failedLoginAttempts: target.failedLoginAttempts,
      lockedUntil: target.lockedUntil?.toISOString() ?? null,
      suspendedUntil: target.suspendedUntil?.toISOString() ?? null,
      suspensionReason: target.suspensionReason,
      passwordChangedAt: target.passwordChangedAt?.toISOString() ?? null,
      lastLoginAt: target.lastLoginAt?.toISOString() ?? null,
    },
    auditLogs,
    loginAttempts,
    resetHistory: resetTokens,
    passwordChangeHistory: passwordChanges,
    sessions,
  };
}

export async function searchSecurityAuditLogs(
  ctx: AuthContext,
  filters?: {
    q?: string | null;
    companyId?: string | null;
    action?: string | null;
    result?: string | null;
    limit?: number;
  }
) {
  if (!isCompanyAdminContext(ctx)) {
    throw new AuthError('Administrator permissions required.', 403);
  }
  const requestedComp = filters?.companyId?.trim() || null;
  if (!ctx.isPlatformAdmin && requestedComp && requestedComp !== ctx.company.id) {
    throw new AuthError('Access denied: cannot view audit logs of other companies.', 403);
  }

  const scopedComp = ctx.isPlatformAdmin ? requestedComp : ctx.company.id;
  const q = filters?.q?.trim() || '';

  return prisma.securityAuditLog.findMany({
    where: {
      ...(scopedComp ? { companyId: scopedComp } : {}),
      ...(filters?.action ? { action: { contains: filters.action.trim(), mode: 'insensitive' } } : {}),
      ...(filters?.result ? { result: filters.result.trim().toUpperCase() } : {}),
      ...(q
        ? {
            OR: [
              { actorName: { contains: q, mode: 'insensitive' } },
              { targetUsername: { contains: q, mode: 'insensitive' } },
              { companyName: { contains: q, mode: 'insensitive' } },
              { action: { contains: q, mode: 'insensitive' } },
              { ipAddress: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: Math.min(300, Math.max(10, filters?.limit ?? 100)),
  });
}

export const AdminSecurityService = {
  generateTemporaryPassword,
  ensurePasswordNotReused,
  recordPasswordHistoryEntry,
  recordLoginAttempt,
  recordSecurityAudit,
  isCompanyAdminContext,
  listCentralAdminUsers,
  createCentralManagedUser,
  updateCentralManagedUser,
  adminResetUserPassword,
  forceUserPasswordChange,
  activateOrDeactivateUser,
  revokeAllUserSessions,
  getUserSecurityHistory,
  searchSecurityAuditLogs,
};
