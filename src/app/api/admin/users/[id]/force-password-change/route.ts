import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, getAuthContext } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { AdminSecurityService } from '@/lib/services/admin-security-service';

const forceChangeSchema = z.object({
  revokeSessions: z.boolean().optional().default(true),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) throw new AuthError('Authentication required.', 401);

    const { id } = await context.params;
    const body = forceChangeSchema.parse(await req.json().catch(() => ({})));
    const result = await AdminSecurityService.forceUserPasswordChange(ctx, id, body);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, '/api/admin/users/[id]/force-password-change');
  }
}
