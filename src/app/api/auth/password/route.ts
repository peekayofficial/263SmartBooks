import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getAuthContext, hashPassword, verifyPassword } from '@/lib/auth';
import { validateStrongPassword } from '@/lib/security';
import { generateSecureToken, sha256Hex } from '@/lib/crypto';
import { recordAudit } from '@/lib/audit';
import { sendAppEmail } from '@/lib/mailer';
import { handleApiError } from '@/lib/api-utils';
import {
  ensurePasswordNotReused,
  recordPasswordHistoryEntry,
  recordSecurityAudit,
} from '@/lib/services/admin-security-service';

const passwordActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('CHANGE_PASSWORD'),
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128),
  }),
  z.object({
    action: z.literal('REQUEST_RESET'),
    identifier: z.string().min(1),
  }),
  z.object({
    action: z.literal('CONFIRM_RESET'),
    token: z.string().min(16),
    newPassword: z.string().min(8).max(128),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const body = passwordActionSchema.parse(await req.json());

    if (body.action === 'CHANGE_PASSWORD') {
      const ctx = await getAuthContext();
      if (!ctx) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

      const pwdCheck = validateStrongPassword(body.newPassword);
      if (!pwdCheck.valid) {
        return NextResponse.json(
          { error: `Weak password: ${pwdCheck.errors.join(', ')}` },
          { status: 400 }
        );
      }

      const user = await prisma.user.findUnique({ where: { id: ctx.user.id } });
      if (!user) return NextResponse.json({ error: 'User not found.' }, { status: 404 });

      const ok = await verifyPassword(body.currentPassword, user.passwordHash);
      if (!ok) {
        return NextResponse.json({ error: 'Current password is incorrect.' }, { status: 401 });
      }

      await ensurePasswordNotReused({
        userId: user.id,
        candidatePassword: body.newPassword,
        currentPasswordHash: user.passwordHash,
      });

      const passwordHash = await hashPassword(body.newPassword);
      const now = new Date();
      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: {
            passwordHash,
            credentialVaultEncrypted: null,
            passwordChangedAt: now,
            mustChangePassword: false,
            failedLoginAttempts: 0,
            lockedUntil: null,
          },
        });
        await recordPasswordHistoryEntry(tx, {
          userId: user.id,
          passwordHash,
          changedByUserId: ctx.user.id,
          changeReason: user.mustChangePassword ? 'FORCED_CHANGE_COMPLETED' : 'USER_SELF_CHANGE',
        });
        // Invalidate all other active sessions on password change
        await tx.userSession.updateMany({
          where: {
            userId: user.id,
            revokedAt: null,
            ...(ctx.sessionId ? { id: { not: ctx.sessionId } } : {}),
          },
          data: {
            revokedAt: now,
            revokedReason: 'Password changed — stale sessions invalidated',
          },
        });
      });

      await recordSecurityAudit({
        actorUserId: ctx.user.id,
        actorName: ctx.user.name,
        actorRole: ctx.role,
        targetUserId: user.id,
        targetUsername: user.username ?? user.email,
        companyId: ctx.company.id,
        companyName: ctx.company.name,
        action: 'PASSWORD_CHANGED',
        ipAddress: ctx.ipAddress,
        deviceUid: ctx.deviceUid,
        sessionId: ctx.sessionId,
      });

      return NextResponse.json({ ok: true });
    }

    if (body.action === 'REQUEST_RESET') {
      const lookup = body.identifier.toLowerCase().trim();
      const user = await prisma.user.findFirst({
        where: { OR: [{ email: lookup }, { username: lookup }] },
        include: { companyUsers: { take: 1 } },
      });

      // Always return generic OK to avoid leaking account existence in production,
      // while admins can also trigger resets from Security Center
      if (!user) {
        return NextResponse.json({ ok: true, message: 'If the account exists, reset instructions were generated.' });
      }

      const rawToken = generateSecureToken(24);
      const tokenHash = sha256Hex(rawToken);
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt: new Date(Date.now() + 1000 * 60 * 30),
        },
      });

      if (user.email) {
        await sendAppEmail({
          to: user.email,
          subject: '263 Smart Books — Password Reset Token',
          text: [
            `Hello ${user.name},`,
            '',
            'A password reset was requested for your 263 Smart Books account.',
            `Your Reset Token (valid for 30 minutes): ${rawToken}`,
            '',
            'If you did not request this, you can safely ignore this message.',
          ].join('\n'),
          companyId: user.companyUsers[0]?.companyId,
          userId: user.id,
          userName: user.name,
          action: 'PASSWORD_RESET_EMAIL',
        });
      }

      if (user.companyUsers[0]) {
        await recordAudit({
          companyId: user.companyUsers[0].companyId,
          userId: user.id,
          username: user.username,
          userName: user.name,
          module: 'SECURITY',
          action: 'PASSWORD_RESET_REQUESTED',
          entityType: 'User',
          entityId: user.id,
          reference: user.username ?? user.email,
        });
      }

      return NextResponse.json({
        ok: true,
        message: 'If the account exists, reset instructions were generated.',
      });
    }

    // CONFIRM_RESET
    const pwdCheck = validateStrongPassword(body.newPassword);
    if (!pwdCheck.valid) {
      return NextResponse.json(
        { error: `Weak password: ${pwdCheck.errors.join(', ')}` },
        { status: 400 }
      );
    }

    const tokenHash = sha256Hex(body.token);
    const resetRec = await prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: { include: { companyUsers: { take: 1 } } } },
    });
    if (!resetRec || resetRec.usedAt || resetRec.expiresAt < new Date()) {
      return NextResponse.json({ error: 'Invalid or expired password reset token.' }, { status: 400 });
    }

    await ensurePasswordNotReused({
      userId: resetRec.userId,
      candidatePassword: body.newPassword,
      currentPasswordHash: resetRec.user.passwordHash,
    });

    const passwordHash = await hashPassword(body.newPassword);
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: resetRec.userId },
        data: {
          passwordHash,
          credentialVaultEncrypted: null,
          failedLoginAttempts: 0,
          lockedUntil: null,
          passwordChangedAt: now,
          mustChangePassword: false,
        },
      });
      await recordPasswordHistoryEntry(tx, {
        userId: resetRec.userId,
        passwordHash,
        changedByUserId: resetRec.issuedByAdminId ?? resetRec.userId,
        changeReason: 'RESET_TOKEN_CONFIRMATION',
      });
      await tx.passwordResetToken.update({
        where: { id: resetRec.id },
        data: { usedAt: now },
      });
      await tx.userSession.updateMany({
        where: { userId: resetRec.userId, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'Password reset' },
      });
    });

    await recordSecurityAudit({
      actorUserId: resetRec.userId,
      actorName: resetRec.user.name,
      actorRole: 'SELF',
      targetUserId: resetRec.userId,
      targetUsername: resetRec.user.username ?? resetRec.user.email,
      companyId: resetRec.user.companyUsers[0]?.companyId ?? null,
      action: 'PASSWORD_RESET_COMPLETED',
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
