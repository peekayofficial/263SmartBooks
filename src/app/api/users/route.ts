import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { UserRole } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { hashPassword, requireAuth } from '@/lib/auth';
import { getDefaultPermissionsForRole, normalizePermissions } from '@/lib/permissions';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireAuth();
    const memberships = await prisma.companyUser.findMany({
      where: { companyId: ctx.company.id },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            email: true,
            name: true,
            salesCode: true,
            isActive: true,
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
        lastLoginAt: m.user.lastLoginAt,
        role: m.role,
        permissions: normalizePermissions(m.permissions, m.role),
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
  email: z.string().email(),
  name: z.string().min(2),
  password: z.string().min(6),
  role: z.nativeEnum(UserRole),
  salesCode: z.string().optional(),
  permissions: z.record(z.string(), z.boolean()).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth('canManageUsers');
    const body = createUserSchema.parse(await req.json());
    const email = body.email.toLowerCase().trim();
    const username = body.username.toLowerCase().trim();
    const passwordHash = await hashPassword(body.password);
    const perms = body.permissions
      ? normalizePermissions(body.permissions, body.role)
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
      (await prisma.user.create({
        data: {
          username,
          email,
          name: body.name.trim(),
          passwordHash,
          salesCode: body.salesCode || null,
        },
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
        permissions: perms as object,
      },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      userName: ctx.user.name,
      action: 'CREATE_USER',
      entityType: 'User',
      entityId: user.id,
      reference: user.username ?? email,
      details: { role: body.role, email },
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
  newPassword: z.string().min(6).optional(),
  role: z.nativeEnum(UserRole).optional(),
  permissions: z.record(z.string(), z.boolean()).optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth('canManageUsers');
    const body = updateUserSchema.parse(await req.json());

    const existing = await prisma.companyUser.findUnique({
      where: { companyId_userId: { companyId: ctx.company.id, userId: body.userId } },
    });
    if (!existing) {
      return NextResponse.json({ error: 'User not found in company.' }, { status: 404 });
    }

    const userUpdate: Record<string, unknown> = {};
    if (typeof body.isActive === 'boolean') userUpdate.isActive = body.isActive;
    if (body.name) userUpdate.name = body.name.trim();
    if (body.salesCode !== undefined) userUpdate.salesCode = body.salesCode || null;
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
      userUpdate.passwordHash = await hashPassword(body.newPassword);
    }

    if (Object.keys(userUpdate).length > 0) {
      await prisma.user.update({
        where: { id: body.userId },
        data: userUpdate,
      });
    }

    const nextRole = body.role ?? existing.role;
    const nextPerms = body.permissions
      ? normalizePermissions(body.permissions, nextRole)
      : body.role
      ? getDefaultPermissionsForRole(nextRole)
      : normalizePermissions(existing.permissions, nextRole);

    await prisma.companyUser.update({
      where: { id: existing.id },
      data: {
        role: nextRole,
        permissions: nextPerms as object,
      },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      userName: ctx.user.name,
      action: 'UPDATE_USER_PERMISSIONS',
      entityType: 'User',
      entityId: body.userId,
      details: { role: nextRole, isActive: body.isActive },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
