import nodemailer from 'nodemailer';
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

function getSmtpConfig() {
  const user =
    process.env.SMTP_USER?.trim() ||
    process.env.GMAIL_USER?.trim() ||
    (process.env.SMTP_PASS?.trim() || process.env.GMAIL_APP_PASSWORD?.trim()
      ? '263smartbooks@gmail.com'
      : undefined);
  const pass =
    process.env.SMTP_PASS?.trim() || process.env.GMAIL_APP_PASSWORD?.trim();
  const host = process.env.SMTP_HOST?.trim() || (user ? 'smtp.gmail.com' : undefined);
  const port = Number(process.env.SMTP_PORT || '465');
  const secure =
    process.env.SMTP_SECURE !== undefined
      ? process.env.SMTP_SECURE === 'true'
      : port === 465;
  const from =
    process.env.SMTP_FROM?.trim() ||
    (user ? `263 Smart Books <${user}>` : '263 Smart Books <263smartbooks@gmail.com>');

  if (!host || !user || !pass) return null;
  return { host, port, secure, user, pass, from };
}

/**
 * Dispatches transactional/verification emails via Resend (`RESEND_API_KEY`),
 * SMTP (`SMTP_USER` + `SMTP_PASS`, including Gmail App Passwords), or Webhook
 * (`WEBHOOK_ALERT_URL`), with audit-logged fallback when mail credentials are not set.
 */
export async function sendAppEmail(params: SendAppEmailParams): Promise<SendAppEmailResult> {
  const fromEmail =
    process.env.RESEND_FROM_EMAIL || '263 Smart Books <no-reply@263smartbooks.co.zw>';
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const smtp = getSmtpConfig();
  const webhookUrl = process.env.WEBHOOK_ALERT_URL?.trim();

  let dispatched = false;
  let provider: SendAppEmailResult['provider'] = 'LOG_ONLY';
  let errorMsg: string | undefined;

  if (resendKey) {
    try {
      const payload: Record<string, unknown> = {
        from: fromEmail,
        to: [params.to],
        subject: params.subject,
        text: params.text,
        html: params.html ?? `<pre style="font-family:sans-serif;white-space:pre-wrap">${params.text}</pre>`,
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
    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: {
          user: smtp.user,
          pass: smtp.pass,
        },
      });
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
      await transporter.sendMail({
        from: smtp.from,
        to: params.to,
        subject: params.subject,
        text: params.text,
        html: params.html ?? `<pre style="font-family:sans-serif;white-space:pre-wrap">${params.text}</pre>`,
        attachments,
      });
      dispatched = true;
      provider = 'SMTP';
      errorMsg = undefined;
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'SMTP dispatch failed';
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
    errorMsg = 'External email transport not configured (set SMTP_USER/SMTP_PASS or RESEND_API_KEY in server env).';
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
