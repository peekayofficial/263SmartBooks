import { SignJWT, jwtVerify } from 'jose';
import bcrypt from 'bcryptjs';
import { cookies, headers } from 'next/headers';
import { prisma } from './prisma';
import { normalizePermissions, type PermissionSet } from './permissions';
import type { UserRole } from '@prisma/client';

const COOKIE_NAME = 'sb263_session';

function getJwtSecret(): Uint8Array {
  const secret = process.env.AUTH_SECRET || '263smartbooks-dev-secret-change-in-production-min-32-chars';
  return new TextEncoder().encode(secret);
}

export interface SessionPayload {
  userId: string;
  companyId: string;
  email: string;
  name: string;
}

export interface AuthContext {
  user: {
    id: string;
    username: string | null;
    email: string;
    name: string;
    salesCode: string | null;
  };
  company: {
    id: string;
    name: string;
    slug: string;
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
    invoiceTemplateJson: unknown;
  };
  role: UserRole;
  permissions: PermissionSet;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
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
    };
  } catch {
    return null;
  }
}

export async function setSessionCookie(payload: SessionPayload): Promise<void> {
  const token = await signSessionToken(payload);
  const store = await cookies();
  const hdrs = await headers();
  const proto = hdrs.get('x-forwarded-proto') ?? '';
  const isHttps = proto.includes('https') || process.env.COOKIE_SECURE === 'true';
  store.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(COOKIE_NAME);
}

export async function getAuthContext(): Promise<AuthContext | null> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return null;

  const session = await verifySessionToken(token);
  if (!session) return null;

  const membership = await prisma.companyUser.findUnique({
    where: {
      companyId_userId: {
        companyId: session.companyId,
        userId: session.userId,
      },
    },
    include: {
      user: true,
      company: true,
    },
  });

  if (!membership || !membership.user.isActive) return null;

  return {
    user: {
      id: membership.user.id,
      username: membership.user.username,
      email: membership.user.email,
      name: membership.user.name,
      salesCode: membership.user.salesCode,
    },
    company: {
      id: membership.company.id,
      name: membership.company.name,
      slug: membership.company.slug,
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
      invoiceTemplateJson: membership.company.invoiceTemplateJson,
    },
    role: membership.role,
    permissions: normalizePermissions(membership.permissions, membership.role),
  };
}

export async function requireAuth(requiredPermission?: keyof PermissionSet): Promise<AuthContext> {
  const ctx = await getAuthContext();
  if (!ctx) {
    throw new AuthError('Authentication required', 401);
  }
  if (requiredPermission && !ctx.permissions[requiredPermission]) {
    throw new AuthError(`Permission denied: ${requiredPermission}`, 403);
  }
  return ctx;
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}
