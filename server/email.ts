import { logEvent } from './security.ts';

export type EmailProviderType = 'resend' | 'smtp';

export interface EmailSendInput {
  to: string;
  subject: string;
  html: string;
  text: string;
  eventType: string;
}

export interface EmailSendResult {
  sent: boolean;
  status: 'sent' | 'failed' | 'configuration_required';
  provider: EmailProviderType;
  providerId?: string;
  error?: string;
}

export function getConfiguredEmailProvider(): EmailProviderType {
  const raw = (process.env.EMAIL_PROVIDER || 'resend').trim().toLowerCase();
  return raw === 'smtp' ? 'smtp' : 'resend';
}

export function isResendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim());
}

export function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
}

export function isEmailConfigured(): boolean {
  const provider = getConfiguredEmailProvider();
  return provider === 'resend' ? isResendConfigured() : isSmtpConfigured();
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderDriveHubEmail(input: {
  heading: string;
  intro: string;
  details?: Array<{ label: string; value: string }>;
  footerNote?: string;
}): { html: string; text: string } {
  const rows = (input.details || [])
    .map(
      (d) =>
        `<tr><td style="padding:6px 12px 6px 0;color:#475569;font-size:13px;">${escapeHtml(d.label)}</td><td style="padding:6px 0;color:#0f172a;font-weight:600;font-size:13px;">${escapeHtml(d.value)}</td></tr>`
    )
    .join('');

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:Inter,Arial,sans-serif;color:#0f172a;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#1d4ed8;padding:18px 24px;color:#ffffff;">
        <div style="font-size:18px;font-weight:700;letter-spacing:-0.01em;">DriveHub India</div>
        <div style="font-size:12px;opacity:0.9;margin-top:2px;">Multi-City Self-Drive Mobility</div>
      </div>
      <div style="padding:24px;">
        <h2 style="margin:0 0 12px;font-size:18px;color:#0f172a;">${escapeHtml(input.heading)}</h2>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:#334155;">${escapeHtml(input.intro)}</p>
        ${rows ? `<table style="width:100%;border-collapse:collapse;margin:12px 0 18px;">${rows}</table>` : ''}
        <p style="margin:18px 0 0;font-size:12px;color:#64748b;border-top:1px solid #e2e8f0;padding-top:14px;">
          ${escapeHtml(input.footerNote || 'This is an automated transactional message from DriveHub India.')}
        </p>
      </div>
    </div>
  </body>
</html>`;

  const textDetails = (input.details || []).map((d) => `${d.label}: ${d.value}`).join('\n');
  const text = `${input.heading}\n\n${input.intro}${textDetails ? `\n\n${textDetails}` : ''}\n\n${
    input.footerNote || 'DriveHub India'
  }`;

  return { html, text };
}

async function sendViaResend(input: EmailSendInput): Promise<EmailSendResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim() || '';
  const from = process.env.EMAIL_FROM?.trim() || '';
  if (!apiKey || !from) {
    return { sent: false, status: 'configuration_required', provider: 'resend' };
  }

  let lastError = 'Unknown Resend delivery error';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [input.to],
          subject: input.subject,
          html: input.html,
          text: input.text,
        }),
      });

      if (response.ok) {
        const data = (await response.json().catch(() => ({}))) as { id?: string };
        if (data.id) {
          logEvent('info', 'email.sent', {
            provider: 'resend',
            eventType: input.eventType,
            providerId: data.id,
          });
          return { sent: true, status: 'sent', provider: 'resend', providerId: data.id };
        }
        lastError = 'Resend accepted request without message ID.';
        break;
      }

      const body = await response.text().catch(() => '');
      lastError = `Resend HTTP ${response.status}${body ? `: ${body.slice(0, 120)}` : ''}`;
      if (response.status < 500 && response.status !== 429) {
        break; // Do not retry client errors
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Network error calling Resend';
    }
    if (attempt === 1) {
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  logEvent('error', 'email.failed', {
    provider: 'resend',
    eventType: input.eventType,
    error: lastError,
  });
  return { sent: false, status: 'failed', provider: 'resend', error: lastError };
}

export async function sendTransactionalEmail(input: EmailSendInput): Promise<EmailSendResult> {
  const provider = getConfiguredEmailProvider();
  if (provider === 'resend') {
    return sendViaResend(input);
  }
  if (!isSmtpConfigured()) {
    return { sent: false, status: 'configuration_required', provider: 'smtp' };
  }
  // SMTP transport requires an external SMTP client library (e.g. nodemailer) if chosen over Resend.
  // Never claim delivery when no SMTP socket transport is executed.
  logEvent('warn', 'email.smtp_transport_unavailable', { eventType: input.eventType });
  return {
    sent: false,
    status: 'failed',
    provider: 'smtp',
    error: 'SMTP credentials are present, but direct SMTP socket transport is not installed. Use EMAIL_PROVIDER=resend for zero-dependency free-tier delivery.',
  };
}
