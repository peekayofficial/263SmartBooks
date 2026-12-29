import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getAuthContext } from '@/lib/auth';
import { sha256Hex } from '@/lib/crypto';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';
import {
  issueAndSendVerificationEmail,
  resolvePublicOrigin,
  verifyCodeHashMatch,
} from '@/lib/email-verification';

const verifyActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('VERIFY_CODE'),
    email: z.string().email(),
    code: z.string().min(4).max(12),
  }),
  z.object({
    action: z.literal('VERIFY_TOKEN'),
    token: z.string().min(16),
  }),
  z.object({
    action: z.literal('RESEND'),
    email: z.string().email().optional(),
  }),
]);

async function markUserEmailVerified(user: {
  id: string;
  email: string;
  username: string | null;
  name: string;
  companyId: string | null;
}) {
  const verifiedAt = new Date();
  await prisma.user.update({
    where: { id: user.id },
    data: {
      emailVerifiedAt: verifiedAt,
      emailVerifyTokenHash: null,
      emailVerifyExpiresAt: null,
    },
  });

  if (user.companyId) {
    await recordAudit({
      companyId: user.companyId,
      userId: user.id,
      username: user.username,
      userName: user.name,
      module: 'SECURITY',
      action: 'EMAIL_VERIFIED',
      entityType: 'User',
      entityId: user.id,
      reference: user.email,
    });
  }
  return verifiedAt;
}

export async function GET(req: NextRequest) {
  try {
    const token = req.nextUrl.searchParams.get('token')?.trim() || '';
    const wantsJson = req.nextUrl.searchParams.get('format') === 'json';

    if (!token || token.length < 16) {
      if (wantsJson) {
        return NextResponse.json({ error: 'Invalid verification token.' }, { status: 400 });
      }
      return NextResponse.redirect(new URL('/login?verifyError=invalid', req.url));
    }

    const tokenPrefix = `${sha256Hex(token)}:`;
    const now = new Date();
    const user = await prisma.user.findFirst({
      where: {
        emailVerifyTokenHash: { startsWith: tokenPrefix },
        emailVerifyExpiresAt: { gt: now },
      },
      include: { companyUsers: { take: 1 } },
    });

    if (!user) {
      if (wantsJson) {
        return NextResponse.json({ error: 'Verification link is invalid or expired.' }, { status: 400 });
      }
      return NextResponse.redirect(new URL('/login?verifyError=expired', req.url));
    }

    const verifiedAt = await markUserEmailVerified({
      id: user.id,
      email: user.email,
      username: user.username,
      name: user.name,
      companyId: user.companyUsers[0]?.companyId ?? null,
    });

    if (wantsJson) {
      return NextResponse.json({
        ok: true,
        verified: true,
        email: user.email,
        emailVerifiedAt: verifiedAt.toISOString(),
      });
    }

    return NextResponse.redirect(
      new URL(`/login?verified=1&email=${encodeURIComponent(user.email)}`, req.url)
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = verifyActionSchema.parse(await req.json());
    const now = new Date();

    if (body.action === 'VERIFY_TOKEN') {
      const tokenPrefix = `${sha256Hex(body.token.trim())}:`;
      const user = await prisma.user.findFirst({
        where: {
          emailVerifyTokenHash: { startsWith: tokenPrefix },
          emailVerifyExpiresAt: { gt: now },
        },
        include: { companyUsers: { take: 1 } },
      });
      if (!user) {
        return NextResponse.json(
          { error: 'Verification link is invalid or has expired. Please request a new confirmation email.' },
          { status: 400 }
        );
      }

      const verifiedAt = await markUserEmailVerified({
        id: user.id,
        email: user.email,
        username: user.username,
        name: user.name,
        companyId: user.companyUsers[0]?.companyId ?? null,
      });

      return NextResponse.json({
        ok: true,
        verified: true,
        email: user.email,
        emailVerifiedAt: verifiedAt.toISOString(),
      });
    }

    if (body.action === 'VERIFY_CODE') {
      const email = body.email.toLowerCase().trim();
      const user = await prisma.user.findUnique({
        where: { email },
        include: { companyUsers: { take: 1 } },
      });
      if (!user) {
        return NextResponse.json({ error: 'Account not found for that email address.' }, { status: 404 });
      }
      if (user.emailVerifiedAt) {
        return NextResponse.json({
          ok: true,
          verified: true,
          email: user.email,
          emailVerifiedAt: user.emailVerifiedAt.toISOString(),
        });
      }
      if (!user.emailVerifyExpiresAt || user.emailVerifyExpiresAt <= now) {
        return NextResponse.json(
          { error: 'Verification code has expired. Click "Send confirmation email again" for a new code.' },
          { status: 400 }
        );
      }
      if (!verifyCodeHashMatch(user.emailVerifyTokenHash, email, body.code)) {
        return NextResponse.json(
          { error: 'Incorrect 6-digit verification code. Check your email or resend a new code.' },
          { status: 400 }
        );
      }

      const verifiedAt = await markUserEmailVerified({
        id: user.id,
        email: user.email,
        username: user.username,
        name: user.name,
        companyId: user.companyUsers[0]?.companyId ?? null,
      });

      return NextResponse.json({
        ok: true,
        verified: true,
        email: user.email,
        emailVerifiedAt: verifiedAt.toISOString(),
      });
    }

    // RESEND verification email
    const ctx = await getAuthContext();
    const targetEmail = (body.email || ctx?.user.email || '').toLowerCase().trim();
    if (!targetEmail) {
      return NextResponse.json({ error: 'Email address is required.' }, { status: 400 });
    }

    const user = await prisma.user.findUnique({
      where: { email: targetEmail },
      include: {
        companyUsers: {
          include: { company: true },
          take: 1,
        },
      },
    });

    if (!user || !user.companyUsers[0]) {
      return NextResponse.json(
        { error: 'No pending shop account found for this email address.' },
        { status: 404 }
      );
    }

    if (user.emailVerifiedAt) {
      return NextResponse.json({
        ok: true,
        alreadyVerified: true,
        dispatched: true,
        emailVerifiedAt: user.emailVerifiedAt.toISOString(),
        message: 'Email address is already verified.',
      });
    }

    const comp = user.companyUsers[0].company;
    const origin = resolvePublicOrigin(req);
    const delivery = await issueAndSendVerificationEmail({
      userId: user.id,
      companyId: comp.id,
      companyName: comp.tradingName || comp.name,
      email: user.email,
      userName: user.name,
      origin,
      joinCode: comp.shopJoinCode,
    });

    return NextResponse.json({
      ok: true,
      dispatched: delivery.dispatched,
      provider: delivery.provider,
      error: delivery.error,
      expiresAt: delivery.expiresAt,
      message: delivery.dispatched
        ? `Verification link & 6-digit code sent to ${user.email}.`
        : `Generated a new verification code for ${user.email}, but external SMTP/Resend transport is not yet configured on the server.`,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
