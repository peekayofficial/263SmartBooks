import { NextRequest, NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { AuthError, getAuthContext } from '@/lib/auth';
import { handleApiError } from '@/lib/api-utils';
import { AdminSecurityService } from '@/lib/services/admin-security-service';

export async function GET(req: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) throw new AuthError('Authentication required.', 401);

    const q = req.nextUrl.searchParams.get('q');
    const companyId = req.nextUrl.searchParams.get('companyId');
    const status = req.nextUrl.searchParams.get('status');
    const limitParam = req.nextUrl.searchParams.get('limit');
    const limit = limitParam ? Number(limitParam) : undefined;

    const data = await AdminSecurityService.listCentralAdminUsers(ctx, {
      q,
      companyId,
      status,
      limit: Number.isFinite(limit) ? limit : undefined,
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err, '/api/admin/users');
  }
}

const createAdminUserSchema = z.object({
  name: z.string().min(2).max(120),
  username: z
    .string()
    .min(3)
    .max(50)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Username may only contain letters, numbers, dots, underscores, or hyphens.'),
  email: z.string().email().optional().nullable().or(z.literal('')),
  phone: z.string().max(40).optional().nullable(),
  password: z.string().min(8).max(128).optional().nullable(),
  generateTempPassword: z.boolean().optional().default(false),
  mustChangePassword: z.boolean().optional(),
  companyId: z.string().optional(),
  role: z.nativeEnum(UserRole).optional(),
  salesCode: z.string().max(20).optional().nullable(),
  branchAccessMode: z.enum(['ALL', 'RESTRICTED']).optional(),
  allowedBranchIds: z.array(z.string()).optional(),
  maxDiscountPct: z.number().min(0).max(100).optional(),
  companyAccesses: z
    .array(
      z.object({
        companyId: z.string(),
        role: z.nativeEnum(UserRole),
        branchAccessMode: z.enum(['ALL', 'RESTRICTED']).optional(),
        allowedBranchIds: z.array(z.string()).optional(),
        maxDiscountPct: z.number().min(0).max(100).optional(),
        isDefault: z.boolean().optional(),
      })
    )
    .optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx) throw new AuthError('Authentication required.', 401);

    const body = createAdminUserSchema.parse(await req.json());
    const result = await AdminSecurityService.createCentralManagedUser(ctx, {
      ...body,
      email: body.email || null,
    });

    return NextResponse.json(result, { status: result.attachedExistingIdentity ? 200 : 201 });
  } catch (err) {
    return handleApiError(err, '/api/admin/users');
  }
}
