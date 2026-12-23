import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getRequestMetadata, setSessionCookie, verifyPassword } from '@/lib/auth';
import { normalizeSecuritySettings, logSecurityEvent } from '@/lib/security';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

const loginSchema = z
  .object({
    identifier: z.string().min(1).optional(),
    email: z.string().min(1).optional(),
    password: z.string().min(1),
    companyId: z.string().optional(),
    companyName: z.string().optional(),
  })
  .refine((v) => Boolean(v.identifier || v.email), {
    message: 'Username or email is required.',
  });

export async function POST(req: NextRequest) {
  try {
    const body = loginSchema.parse(await req.json());
    const lookup = (body.identifier || body.email || '').toLowerCase().trim();
    const { ipAddress } = await getRequestMetadata();

    const user = await prisma.user.findFirst({
      where: {
        OR: [{ email: lookup }, { username: lookup }],
      },
      include: {
        companyUsers: {
          include: { company: true },
          orderBy: { isDefault: 'desc' },
        },
      },
    });

    if (!user) {
      await logSecurityEvent({
        route: '/api/auth/login',
        message: `Failed login for unknown account "${lookup}"`,
        ipAddress,
      });
      return NextResponse.json({ error: 'Invalid credentials or inactive account.' }, { status: 401 });
    }

    const normalizedComp = body.companyName?.trim().toLowerCase();
    const membership = body.companyId
      ? user.companyUsers.find((cu) => cu.companyId === body.companyId)
      : normalizedComp
        ? user.companyUsers.find(
            (cu) =>
              cu.company.name.toLowerCase().includes(normalizedComp) ||
              (cu.company.tradingName ?? '').toLowerCase().includes(normalizedComp)
          ) ?? user.companyUsers[0]
        : user.companyUsers[0];

    const now = new Date();

    if (!user.isActive) {
      if (membership) {
        await recordAudit({
          companyId: membership.companyId,
          userId: user.id,
          username: user.username,
          userName: user.name,
          ipAddress,
          module: 'SECURITY',
          action: 'LOGIN_FAILED_INACTIVE',
          entityType: 'User',
          entityId: user.id,
          reference: user.username ?? user.email,
        });
      }
      return NextResponse.json({ error: 'Account is deactivated. Contact your administrator.' }, { status: 403 });
    }

    if (user.suspendedUntil && user.suspendedUntil > now) {
      return NextResponse.json(
        {
          error: `Account suspended until ${user.suspendedUntil.toLocaleString()}${user.suspensionReason ? ` (${user.suspensionReason})` : ''}.`,
        },
        { status: 403 }
      );
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      const minsLeft = Math.max(1, Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60_000));
      if (membership) {
        await recordAudit({
          companyId: membership.companyId,
          userId: user.id,
          username: user.username,
          userName: user.name,
          ipAddress,
          module: 'SECURITY',
          action: 'LOGIN_BLOCKED_LOCKED',
          entityType: 'User',
          entityId: user.id,
          reference: user.username ?? user.email,
          details: { minsLeft },
        });
      }
      return NextResponse.json(
        { error: `Account temporarily locked due to failed attempts. Try again in ${minsLeft} minute(s).` },
        { status: 423 }
      );
    }

    if (!membership) {
      return NextResponse.json({ error: 'No company access configured for this user.' }, { status: 403 });
    }

    const sec = normalizeSecuritySettings(membership.company.securitySettingsJson);
    const valid = await verifyPassword(body.password, user.passwordHash);

    if (!valid) {
      const nextAttempts = user.failedLoginAttempts + 1;
      const shouldLock = nextAttempts >= sec.maxLoginAttempts;
      const lockedUntil = shouldLock ? new Date(now.getTime() + sec.lockoutMinutes * 60_000) : null;

      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: nextAttempts,
          lockedUntil,
        },
      });

      await recordAudit({
        companyId: membership.companyId,
        userId: user.id,
        username: user.username,
        userName: user.name,
        ipAddress,
        module: 'SECURITY',
        action: shouldLock ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
        entityType: 'User',
        entityId: user.id,
        reference: user.username ?? user.email,
        details: { attempts: nextAttempts, maxAttempts: sec.maxLoginAttempts },
      });
      await logSecurityEvent({
        companyId: membership.companyId,
        userId: user.id,
        route: '/api/auth/login',
        message: shouldLock
          ? `Account ${user.username ?? user.email} locked after ${nextAttempts} failed login attempts`
          : `Failed password attempt #${nextAttempts} for ${user.username ?? user.email}`,
        ipAddress,
      });

      return NextResponse.json(
        {
          error: shouldLock
            ? `Account locked for ${sec.lockoutMinutes} minutes after ${nextAttempts} failed login attempts.`
            : `Invalid credentials (${nextAttempts}/${sec.maxLoginAttempts} attempts).`,
        },
        { status: shouldLock ? 423 : 401 }
      );
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: now,
      },
    });

    const sessionId = await setSessionCookie(
      {
        userId: user.id,
        companyId: membership.companyId,
        email: user.email,
        name: user.name,
        username: user.username,
      },
      {
        createSessionRecord: true,
        enforceSingleSession: sec.enforceSingleSession && !user.allowConcurrentSessions,
      }
    );

    await recordAudit({
      companyId: membership.companyId,
      userId: user.id,
      username: user.username,
      userName: user.name,
      sessionId,
      ipAddress,
      module: 'SECURITY',
      action: 'LOGIN',
      entityType: 'User',
      entityId: user.id,
      reference: user.username ?? user.email,
      details: { role: membership.role },
    });

    return NextResponse.json({
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        name: user.name,
        salesCode: user.salesCode,
        mustChangePassword: user.mustChangePassword,
      },
      companyId: membership.companyId,
      companyName: membership.company.name,
      company: {
        id: membership.company.id,
        name: membership.company.name,
        tradingName: membership.company.tradingName,
        city: membership.company.city,
        country: membership.company.country,
        phone: membership.company.phone,
        baseCurrencyCode: membership.company.baseCurrencyCode,
      },
      role: membership.role,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
