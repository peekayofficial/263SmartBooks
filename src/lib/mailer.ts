import nodemailer from 'nodemailer';
import { prisma } from '@/lib/prisma';
import { decryptPayload, encryptPayload } from '@/lib/crypto';
import { recordAudit } from '@/lib/audit';

export interface SendAppEmailParams {
  to: string;
  subject: string;
  text: string;
  html?: string;
  companyId?: string;
  action?: string;
  userId?: string;
  userName?: string;
  attachmentBase64?: string;
  attachmentFilename?: string;
}

export interface SendAppEmailResult {
  dispatched: boolean;
  provider: 'RESEND' | 'SMTP' | 'WEBHOOK' | 'LOG_ONLY';
  error?: string;
}

export interface StoredPlatformMailConfig {
  mode: 'RESEND' | 'GMAIL_SMTP' | 'CUSTOM_SMTP';
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  smtpPass?: string;
  fromEmail?: string;
  resendApiKey?: string;
}

export interface ResolvedMailStatus {
  configured: boolean;
  source: 'ENV' | 'DB' | 'NONE';
  provider: 'RESEND' | 'SMTP' | 'WEBHOOK' | 'NONE';
  senderEmail: string | null;
  mode: 'RESEND' | 'GMAIL_SMTP' | 'CUSTOM_SMTP' | 'NONE';
  smtpHost?: string;
  smtpPort?: number;
}

export async function getStoredPlatformMailConfig(): Promise<StoredPlatformMailConfig | null> {
  try {
    const rec = await prisma.company.findFirst({
      where: { mailConfigEncrypted: { not: null } },
      orderBy: [{ slug: 'desc' }, { createdAt: 'asc' }],
      select: { mailConfigEncrypted: true },
    });
    if (!rec?.mailConfigEncrypted) return null;
    const raw = decryptPayload(rec.mailConfigEncrypted);
    const parsed = JSON.parse(raw) as StoredPlatformMailConfig;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function savePlatformMailConfig(config: StoredPlatformMailConfig): Promise<void> {
  const target =
    (await prisma.company.findUnique({ where: { slug: 'zambezi-hardware' }, select: { id: true } })) ??
    (await prisma.company.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } }));
  if (!target) {
    throw new Error('Primary company record not found to store mail configuration.');
  }
  const encrypted = encryptPayload(JSON.stringify(config));
  await prisma.company.update({
    where: { id: target.id },
    data: { mailConfigEncrypted: encrypted },
  });
}

function resolveEnvSmtp() {
  const user =
    process.env.SMTP_USER?.trim() ||
    process.env.GMAIL_USER?.trim() ||
    (process.env.SMTP_PASS?.trim() || process.env.GMAIL_APP_PASSWORD?.trim()
      ? '263smartbooks@gmail.com'
      : undefined);
  const pass = process.env.SMTP_PASS?.trim() || process.env.GMAIL_APP_PASSWORD?.trim();
  const host = process.env.SMTP_HOST?.trim() || (user ? 'smtp.gmail.com' : undefined);
  const port = Number(process.env.SMTP_PORT || '465');
  const secure =
    process.env.SMTP_SECURE !== undefined ? process.env.SMTP_SECURE === 'true' : port === 465;
  const from =
    process.env.SMTP_FROM?.trim() ||
    (user ? `263 Smart Books <${user}>` : '263 Smart Books <263smartbooks@gmail.com>');

  if (!host || !user || !pass) return null;
  return { host, port, secure, user, pass, from };
}

export async function getMailTransportStatus(): Promise<ResolvedMailStatus> {
  const envResend = process.env.RESEND_API_KEY?.trim();
  if (envResend) {
    return {
      configured: true,
      source: 'ENV',
      provider: 'RESEND',
      mode: 'RESEND',
      senderEmail: process.env.RESEND_FROM_EMAIL || 'no-reply@263smartbooks.co.zw',
    };
  }
  const envSmtp = resolveEnvSmtp();
  if (envSmtp) {
    return {
      configured: true,
      source: 'ENV',
      provider: 'SMTP',
      mode: envSmtp.host.includes('gmail') ? 'GMAIL_SMTP' : 'CUSTOM_SMTP',
      senderEmail: envSmtp.user,
      smtpHost: envSmtp.host,
      smtpPort: envSmtp.port,
    };
  }
  const dbCfg = await getStoredPlatformMailConfig();
  if (dbCfg) {
    if (dbCfg.mode === 'RESEND' && dbCfg.resendApiKey?.trim()) {
      return {
        configured: true,
        source: 'DB',
        provider: 'RESEND',
        mode: 'RESEND',
        senderEmail: dbCfg.fromEmail?.trim() || 'no-reply@263smartbooks.co.zw',
      };
    }
    if (dbCfg.smtpUser?.trim() && dbCfg.smtpPass?.trim()) {
      const host = dbCfg.smtpHost?.trim() || 'smtp.gmail.com';
      const defaultPort = host.includes('gmail') ? 465 : 465;
      return {
        configured: true,
        source: 'DB',
        provider: 'SMTP',
        mode: dbCfg.mode,
        senderEmail: dbCfg.smtpUser.trim(),
        smtpHost: host,
        smtpPort: dbCfg.smtpPort ?? defaultPort,
      };
    }
  }
  if (process.env.WEBHOOK_ALERT_URL?.trim()) {
    return {
      configured: true,
      source: 'ENV',
      provider: 'WEBHOOK',
      mode: 'NONE',
      senderEmail: null,
    };
  }
  return {
    configured: false,
    source: 'NONE',
    provider: 'NONE',
    mode: 'NONE',
    senderEmail: null,
  };
}

/**
 * Dispatches transactional & verification emails via:
 * 1) Environment vars (`RESEND_API_KEY` or `SMTP_USER`+`SMTP_PASS`/`GMAIL_APP_PASSWORD`)
 * 2) Encrypted Platform Admin mail settings stored in DB (Gmail SMTP / Custom SMTP / Resend)
 * 3) `WEBHOOK_ALERT_URL`, with audit-logged fallback when external mail keys are not configured.
 */
export async function sendAppEmail(params: SendAppEmailParams): Promise<SendAppEmailResult> {
  const dbCfg = await getStoredPlatformMailConfig();

  const resendKey =
    process.env.RESEND_API_KEY?.trim() ||
    (dbCfg?.mode === 'RESEND' ? dbCfg.resendApiKey?.trim() : undefined);
  const fromResend =
    process.env.RESEND_FROM_EMAIL ||
    dbCfg?.fromEmail?.trim() ||
    '263 Smart Books <no-reply@263smartbooks.co.zw>';

  const envSmtp = resolveEnvSmtp();
  const dbSmtp =
    dbCfg && dbCfg.mode !== 'RESEND' && dbCfg.smtpUser?.trim() && dbCfg.smtpPass?.trim()
      ? {
          host: dbCfg.smtpHost?.trim() || 'smtp.gmail.com',
          port: Number(dbCfg.smtpPort || 465),
          secure: dbCfg.smtpSecure !== undefined ? dbCfg.smtpSecure : Number(dbCfg.smtpPort || 465) === 465,
          user: dbCfg.smtpUser.trim(),
          pass: dbCfg.smtpPass.trim(),
          from:
            dbCfg.fromEmail?.trim() || `263 Smart Books <${dbCfg.smtpUser.trim()}>`,
        }
      : null;

  const smtp = envSmtp ?? dbSmtp;
  const webhookUrl = process.env.WEBHOOK_ALERT_URL?.trim();

  let dispatched = false;
  let provider: SendAppEmailResult['provider'] = 'LOG_ONLY';
  let errorMsg: string | undefined;

  if (resendKey) {
    try {
      const payload: Record<string, unknown> = {
        from: fromResend,
        to: [params.to],
        subject: params.subject,
        text: params.text,
        html:
          params.html ??
          `<pre style="font-family:sans-serif;white-space:pre-wrap">${params.text}</pre>`,
      };
      if (params.attachmentBase64 && params.attachmentFilename) {
        const cleanB64 = params.attachmentBase64.includes(',')
          ? params.attachmentBase64.split(',').pop() || ''
          : params.attachmentBase64;
        payload.attachments = [
          {
            filename: params.attachmentFilename,
            content: cleanB64,
          },
        ];
      }
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        dispatched = true;
        provider = 'RESEND';
      } else {
        errorMsg = await res.text().catch(() => `HTTP ${res.status}`);
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Resend dispatch failed';
    }
  }

  if (!dispatched && smtp) {
    const attachments =
      params.attachmentBase64 && params.attachmentFilename
        ? [
            {
              filename: params.attachmentFilename,
              content: Buffer.from(
                params.attachmentBase64.includes(',')
                  ? params.attachmentBase64.split(',').pop() || ''
                  : params.attachmentBase64,
                'base64'
              ),
            },
          ]
        : undefined;

    const mailEnvelope = {
      from: smtp.from,
      to: params.to.trim(),
      replyTo: '263smartbooks@gmail.com',
      subject: params.subject,
      text: params.text,
      html:
        params.html ??
        `<pre style="font-family:sans-serif;white-space:pre-wrap">${params.text}</pre>`,
      attachments,
    };

    const tryPorts: { port: number; secure: boolean }[] = [
      { port: smtp.port, secure: smtp.secure },
    ];
    if (smtp.port === 465) {
      tryPorts.push({ port: 587, secure: false });
    } else if (smtp.port === 587) {
      tryPorts.push({ port: 465, secure: true });
    }

    for (const attempt of tryPorts) {
      try {
        const transporter = nodemailer.createTransport({
          host: smtp.host,
          port: attempt.port,
          secure: attempt.secure,
          requireTLS: !attempt.secure,
          connectionTimeout: 8000,
          greetingTimeout: 8000,
          socketTimeout: 10000,
          tls: { rejectUnauthorized: false },
          auth: {
            user: smtp.user,
            pass: smtp.pass,
          },
        });
        await transporter.sendMail(mailEnvelope);
        dispatched = true;
        provider = 'SMTP';
        errorMsg = undefined;
        break;
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : 'SMTP dispatch failed';
      }
    }
  }

  if (!dispatched && webhookUrl) {
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: params.action || 'EMAIL_EVENT',
          to: params.to,
          subject: params.subject,
          text: params.text,
        }),
      });
      if (res.ok) {
        dispatched = true;
        provider = 'WEBHOOK';
        errorMsg = undefined;
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Webhook dispatch failed';
    }
  }

  if (!dispatched && !errorMsg) {
    errorMsg =
      'Email sender not configured yet. Sign in as Platform Admin -> Settings -> Email Delivery to add Gmail App Password or Resend API key.';
  }

  if (params.companyId) {
    try {
      await recordAudit({
        companyId: params.companyId,
        userId: params.userId,
        userName: params.userName || 'System Mailer',
        module: 'SECURITY',
        action: params.action || 'EMAIL_DISPATCH',
        entityType: 'Email',
        entityId: params.to,
        reference: `${params.to} | ${params.subject}`,
        details: {
          provider,
          dispatched,
          error: errorMsg ?? null,
        },
      });
    } catch {
      // Non-blocking audit logging for email dispatch
    }
  }

  return { dispatched, provider, error: errorMsg };
}
