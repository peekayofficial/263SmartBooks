import { NextResponse } from 'next/server';
import { clearSessionCookie, getAuthContext } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';

export async function POST() {
  const ctx = await getAuthContext();
  if (ctx) {
    await recordAudit({
      companyId: ctx.company.id,
      userId: ctx.user.id,
      username: ctx.user.username,
      userName: ctx.user.name,
      sessionId: ctx.sessionId,
      ipAddress: ctx.ipAddress,
      module: 'SECURITY',
      action: 'LOGOUT',
      entityType: 'User',
      entityId: ctx.user.id,
      reference: ctx.user.username ?? ctx.user.email,
    });
  }
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
}
