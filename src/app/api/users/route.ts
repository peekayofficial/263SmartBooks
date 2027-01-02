import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { UserRole } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { hashPassword, requireModuleAuth, verifyPassword } from '@/lib/auth';
import { encryptPayload } from '@/lib/crypto';
import {
  deriveLegacyPermissionsFromMatrix,
  getDefaultModuleMatrixForRole,
  getDefaultPermissionsForRole,
  normalizeModuleMatrix,
  normalizePermissions,
} from '@/lib/permissions';
import { validateStrongPassword } from '@/lib/security';
import { recordAudit } from '@/lib/audit';
import {
  ensurePasswordNotReused,
  recordPasswordHistoryEntry,
  recordSecurityAudit,
} from '@/lib/services/admin-security-service';
import { handleApiError } from '@/lib/api-utils';
import { resolveEffectivePlanState } from '@/lib/plans';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('USER_MANAGEMENT', 'VIEW');
    const memberships = await prisma.companyUser.findMany({
      where: { companyId: ctx.company.id },
      include: {
        customRole: { select: { id: true, name: true } },
        user: {
          select: {
            id: true,
            username: true,
            email: true,
            name: true,
            salesCode: true,
            isActive: true,
            failedLoginAttempts: true,
            lockedUntil: true,
            suspendedUntil: true,
            suspensionReason: true,
            mustChangePassword: true,
            allowConcurrentSessions: true,
            lastLoginAt: true,
            createdAt: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    return NextResponse.json({
      users: memberships.map((m) => ({
        id: m.user.id,
        membershipId: m.id,
        username: m.user.username,
        email: m.user.email,
        name: m.user.name,
        salesCode: m.user.salesCode,
        isActive: m.user.isActive,
        failedLoginAttempts: m.user.failedLoginAttempts,
        lockedUntil: m.user.lockedUntil,
        suspendedUntil: m.user.suspendedUntil,
        suspensionReason: m.user.suspensionReason,
        mustChangePassword: m.user.mustChangePassword,
        allowConcurrentSessions: m.user.allowConcurrentSessions,
        lastLoginAt: m.user.lastLoginAt,
        role: m.role,
        customRoleId: m.customRoleId,
        customRoleName: m.customRole?.name ?? null,
        branchAccessMode: m.branchAccessMode,
        allowedBranchIds: Array.isArray(m.allowedBranchIdsJson)
          ? (m.allowedBranchIdsJson as string[])
          : [],
        maxDiscountPct: Number(m.maxDiscountPct),
        permissions: normalizePermissions(m.permissions, m.role),
        moduleMatrix: normalizeModuleMatrix(m.moduleMatrixJson, m.role),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const createUserSchema = z.object({
  username: z
    .string()
    .min(3)
    .max(40)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Username may contain letters, numbers, dots, underscores, or hyphens.'),
  email: z.string().email().optional().or(z.literal('')),
  name: z.string().min(2),
  password: z.string().min(8),
  role: z.nativeEnum(UserRole),
  customRoleId: z.string().optional().nullable(),
  salesCode: z.string().optional(),
  branchAccessMode: z.enum(['ALL', 'RESTRICTED']).default('ALL'),
  allowedBranchIds: z.array(z.string()).default([]),
  maxDiscountPct: z.number().min(0).max(100).default(100),
  permissions: z.record(z.string(), z.boolean()).optional(),
  moduleMatrix: z.record(z.string(), z.record(z.string(), z.boolean())).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('USER_MANAGEMENT', 'CREATE');
    const body = createUserSchema.parse(await req.json());

    const effectiveState = resolveEffectivePlanState(ctx.company);
    const plan = effectiveState.plan;
    const currentTeamCount = await prisma.companyUser.count({ where: { companyId: ctx.company.id } });
    if (plan.limits.people !== null && currentTeamCount >= plan.limits.people) {
      return NextResponse.json(
        {
          error: `Your ${plan.name} plan allows up to ${plan.limits.people} team member(s). Upgrade with an 18-digit licence PIN to Business ($4.50/mo) or Premium ($9.50/mo).`,
        },
        { status: 403 }
      );
    }

    const pwdCheck = validateStrongPassword(body.password);
    if (!pwdCheck.valid) {
      return NextResponse.json(
        { error: `Weak password: ${pwdCheck.errors.join(', ')}` },
        { status: 400 }
      );
    }

    // Ensure unique password within the company so password-only sign-in maps deterministically to one staff user
    const existingStaff = await prisma.companyUser.findMany({
      where: { companyId: ctx.company.id },
      include: { user: { select: { id: true, isActive: true, passwordHash: true } } },
    });
    for (const s of existingStaff) {
      if (s.user.isActive && (await verifyPassword(body.password, s.user.passwordHash))) {
        return NextResponse.json(
          { error: 'Another active staff member in this company already uses that password. Please set a unique password for this user.' },
          { status: 409 }
        );
      }
    }

    const username = body.username.toLowerCase().trim();
    const cleanSlug = (ctx.company.slug || '263smartbooks').replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'company';
    const email = (body.email && body.email.trim().length > 0
      ? body.email
      : `${username}@${cleanSlug}.local`
    )
      .toLowerCase()
      .trim();
    const passwordHash = await hashPassword(body.password);
    const credentialVaultEncrypted = encryptPayload(body.password);

    let matrix = body.moduleMatrix
      ? normalizeModuleMatrix(body.moduleMatrix, body.role)
      : getDefaultModuleMatrixForRole(body.role);

    if (body.customRoleId) {
      const custom = await prisma.customRole.findFirst({
        where: { id: body.customRoleId, companyId: ctx.company.id },
      });
      if (custom) {
        matrix = normalizeModuleMatrix(custom.moduleMatrixJson, custom.baseRole);
      }
    }

    const perms = body.permissions
      ? normalizePermissions(body.permissions, body.role)
      : body.moduleMatrix || body.customRoleId
      ? deriveLegacyPermissionsFromMatrix(matrix)
      : getDefaultPermissionsForRole(body.role);

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (!existingUser) {
      const takenUsername = await prisma.user.findUnique({ where: { username } });
      if (takenUsername) {
        return NextResponse.json({ error: 'Username is already in use.' }, { status: 409 });
      }
    }

    const user =
      existingUser ??
      (await prisma.$transaction(async (tx) => {
        const u = await tx.user.create({
          data: {
            username,
            email,
            name: body.name.trim(),
            passwordHash,
            credentialVaultEncrypted,
            salesCode: body.salesCode || null,
            passwordChangedAt: new Date(),
          },
        });
        await recordPasswordHistoryEntry(tx, {
          userId: u.id,
          passwordHash,
          changedByUserId: ctx.user.id,
          changeReason: 'USER_CREATED',
        });
        return u;
      }));

    const existingMembership = await prisma.companyUser.findUnique({
      where: { companyId_userId: { companyId: ctx.company.id, userId: user.id } },
    });
    if (existingMembership) {
      return NextResponse.json({ error: 'User is already assigned to this company.' }, { status: 409 });
    }

    const membership = await prisma.companyUser.create({
      data: {
        companyId: ctx.company.id,
        userId: user.id,
        role: body.role,
        customRoleId: body.customRoleId ?? null,
        permissions: perms as object,
        moduleMatrixJson: matrix as object,
        branchAccessMode: body.branchAccessMode,
        allowedBranchIdsJson: body.allowedBranchIds as object,
        maxDiscountPct: body.maxDiscountPct,
      },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'USER_MANAGEMENT',
      action: 'CREATE_USER',
      entityType: 'User',
      entityId: user.id,
      reference: user.username ?? email,
      newValues: {
        username: user.username,
        email,
        role: body.role,
        branchAccessMode: body.branchAccessMode,
      },
    });

    return NextResponse.json(
      { user: { id: user.id, username: user.username, email: user.email, name: user.name, role: membership.role } },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

const updateUserSchema = z.object({
  userId: z.string(),
  username: z
    .string()
    .min(3)
    .max(40)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
  name: z.string().min(2).optional(),
  salesCode: z.string().nullable().optional(),
  newPassword: z.string().min(8).optional(),
  mustChangePassword: z.boolean().optional(),
  allowConcurrentSessions: z.boolean().optional(),
  unlockAccount: z.boolean().optional(),
  suspendDays: z.number().int().min(0).max(365).optional(),
  suspensionReason: z.string().nullable().optional(),
  role: z.nativeEnum(UserRole).optional(),
  customRoleId: z.string().nullable().optional(),
  branchAccessMode: z.enum(['ALL', 'RESTRICTED']).optional(),
  allowedBranchIds: z.array(z.string()).optional(),
  maxDiscountPct: z.number().min(0).max(100).optional(),
  permissions: z.record(z.string(), z.boolean()).optional(),
  moduleMatrix: z.record(z.string(), z.record(z.string(), z.boolean())).optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('USER_MANAGEMENT', 'EDIT');
    const body = updateUserSchema.parse(await req.json());

    const existing = await prisma.companyUser.findUnique({
      where: { companyId_userId: { companyId: ctx.company.id, userId: body.userId } },
      include: { user: true },
    });
    if (!existing) {
      return NextResponse.json({ error: 'User not found in company.' }, { status: 404 });
    }

    const userUpdate: Record<string, unknown> = {};
    if (typeof body.isActive === 'boolean') userUpdate.isActive = body.isActive;
    if (body.name) userUpdate.name = body.name.trim();
    if (body.salesCode !== undefined) userUpdate.salesCode = body.salesCode || null;
    if (typeof body.allowConcurrentSessions === 'boolean') {
      userUpdate.allowConcurrentSessions = body.allowConcurrentSessions;
    }
    if (typeof body.mustChangePassword === 'boolean') {
      userUpdate.mustChangePassword = body.mustChangePassword;
    }
    if (body.unlockAccount) {
      userUpdate.failedLoginAttempts = 0;
      userUpdate.lockedUntil = null;
      userUpdate.suspendedUntil = null;
      userUpdate.suspensionReason = null;
    }
    if (typeof body.suspendDays === 'number') {
      if (body.suspendDays === 0) {
        userUpdate.suspendedUntil = null;
        userUpdate.suspensionReason = null;
      } else {
        userUpdate.suspendedUntil = new Date(Date.now() + body.suspendDays * 24 * 60 * 60 * 1000);
        userUpdate.suspensionReason = body.suspensionReason ?? 'Suspended by administrator';
      }
    }
    if (body.username) {
      const normalizedUsername = body.username.toLowerCase().trim();
      const collision = await prisma.user.findFirst({
        where: { username: normalizedUsername, NOT: { id: body.userId } },
      });
      if (collision) {
        return NextResponse.json({ error: 'Username is already taken.' }, { status: 409 });
      }
      userUpdate.username = normalizedUsername;
    }
    if (body.newPassword) {
      const pwdCheck = validateStrongPassword(body.newPassword);
      if (!pwdCheck.valid) {
        return NextResponse.json(
          { error: `Weak password: ${pwdCheck.errors.join(', ')}` },
          { status: 400 }
        );
      }
      const otherStaff = await prisma.companyUser.findMany({
        where: { companyId: ctx.company.id, userId: { not: body.userId } },
        include: { user: { select: { isActive: true, passwordHash: true } } },
      });
      for (const s of otherStaff) {
        if (s.user.isActive && (await verifyPassword(body.newPassword, s.user.passwordHash))) {
          return NextResponse.json(
            { error: 'Another active staff member in this company already uses that password.' },
            { status: 409 }
          );
        }
      }
      await ensurePasswordNotReused({
        userId: body.userId,
        candidatePassword: body.newPassword,
        currentPasswordHash: existing.user.passwordHash,
      });
      const nextHash = await hashPassword(body.newPassword);
      userUpdate.passwordHash = nextHash;
      userUpdate.credentialVaultEncrypted = encryptPayload(body.newPassword);
      userUpdate.passwordChangedAt = new Date();
      userUpdate.failedLoginAttempts = 0;
      userUpdate.lockedUntil = null;
      await prisma.passwordHistory.create({
        data: {
          userId: body.userId,
          passwordHash: nextHash,
          changedByUserId: ctx.user.id,
          changeReason: 'ADMIN_USERS_PATCH_RESET',
        },
      });
      // Revoke active sessions on admin password reset
      await prisma.userSession.updateMany({
        where: { userId: body.userId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'Administrator password reset' },
      });
    }

    if (body.isActive === false || (body.suspendDays && body.suspendDays > 0)) {
      await prisma.userSession.updateMany({
        where: { userId: body.userId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'Account deactivated or suspended' },
      });
    }

    if (Object.keys(userUpdate).length > 0) {
      await prisma.user.update({
        where: { id: body.userId },
        data: userUpdate,
      });
    }

    const nextRole = body.role ?? existing.role;
    const nextMatrix = body.moduleMatrix
      ? normalizeModuleMatrix(body.moduleMatrix, nextRole)
      : body.role
      ? getDefaultModuleMatrixForRole(nextRole)
      : normalizeModuleMatrix(existing.moduleMatrixJson, nextRole);

    const nextPerms = body.permissions
      ? normalizePermissions(body.permissions, nextRole)
      : body.moduleMatrix
      ? deriveLegacyPermissionsFromMatrix(nextMatrix)
      : body.role
      ? getDefaultPermissionsForRole(nextRole)
      : normalizePermissions(existing.permissions, nextRole);

    await prisma.companyUser.update({
      where: { id: existing.id },
      data: {
        role: nextRole,
        customRoleId: body.customRoleId !== undefined ? body.customRoleId : existing.customRoleId,
        permissions: nextPerms as object,
        moduleMatrixJson: nextMatrix as object,
        branchAccessMode: body.branchAccessMode ?? existing.branchAccessMode,
        allowedBranchIdsJson:
          body.allowedBranchIds !== undefined
            ? (body.allowedBranchIds as object)
            : (existing.allowedBranchIdsJson as object | undefined),
        maxDiscountPct: body.maxDiscountPct ?? existing.maxDiscountPct,
      },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'USER_MANAGEMENT',
      action: 'UPDATE_USER_PERMISSIONS',
      entityType: 'User',
      entityId: body.userId,
      reference: existing.user.username ?? existing.user.email,
      oldValues: {
        role: existing.role,
        isActive: existing.user.isActive,
        branchAccessMode: existing.branchAccessMode,
      },
      newValues: {
        role: nextRole,
        isActive: body.isActive ?? existing.user.isActive,
        branchAccessMode: body.branchAccessMode ?? existing.branchAccessMode,
        passwordReset: Boolean(body.newPassword),
        unlocked: Boolean(body.unlockAccount),
      },
    });
    if (body.newPassword) {
      await recordSecurityAudit({
        actorUserId: ctx.user.id,
        actorName: ctx.user.name,
        actorRole: ctx.role,
        targetUserId: body.userId,
        targetUsername: existing.user.username ?? existing.user.email,
        companyId: ctx.company.id,
        action: 'COMPANY_ADMIN_RESET_PASSWORD',
        ipAddress: ctx.ipAddress,
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

// Only Platform Admin can permanently remove an account via DELETE; company admins deactivate via PATCH
export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('USER_MANAGEMENT', 'DELETE');
    if (!ctx.isPlatformAdmin) {
      return NextResponse.json(
        {
          error:
            'User accounts cannot be deleted by non-platform admins to preserve immutable accounting history. Deactivate the account instead.',
        },
        { status: 403 }
      );
    }
    const id = req.nextUrl.searchParams.get('id');
    if (!id || id === ctx.user.id) {
      return NextResponse.json({ error: 'Valid target user id required.' }, { status: 400 });
    }
    await prisma.$transaction(async (tx) => {
      await tx.userSession.deleteMany({ where: { userId: id } });
      await tx.companyUser.deleteMany({ where: { userId: id } });
      await tx.user.delete({ where: { id } });
    });
    return NextResponse.json({ ok: true, deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
