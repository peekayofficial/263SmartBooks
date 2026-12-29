import { NextRequest, NextResponse } from 'next/server';
import { getAuthContext } from '@/lib/auth';
import { dispatchDaily5PmSalesMessages } from '@/lib/daily-sales-broadcast';
import { handleApiError } from '@/lib/api-utils';

function isAuthorizedCron(req: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.get('authorization') || '';
  if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
    return true;
  }
  // Vercel Cron invokes GET with x-vercel-cron header
  if (req.headers.get('x-vercel-cron')) {
    return true;
  }
  return false;
}

/**
 * Scheduled daily at 15:00 UTC (17:00 / 5:00 PM Africa/Harare CAT) via vercel.json crons.
 * Dispatches today's sales summary message to every signed-in company.
 */
export async function GET(req: NextRequest) {
  try {
    const cronOk = isAuthorizedCron(req);
    const ctx = cronOk ? null : await getAuthContext();
    if (!cronOk && !ctx?.isPlatformAdmin) {
      return NextResponse.json({ error: 'Unauthorized cron or admin access required.' }, { status: 401 });
    }

    const force = req.nextUrl.searchParams.get('force') === 'true';
    const summary = await dispatchDaily5PmSalesMessages({
      triggeredByUserId: ctx?.user.id,
      triggeredByName: ctx?.user.name ?? 'Vercel 5PM Scheduler',
      forceEmailResend: force,
    });
    return NextResponse.json({ ok: true, ...summary });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx?.isPlatformAdmin) {
      return NextResponse.json({ error: 'Platform Administrator authorization required.' }, { status: 403 });
    }
    const body = (await req.json().catch(() => ({}))) as {
      targetCompanyId?: string;
      force?: boolean;
    };
    const summary = await dispatchDaily5PmSalesMessages({
      targetCompanyId: body.targetCompanyId,
      triggeredByUserId: ctx.user.id,
      triggeredByName: ctx.user.name,
      forceEmailResend: body.force ?? true,
    });
    return NextResponse.json({ ok: true, ...summary });
  } catch (err) {
    return handleApiError(err);
  }
}
