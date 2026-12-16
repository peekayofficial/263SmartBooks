import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AccountType } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/auth';
import { getAccountBalances } from '@/lib/accounting/ledger';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth();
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
    const ctx = await requireAuth('canPostJournals');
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
      userName: ctx.user.name,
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
