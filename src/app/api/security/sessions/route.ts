import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('USER_MANAGEMENT', 'VIEW');
    const sessions = await prisma.userSession.findMany({
      where: { companyId: ctx.company.id },
      include: {
        user: { select: { id: true, username: true, email: true, name: true } },
      },
      orderBy: { lastActivityAt: 'desc' },
      take: 100,
    });

    return NextResponse.json({ sessions });
  } catch (err) {
    return handleApiError(err);
  }
}

const sessionActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('REVOKE_SESSION'), sessionId: z.string() }),
  z.object({ action: z.literal('REVOKE_USER_SESSIONS'), userId: z.string() }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireModuleAuth('USER_MANAGEMENT', 'CONFIGURE');
    const body = sessionActionSchema.parse(await req.json());

    if (body.action === 'REVOKE_SESSION') {
      const target = await prisma.userSession.findFirst({
        where: { id: body.sessionId, companyId: ctx.company.id },
        include: { user: { select: { username: true, email: true } } },
      });
      if (!target) {
        return NextResponse.json({ error: 'Session not found.' }, { status: 404 });
      }
      await prisma.userSession.update({
        where: { id: target.id },
        data: {
          revokedAt: new Date(),
          revokedReason: `Terminated by ${ctx.user.username ?? ctx.user.name}`,
        },
      });
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        username: ctx.user.username,
        userName: ctx.user.name,
        sessionId: ctx.sessionId,
        ipAddress: ctx.ipAddress,
        module: 'USER_MANAGEMENT',
        action: 'TERMINATE_SESSION',
        entityType: 'UserSession',
        entityId: target.id,
        reference: target.user.username ?? target.user.email,
      });
      return NextResponse.json({ ok: true });
    }

    await prisma.userSession.updateMany({
      where: { companyId: ctx.company.id, userId: body.userId, revokedAt: null },
      data: {
        revokedAt: new Date(),
        revokedReason: `All sessions terminated by ${ctx.user.username ?? ctx.user.name}`,
      },
    });
    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'USER_MANAGEMENT',
      action: 'TERMINATE_ALL_USER_SESSIONS',
      entityType: 'User',
      entityId: body.userId,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
