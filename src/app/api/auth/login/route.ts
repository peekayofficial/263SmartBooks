import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { setSessionCookie, verifyPassword } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

const loginSchema = z
  .object({
    identifier: z.string().min(1).optional(),
    email: z.string().min(1).optional(),
    password: z.string().min(1),
    companyId: z.string().optional(),
  })
  .refine((v) => Boolean(v.identifier || v.email), {
    message: 'Username or email is required.',
  });

export async function POST(req: NextRequest) {
  try {
    const body = loginSchema.parse(await req.json());
    const lookup = (body.identifier || body.email || '').toLowerCase().trim();
    const user = await prisma.user.findFirst({
      where: {
        OR: [{ email: lookup }, { username: lookup }],
      },
      include: {
        companyUsers: {
          include: { company: true },
          orderBy: { isDefault: 'desc' },
        },
      },
    });

    if (!user || !user.isActive) {
      return NextResponse.json({ error: 'Invalid credentials or inactive account.' }, { status: 401 });
    }

    const valid = await verifyPassword(body.password, user.passwordHash);
    if (!valid) {
      return NextResponse.json({ error: 'Invalid credentials.' }, { status: 401 });
    }

    const membership = body.companyId
      ? user.companyUsers.find((cu) => cu.companyId === body.companyId)
      : user.companyUsers[0];

    if (!membership) {
      return NextResponse.json({ error: 'No company access configured for this user.' }, { status: 403 });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    await setSessionCookie({
      userId: user.id,
      companyId: membership.companyId,
      email: user.email,
      name: user.name,
    });

    await recordAudit({
      companyId: membership.companyId,
      userId: user.id,
      userName: user.name,
      action: 'LOGIN',
      entityType: 'User',
      entityId: user.id,
      reference: user.email,
      details: { role: membership.role },
    });

    return NextResponse.json({
      user: { id: user.id, username: user.username, email: user.email, name: user.name },
      companyId: membership.companyId,
      companyName: membership.company.name,
      role: membership.role,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
