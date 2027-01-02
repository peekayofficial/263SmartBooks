import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, getAuthContext } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { AdminSecurityService } from '@/lib/services/admin-security-service';

const deactivateSchema = z.object({
  suspendDays: z.number().int().min(0).max(3650).optional(),
  reason: z.string().max(240).optional().nullable(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) throw new AuthError('Authentication required.', 401);

    const { id } = await context.params;
    const body = deactivateSchema.parse(await req.json().catch(() => ({})));
    const result = await AdminSecurityService.activateOrDeactivateUser(ctx, id, false, body);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, '/api/admin/users/[id]/deactivate');
  }
}
