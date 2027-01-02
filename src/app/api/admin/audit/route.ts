import { NextRequest, NextResponse } from 'next/server';
import { AuthError, getAuthContext } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { AdminSecurityService } from '@/lib/services/admin-security-service';

export async function GET(req: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) throw new AuthError('Authentication required.', 401);

    const q = req.nextUrl.searchParams.get('q');
    const companyId = req.nextUrl.searchParams.get('companyId');
    const action = req.nextUrl.searchParams.get('action');
    const result = req.nextUrl.searchParams.get('result');
    const limitParam = req.nextUrl.searchParams.get('limit');
    const limit = limitParam ? Number(limitParam) : undefined;

    const logs = await AdminSecurityService.searchSecurityAuditLogs(ctx, {
      q,
      companyId,
      action,
      result,
      limit: Number.isFinite(limit) ? limit : undefined,
    });

    return NextResponse.json({ logs });
  } catch (err) {
    return handleApiError(err, '/api/admin/audit');
  }
}
