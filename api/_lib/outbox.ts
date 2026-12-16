import type { SupabaseClient } from '@supabase/supabase-js';
import { decryptOutboxPayload, getOutboxEncryptionKey, outboxAad } from './auth-server.js';
import { sendTransactionalEmail } from './mailer.js';

interface OutboxRow {
  id: string;
  challenge_id?: string | null;
  purpose?: string;
  account_type?: string;
  identifier?: string;
  encrypted_payload?: string | null;
  recipient_email?: string | null;
  subject?: string | null;
  text_body?: string | null;
  html_body?: string | null;
}

export interface DrainOutboxOptions {
  batchSize?: number;
  concurrency?: number;
  timeBudgetMs?: number;
  providerTimeoutMs?: number;
}

export interface DrainOutboxResult {
  claimed: number;
  sent: number;
  failed: number;
  skippedInvalid: number;
  released: number;
}

/**
 * Claims pending rows from email_outbox via SKIP LOCKED and processes them using bounded
 * concurrency within a strict execution time budget so Vercel timeouts never trigger
 * cascading false failures or burn retry allowances on unattempted jobs.
 */
export async function drainEmailOutbox(
  sb: SupabaseClient,
  opts: DrainOutboxOptions | number = {},
): Promise<DrainOutboxResult> {
  const normalized: DrainOutboxOptions = typeof opts === 'number' ? { batchSize: opts } : opts;
  const batchSize = Math.max(1, Math.min(normalized.batchSize ?? 6, 10));
  const concurrency = Math.max(1, Math.min(normalized.concurrency ?? 3, 5));
  const timeBudgetMs = Math.max(100, normalized.timeBudgetMs ?? 20_000);
  const providerTimeoutMs = Math.max(100, Math.min(normalized.providerTimeoutMs ?? 10_000, 15_000));
  const minDispatchReserveMs = Math.min(2_500, Math.floor(timeBudgetMs * 0.25));
  const deadline = Date.now() + timeBudgetMs;

  try {
    getOutboxEncryptionKey();
  } catch {
    return { claimed: 0, sent: 0, failed: 0, skippedInvalid: 0, released: 0 };
  }

  let claimedRows: OutboxRow[];
  try {
    const { data, error } = await sb.rpc('service_claim_email_outbox', { p_limit: batchSize });
    if (error || !Array.isArray(data)) {
      return { claimed: 0, sent: 0, failed: 0, skippedInvalid: 0, released: 0 };
    }
    claimedRows = data as OutboxRow[];
  } catch {
    return { claimed: 0, sent: 0, failed: 0, skippedInvalid: 0, released: 0 };
  }

  let nextIdx = 0;
  let sent = 0;
  let failed = 0;
  let skippedInvalid = 0;
  let released = 0;

  async function processOne(row: OutboxRow) {
    const remainingMs = deadline - Date.now();
    if (remainingMs < minDispatchReserveMs) {
      // Budget exhausted before attempting this job: release back to pending without burning attempts.
      released += 1;
      await sb
        .rpc('service_complete_email_outbox', {
          p_outbox_id: row.id,
          p_sent: false,
          p_error: null,
          p_force_fail: false,
          p_consume_attempt: false,
          p_schedule_backoff: false,
        })
        .then(undefined, () => undefined);
      return;
    }

    try {
      if (!row.challenge_id) {
        skippedInvalid += 1;
        await sb
          .rpc('service_complete_email_outbox', {
            p_outbox_id: row.id,
            p_sent: false,
            p_error: 'Outbox record is missing verification challenge ID.',
            p_force_fail: true,
            p_consume_attempt: false,
            p_schedule_backoff: false,
          })
          .then(undefined, () => undefined);
        return;
      }

      const { data: ch, error: chErr } = await sb
        .from('identity_verification_challenges')
        .select('verified_at, consumed_at, expires_at')
        .eq('id', row.challenge_id)
        .maybeSingle();

      if (chErr) {
        // Preflight lookup failed before provider dispatch: fail closed without consuming
        // delivery attempts, and schedule an exponential backoff retry so transient DB outages recover cleanly.
        failed += 1;
        await sb
          .rpc('service_complete_email_outbox', {
            p_outbox_id: row.id,
            p_sent: false,
            p_error: `Challenge lookup failed before dispatch: ${String(chErr.message ?? 'database error')}`.slice(0, 300),
            p_force_fail: false,
            p_consume_attempt: false,
            p_schedule_backoff: true,
          })
          .then(undefined, () => undefined);
        return;
      }

      const expiresAtMs = typeof ch?.expires_at === 'string' ? Date.parse(ch.expires_at) : Number.NaN;
      const hasValidExpiry = Number.isFinite(expiresAtMs);
      const isEligible =
        Boolean(ch) &&
        !ch?.verified_at &&
        !ch?.consumed_at &&
        hasValidExpiry &&
        expiresAtMs > Date.now();

      if (!isEligible) {
        skippedInvalid += 1;
        const reason = !ch
          ? 'Verification challenge record not found before dispatch.'
          : !hasValidExpiry
            ? 'Verification challenge has an invalid expiry timestamp.'
            : 'Verification challenge already verified, consumed, or expired before dispatch.';
        await sb
          .rpc('service_complete_email_outbox', {
            p_outbox_id: row.id,
            p_sent: false,
            p_error: reason,
            p_force_fail: true,
            p_consume_attempt: false,
            p_schedule_backoff: false,
          })
          .then(undefined, () => undefined);
        return;
      }

      if (!row.encrypted_payload) {
        skippedInvalid += 1;
        await sb
          .rpc('service_complete_email_outbox', {
            p_outbox_id: row.id,
            p_sent: false,
            p_error: 'Encrypted outbox payload is missing.',
            p_force_fail: true,
            p_consume_attempt: false,
            p_schedule_backoff: false,
          })
          .then(undefined, () => undefined);
        return;
      }

      const aad = outboxAad(row.account_type ?? '', row.identifier ?? '', row.purpose ?? '');
      const mail = decryptOutboxPayload(row.encrypted_payload, aad);
      const effectiveTimeoutMs = Math.min(providerTimeoutMs, Math.max(100, deadline - Date.now()));

      await sendTransactionalEmail({
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        idempotencyKey: `otp-${row.challenge_id ?? row.id}`,
        timeoutMs: effectiveTimeoutMs,
      });

      await sb.rpc('service_complete_email_outbox', {
        p_outbox_id: row.id,
        p_sent: true,
        p_error: null,
        p_force_fail: false,
        p_consume_attempt: true,
        p_schedule_backoff: false,
      });
      sent += 1;
    } catch (e) {
      failed += 1;
      const msg =
        e instanceof Error
          ? e.message
          : typeof (e as { message?: unknown } | null)?.message === 'string'
            ? String((e as { message: string }).message)
            : 'Email delivery error';
      await sb
        .rpc('service_complete_email_outbox', {
          p_outbox_id: row.id,
          p_sent: false,
          p_error: msg.slice(0, 300),
          p_force_fail: false,
          p_consume_attempt: true,
          p_schedule_backoff: true,
        })
        .then(undefined, () => undefined);
    }
  }

  const workerCount = Math.min(concurrency, claimedRows.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < claimedRows.length) {
        const idx = nextIdx;
        nextIdx += 1;
        await processOne(claimedRows[idx]);
      }
    }),
  );

  return { claimed: claimedRows.length, sent, failed, skippedInvalid, released };
}
