import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { normalizeSecuritySettings } from '@/lib/security';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('USER_MANAGEMENT', 'VIEW');
    const now = new Date();
    const yesterday = new Date(now.getTime() - 1000 * 60 * 60 * 24);

    const [
      memberships,
      activeSessions,
      pendingApprovalsCount,
      failedLogins24h,
      recentPermissionChanges,
      recentActivities,
      branches,
      company,
    ] = await Promise.all([
      prisma.companyUser.findMany({
        where: { companyId: ctx.company.id },
        include: { user: true },
      }),
      prisma.userSession.findMany({
        where: {
          companyId: ctx.company.id,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        include: {
          user: { select: { id: true, username: true, name: true, email: true } },
        },
        orderBy: { lastActivityAt: 'desc' },
      }),
      prisma.approvalRequest.count({
        where: { companyId: ctx.company.id, status: 'PENDING' },
      }),
      prisma.auditLog.count({
        where: {
          companyId: ctx.company.id,
          action: { in: ['LOGIN_FAILED', 'ACCOUNT_LOCKED', 'LOGIN_BLOCKED_LOCKED'] },
          createdAt: { gte: yesterday },
        },
      }),
      prisma.auditLog.findMany({
        where: {
          companyId: ctx.company.id,
          action: {
            in: [
              'UPDATE_USER_PERMISSIONS',
              'CREATE_CUSTOM_ROLE',
              'UPDATE_CUSTOM_ROLE',
              'CREATE_USER',
              'UPDATE_APPROVAL_RULE',
            ],
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
      prisma.auditLog.findMany({
        where: { companyId: ctx.company.id },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
      prisma.branch.findMany({
        where: { companyId: ctx.company.id },
        orderBy: { code: 'asc' },
      }),
      prisma.company.findUnique({
        where: { id: ctx.company.id },
        select: { securitySettingsJson: true },
      }),
    ]);

    const totalUsers = memberships.length;
    const activeUsers = memberships.filter((m) => m.user.isActive).length;
    const inactiveUsers = totalUsers - activeUsers;
    const lockedAccounts = memberships.filter(
      (m) => m.user.lockedUntil && m.user.lockedUntil > now
    ).length;
    const suspendedAccounts = memberships.filter(
      (m) => m.user.suspendedUntil && m.user.suspendedUntil > now
    ).length;

    return NextResponse.json({
      metrics: {
        totalUsers,
        activeUsers,
        inactiveUsers,
        lockedAccounts,
        suspendedAccounts,
        currentlyLoggedIn: activeSessions.length,
        failedLogins24h,
        pendingApprovals: pendingApprovalsCount,
      },
      activeSessions,
      recentPermissionChanges,
      recentActivities,
      branches,
      securitySettings: normalizeSecuritySettings(company?.securitySettingsJson),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const securityPolicySchema = z.object({
  sessionTimeoutMinutes: z.number().int().min(5).max(1440),
  maxLoginAttempts: z.number().int().min(3).max(15),
  lockoutMinutes: z.number().int().min(1).max(1440),
  autoDailyBackup: z.boolean(),
  requireStrongPasswords: z.boolean(),
  enforceSingleSession: z.boolean(),
  maxSalespersonDiscountPct: z.number().min(0).max(100),
  stockAdjustApprovalLimitBase: z.number().min(0),
});

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('SYSTEM_SETTINGS', 'CONFIGURE');
    const body = securityPolicySchema.parse(await req.json());

    const existing = await prisma.company.findUnique({
      where: { id: ctx.company.id },
      select: { securitySettingsJson: true },
    });

    await prisma.company.update({
      where: { id: ctx.company.id },
      data: { securitySettingsJson: body as object },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'SYSTEM_SETTINGS',
      action: 'UPDATE_SECURITY_POLICY',
      entityType: 'Company',
      entityId: ctx.company.id,
      oldValues: (existing?.securitySettingsJson as Record<string, unknown> | null) ?? null,
      newValues: body,
    });

    return NextResponse.json({ securitySettings: body });
  } catch (err) {
    return handleApiError(err);
  }
}
