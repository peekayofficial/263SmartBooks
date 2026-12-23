import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AccountType } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { hasModulePermission, requireModuleAuth } from '@/lib/auth';
import { getAccountBalances } from '@/lib/accounting/ledger';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('CHART_OF_ACCOUNTS', 'VIEW', {
      allowReadOnlyLookup: true,
    });
    const canReadAccounts =
      hasModulePermission(ctx, 'CHART_OF_ACCOUNTS', 'VIEW') ||
      hasModulePermission(ctx, 'JOURNALS', 'VIEW') ||
      hasModulePermission(ctx, 'GENERAL_LEDGER', 'VIEW') ||
      hasModulePermission(ctx, 'BANKING', 'VIEW');
    if (!canReadAccounts) {
      return NextResponse.json(
        { error: 'Access denied: CHART_OF_ACCOUNTS (VIEW) is not permitted for your role.' },
        { status: 403 }
      );
    }
    const fromStr = req.nextUrl.searchParams.get('from');
    const toStr = req.nextUrl.searchParams.get('to');

    const balances = await getAccountBalances(ctx.company.id, {
      fromDate: fromStr ? new Date(fromStr) : undefined,
      toDate: toStr ? new Date(toStr) : undefined,
    });

    return NextResponse.json({ accounts: balances });
  } catch (err) {
    return handleApiError(err);
  }
}

const createAccountSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(2),
  type: z.nativeEnum(AccountType),
  subType: z.string().optional(),
  description: z.string().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('CHART_OF_ACCOUNTS', 'CREATE');
    const body = createAccountSchema.parse(await req.json());

    const account = await prisma.account.create({
      data: {
        companyId: ctx.company.id,
        code: body.code.trim().toUpperCase(),
        name: body.name.trim(),
        type: body.type,
        subType: body.subType ?? null,
        description: body.description ?? null,
      },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'CHART_OF_ACCOUNTS',
      action: 'CREATE_GL_ACCOUNT',
      entityType: 'Account',
      entityId: account.id,
      reference: account.code,
      details: { name: account.name, type: account.type },
    });

    return NextResponse.json({ account }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

const updateAccountSchema = z.object({
  id: z.string(),
  name: z.string().min(2).optional(),
  subType: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('CHART_OF_ACCOUNTS', 'EDIT');
    const body = updateAccountSchema.parse(await req.json());

    const existing = await prisma.account.findFirst({
      where: { id: body.id, companyId: ctx.company.id },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
    }
    if (
      existing.isControlAccount &&
      ctx.role !== 'SYSTEM_ADMIN' &&
      ctx.role !== 'BUSINESS_OWNER'
    ) {
      return NextResponse.json(
        { error: 'Control accounts are protected and cannot be modified by ordinary users.' },
        { status: 403 }
      );
    }

    const updated = await prisma.account.update({
      where: { id: existing.id },
      data: {
        name: body.name ? body.name.trim() : existing.name,
        subType: body.subType !== undefined ? body.subType : existing.subType,
        description: body.description !== undefined ? body.description : existing.description,
        isActive: typeof body.isActive === 'boolean' ? body.isActive : existing.isActive,
      },
    });

    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'CHART_OF_ACCOUNTS',
      action: 'UPDATE_GL_ACCOUNT',
      entityType: 'Account',
      entityId: updated.id,
      reference: updated.code,
      oldValues: { name: existing.name, isActive: existing.isActive },
      newValues: { name: updated.name, isActive: updated.isActive },
    });

    return NextResponse.json({ account: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('CHART_OF_ACCOUNTS', 'DELETE');
    const id = req.nextUrl.searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'Account id required.' }, { status: 400 });
    }

    const existing = await prisma.account.findFirst({
      where: { id, companyId: ctx.company.id },
      include: { _count: { select: { journalLines: true } } },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
    }
    if (existing.isControlAccount || existing.systemRole !== 'NONE') {
      return NextResponse.json(
        { error: 'System control accounts cannot be deleted.' },
        { status: 403 }
      );
    }
    if (existing._count.journalLines > 0) {
      return NextResponse.json(
        { error: 'Cannot delete an account that already contains journal transaction history.' },
        { status: 409 }
      );
    }

    await prisma.account.delete({ where: { id: existing.id } });
    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'CHART_OF_ACCOUNTS',
      action: 'DELETE_GL_ACCOUNT',
      entityType: 'Account',
      entityId: existing.id,
      reference: existing.code,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
