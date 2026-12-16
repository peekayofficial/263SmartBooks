import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth();
    const q = req.nextUrl.searchParams.get('q')?.trim();

    const logs = await prisma.auditLog.findMany({
      where: {
        companyId: ctx.company.id,
        ...(q
          ? {
              OR: [
                { action: { contains: q, mode: 'insensitive' } },
                { entityType: { contains: q, mode: 'insensitive' } },
                { reference: { contains: q, mode: 'insensitive' } },
                { userName: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 150,
    });

    return NextResponse.json({ logs });
  } catch (err) {
    return handleApiError(err);
  }
}
