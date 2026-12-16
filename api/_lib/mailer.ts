// Server-side transactional email helper for OTP verification.
// Supports Resend HTTP API (RESEND_API_KEY) or SMTP via Nodemailer (SMTP_HOST / SMTP_USER / SMTP_PASS).
// Never logs OTP codes in production.

import nodemailer from 'nodemailer';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  idempotencyKey?: string;
  timeoutMs?: number;
}

export function isEmailDeliveryConfigured(): boolean {
  const hasResend = Boolean(process.env.RESEND_API_KEY?.trim());
  const hasSmtp = Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());
  return hasResend || hasSmtp;
}

export async function sendTransactionalEmail(msg: EmailMessage): Promise<void> {
  const from = process.env.EMAIL_FROM?.trim() || 'Campus Presence <no-reply@campus-presence.app>';
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const timeoutMs = Math.max(1_000, Math.min(msg.timeoutMs ?? 10_000, 15_000));

  if (resendKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
        ...(msg.idempotencyKey ? { 'Idempotency-Key': msg.idempotencyKey } : {}),
      },
      body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Email provider rejected delivery (${res.status}): ${detail.slice(0, 120)}`);
    }
    return;
  }

  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (host && user && pass) {
    const port = Number(process.env.SMTP_PORT || 587);
    const secure = process.env.SMTP_SECURE === 'true' || port === 465;
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
      connectionTimeout: Math.min(timeoutMs, 10_000),
      greetingTimeout: Math.min(timeoutMs, 10_000),
      socketTimeout: timeoutMs,
    });
    await transporter.sendMail({
      from,
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
      ...(msg.idempotencyKey ? { headers: { 'X-Idempotency-Key': msg.idempotencyKey } } : {}),
    });
    return;
  }

  throw new Error('Verification email delivery is not configured on the server.');
}

export function buildOtpEmail(opts: {
  otp: string;
  purpose: 'register' | 'recovery';
  identifier: string;
  expiresMinutes: number;
}) {
  const action = opts.purpose === 'register' ? 'complete your Campus Presence registration' : 'reset your Campus Presence password';
  const subject = opts.purpose === 'register'
    ? `Campus Presence verification code: ${opts.otp}`
    : `Campus Presence password recovery code: ${opts.otp}`;
  const text = [
    `Your Campus Presence verification code is: ${opts.otp}`,
    '',
    `Use this code to ${action} for ID ${opts.identifier}.`,
    `This code expires in ${opts.expiresMinutes} minutes and can only be used once.`,
    '',
    'If you did not request this code, you can safely ignore this email.',
  ].join('\n');

  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #F7F3EA; color: #1C1F1A; border-radius: 16px;">
      <p style="font-size: 12px; letter-spacing: 0.18em; text-transform: uppercase; color: #A9823A; margin: 0 0 8px;">Campus Presence · Aditya University</p>
      <h2 style="margin: 0 0 12px; font-size: 22px; color: #14261E;">Institutional Verification Code</h2>
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6;">Use the 6-digit code below to ${action} for ID <strong>${opts.identifier}</strong>:</p>
      <div style="background: #FFFDF8; border: 1px solid #E2D9C6; border-radius: 12px; padding: 18px; text-align: center; margin: 16px 0;">
        <span style="font-family: monospace; font-size: 32px; font-weight: 700; letter-spacing: 0.28em; color: #1F4D3A;">${opts.otp}</span>
      </div>
      <p style="margin: 0; font-size: 13px; color: #6B6A5E;">This code expires in ${opts.expiresMinutes} minutes. Never share it with anyone. If you did not initiate this request, ignore this message.</p>
    </div>
  `;

  return { subject, text, html };
}
