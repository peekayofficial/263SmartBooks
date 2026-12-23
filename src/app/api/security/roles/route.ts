import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { UserRole } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import {
  ALL_MODULES,
  ALL_OPERATIONS,
  ROLE_LABELS,
  deriveLegacyPermissionsFromMatrix,
  getDefaultModuleMatrixForRole,
  normalizeModuleMatrix,
} from '@/lib/permissions';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('USER_MANAGEMENT', 'VIEW');
    const customRoles = await prisma.customRole.findMany({
      where: { companyId: ctx.company.id },
      orderBy: { name: 'asc' },
    });

    const builtInRoles = (Object.keys(ROLE_LABELS) as UserRole[]).map((role) => ({
      id: role,
      name: ROLE_LABELS[role],
      baseRole: role,
      isSystem: true,
      moduleMatrix: getDefaultModuleMatrixForRole(role),
    }));

    return NextResponse.json({
      builtInRoles,
      customRoles: customRoles.map((r) => ({
        ...r,
        moduleMatrix: normalizeModuleMatrix(r.moduleMatrixJson, r.baseRole),
      })),
      modules: ALL_MODULES,
      operations: ALL_OPERATIONS,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const createRoleSchema = z.object({
  name: z.string().min(2).max(60),
  description: z.string().max(240).optional(),
  baseRole: z.nativeEnum(UserRole).default('ACCOUNTANT'),
  moduleMatrix: z.record(z.string(), z.record(z.string(), z.boolean())).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('USER_MANAGEMENT', 'CONFIGURE');
    const body = createRoleSchema.parse(await req.json());
    const moduleMatrix = normalizeModuleMatrix(body.moduleMatrix, body.baseRole);
    const legacyPerms = deriveLegacyPermissionsFromMatrix(moduleMatrix);

    const role = await prisma.customRole.create({
      data: {
        companyId: ctx.company.id,
        name: body.name.trim(),
        description: body.description?.trim() ?? null,
        baseRole: body.baseRole,
        permissions: legacyPerms as object,
        moduleMatrixJson: moduleMatrix as object,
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
      action: 'CREATE_CUSTOM_ROLE',
      entityType: 'CustomRole',
      entityId: role.id,
      reference: role.name,
      newValues: { name: role.name, baseRole: role.baseRole },
    });

    return NextResponse.json({ role }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

const updateRoleSchema = z.object({
  id: z.string(),
  name: z.string().min(2).max(60).optional(),
  description: z.string().max(240).optional().nullable(),
  baseRole: z.nativeEnum(UserRole).optional(),
  moduleMatrix: z.record(z.string(), z.record(z.string(), z.boolean())),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('USER_MANAGEMENT', 'CONFIGURE');
    const body = updateRoleSchema.parse(await req.json());
    const existing = await prisma.customRole.findFirst({
      where: { id: body.id, companyId: ctx.company.id },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Custom role not found.' }, { status: 404 });
    }

    const baseRole = body.baseRole ?? existing.baseRole;
    const moduleMatrix = normalizeModuleMatrix(body.moduleMatrix, baseRole);
    const legacyPerms = deriveLegacyPermissionsFromMatrix(moduleMatrix);

    const updated = await prisma.customRole.update({
      where: { id: existing.id },
      data: {
        name: body.name ? body.name.trim() : existing.name,
        description: body.description !== undefined ? body.description : existing.description,
        baseRole,
        permissions: legacyPerms as object,
        moduleMatrixJson: moduleMatrix as object,
      },
    });

    // Propagate updated custom role permissions to assigned members
    await prisma.companyUser.updateMany({
      where: { companyId: ctx.company.id, customRoleId: existing.id },
      data: {
        permissions: legacyPerms as object,
        moduleMatrixJson: moduleMatrix as object,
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
      action: 'UPDATE_CUSTOM_ROLE',
      entityType: 'CustomRole',
      entityId: updated.id,
      reference: updated.name,
      oldValues: { baseRole: existing.baseRole },
      newValues: { baseRole: updated.baseRole },
    });

    return NextResponse.json({ role: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('USER_MANAGEMENT', 'DELETE');
    const id = req.nextUrl.searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'Role ID required.' }, { status: 400 });

    const existing = await prisma.customRole.findFirst({
      where: { id, companyId: ctx.company.id },
    });
    if (!existing) return NextResponse.json({ error: 'Custom role not found.' }, { status: 404 });

    await prisma.companyUser.updateMany({
      where: { companyId: ctx.company.id, customRoleId: existing.id },
      data: { customRoleId: null },
    });
    await prisma.customRole.delete({ where: { id: existing.id } });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'USER_MANAGEMENT',
      action: 'DELETE_CUSTOM_ROLE',
      entityType: 'CustomRole',
      entityId: existing.id,
      reference: existing.name,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
