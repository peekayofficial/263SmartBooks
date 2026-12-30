import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { generateSecureToken, sha256Hex } from '@/lib/crypto';
import { sendAppEmail, type SendAppEmailResult } from '@/lib/mailer';
import { SUPPORT_CONTACT } from '@/lib/plans';

/**
 * Universal email schema accepting all valid TLDs (.com, .zw, .co.zw, .ac.zw, .org, etc.)
 * and automatically trimming/lowercasing surrounding spaces.
 */
export const lenientEmailSchema = z.preprocess(
  (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v),
  z
    .string()
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, 'Enter a valid email address (e.g. name@company.co.zw or you@gmail.com).')
);

export function buildEmailVerificationBundle(email: string): {
  rawToken: string;
  code: string;
  storedHash: string;
  expiresAt: Date;
} {
  const normalizedEmail = email.toLowerCase().trim();
  const rawToken = generateSecureToken(24);
  const code = String(crypto.randomInt(100000, 999999));
  const storedHash = `${sha256Hex(rawToken)}:${sha256Hex(`${normalizedEmail}:${code}`)}`;
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return { rawToken, code, storedHash, expiresAt };
}

export function resolvePublicOrigin(req: NextRequest): string {
  const fwdHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const fwdProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'https';
  if (fwdHost) {
    return `${fwdProto}://${fwdHost}`;
  }
  const host = req.headers.get('host')?.trim();
  if (host) {
    const proto = host.includes('localhost') || host.startsWith('127.') ? 'http' : 'https';
    return `${proto}://${host}`;
  }
  return req.nextUrl?.origin || 'https://www.263smartbooks.co.zw';
}

export function verifyTokenHashMatch(storedHash: string | null | undefined, rawToken: string): boolean {
  if (!storedHash || !rawToken) return false;
  const [tokenPart] = storedHash.split(':');
  if (!tokenPart) return false;
  return tokenPart === sha256Hex(rawToken.trim());
}

export function verifyCodeHashMatch(
  storedHash: string | null | undefined,
  email: string,
  code: string
): boolean {
  if (!storedHash || !email || !code) return false;
  const parts = storedHash.split(':');
  if (parts.length < 2) return false;
  const normalizedEmail = email.toLowerCase().trim();
  const normalizedCode = code.trim();
  return parts[1] === sha256Hex(`${normalizedEmail}:${normalizedCode}`);
}

export async function issueAndSendVerificationEmail(params: {
  userId: string;
  companyId: string;
  companyName: string;
  email: string;
  userName: string;
  origin: string;
  joinCode?: string | null;
  docPrefixes?: string | null;
  planNote?: string | null;
}): Promise<SendAppEmailResult & { expiresAt: string; verifyUrl: string }> {
  const bundle = buildEmailVerificationBundle(params.email);

  await prisma.user.update({
    where: { id: params.userId },
    data: {
      emailVerifyTokenHash: bundle.storedHash,
      emailVerifyExpiresAt: bundle.expiresAt,
    },
  });

  const cleanOrigin = params.origin.replace(/\/+$/, '');
  const verifyUrl = `${cleanOrigin}/api/auth/verify-email?token=${encodeURIComponent(bundle.rawToken)}`;

  const html = `
<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#eef2f7;font-family:Segoe UI,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #cbd5e1;">
    <div style="background:linear-gradient(90deg,#0b1736 0%,#122b66 55%,#1d4ed8 100%);padding:22px 24px;color:#ffffff;">
      <div style="font-size:18px;font-weight:800;letter-spacing:-0.01em;">263 Smart Books</div>
      <div style="font-size:12px;color:#bfdbfe;margin-top:4px;">Verify your shop email address</div>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;">
      <p style="margin-top:0;">Hello <strong>${params.userName}</strong>,</p>
      <p>Thank you for registering <strong>${params.companyName}</strong> on <strong>263 Smart Books</strong>. Please confirm your email address using either button or verification code below (valid for 24 hours):</p>
      <div style="margin:20px 0;text-align:center;">
        <a href="${verifyUrl}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:10px;font-size:14px;">Verify Email Address</a>
      </div>
      <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:14px;text-align:center;margin:16px 0;">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#1e40af;font-weight:700;">6-Digit Verification Code</div>
        <div style="font-size:26px;font-weight:900;letter-spacing:6px;color:#0f172a;margin-top:4px;font-family:monospace;">${bundle.code}</div>
      </div>
      ${
        params.joinCode || params.docPrefixes || params.planNote
          ? `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px 14px;font-size:12px;color:#334155;">
              ${params.joinCode ? `<div><strong>Staff Join Code:</strong> ${params.joinCode}</div>` : ''}
              ${params.docPrefixes ? `<div><strong>Document Prefixes:</strong> ${params.docPrefixes}</div>` : ''}
              ${params.planNote ? `<div><strong>Active Plan:</strong> ${params.planNote}</div>` : ''}
            </div>`
          : ''
      }
      <p style="font-size:12px;color:#64748b;margin-top:18px;">If the button does not work, open this link in your browser:<br/><a href="${verifyUrl}" style="color:#1d4ed8;word-break:break-all;">${verifyUrl}</a></p>
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:18px 0;"/>
      <p style="font-size:12px;color:#64748b;margin-bottom:0;">Need help or an 18-digit licence PIN? Contact Admin on <strong>${SUPPORT_CONTACT.helplineDisplay}</strong> (${SUPPORT_CONTACT.email}).</p>
    </div>
  </div>
</body>
</html>`.trim();

  const text = [
    `Hello ${params.userName},`,
    '',
    `Welcome to 263 Smart Books! Confirm your email address for "${params.companyName}":`,
    '',
    `Verification Link (24h): ${verifyUrl}`,
    `6-Digit Verification Code: ${bundle.code}`,
    '',
    params.joinCode ? `Join Code for Staff: ${params.joinCode}` : '',
    params.docPrefixes ? `Document Prefix: ${params.docPrefixes}` : '',
    params.planNote ? `Active Plan: ${params.planNote}` : '',
    '',
    `For 18-digit licence PINs or help, contact Admin on ${SUPPORT_CONTACT.helplineDisplay} (${SUPPORT_CONTACT.email}).`,
    `WhatsApp Community: ${SUPPORT_CONTACT.whatsappGroupUrl}`,
  ]
    .filter((l) => l !== '')
    .join('\n');

  const emailResult = await sendAppEmail({
    to: params.email,
    subject: `Verify your 263 Smart Books email — ${params.companyName} (Code: ${bundle.code})`,
    text,
    html,
    companyId: params.companyId,
    userId: params.userId,
    userName: params.userName,
    action: 'CONFIRMATION_EMAIL_NEW_COMPANY',
  });

  return {
    ...emailResult,
    expiresAt: bundle.expiresAt.toISOString(),
    verifyUrl,
  };
}
