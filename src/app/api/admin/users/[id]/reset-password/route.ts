import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, getAuthContext } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { resolvePublicOrigin } from '@/lib/email-verification';
import { AdminSecurityService } from '@/lib/services/admin-security-service';

const resetPasswordSchema = z.object({
  mode: z.enum(['TEMP_PASSWORD', 'RESET_LINK']).optional().default('TEMP_PASSWORD'),
  customTemporaryPassword: z.string().min(8).max(128).optional().nullable(),
  forceChangeOnLogin: z.boolean().optional().default(true),
  revokeSessions: z.boolean().optional().default(true),
  expiryMinutes: z.number().int().min(5).max(1440).optional().default(30),
  sendEmail: z.boolean().optional().default(false),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) throw new AuthError('Authentication required.', 401);

    const { id } = await context.params;
    const raw = await req.json().catch(() => ({}));
    const body = resetPasswordSchema.parse(raw);

    const result = await AdminSecurityService.adminResetUserPassword(ctx, id, {
      ...body,
      originUrl: resolvePublicOrigin(req),
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, '/api/admin/users/[id]/reset-password');
  }
}
