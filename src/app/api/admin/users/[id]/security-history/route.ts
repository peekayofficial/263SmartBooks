import { NextRequest, NextResponse } from 'next/server';
import { AuthError, getAuthContext } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { AdminSecurityService } from '@/lib/services/admin-security-service';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) throw new AuthError('Authentication required.', 401);

    const { id } = await context.params;
    const history = await AdminSecurityService.getUserSecurityHistory(ctx, id);
    return NextResponse.json(history);
  } catch (err) {
    return handleApiError(err, '/api/admin/users/[id]/security-history');
  }
}
