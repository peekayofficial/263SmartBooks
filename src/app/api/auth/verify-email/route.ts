import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getAuthContext, setSessionCookie } from '@/lib/auth';
import { sha256Hex } from '@/lib/crypto';
import { recordAudit } from '@/lib/audit';
import { handleApiError } from '@/lib/api-utils';
import {
  issueAndSendVerificationEmail,
  lenientEmailSchema,
  resolvePublicOrigin,
  verifyCodeHashMatch,
} from '@/lib/email-verification';

const verifyActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('VERIFY_CODE'),
    email: lenientEmailSchema,
    code: z.string().min(4).max(12),
  }),
  z.object({
    action: z.literal('VERIFY_TOKEN'),
    token: z.string().min(16),
  }),
  z.object({
    action: z.literal('CHECK_STATUS'),
    email: lenientEmailSchema,
  }),
  z.object({
    action: z.literal('RESEND'),
    email: lenientEmailSchema.optional(),
  }),
]);

async function markUserEmailVerifiedAndOpenSession(user: {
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
    await setSessionCookie({
      userId: user.id,
      companyId: user.companyId,
      email: user.email,
      name: user.name,
      username: user.username,
    });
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
      include: { companyUsers: { orderBy: { isDefault: 'desc' }, take: 1 } },
    });

    if (!user) {
      if (wantsJson) {
        return NextResponse.json({ error: 'Verification link is invalid or expired.' }, { status: 400 });
      }
      return NextResponse.redirect(new URL('/login?verifyError=expired', req.url));
    }

    const verifiedAt = await markUserEmailVerifiedAndOpenSession({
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
        companyId: user.companyUsers[0]?.companyId ?? null,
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

    if (body.action === 'CHECK_STATUS') {
      const email = body.email.toLowerCase().trim();
      const user = await prisma.user.findUnique({
        where: { email },
        include: { companyUsers: { orderBy: { isDefault: 'desc' }, take: 1 } },
      });
      if (!user) {
        return NextResponse.json(
          { ok: false, verified: false, error: 'Account not found for that email.' },
          { status: 404 }
        );
      }
      if (!user.emailVerifiedAt) {
        return NextResponse.json(
          {
            ok: false,
            verified: false,
            error: `Email (${email}) is NOT verified yet. Open your inbox and click the verification link or enter the 6-digit code.`,
          },
          { status: 403 }
        );
      }
      const companyId = user.companyUsers[0]?.companyId ?? null;
      if (companyId) {
        await setSessionCookie({
          userId: user.id,
          companyId,
          email: user.email,
          name: user.name,
          username: user.username,
        });
      }
      return NextResponse.json({
        ok: true,
        verified: true,
        email: user.email,
        companyId,
        emailVerifiedAt: user.emailVerifiedAt.toISOString(),
      });
    }

    if (body.action === 'VERIFY_TOKEN') {
      const tokenPrefix = `${sha256Hex(body.token.trim())}:`;
      const user = await prisma.user.findFirst({
        where: {
          emailVerifyTokenHash: { startsWith: tokenPrefix },
          emailVerifyExpiresAt: { gt: now },
        },
        include: { companyUsers: { orderBy: { isDefault: 'desc' }, take: 1 } },
      });
      if (!user) {
        return NextResponse.json(
          { error: 'Verification link is invalid or has expired. Please request a new confirmation email.' },
          { status: 400 }
        );
      }

      const verifiedAt = await markUserEmailVerifiedAndOpenSession({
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
        companyId: user.companyUsers[0]?.companyId ?? null,
        emailVerifiedAt: verifiedAt.toISOString(),
      });
    }

    if (body.action === 'VERIFY_CODE') {
      const email = body.email.toLowerCase().trim();
      const user = await prisma.user.findUnique({
        where: { email },
        include: { companyUsers: { orderBy: { isDefault: 'desc' }, take: 1 } },
      });
      if (!user) {
        return NextResponse.json({ error: 'Account not found for that email address.' }, { status: 404 });
      }
      const companyId = user.companyUsers[0]?.companyId ?? null;
      if (user.emailVerifiedAt) {
        if (companyId) {
          await setSessionCookie({
            userId: user.id,
            companyId,
            email: user.email,
            name: user.name,
            username: user.username,
          });
        }
        return NextResponse.json({
          ok: true,
          verified: true,
          email: user.email,
          companyId,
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

      const verifiedAt = await markUserEmailVerifiedAndOpenSession({
        id: user.id,
        email: user.email,
        username: user.username,
        name: user.name,
        companyId,
      });

      return NextResponse.json({
        ok: true,
        verified: true,
        email: user.email,
        companyId,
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
        : delivery.error ||
          `Generated verification code for ${user.email}, but external email transport is not configured yet.`,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
