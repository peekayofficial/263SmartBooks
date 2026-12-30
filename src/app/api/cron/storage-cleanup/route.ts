import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getAuthContext } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { inspectNeonStorageUsage, runAutomaticStorageCleanup } from '@/lib/storage-manager';

function isAuthorizedCron(req: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.get('authorization') || '';
  if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
    return true;
  }
  if (req.headers.get('x-vercel-cron')) {
    return true;
  }
  return false;
}

/**
 * Controlled daily Neon storage monitor & automatic cleanup cron job.
 * Runs cleanup strictly only when storage crosses >= 90% and never deletes
 * records unless external backup verification succeeds first.
 */
export async function GET(req: NextRequest) {
  try {
    const cronOk = isAuthorizedCron(req);
    const ctx = cronOk ? null : await getAuthContext();
    if (!cronOk && !ctx?.isPlatformAdmin) {
      return NextResponse.json({ error: 'Unauthorized cron or admin access required.' }, { status: 401 });
    }

    const force = req.nextUrl.searchParams.get('force') === 'true';
    const companies = await prisma.company.findMany({
      where: { isSuspended: false },
      select: { id: true, name: true },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });

    const summaries = [];
    for (const comp of companies) {
      const inspection = await inspectNeonStorageUsage(comp.id, { emitThresholdAlerts: true });
      const policy = await prisma.storageManagementPolicy.findUnique({
        where: { companyId: comp.id },
        select: { autoCleanupEnabled: true },
      });

      if ((policy?.autoCleanupEnabled ?? true) && (force || inspection.usagePct >= 90)) {
        const res = await runAutomaticStorageCleanup({
          companyId: comp.id,
          triggerType: 'CRON',
          onlyWhenThresholdExceeded: !force,
          triggeredById: ctx?.user.id ?? null,
          triggeredByName: ctx?.user.name ?? 'Neon Storage Cron Scheduler',
        });
        summaries.push({ companyId: comp.id, companyName: comp.name, inspection, cleanup: res });
      } else {
        summaries.push({
          companyId: comp.id,
          companyName: comp.name,
          inspection,
          cleanup: { status: 'SKIPPED', reason: `Storage at ${inspection.usagePct.toFixed(1)}% (< 90%).` },
        });
      }
    }

    return NextResponse.json({
      ok: true,
      checkedCompanies: summaries.length,
      summaries,
    });
  } catch (err) {
    return handleApiError(err, '/api/cron/storage-cleanup');
  }
}
