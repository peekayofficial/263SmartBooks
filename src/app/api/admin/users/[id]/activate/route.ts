import { NextRequest, NextResponse } from 'next/server';
import { AuthError, getAuthContext } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { AdminSecurityService } from '@/lib/services/admin-security-service';

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) throw new AuthError('Authentication required.', 401);

    const { id } = await context.params;
    const result = await AdminSecurityService.activateOrDeactivateUser(ctx, id, true);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, '/api/admin/users/[id]/activate');
  }
}
