import { NextRequest, NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { AuthError, getAuthContext } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { AdminSecurityService } from '@/lib/services/admin-security-service';

const patchAdminUserSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  username: z
    .string()
    .min(3)
    .max(50)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
  email: z.string().email().optional(),
  phone: z.string().max(40).nullable().optional(),
  salesCode: z.string().max(20).nullable().optional(),
  loginEnabled: z.boolean().optional(),
  allowConcurrentSessions: z.boolean().optional(),
  unlockAccount: z.boolean().optional(),
  suspendDays: z.number().int().min(0).max(3650).optional(),
  suspensionReason: z.string().max(240).nullable().optional(),
  companyId: z.string().optional(),
  role: z.nativeEnum(UserRole).optional(),
  revokeCompanyId: z.string().optional(),
  branchAccessMode: z.enum(['ALL', 'RESTRICTED']).optional(),
  allowedBranchIds: z.array(z.string()).optional(),
  maxDiscountPct: z.number().min(0).max(100).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) throw new AuthError('Authentication required.', 401);

    const { id } = await context.params;
    const body = patchAdminUserSchema.parse(await req.json());
    const result = await AdminSecurityService.updateCentralManagedUser(ctx, id, body);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, '/api/admin/users/[id]');
  }
}
