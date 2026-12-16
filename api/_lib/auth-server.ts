// Server-side institutional identity verification helpers (service_role only).
// Never imported by frontend code.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { waitUntil } from '@vercel/functions';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

export type AccountType = 'student' | 'operator' | 'official';
export type ChallengePurpose = 'register' | 'recovery';

export const OTP_TTL_MINUTES = 10;
export const RESEND_COOLDOWN_SECONDS = 60;
export const MAX_OTP_ATTEMPTS = 5;
export const COMPLETION_TTL_MINUTES = 10;
export const MIN_OTP_SECRET_LENGTH = 32;
export const MIN_OUTBOX_KEY_LENGTH = 32;

export function getAdminSupabase(): SupabaseClient | null {
  const url = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function getPublicSupabase(): SupabaseClient | null {
  const url = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function getOtpSecret(): string {
  const secret = process.env.OTP_HMAC_SECRET?.trim();
  if (!secret || secret.length < MIN_OTP_SECRET_LENGTH) {
    throw new Error(`OTP_HMAC_SECRET must be configured on the server with at least ${MIN_OTP_SECRET_LENGTH} characters.`);
  }
  return secret;
}

export function getOutboxEncryptionKey(): Buffer {
  const raw = process.env.OUTBOX_ENCRYPTION_KEY?.trim();
  if (!raw || raw.length < MIN_OUTBOX_KEY_LENGTH) {
    throw new Error(
      `OUTBOX_ENCRYPTION_KEY must be configured on the server with at least ${MIN_OUTBOX_KEY_LENGTH} characters.`,
    );
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return createHash('sha256').update(raw, 'utf8').digest();
}

export interface OutboxMailPayload {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export function outboxAad(accountType: string, identifier: string, purpose: string): string {
  return `cp-outbox-v1:${accountType}:${identifier}:${purpose}`;
}

export function encryptOutboxPayload(payload: OutboxMailPayload, aadContext: string): string {
  const key = getOutboxEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aadContext, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptOutboxPayload(token: string, aadContext: string): OutboxMailPayload {
  const parts = String(token ?? '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Malformed encrypted outbox payload.');
  }
  const key = getOutboxEncryptionKey();
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
    throw new Error('Invalid encrypted outbox envelope.');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(aadContext, 'utf8'));
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  const parsed = JSON.parse(plaintext) as Partial<OutboxMailPayload>;
  if (!parsed.to || !parsed.subject || !parsed.text || !parsed.html) {
    throw new Error('Incomplete decrypted outbox payload.');
  }
  return parsed as OutboxMailPayload;
}

export function normalizeIdentifier(raw: string): string {
  return String(raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

export function isValidIdentifier(ident: string): boolean {
  return /^[A-Z0-9][A-Z0-9_-]{1,31}$/.test(ident);
}

export function isValidPassword(pw: string): boolean {
  return typeof pw === 'string' && pw.length >= 8 && pw.length <= 72 && /[A-Za-z]/.test(pw) && /[0-9]/.test(pw);
}

function validIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().slice(0, 64);
  return isIP(trimmed) ? trimmed : null;
}

function rightmostIp(headerVal: string | null | undefined): string | null {
  if (!headerVal) return null;
  const parts = headerVal.split(',');
  for (let i = parts.length - 1; i >= 0; i--) {
    const candidate = validIp(parts[i]);
    if (candidate) return candidate;
  }
  return null;
}

/**
 * Extracts a client IP using platform-trusted headers first and ignoring spoofable
 * client-supplied leftmost X-Forwarded-For values.
 */
export function clientIp(req: Request): string {
  // Vercel sets/overwrites x-vercel-forwarded-for and x-real-ip at the edge.
  const vercelIp = rightmostIp(req.headers.get('x-vercel-forwarded-for'));
  if (vercelIp) return vercelIp;

  const realIp = validIp(req.headers.get('x-real-ip'));
  if (realIp) return realIp;

  // Accept Cloudflare header only when Cloudflare ray metadata or explicit trust flag is present.
  if (req.headers.get('cf-ray') || process.env.TRUST_CF_HEADER === '1') {
    const cfIp = validIp(req.headers.get('cf-connecting-ip'));
    if (cfIp) return cfIp;
  }

  // Only inspect x-forwarded-for when explicitly configured behind a trusted single proxy,
  // and always pick the proxy-appended rightmost IP rather than the spoofable leftmost value.
  if (process.env.TRUST_X_FORWARDED_FOR === '1') {
    const xffIp = rightmostIp(req.headers.get('x-forwarded-for'));
    if (xffIp) return xffIp;
  }

  return 'untrusted-client';
}

export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.toLowerCase().split('@');
  if (!local || !domain) return '***';
  if (local.length <= 2) return `${local[0]}***@${domain}`;
  if (local.length <= 4) return `${local.slice(0, 1)}***${local.slice(-1)}@${domain}`;
  return `${local.slice(0, 2)}***${local.slice(-2)}@${domain}`;
}

export function generateOtpCode(): string {
  return String(randomInt(100000, 1000000));
}

export function generateSalt(): string {
  return randomBytes(16).toString('hex');
}

export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hmacDigest(value: string, salt: string, secret: string): string {
  return createHmac('sha256', secret).update(`${salt}:${value}`).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export async function logVerificationAudit(
  sb: SupabaseClient,
  action: string,
  entity: string,
  entityId: string | null,
  details: Record<string, unknown>,
  actorId: string | null = null,
) {
  await sb.from('audit_logs').insert({
    actor_id: actorId,
    action,
    entity,
    entity_id: entityId,
    details,
  });
}

export type RateLimitStatus = 'allow' | 'limited' | 'error';

/**
 * Fail-closed rate limit check:
 * - true (no error) -> 'allow'
 * - false (no error) -> 'limited'
 * - error, null/missing data, unexpected non-boolean, or thrown exception -> 'error'
 */
export async function checkRateLimit(
  sb: SupabaseClient,
  rpcName: 'service_check_rate_limit' | 'check_rate_limit',
  params: Record<string, unknown>,
): Promise<RateLimitStatus> {
  try {
    const { data, error } = await sb.rpc(rpcName, params);
    if (error || typeof data !== 'boolean') {
      return 'error';
    }
    return data ? 'allow' : 'limited';
  } catch {
    return 'error';
  }
}

export async function enforceRateLimit(
  sb: SupabaseClient,
  rpcName: 'service_check_rate_limit' | 'check_rate_limit',
  params: Record<string, unknown>,
  limitedMessage: string,
  unavailableMessage = 'Verification service is temporarily unavailable. Please try again shortly.',
): Promise<Response | null> {
  const status = await checkRateLimit(sb, rpcName, params);
  if (status === 'allow') return null;
  if (status === 'limited') return jsonResponse({ error: limitedMessage }, 429);
  return jsonResponse({ error: unavailableMessage }, 503);
}

/**
 * Registers background work with Vercel's official waitUntil lifecycle before
 * returning an HTTP response. Outside Vercel (e.g. local dev), waitUntil is a
 * runtime no-op while the promise runs in the current Node process and
 * email_outbox + /api/internal/process-outbox guarantee durable retries.
 */
export function scheduleBackground(task: () => Promise<unknown>): void {
  const promise = Promise.resolve()
    .then(task)
    .catch((err) => {
      console.error('background task failed', err instanceof Error ? err.message : String(err));
    });

  waitUntil(promise);
}
