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
  provider: 'RESEND' | 'WEBHOOK' | 'LOG_ONLY';
  error?: string;
}

/**
 * Dispatches transactional/security emails via Resend (`RESEND_API_KEY`) or webhook (`WEBHOOK_ALERT_URL`),
 * with graceful audit-logged fallback when external mail keys are not configured.
 */
export async function sendAppEmail(params: SendAppEmailParams): Promise<SendAppEmailResult> {
  const fromEmail =
    process.env.RESEND_FROM_EMAIL || '263 Smart Books <no-reply@263smartbooks.co.zw>';
  const resendKey = process.env.RESEND_API_KEY?.trim();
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
  } else if (webhookUrl) {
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
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Webhook dispatch failed';
    }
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
