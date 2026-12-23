import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('USER_MANAGEMENT', 'VIEW', {
      allowReadOnlyLookup: ctxAllowsAuditRead(req),
    });

    // Enforce explicit read access: only USER_MANAGEMENT:VIEW, FINANCIAL_REPORTS:VIEW (Auditors)
    if (
      !ctx.moduleMatrix.USER_MANAGEMENT.VIEW &&
      !ctx.moduleMatrix.FINANCIAL_REPORTS.VIEW &&
      ctx.role !== 'SYSTEM_ADMIN' &&
      ctx.role !== 'BUSINESS_OWNER'
    ) {
      return NextResponse.json({ error: 'Access denied to Audit Logs.' }, { status: 403 });
    }

    const q = req.nextUrl.searchParams.get('q')?.trim();
    const moduleFilter = req.nextUrl.searchParams.get('module')?.trim();
    const actionFilter = req.nextUrl.searchParams.get('action')?.trim();
    const userIdFilter = req.nextUrl.searchParams.get('userId')?.trim();
    const from = req.nextUrl.searchParams.get('from')?.trim();
    const to = req.nextUrl.searchParams.get('to')?.trim();

    const logs = await prisma.auditLog.findMany({
      where: {
        companyId: ctx.company.id,
        ...(moduleFilter ? { module: moduleFilter } : {}),
        ...(actionFilter ? { action: { contains: actionFilter, mode: 'insensitive' } } : {}),
        ...(userIdFilter ? { userId: userIdFilter } : {}),
        ...(from || to
          ? {
              createdAt: {
                ...(from ? { gte: new Date(`${from}T00:00:00`) } : {}),
                ...(to ? { lte: new Date(`${to}T23:59:59.999`) } : {}),
              },
            }
          : {}),
        ...(q
          ? {
              OR: [
                { action: { contains: q, mode: 'insensitive' } },
                { entityType: { contains: q, mode: 'insensitive' } },
                { reference: { contains: q, mode: 'insensitive' } },
                { userName: { contains: q, mode: 'insensitive' } },
                { username: { contains: q, mode: 'insensitive' } },
                { ipAddress: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 250,
    });

    return NextResponse.json({ logs });
  } catch (err) {
    return handleApiError(err);
  }
}

function ctxAllowsAuditRead(req: NextRequest) {
  void req;
  return true;
}

// Audit logs are strictly immutable & tamper-resistant
export async function POST() {
  return NextResponse.json(
    { error: 'Audit logs are append-only and cannot be manually forged.' },
    { status: 403 }
  );
}
export async function PATCH() {
  return NextResponse.json(
    { error: 'Audit logs are immutable and cannot be modified.' },
    { status: 403 }
  );
}
export async function DELETE() {
  return NextResponse.json(
    { error: 'Audit logs are immutable and cannot be deleted.' },
    { status: 403 }
  );
}
