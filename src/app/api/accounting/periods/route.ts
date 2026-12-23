import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('GENERAL_LEDGER', 'VIEW');
    const periods = await prisma.fiscalPeriod.findMany({
      where: { companyId: ctx.company.id },
      orderBy: [{ fiscalYear: 'desc' }, { periodNumber: 'asc' }],
    });
    return NextResponse.json({ periods });
  } catch (err) {
    return handleApiError(err);
  }
}

const togglePeriodSchema = z.object({
  periodId: z.string(),
  status: z.enum(['OPEN', 'CLOSED']),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('SYSTEM_SETTINGS', 'CONFIGURE');
    const body = togglePeriodSchema.parse(await req.json());
    const period = await prisma.fiscalPeriod.update({
      where: { id: body.periodId, companyId: ctx.company.id },
      data: { status: body.status },
    });
    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      userName: ctx.user.name,
      action: `PERIOD_${body.status}`,
      entityType: 'FiscalPeriod',
      entityId: period.id,
      reference: period.name,
    });
    return NextResponse.json({ period });
  } catch (err) {
    return handleApiError(err);
  }
}
