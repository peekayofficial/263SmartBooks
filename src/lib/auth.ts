import crypto from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import bcrypt from 'bcryptjs';
import { cookies, headers } from 'next/headers';
import { prisma } from './prisma';
import {
  normalizeModuleMatrix,
  normalizePermissions,
  type ModuleKey,
  type ModulePermissionMatrix,
  type OperationKey,
  type PermissionSet,
} from './permissions';
import { normalizeSecuritySettings, logSecurityEvent } from './security';
import { recordAudit } from './audit';
import { generateSecureToken } from './crypto';
import type { UserRole } from '@prisma/client';

const COOKIE_NAME = 'sb263_session';

function getJwtSecret(): Uint8Array {
  const secret =
    process.env.AUTH_SECRET || '263smartbooks-dev-secret-change-in-production-min-32-chars';
  return new TextEncoder().encode(secret);
}

export interface SessionPayload {
  userId: string;
  companyId: string;
  email: string;
  name: string;
  username?: string | null;
  tokenId?: string;
  iat?: number;
}

export interface AuthContext {
  sessionId: string | null;
  ipAddress: string | null;
  user: {
    id: string;
    username: string | null;
    email: string;
    name: string;
    salesCode: string | null;
    mustChangePassword: boolean;
    emailVerifiedAt: string | null;
  };
  company: {
    id: string;
    name: string;
    slug: string;
    companyGroupKey: string | null;
    databaseName: string | null;
    fiscalYear: number;
    isCurrentFiscalYear: boolean;
    tradingName: string | null;
    baseCurrencyCode: string;
    allowNegativeStock: boolean;
    vatEnabled: boolean;
    defaultTaxRate: number;
    taxNumber: string | null;
    vatNumber: string | null;
    address1: string | null;
    city: string | null;
    country: string;
    phone: string | null;
    email: string | null;
    website: string | null;
    logoUrl: string | null;
    zimraIntegrationMode: string;
    fiscalYearStartMonth: number;
    planCode: string;
    planBillingCycle: string;
    planTrialEndsAt: string | null;
    planActivatedByLicense: boolean;
    planLicenseExpiresAt: string | null;
    defaultReorderLevel: number;
    shopJoinCode: string | null;
    invoiceTemplateJson: unknown;
    securitySettingsJson: unknown;
    backupScheduleJson: unknown;
    moneyPlanJson: unknown;
    taxClearanceJson: unknown;
    zimraConfigJson: unknown;
  };
  deviceUid?: string | null;
  role: UserRole;
  customRoleId: string | null;
  permissions: PermissionSet;
  moduleMatrix: ModulePermissionMatrix;
  branchAccessMode: string;
  allowedBranchIds: string[];
  maxDiscountPct: number;
  isPlatformAdmin: boolean;
}

export function checkIsPlatformAdmin(params: {
  username?: string | null;
  email?: string | null;
  platformAdminActive?: boolean | null;
}): boolean {
  if (params.platformAdminActive) return true;
  const u = (params.username || '').toLowerCase().trim();
  const e = (params.email || '').toLowerCase().trim();
  return (
    u === 'admin' ||
    e === '263smartbooks@gmail.com' ||
    e === 'admin@263smartbooks.co.zw'
  );
}

const ARGON2_PARAMS = { memory: 16384, passes: 2, parallelism: 1, tagLength: 32 };

/**
 * Hashes a password with Argon2id (native Node 24 OpenSSL) so no plaintext passwords
 * or weak hashes are stored. Falls back to scrypt only if runtime lacks argon2Sync.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const argonFn = (crypto as unknown as {
    argon2Sync?: (
      alg: 'argon2id' | 'argon2i' | 'argon2d',
      opts: { message: string; nonce: Buffer; parallelism: number; tagLength: number; memory: number; passes: number }
    ) => Buffer;
  }).argon2Sync;

  if (typeof argonFn === 'function') {
    const dk = argonFn('argon2id', {
      message: password,
      nonce: salt,
      ...ARGON2_PARAMS,
    });
    return `$argon2id$v=19$m=${ARGON2_PARAMS.memory},t=${ARGON2_PARAMS.passes},p=${ARGON2_PARAMS.parallelism}$${salt.toString('base64')}$${dk.toString('base64')}`;
  }

  const scryptKey = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `$scrypt$n=16384,r=8,p=1$${salt.toString('base64')}$${scryptKey.toString('base64')}`;
}

/**
 * Verifies a plaintext password against Argon2id, scrypt, or legacy bcrypt hashes safely.
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (!hash || typeof hash !== 'string') return false;

  if (hash.startsWith('$argon2id$')) {
    const parts = hash.split('$');
    // ["", "argon2id", "v=19", "m=...,t=...,p=...", "<saltB64>", "<digestB64>"]
    if (parts.length !== 6) return false;
    const paramEntries = Object.fromEntries(
      parts[3].split(',').map((kv) => {
        const [k, v] = kv.split('=');
        return [k, Number(v)];
      })
    );
    const salt = Buffer.from(parts[4], 'base64');
    const expected = Buffer.from(parts[5], 'base64');
    const argonFn = (crypto as unknown as {
      argon2Sync?: (
        alg: 'argon2id',
        opts: { message: string; nonce: Buffer; parallelism: number; tagLength: number; memory: number; passes: number }
      ) => Buffer;
    }).argon2Sync;
    if (typeof argonFn !== 'function') return false;
    const derived = argonFn('argon2id', {
      message: password,
      nonce: salt,
      memory: paramEntries.m || ARGON2_PARAMS.memory,
      passes: paramEntries.t || ARGON2_PARAMS.passes,
      parallelism: paramEntries.p || ARGON2_PARAMS.parallelism,
      tagLength: expected.length || 32,
    });
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }

  if (hash.startsWith('$scrypt$')) {
    const parts = hash.split('$');
    if (parts.length !== 5) return false;
    const salt = Buffer.from(parts[3], 'base64');
    const expected = Buffer.from(parts[4], 'base64');
    const derived = crypto.scryptSync(password, salt, expected.length || 32, { N: 16384, r: 8, p: 1 });
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }

  return bcrypt.compare(password, hash);
}

export function detectHashAlgorithm(hash: string): string {
  if (hash.startsWith('$argon2id$')) return 'argon2id';
  if (hash.startsWith('$scrypt$')) return 'scrypt';
  return 'bcrypt';
}

export async function signSessionToken(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(getJwtSecret());
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    if (typeof payload.userId !== 'string' || typeof payload.companyId !== 'string') {
      return null;
    }
    return {
      userId: payload.userId,
      companyId: payload.companyId,
      email: String(payload.email ?? ''),
      name: String(payload.name ?? ''),
      username: typeof payload.username === 'string' ? payload.username : null,
      tokenId: typeof payload.tokenId === 'string' ? payload.tokenId : undefined,
      iat: typeof payload.iat === 'number' ? payload.iat : undefined,
    };
  } catch {
    return null;
  }
}

export async function getRequestMetadata() {
  try {
    const hdrs = await headers();
    const fwd = hdrs.get('x-forwarded-for');
    const ipAddress = fwd ? fwd.split(',')[0]?.trim() || null : hdrs.get('x-real-ip') || null;
    const userAgent = hdrs.get('user-agent') || null;
    const proto = hdrs.get('x-forwarded-proto') ?? '';
    const deviceUid = hdrs.get('x-sb263-device-uid') || null;
    return { ipAddress, userAgent, proto, deviceUid };
  } catch {
    return { ipAddress: null, userAgent: null, proto: '', deviceUid: null };
  }
}

export async function setSessionCookie(
  payload: SessionPayload,
  options?: { createSessionRecord?: boolean; enforceSingleSession?: boolean }
): Promise<string> {
  const tokenId = payload.tokenId || generateSecureToken(16);
  const { ipAddress, userAgent, proto, deviceUid } = await getRequestMetadata();

  if (options?.createSessionRecord !== false) {
    if (options?.enforceSingleSession) {
      await prisma.userSession.updateMany({
        where: { userId: payload.userId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'Replaced by new login (single-session policy)' },
      });
    }
    await prisma.userSession.create({
      data: {
        companyId: payload.companyId,
        userId: payload.userId,
        tokenId,
        deviceUid,
        ipAddress,
        userAgent: userAgent?.slice(0, 250) ?? null,
        expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7),
        lastActivityAt: new Date(),
      },
    });
  }

  const token = await signSessionToken({ ...payload, tokenId });
  const store = await cookies();
  const isHttps =
    proto.includes('https') || process.env.VERCEL === '1' || process.env.COOKIE_SECURE === 'true';
  store.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  });
  return tokenId;
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (token) {
    const parsed = await verifySessionToken(token);
    if (parsed?.tokenId) {
      await prisma.userSession.updateMany({
        where: { tokenId: parsed.tokenId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'User logout' },
      });
    }
  }
  store.delete(COOKIE_NAME);
}

export async function getAuthContext(): Promise<AuthContext | null> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return null;

  const session = await verifySessionToken(token);
  if (!session) return null;

  const now = new Date();
  let membership = await prisma.companyUser.findUnique({
    where: {
      companyId_userId: {
        companyId: session.companyId,
        userId: session.userId,
      },
    },
    include: {
      user: {
        include: {
          platformAdmin: { select: { isActive: true, role: true } },
        },
      },
      company: true,
      customRole: true,
    },
  });

  let virtualPlatformUser:
    | (Awaited<ReturnType<typeof prisma.user.findUnique>> & {
        platformAdmin?: { isActive: boolean; role: string } | null;
      })
    | null = null;
  let virtualTargetCompany: Awaited<ReturnType<typeof prisma.company.findUnique>> = null;

  if (!membership) {
    virtualPlatformUser = await prisma.user.findUnique({
      where: { id: session.userId },
      include: { platformAdmin: { select: { isActive: true, role: true } } },
    });
    if (
      virtualPlatformUser &&
      virtualPlatformUser.isActive &&
      virtualPlatformUser.loginEnabled &&
      checkIsPlatformAdmin({
        username: virtualPlatformUser.username,
        email: virtualPlatformUser.email,
        platformAdminActive: Boolean(virtualPlatformUser.platformAdmin?.isActive),
      })
    ) {
      virtualTargetCompany = await prisma.company.findUnique({
        where: { id: session.companyId },
      });
      if (virtualTargetCompany) {
        membership = {
          id: `platform-${virtualTargetCompany.id}`,
          companyId: virtualTargetCompany.id,
          userId: virtualPlatformUser.id,
          role: 'SYSTEM_ADMIN',
          customRoleId: null,
          branchAccessMode: 'ALL',
          allowedBranchIdsJson: null,
          maxDiscountPct: 100 as unknown as NonNullable<typeof membership>['maxDiscountPct'],
          permissions: {},
          moduleMatrixJson: null,
          isDefault: false,
          createdAt: now,
          updatedAt: now,
          user: virtualPlatformUser,
          company: virtualTargetCompany,
          customRole: null,
        } as NonNullable<typeof membership>;
      }
    }
  }

  if (!membership || !membership.user.isActive || !membership.user.loginEnabled) return null;

  // Reject tokens issued strictly before the user's most recent password reset/change
  if (
    membership.user.passwordChangedAt &&
    typeof session.iat === 'number' &&
    (session.iat + 1) * 1000 < membership.user.passwordChangedAt.getTime()
  ) {
    return null;
  }

  const isPlatAdmin = checkIsPlatformAdmin({
    username: membership.user.username,
    email: membership.user.email,
    platformAdminActive: Boolean(membership.user.platformAdmin?.isActive),
  });

  if (!isPlatAdmin && membership.user.emailVerifyTokenHash && !membership.user.emailVerifiedAt) {
    return null;
  }

  if (membership.company.isSuspended && !isPlatAdmin) return null;

  if (membership.user.lockedUntil && membership.user.lockedUntil > now) return null;
  if (membership.user.suspendedUntil && membership.user.suspendedUntil > now) return null;

  const sec = normalizeSecuritySettings(membership.company.securitySettingsJson);
  let activeSessionId: string | null = null;

  if (session.tokenId) {
    const dbSession = await prisma.userSession.findUnique({
      where: { tokenId: session.tokenId },
    });
    if (!dbSession || dbSession.revokedAt || dbSession.expiresAt < now) {
      return null;
    }
    const idleMs = now.getTime() - dbSession.lastActivityAt.getTime();
    if (idleMs > sec.sessionTimeoutMinutes * 60 * 1000) {
      await prisma.userSession.update({
        where: { id: dbSession.id },
        data: { revokedAt: now, revokedReason: 'Automatic inactivity timeout' },
      });
      return null;
    }
    activeSessionId = dbSession.id;
    // Slide inactivity window cleanly
    if (idleMs > 60_000) {
      await prisma.userSession.update({
        where: { id: dbSession.id },
        data: { lastActivityAt: now },
      });
    }
  }

  const baseRole = membership.customRole?.baseRole ?? membership.role;
  const rawMatrix =
    membership.moduleMatrixJson ?? membership.customRole?.moduleMatrixJson ?? null;
  const moduleMatrix = normalizeModuleMatrix(rawMatrix, baseRole);
  const permissions = normalizePermissions(
    membership.customRole?.permissions ?? membership.permissions,
    baseRole
  );

  const allowedBranchIds = Array.isArray(membership.allowedBranchIdsJson)
    ? (membership.allowedBranchIdsJson as string[])
    : [];
  const { ipAddress, deviceUid: headerDeviceUid } = await getRequestMetadata();
  const cookieDeviceUid = store.get('sb263_device_uid')?.value ?? null;
  const deviceUid = headerDeviceUid || cookieDeviceUid;

  // Enforce registered device revocation / role restrictions when device header/cookie is present
  if (deviceUid) {
    const regDev = await prisma.registeredDevice.findUnique({
      where: { companyId_deviceUid: { companyId: membership.company.id, deviceUid } },
    });
    if (regDev) {
      if (regDev.status === 'REVOKED') {
        return null;
      }
      if (regDev.assignedUserId && regDev.assignedUserId !== membership.user.id) {
        return null;
      }
      const allowedRoles = Array.isArray(regDev.allowedRolesJson)
        ? (regDev.allowedRolesJson as string[])
        : null;
      if (
        allowedRoles &&
        allowedRoles.length > 0 &&
        membership.role !== 'SYSTEM_ADMIN' &&
        !allowedRoles.includes(membership.role)
      ) {
        return null;
      }
    }
  }

  return {
    sessionId: activeSessionId,
    ipAddress,
    deviceUid,
    user: {
      id: membership.user.id,
      username: membership.user.username,
      email: membership.user.email,
      name: membership.user.name,
      salesCode: membership.user.salesCode,
      mustChangePassword: membership.user.mustChangePassword,
      emailVerifiedAt: membership.user.emailVerifiedAt?.toISOString() ?? null,
    },
    company: {
      id: membership.company.id,
      name: membership.company.name,
      slug: membership.company.slug,
      companyGroupKey: membership.company.companyGroupKey ?? membership.company.id,
      databaseName:
        membership.company.databaseName ||
        `${membership.company.name.replace(/[^a-zA-Z0-9]/g, '')}${membership.company.fiscalYear}`,
      fiscalYear: membership.company.fiscalYear,
      isCurrentFiscalYear: membership.company.isCurrentFiscalYear,
      tradingName: membership.company.tradingName,
      baseCurrencyCode: membership.company.baseCurrencyCode,
      allowNegativeStock: membership.company.allowNegativeStock,
      vatEnabled: membership.company.vatEnabled,
      defaultTaxRate: Number(membership.company.defaultTaxRate),
      taxNumber: membership.company.taxNumber,
      vatNumber: membership.company.vatNumber,
      address1: membership.company.address1,
      city: membership.company.city,
      country: membership.company.country,
      phone: membership.company.phone,
      email: membership.company.email,
      website: membership.company.website,
      logoUrl: membership.company.logoUrl,
      zimraIntegrationMode: membership.company.zimraIntegrationMode,
      fiscalYearStartMonth: membership.company.fiscalYearStartMonth,
      planCode: membership.company.planCode ?? 'PREMIUM',
      planBillingCycle: membership.company.planBillingCycle ?? 'MONTHLY',
      planTrialEndsAt: membership.company.planTrialEndsAt?.toISOString() ?? null,
      planActivatedByLicense: membership.company.planActivatedByLicense ?? false,
      planLicenseExpiresAt: membership.company.planLicenseExpiresAt?.toISOString() ?? null,
      defaultReorderLevel: membership.company.defaultReorderLevel ?? 5,
      shopJoinCode: membership.company.shopJoinCode ?? null,
      invoiceTemplateJson: membership.company.invoiceTemplateJson,
      securitySettingsJson: membership.company.securitySettingsJson,
      backupScheduleJson: membership.company.backupScheduleJson,
      moneyPlanJson: membership.company.moneyPlanJson,
      taxClearanceJson: membership.company.taxClearanceJson,
      zimraConfigJson: membership.company.zimraConfigJson,
    },
    role: membership.role,
    customRoleId: membership.customRoleId ?? null,
    permissions,
    moduleMatrix,
    branchAccessMode: membership.branchAccessMode ?? 'ALL',
    allowedBranchIds,
    maxDiscountPct: Number(membership.maxDiscountPct ?? 100),
    isPlatformAdmin: isPlatAdmin,
  };
}

export function hasModulePermission(
  ctx: AuthContext,
  mod: ModuleKey,
  op: OperationKey
): boolean {
  if (ctx.role === 'SYSTEM_ADMIN' || ctx.role === 'BUSINESS_OWNER') {
    return true;
  }
  return Boolean(ctx.moduleMatrix[mod]?.[op]);
}

export async function requireAuth(requiredPermission?: keyof PermissionSet): Promise<AuthContext> {
  const ctx = await getAuthContext();
  if (!ctx) {
    throw new AuthError('Authentication required or session expired', 401);
  }
  if (ctx.user.mustChangePassword) {
    throw new AuthError('Password change required before accessing company resources.', 403);
  }
  if (requiredPermission && !ctx.permissions[requiredPermission]) {
    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'SECURITY',
      action: 'SECURITY_PERMISSION_DENIED',
      entityType: 'Permission',
      entityId: requiredPermission,
      details: { requiredPermission, role: ctx.role },
    });
    await logSecurityEvent({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      route: requiredPermission,
      message: `Unauthorized access attempt: missing ${requiredPermission}`,
      details: { role: ctx.role },
      ipAddress: ctx.ipAddress,
    });
    throw new AuthError(`Permission denied: ${requiredPermission}`, 403);
  }
  return ctx;
}

export async function requireModuleAuth(
  mod: ModuleKey,
  op: OperationKey,
  options?: { allowReadOnlyLookup?: boolean }
): Promise<AuthContext> {
  const ctx = await getAuthContext();
  if (!ctx) {
    throw new AuthError('Authentication required or session expired', 401);
  }
  if (ctx.user.mustChangePassword) {
    throw new AuthError('Password change required before accessing company resources.', 403);
  }

  const allowed = hasModulePermission(ctx, mod, op);
  if (!allowed && !options?.allowReadOnlyLookup) {
    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: mod,
      action: 'SECURITY_MODULE_DENIED',
      entityType: mod,
      entityId: op,
      details: { module: mod, operation: op, role: ctx.role },
    });
    await logSecurityEvent({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      route: `${mod}:${op}`,
      message: `Module access denied (${mod} / ${op}) for ${ctx.user.username ?? ctx.user.email}`,
      details: { role: ctx.role },
      ipAddress: ctx.ipAddress,
    });
    throw new AuthError(`Access denied: ${mod} (${op}) is not permitted for your role.`, 403);
  }

  return ctx;
}

export async function assertBranchAccess(
  ctx: AuthContext,
  branchId?: string | null
): Promise<void> {
  if (!branchId) return;
  if (ctx.role === 'SYSTEM_ADMIN' || ctx.role === 'BUSINESS_OWNER') return;
  if (ctx.branchAccessMode !== 'RESTRICTED') return;
  if (!ctx.allowedBranchIds.includes(branchId)) {
    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'COMPANY_MANAGEMENT',
      action: 'SECURITY_BRANCH_DENIED',
      entityType: 'Branch',
      entityId: branchId,
      details: { allowedBranchIds: ctx.allowedBranchIds },
    });
    throw new AuthError('Access denied: you are not authorised for this branch.', 403);
  }
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}
