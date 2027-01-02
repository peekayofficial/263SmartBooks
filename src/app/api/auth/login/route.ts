import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { DevicePlatform } from '@prisma/client';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { getRequestMetadata, setSessionCookie, verifyPassword, checkIsPlatformAdmin } from '@/lib/auth';
import { recordLoginAttempt } from '@/lib/services/admin-security-service';
import { encryptPayload } from '@/lib/crypto';
import { normalizeSecuritySettings, logSecurityEvent, createNotification, evaluateOperationalAlerts } from '@/lib/security';
import { sendAppEmail } from '@/lib/mailer';
import { SUPPORT_CONTACT } from '@/lib/plans';
import { recordAudit } from '@/lib/audit';
import { handleApiError, recordSystemError } from '@/lib/api-utils';

const ipFailedAttempts = new Map<string, number[]>();
const IP_WINDOW_MS = 5 * 60_000;
const IP_MAX_FAILURES = 40;

function checkIpRateLimited(ip?: string | null): boolean {
  if (!ip) return false;
  const now = Date.now();
  const recent = (ipFailedAttempts.get(ip) ?? []).filter((ts) => now - ts < IP_WINDOW_MS);
  ipFailedAttempts.set(ip, recent);
  return recent.length >= IP_MAX_FAILURES;
}

function recordIpFailure(ip?: string | null) {
  if (!ip) return;
  const now = Date.now();
  const recent = (ipFailedAttempts.get(ip) ?? []).filter((ts) => now - ts < IP_WINDOW_MS);
  recent.push(now);
  ipFailedAttempts.set(ip, recent);
}

const loginSchema = z.object({
  identifier: z.string().optional(),
  email: z.string().optional(),
  password: z.string().min(1, 'Password is required.'),
  companyId: z.string().optional(),
  companyName: z.string().optional(),
  deviceUid: z.string().optional(),
  deviceName: z.string().optional(),
  platform: z.nativeEnum(DevicePlatform).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const body = loginSchema.parse(await req.json());
    const lookup = (body.identifier || body.email || '').toLowerCase().trim();
    const { ipAddress, userAgent, deviceUid: headerDeviceUid } = await getRequestMetadata();
    const attemptDeviceUid = body.deviceUid || headerDeviceUid || null;
    const now = new Date();

    if (checkIpRateLimited(ipAddress)) {
      void recordSystemError({
        route: '/api/auth/login',
        severity: 'SECURITY',
        message: 'IP brute-force login throttle triggered',
        ipAddress,
      });
      return NextResponse.json(
        { error: 'Too many failed attempts. Wait 5 minutes and try again.' },
        { status: 429 }
      );
    }

    let user = lookup
      ? await prisma.user.findFirst({
          where: {
            OR: [{ email: lookup }, { username: lookup }],
          },
          include: {
            platformAdmin: { select: { isActive: true } },
            companyUsers: {
              include: { company: true },
              orderBy: { isDefault: 'desc' },
            },
          },
        })
      : null;

    // Password-only login for already registered users & staff
    if (!lookup) {
      const candidates = await prisma.user.findMany({
        where: {
          isActive: true,
          loginEnabled: true,
          companyUsers: { some: {} },
        },
        include: {
          platformAdmin: { select: { isActive: true } },
          companyUsers: {
            include: { company: true },
            orderBy: { isDefault: 'desc' },
          },
        },
        orderBy: [{ lastLoginAt: 'desc' }, { createdAt: 'asc' }],
        take: 100,
      });

      const activeCandidates = candidates.filter(
        (cand) => !(cand.lockedUntil && cand.lockedUntil > now) && !(cand.suspendedUntil && cand.suspendedUntil > now)
      );

      for (let i = 0; i < activeCandidates.length; i += 6) {
        const chunk = activeCandidates.slice(i, i + 6);
        const matches = await Promise.all(
          chunk.map(async (cand) => ((await verifyPassword(body.password, cand.passwordHash)) ? cand : null))
        );
        const found = matches.find((m) => m !== null);
        if (found) {
          user = found;
          break;
        }
      }

      if (!user) {
        recordIpFailure(ipAddress);
        void recordLoginAttempt({
          identifier: 'password-only',
          ipAddress,
          userAgent,
          deviceUid: attemptDeviceUid,
          success: false,
          failureReason: 'Invalid password or inactive/locked account',
        });
        await logSecurityEvent({
          route: '/api/auth/login',
          message: 'Failed password-only login attempt',
          ipAddress,
        });
        return NextResponse.json(
          { error: 'Invalid password or inactive/locked account.' },
          { status: 401 }
        );
      }
    }

    if (!user) {
      recordIpFailure(ipAddress);
      void recordLoginAttempt({
        identifier: lookup,
        ipAddress,
        userAgent,
        deviceUid: attemptDeviceUid,
        success: false,
        failureReason: 'Unknown account',
      });
      await logSecurityEvent({
        route: '/api/auth/login',
        message: `Failed login for unknown account "${lookup}"`,
        ipAddress,
      });
      return NextResponse.json({ error: 'Invalid credentials or inactive account.' }, { status: 401 });
    }

    const normalizedComp = body.companyName?.trim().toLowerCase();
    // Sort user memberships preferring CURRENT FINANCIAL YEAR when multiple FY databases exist
    const sortedMemberships = [...user.companyUsers].sort((a, b) => {
      if (a.company.isCurrentFiscalYear !== b.company.isCurrentFiscalYear) {
        return a.company.isCurrentFiscalYear ? -1 : 1;
      }
      if (a.company.fiscalYear !== b.company.fiscalYear) {
        return b.company.fiscalYear - a.company.fiscalYear;
      }
      return a.isDefault === b.isDefault ? 0 : a.isDefault ? -1 : 1;
    });

    const membership = body.companyId
      ? sortedMemberships.find((cu) => cu.companyId === body.companyId)
      : normalizedComp
        ? sortedMemberships.find(
            (cu) =>
              cu.company.name.toLowerCase().includes(normalizedComp) ||
              (cu.company.tradingName ?? '').toLowerCase().includes(normalizedComp) ||
              (cu.company.databaseName ?? '').toLowerCase().includes(normalizedComp)
          ) ?? sortedMemberships[0]
        : sortedMemberships[0];

    if (!user.isActive || !user.loginEnabled) {
      void recordLoginAttempt({
        userId: user.id,
        companyId: membership?.companyId,
        identifier: user.username ?? user.email,
        ipAddress,
        userAgent,
        deviceUid: attemptDeviceUid,
        success: false,
        failureReason: !user.isActive ? 'Account deactivated' : 'Login disabled by administrator',
      });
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
      return NextResponse.json(
        { error: !user.isActive ? 'Account is deactivated. Contact your administrator.' : 'Login access is disabled by your administrator.' },
        { status: 403 }
      );
    }

    if (user.suspendedUntil && user.suspendedUntil > now) {
      void recordLoginAttempt({
        userId: user.id,
        companyId: membership?.companyId,
        identifier: user.username ?? user.email,
        ipAddress,
        userAgent,
        deviceUid: attemptDeviceUid,
        success: false,
        failureReason: user.suspensionReason || 'Account suspended',
      });
      return NextResponse.json(
        {
          error: `Account suspended until ${user.suspendedUntil.toLocaleString()}${user.suspensionReason ? ` (${user.suspensionReason})` : ''}.`,
        },
        { status: 403 }
      );
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      const minsLeft = Math.max(1, Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60_000));
      void recordLoginAttempt({
        userId: user.id,
        companyId: membership?.companyId,
        identifier: user.username ?? user.email,
        ipAddress,
        userAgent,
        deviceUid: attemptDeviceUid,
        success: false,
        failureReason: 'Account temporarily locked',
      });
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

    const isPlatAdmin = checkIsPlatformAdmin({
      username: user.username,
      email: user.email,
      platformAdminActive: Boolean((user as { platformAdmin?: { isActive: boolean } | null }).platformAdmin?.isActive),
    });
    if (membership.company.isSuspended && !isPlatAdmin) {
      return NextResponse.json(
        {
          error: `This shop is suspended${membership.company.suspendedReason ? `: ${membership.company.suspendedReason}` : ''}. Contact Admin (0717761048).`,
        },
        { status: 403 }
      );
    }

    const sec = normalizeSecuritySettings(membership.company.securitySettingsJson);
    const valid = await verifyPassword(body.password, user.passwordHash);

    if (!valid) {
      const nextAttempts = user.failedLoginAttempts + 1;
      const shouldLock = nextAttempts >= sec.maxLoginAttempts;
      const lockedUntil = shouldLock ? new Date(now.getTime() + sec.lockoutMinutes * 60_000) : null;

      void recordLoginAttempt({
        userId: user.id,
        companyId: membership.companyId,
        identifier: user.username ?? user.email,
        ipAddress,
        userAgent,
        deviceUid: attemptDeviceUid,
        success: false,
        failureReason: shouldLock ? 'Invalid password (locked)' : 'Invalid password',
      });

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

    if (!isPlatAdmin && user.emailVerifyTokenHash && !user.emailVerifiedAt) {
      return NextResponse.json(
        {
          error: `Verify your email address (${user.email}) before signing in. Click the verification link sent to your inbox or enter your 6-digit code.`,
          needsEmailVerification: true,
          email: user.email,
          companyName: membership.company.tradingName || membership.company.name,
        },
        { status: 403 }
      );
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: now,
        ...(!user.credentialVaultEncrypted
          ? { credentialVaultEncrypted: encryptPayload(body.password) }
          : {}),
      },
    });

    const { ipAddress: reqIp, userAgent: reqUa, deviceUid: devUidHdr, proto } = await getRequestMetadata();
    const effectiveDeviceUid = body.deviceUid || devUidHdr || null;

    if (effectiveDeviceUid) {
      const existingDev = await prisma.registeredDevice.findUnique({
        where: { companyId_deviceUid: { companyId: membership.companyId, deviceUid: effectiveDeviceUid } },
      });
      if (existingDev?.status === 'REVOKED') {
        await logSecurityEvent({
          companyId: membership.companyId,
          userId: user.id,
          route: '/api/auth/login',
          message: `Blocked login from revoked device ${existingDev.deviceName} (${effectiveDeviceUid})`,
          ipAddress: reqIp,
        });
        return NextResponse.json(
          { error: 'This device has been revoked by your company administrator.' },
          { status: 403 }
        );
      }
      if (existingDev?.assignedUserId && existingDev.assignedUserId !== user.id) {
        return NextResponse.json(
          { error: 'This device is restricted to a different operator.' },
          { status: 403 }
        );
      }
      const allowedRoles = Array.isArray(existingDev?.allowedRolesJson)
        ? (existingDev.allowedRolesJson as string[])
        : null;
      if (
        allowedRoles &&
        allowedRoles.length > 0 &&
        membership.role !== 'SYSTEM_ADMIN' &&
        !allowedRoles.includes(membership.role)
      ) {
        return NextResponse.json(
          { error: `Role ${membership.role} is not permitted on this device.` },
          { status: 403 }
        );
      }

      await prisma.registeredDevice.upsert({
        where: { companyId_deviceUid: { companyId: membership.companyId, deviceUid: effectiveDeviceUid } },
        update: {
          deviceName: body.deviceName || existingDev?.deviceName || '263 Client Device',
          platform: body.platform ?? existingDev?.platform ?? 'WEB',
          userAgent: reqUa,
          lastIpAddress: reqIp,
          lastSyncAt: now,
          lastSyncStatus: 'AUTHENTICATED',
        },
        create: {
          companyId: membership.companyId,
          deviceUid: effectiveDeviceUid,
          deviceName: body.deviceName || '263 Client Device',
          platform: body.platform ?? 'WEB',
          userAgent: reqUa,
          lastIpAddress: reqIp,
          lastSyncAt: now,
          lastSyncStatus: 'AUTHENTICATED',
        },
      });

      const store = await cookies();
      store.set('sb263_device_uid', effectiveDeviceUid, {
        httpOnly: true,
        sameSite: 'lax',
        secure: proto === 'https' || process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: 60 * 60 * 24 * 365,
      });
    }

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

    void recordLoginAttempt({
      userId: user.id,
      companyId: membership.companyId,
      identifier: user.username ?? user.email,
      ipAddress,
      userAgent,
      deviceUid: attemptDeviceUid,
      success: true,
    });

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

    // Notify Admin when a company logs in (skip triggering self-alerts for platform admin switching)
    if (!isPlatAdmin) {
      const compLabel = membership.company.tradingName || membership.company.name;
      const loginAlertMsg = `${compLabel} logged in (${user.name} · ${user.email}, role: ${membership.role}) at ${now.toLocaleString()}.`;
      // Record alert in platform admin companies & active company
      const adminUsers = await prisma.user.findMany({
        where: {
          OR: [
            { username: { equals: 'admin', mode: 'insensitive' } },
            { email: { equals: SUPPORT_CONTACT.email, mode: 'insensitive' } },
          ],
        },
        select: { companyUsers: { select: { companyId: true } } },
      });
      const adminCompanyIds = Array.from(
        new Set(adminUsers.flatMap((au) => au.companyUsers.map((cu) => cu.companyId)))
      );
      await Promise.all([
        ...adminCompanyIds.map((cid) =>
          createNotification({
            companyId: cid,
            category: 'SYSTEM_ERROR',
            severity: 'INFO',
            title: `Company Login: ${compLabel}`,
            message: loginAlertMsg,
            entityType: 'CompanyLogin',
            entityId: membership.companyId,
          })
        ),
        sendAppEmail({
          to: SUPPORT_CONTACT.email,
          subject: `263 Smart Books Login Alert: ${compLabel}`,
          text: loginAlertMsg,
          companyId: membership.companyId,
          userId: user.id,
          userName: user.name,
          action: 'ADMIN_COMPANY_LOGIN_ALERT',
        }),
      ]);
    }

    // Evaluate day-end & 5-day expiry alerts asynchronously on login
    void evaluateOperationalAlerts(membership.companyId);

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
        databaseName:
          membership.company.databaseName ||
          `${membership.company.name.replace(/[^a-zA-Z0-9]/g, '')}${membership.company.fiscalYear}`,
        fiscalYear: membership.company.fiscalYear,
        isCurrentFiscalYear: membership.company.isCurrentFiscalYear,
        tradingName: membership.company.tradingName,
        city: membership.company.city,
        country: membership.company.country,
        phone: membership.company.phone,
        baseCurrencyCode: membership.company.baseCurrencyCode,
      },
      fiscalYears: sortedMemberships.map((cu) => ({
        companyId: cu.company.id,
        name: cu.company.name,
        databaseName:
          cu.company.databaseName ||
          `${cu.company.name.replace(/[^a-zA-Z0-9]/g, '')}${cu.company.fiscalYear}`,
        fiscalYear: cu.company.fiscalYear,
        isCurrentFiscalYear: cu.company.isCurrentFiscalYear,
      })),
      role: membership.role,
    });
  } catch (err) {
    return handleApiError(err, '/api/auth/login');
  }
}
