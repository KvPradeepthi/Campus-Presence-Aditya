import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as authServer from '../../api/_lib/auth-server';

const { encryptOutboxPayload, hmacDigest, outboxAad } = authServer;

interface ChallengeRow {
  id: string;
  purpose: 'register' | 'recovery';
  account_type: 'student' | 'operator' | 'official';
  identifier: string;
  institutional_email: string;
  email_masked: string;
  otp_hash: string;
  otp_salt: string;
  attempts: number;
  max_attempts: number;
  expires_at: string;
  resend_available_at: string;
  verified_at: string | null;
  completion_token_hash: string | null;
  completion_expires_at: string | null;
  consumed_at: string | null;
  requested_ip: string | null;
  is_decoy: boolean;
  created_at: string;
}

interface OutboxRow {
  id: string;
  challenge_id: string | null;
  purpose: 'register' | 'recovery';
  account_type: 'student' | 'operator' | 'official';
  identifier: string;
  encrypted_payload: string | null;
  recipient_email: string | null;
  subject: string | null;
  text_body: string | null;
  html_body: string | null;
  status: 'pending' | 'processing' | 'sent' | 'failed';
  attempts: number;
  max_attempts: number;
  preflight_failures: number;
  stale_recoveries: number;
  next_attempt_at: string;
  locked_at: string | null;
  sent_at: string | null;
  last_error: string | null;
  created_at: string;
}

const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_OUTBOX_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
const TEST_CRON_SECRET = 'cron-secret-with-more-than-32-chars-0123456789abcdef';

const state = vi.hoisted(() => ({
  challenges: new Map<string, ChallengeRow>(),
  outbox: new Map<string, OutboxRow>(),
  audits: [] as Array<{ action: string; entity: string; entity_id: string | null; details: Record<string, unknown> }>,
  students: new Map<string, { roll_no: string; full_name: string; email: string; department: string; academic_year: string; section: string; is_active: boolean }>(),
  profiles: new Map<string, { id: string; account_type: string; identifier: string; full_name: string; department: string | null; academic_year: string | null; section: string | null }>(),
  reports: [] as Array<{ id: string; subject: string; description: string; created_at: string }>,
  recoveryRequests: [] as Array<{ id: string; identifier: string }>,
  rateCounters: new Map<string, number>(),
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  rateLimitOverride: null as null | 'error' | 'null_data' | 'throw' | 'unexpected',
  mailerMode: 'ok' as 'ok' | 'fail' | 'timeout',
  mailerDelayMs: 0,
  sentMailCount: 0,
  sentSubjects: [] as string[],
  lastGeneratedOtp: '' as string,
  lastIdempotencyKey: undefined as string | undefined,
  authUser: null as null | { id: string },
  waitUntilCalls: [] as Array<Promise<unknown>>,
  mutateChallengeOnClaim: null as null | ((challenges: Map<string, ChallengeRow>) => void),
  challengeLookupError: null as null | string,
  claimRpcError: null as null | string,
  seq: 0,
}));

vi.mock('@vercel/functions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vercel/functions')>();
  return {
    ...actual,
    waitUntil: (promise: Promise<unknown>) => {
      state.waitUntilCalls.push(promise);
      return actual.waitUntil(promise);
    },
  };
});

function nextUuid() {
  state.seq += 1;
  return `00000000-0000-4000-8000-${String(state.seq).padStart(12, '0')}`;
}

vi.mock('@supabase/supabase-js', () => {
  const applyFilters = <T extends Record<string, unknown>>(rows: T[], filters: Array<(r: T) => boolean>) =>
    rows.filter((r) => filters.every((f) => f(r)));

  const buildQuery = (table: string) => {
    const filters: Array<(r: Record<string, unknown>) => boolean> = [];
    let pendingInsert: Record<string, unknown> | null = null;
    let pendingUpdate: Record<string, unknown> | null = null;
    let orderCol: string | null = null;
    let orderAsc = true;
    let maxRows: number | null = null;

    const getSource = (): Array<Record<string, unknown>> => {
      if (table === 'identity_verification_challenges') return Array.from(state.challenges.values()) as unknown as Array<Record<string, unknown>>;
      if (table === 'email_outbox') return Array.from(state.outbox.values()) as unknown as Array<Record<string, unknown>>;
      if (table === 'student_registry') return Array.from(state.students.values()) as unknown as Array<Record<string, unknown>>;
      if (table === 'profiles') return Array.from(state.profiles.values()) as unknown as Array<Record<string, unknown>>;
      if (table === 'problem_reports') return state.reports as unknown as Array<Record<string, unknown>>;
      if (table === 'account_recovery_requests') return state.recoveryRequests as unknown as Array<Record<string, unknown>>;
      if (table === 'audit_logs') return state.audits as unknown as Array<Record<string, unknown>>;
      return [];
    };

    const execute = async () => {
      if (pendingInsert) {
        const id = nextUuid();
        if (table === 'identity_verification_challenges') {
          const row: ChallengeRow = {
            id,
            purpose: pendingInsert.purpose as ChallengeRow['purpose'],
            account_type: pendingInsert.account_type as ChallengeRow['account_type'],
            identifier: String(pendingInsert.identifier),
            institutional_email: String(pendingInsert.institutional_email ?? ''),
            email_masked: String(pendingInsert.email_masked ?? '***'),
            otp_hash: String(pendingInsert.otp_hash),
            otp_salt: String(pendingInsert.otp_salt),
            attempts: Number(pendingInsert.attempts ?? 0),
            max_attempts: Number(pendingInsert.max_attempts ?? 5),
            expires_at: String(pendingInsert.expires_at),
            resend_available_at: String(pendingInsert.resend_available_at),
            verified_at: null,
            completion_token_hash: null,
            completion_expires_at: null,
            consumed_at: null,
            requested_ip: (pendingInsert.requested_ip as string | null) ?? null,
            is_decoy: Boolean(pendingInsert.is_decoy),
            created_at: new Date().toISOString(),
          };
          state.challenges.set(id, row);
          return { data: row, error: null };
        }
        if (table === 'email_outbox') {
          const chId = (pendingInsert.challenge_id as string | null) ?? null;
          if (chId && Array.from(state.outbox.values()).some((r) => r.challenge_id === chId)) {
            return { data: null, error: { message: 'duplicate key value violates unique constraint email_outbox_unique_challenge_idx' } };
          }
          const row: OutboxRow = {
            id,
            challenge_id: chId,
            purpose: pendingInsert.purpose as OutboxRow['purpose'],
            account_type: pendingInsert.account_type as OutboxRow['account_type'],
            identifier: String(pendingInsert.identifier),
            encrypted_payload: (pendingInsert.encrypted_payload as string | null) ?? null,
            recipient_email: (pendingInsert.recipient_email as string | null) ?? null,
            subject: (pendingInsert.subject as string | null) ?? null,
            text_body: (pendingInsert.text_body as string | null) ?? null,
            html_body: (pendingInsert.html_body as string | null) ?? null,
            status: 'pending',
            attempts: 0,
            max_attempts: 5,
            preflight_failures: 0,
            stale_recoveries: 0,
            next_attempt_at: new Date().toISOString(),
            locked_at: null,
            sent_at: null,
            last_error: null,
            created_at: new Date().toISOString(),
          };
          state.outbox.set(id, row);
          return { data: row, error: null };
        }
        if (table === 'audit_logs') {
          const row = {
            id,
            action: String(pendingInsert.action),
            entity: String(pendingInsert.entity),
            entity_id: (pendingInsert.entity_id as string | null) ?? null,
            details: (pendingInsert.details as Record<string, unknown>) ?? {},
          };
          state.audits.push(row);
          return { data: row, error: null };
        }
        if (table === 'problem_reports') {
          const row = { id, ...pendingInsert, created_at: new Date().toISOString() };
          state.reports.push(row as { id: string; subject: string; description: string; created_at: string });
          return { data: row, error: null };
        }
        if (table === 'account_recovery_requests') {
          const row = { id, ...pendingInsert };
          state.recoveryRequests.push(row as { id: string; identifier: string });
          return { data: row, error: null };
        }
        return { data: { id, ...pendingInsert }, error: null };
      }

      let rows = applyFilters(getSource(), filters);
      if (orderCol) {
        rows = [...rows].sort((a, b) => {
          const av = String(a[orderCol!] ?? '');
          const bv = String(b[orderCol!] ?? '');
          return orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (maxRows !== null) rows = rows.slice(0, maxRows);

      if (pendingUpdate) {
        const updated: Array<Record<string, unknown>> = [];
        for (const row of rows) {
          Object.assign(row, pendingUpdate);
          updated.push(row);
        }
        return { data: updated, error: null };
      }

      return { data: rows, error: null };
    };

    const builder: Record<string, unknown> = {
      select: () => builder,
      insert: (payload: Record<string, unknown>) => {
        pendingInsert = payload;
        return builder;
      },
      update: (payload: Record<string, unknown>) => {
        pendingUpdate = payload;
        return builder;
      },
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return builder;
      },
      is: (col: string, val: unknown) => {
        filters.push((r) => (r[col] ?? null) === val);
        return builder;
      },
      gte: (col: string, val: string) => {
        filters.push((r) => String(r[col] ?? '') >= val);
        return builder;
      },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orderCol = col;
        orderAsc = opts?.ascending ?? true;
        return builder;
      },
      limit: (n: number) => {
        maxRows = n;
        return builder;
      },
      single: async () => {
        const res = await execute();
        const item = Array.isArray(res.data) ? res.data[0] ?? null : res.data;
        return { data: item, error: item ? null : { message: 'Not found' } };
      },
      maybeSingle: async () => {
        if (table === 'identity_verification_challenges' && state.challengeLookupError) {
          return { data: null, error: { message: state.challengeLookupError } };
        }
        const res = await execute();
        const item = Array.isArray(res.data) ? res.data[0] ?? null : res.data;
        return { data: item, error: null };
      },
      then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => execute().then(resolve, reject),
    };
    return builder;
  };

  return {
    createClient: () => ({
      from: (table: string) => buildQuery(table),
      auth: {
        getUser: async () => ({ data: { user: state.authUser }, error: state.authUser ? null : { message: 'Unauthorized' } }),
      },
      rpc: async (fn: string, args: Record<string, unknown>) => {
        state.rpcCalls.push({ fn, args });
        if (fn === 'service_check_rate_limit' || fn === 'check_rate_limit') {
          if (state.rateLimitOverride === 'error') return { data: null, error: { message: 'RPC timeout' } };
          if (state.rateLimitOverride === 'null_data') return { data: null, error: null };
          if (state.rateLimitOverride === 'unexpected') return { data: 'invalid-shape', error: null };
          if (state.rateLimitOverride === 'throw') throw new Error('Network failure');

          const bucket = String(args.p_bucket ?? args.bucket);
          const subject = String(args.p_subject ?? 'user');
          const maxHits = Number(args.p_max_hits ?? args.max_hits);
          const key = `${bucket}:${subject}`;
          const count = (state.rateCounters.get(key) ?? 0) + 1;
          state.rateCounters.set(key, count);
          return { data: count <= maxHits, error: null };
        }

        if (fn === 'service_verify_otp_challenge') {
          const ch = state.challenges.get(String(args.p_challenge_id));
          if (!ch) return { data: { verified: false, reason: 'not_found' }, error: null };
          if (ch.consumed_at || ch.verified_at || new Date(ch.expires_at).getTime() <= Date.now()) {
            return { data: { verified: false, reason: 'unavailable' }, error: null };
          }
          if (ch.attempts >= ch.max_attempts) {
            ch.consumed_at = new Date().toISOString();
            return { data: { verified: false, reason: 'locked' }, error: null };
          }

          ch.attempts += 1;
          const matches =
            !ch.is_decoy &&
            Boolean(ch.institutional_email) &&
            ch.otp_hash === String(args.p_candidate_hash);

          if (!matches) {
            const locked = ch.attempts >= ch.max_attempts;
            if (locked) ch.consumed_at = new Date().toISOString();
            state.audits.push({
              action: locked ? 'auth.otp_locked' : 'auth.otp_failed',
              entity: 'identity_verification_challenges',
              entity_id: ch.id,
              details: { attempts: ch.attempts, decoy: ch.is_decoy },
            });
            return { data: { verified: false, reason: locked ? 'locked' : 'mismatch' }, error: null };
          }

          ch.verified_at = new Date().toISOString();
          ch.completion_token_hash = String(args.p_completion_token_hash);
          ch.completion_expires_at = new Date(Date.now() + Number(args.p_completion_ttl_minutes ?? 10) * 60_000).toISOString();

          const stu = state.students.get(ch.identifier);
          state.audits.push({
            action: 'auth.otp_verified',
            entity: 'identity_verification_challenges',
            entity_id: ch.id,
            details: { identifier: ch.identifier },
          });
          return {
            data: {
              verified: true,
              purpose: ch.purpose,
              account_type: ch.account_type,
              identifier: ch.identifier,
              account_exists: false,
              masked_email: ch.email_masked,
              prefill: stu
                ? {
                    fullName: stu.full_name,
                    department: stu.department,
                    academicYear: stu.academic_year,
                    section: stu.section,
                  }
                : null,
            },
            error: null,
          };
        }

        // Mirrors migration 20261208000500_outbox_encryption_retention_and_worker.sql
        if (fn === 'service_claim_email_outbox') {
          if (state.claimRpcError) {
            return { data: null, error: { message: state.claimRpcError } };
          }
          const nowMs = Date.now();
          const staleCutoff = nowMs - 2 * 60_000;
          const limit = Math.max(1, Math.min(Number(args.p_limit ?? 6), 10));

          for (const row of state.outbox.values()) {
            if ((row.status === 'pending' || row.status === 'processing') && row.challenge_id) {
              const ch = state.challenges.get(row.challenge_id);
              const active = ch && !ch.verified_at && !ch.consumed_at && new Date(ch.expires_at).getTime() > nowMs;
              if (!active) {
                row.status = 'failed';
                row.locked_at = null;
                row.last_error = 'Verification challenge already verified, consumed, or expired before delivery.';
                row.encrypted_payload = null;
                row.recipient_email = null;
                row.subject = null;
                row.text_body = null;
                row.html_body = null;
              }
            }
            if (row.status === 'processing' && row.locked_at && new Date(row.locked_at).getTime() < staleCutoff) {
              if (row.attempts >= row.max_attempts || row.stale_recoveries >= 5) {
                row.status = 'failed';
                row.locked_at = null;
                row.last_error = row.last_error ?? 'Delivery processing timed out after maximum retries.';
                row.encrypted_payload = null;
                row.recipient_email = null;
                row.subject = null;
                row.text_body = null;
                row.html_body = null;
              } else {
                row.status = 'pending';
                row.locked_at = null;
                row.next_attempt_at = new Date(nowMs).toISOString();
                row.stale_recoveries += 1;
              }
            }
          }

          const claimed: OutboxRow[] = [];
          const sorted = Array.from(state.outbox.values()).sort((a, b) => a.created_at.localeCompare(b.created_at));
          for (const row of sorted) {
            if (row.status === 'pending' && new Date(row.next_attempt_at).getTime() <= nowMs && row.attempts < row.max_attempts) {
              row.status = 'processing';
              row.locked_at = new Date(nowMs).toISOString();
              claimed.push({ ...row });
              if (claimed.length >= limit) break;
            }
          }

          if (state.mutateChallengeOnClaim) {
            state.mutateChallengeOnClaim(state.challenges);
            state.mutateChallengeOnClaim = null;
          }

          return { data: claimed, error: null };
        }

        if (fn === 'service_complete_email_outbox') {
          const row = state.outbox.get(String(args.p_outbox_id));
          if (!row || row.status !== 'processing') return { data: null, error: null };

          if (args.p_sent === true) {
            row.attempts += 1;
            row.preflight_failures = 0;
            row.status = 'sent';
            row.locked_at = null;
            row.sent_at = new Date().toISOString();
            row.last_error = null;
            row.encrypted_payload = null;
            row.recipient_email = null;
            row.subject = null;
            row.text_body = null;
            row.html_body = null;
            state.audits.push({
              action: 'auth.otp_sent',
              entity: 'identity_verification_challenges',
              entity_id: row.challenge_id,
              details: { outbox_id: row.id, attempts: row.attempts },
            });
            return { data: null, error: null };
          }

          const consumeAttempt = args.p_consume_attempt !== false;
          const forceFail = args.p_force_fail === true;
          const scheduleBackoff = args.p_schedule_backoff === true;

          if (!consumeAttempt && !forceFail && !scheduleBackoff) {
            row.status = 'pending';
            row.locked_at = null;
            row.next_attempt_at = new Date().toISOString();
            return { data: null, error: null };
          }

          if (!consumeAttempt && !forceFail && scheduleBackoff) {
            row.preflight_failures += 1;
            const backoffSecs = Math.min(600, 15 * Math.pow(2, Math.max(0, row.attempts + row.preflight_failures - 1)));
            row.status = 'pending';
            row.locked_at = null;
            row.next_attempt_at = new Date(Date.now() + backoffSecs * 1000).toISOString();
            row.last_error = String(args.p_error ?? 'Preflight verification lookup failed');
            state.audits.push({
              action: 'auth.otp_delivery_deferred',
              entity: 'identity_verification_challenges',
              entity_id: row.challenge_id,
              details: {
                outbox_id: row.id,
                attempts: row.attempts,
                preflight_failures: row.preflight_failures,
                backoff_seconds: backoffSecs,
                error: row.last_error,
              },
            });
            return { data: null, error: null };
          }

          if (consumeAttempt) row.attempts += 1;
          const permanent = forceFail || row.attempts >= row.max_attempts;
          const backoffSecs = Math.min(600, 15 * Math.pow(2, Math.max(0, row.attempts - 1)));
          row.status = permanent ? 'failed' : 'pending';
          row.locked_at = null;
          if (!permanent) {
            row.next_attempt_at = new Date(Date.now() + backoffSecs * 1000).toISOString();
          } else {
            row.encrypted_payload = null;
            row.recipient_email = null;
            row.subject = null;
            row.text_body = null;
            row.html_body = null;
          }
          row.last_error = String(args.p_error ?? 'Delivery attempt failed');
          state.audits.push({
            action: 'auth.otp_delivery_failed',
            entity: 'identity_verification_challenges',
            entity_id: row.challenge_id,
            details: { outbox_id: row.id, attempts: row.attempts, permanent, error: row.last_error },
          });
          return { data: null, error: null };
        }

        if (fn === 'service_cleanup_email_outbox') {
          const days = Number(args.p_retention_days ?? 7);
          const cutoff = Date.now() - days * 86_400_000;
          let scrubbed = 0;
          let deletedOutbox = 0;
          let deletedChallenges = 0;
          for (const [id, row] of state.outbox.entries()) {
            if ((row.status === 'sent' || row.status === 'failed') && row.encrypted_payload) {
              row.encrypted_payload = null;
              scrubbed += 1;
            }
            if (new Date(row.created_at).getTime() < cutoff) {
              state.outbox.delete(id);
              deletedOutbox += 1;
            }
          }
          for (const [id, ch] of state.challenges.entries()) {
            if (new Date(ch.created_at).getTime() < cutoff) {
              state.challenges.delete(id);
              deletedChallenges += 1;
            }
          }
          return { data: { scrubbed, deleted_outbox: deletedOutbox, deleted_challenges: deletedChallenges }, error: null };
        }

        if (fn === 'service_create_verified_account') {
          const ident = String(args.p_identifier);
          const stu = state.students.get(ident);
          return {
            data: {
              login_email: `${ident.toLowerCase()}@students.campus-presence.app`,
              authoritative_name: stu?.full_name ?? '',
            },
            error: null,
          };
        }

        return { data: null, error: null };
      },
    }),
  };
});

vi.mock('../../api/_lib/mailer', () => ({
  isEmailDeliveryConfigured: () => true,
  buildOtpEmail: ({ identifier, otp }: { identifier: string; otp: string }) => {
    state.lastGeneratedOtp = otp;
    return {
      subject: `OTP for ${identifier}`,
      html: `<p>${otp}</p>`,
      text: `otp:${otp}`,
    };
  },
  sendTransactionalEmail: async ({ subject, idempotencyKey }: { subject: string; idempotencyKey?: string }) => {
    state.lastIdempotencyKey = idempotencyKey;
    if (state.mailerDelayMs > 0) {
      await new Promise((r) => setTimeout(r, state.mailerDelayMs));
    }
    if (state.mailerMode === 'fail') {
      throw new Error('Simulated SMTP outage');
    }
    if (state.mailerMode === 'timeout') {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }
    state.sentMailCount += 1;
    state.sentSubjects.push(subject);
  },
}));

import { createClient } from '@supabase/supabase-js';
import { drainEmailOutbox } from '../../api/_lib/outbox';
import { POST as completePost } from '../../api/auth/complete';
import { POST as recoveryPost } from '../../api/auth/recovery-request';
import { POST as requestOtpPost } from '../../api/auth/request-otp';
import { POST as verifyOtpPost } from '../../api/auth/verify-otp';
import { POST as chatPost } from '../../api/chat';
import { GET as processOutboxGet, POST as processOutboxPost } from '../../api/internal/process-outbox';
import { POST as reportPost } from '../../api/support/report';

beforeEach(() => {
  state.challenges.clear();
  state.outbox.clear();
  state.audits = [];
  state.students.clear();
  state.profiles.clear();
  state.reports = [];
  state.recoveryRequests = [];
  state.rateCounters.clear();
  state.rpcCalls = [];
  state.rateLimitOverride = null;
  state.mailerMode = 'ok';
  state.mailerDelayMs = 0;
  state.sentMailCount = 0;
  state.sentSubjects = [];
  state.lastIdempotencyKey = undefined;
  state.authUser = null;
  state.waitUntilCalls = [];
  state.mutateChallengeOnClaim = null;
  state.challengeLookupError = null;
  state.claimRpcError = null;
  state.lastGeneratedOtp = '';
  state.seq = 0;

  process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test';
  process.env.OTP_HMAC_SECRET = TEST_SECRET;
  process.env.OUTBOX_ENCRYPTION_KEY = TEST_OUTBOX_KEY;
  process.env.CRON_SECRET = TEST_CRON_SECRET;

  state.students.set('22A91A1201', {
    roll_no: '22A91A1201',
    full_name: 'Authoritative Student Name',
    email: '22a91a1201@aec.edu.in',
    department: 'IT',
    academic_year: '4',
    section: 'A',
    is_active: true,
  });
});

function seedChallenge(
  otp = '654321',
  expiresInMs = 600_000,
  consumedAt: string | null = null,
  verifiedAt: string | null = null,
): string {
  const id = nextUuid();
  const salt = '00112233445566778899aabbccddeeff';
  state.challenges.set(id, {
    id,
    purpose: 'register',
    account_type: 'student',
    identifier: '22A91A1201',
    institutional_email: '22a91a1201@aec.edu.in',
    email_masked: '22***01@aec.edu.in',
    otp_hash: hmacDigest(otp, salt, TEST_SECRET),
    otp_salt: salt,
    attempts: 0,
    max_attempts: 5,
    expires_at: new Date(Date.now() + expiresInMs).toISOString(),
    resend_available_at: new Date().toISOString(),
    verified_at: verifiedAt,
    completion_token_hash: null,
    completion_expires_at: null,
    consumed_at: consumedAt,
    requested_ip: '203.0.113.10',
    is_decoy: false,
    created_at: new Date(Date.now() - state.seq).toISOString(),
  });
  return id;
}

function seedEncryptedOutboxRow(overrides: Partial<OutboxRow> = {}, otp = '654321'): OutboxRow {
  const id = nextUuid();
  const chId = overrides.challenge_id !== undefined ? overrides.challenge_id : seedChallenge(otp);
  const purpose = overrides.purpose ?? 'register';
  const accountType = overrides.account_type ?? 'student';
  const identifier = overrides.identifier ?? '22A91A1201';
  const encrypted = encryptOutboxPayload(
    {
      to: '22a91a1201@aec.edu.in',
      subject: `OTP for ${identifier}: ${otp}`,
      text: `Verification code: ${otp}`,
      html: `<p>${otp}</p>`,
    },
    outboxAad(accountType, identifier, purpose),
  );
  const row: OutboxRow = {
    id,
    challenge_id: chId,
    purpose,
    account_type: accountType,
    identifier,
    encrypted_payload: overrides.encrypted_payload !== undefined ? overrides.encrypted_payload : encrypted,
    recipient_email: null,
    subject: null,
    text_body: null,
    html_body: null,
    status: 'pending',
    attempts: 0,
    max_attempts: 5,
    preflight_failures: 0,
    stale_recoveries: 0,
    next_attempt_at: new Date(Date.now() - 1000).toISOString(),
    locked_at: null,
    sent_at: null,
    last_error: null,
    created_at: new Date(Date.now() - 10_000 + state.seq).toISOString(),
    ...overrides,
  };
  state.outbox.set(id, row);
  return row;
}

describe('OTP enumeration, concurrency, encryption at rest, and waitUntil delivery', () => {
  it('enforces max 5 failed attempts strictly under 10 concurrent invalid verification calls', async () => {
    const chId = seedChallenge('654321');
    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        verifyOtpPost(
          new Request('http://localhost/api/auth/verify-otp', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': `203.0.113.${20 + idx}` },
            body: JSON.stringify({ challengeId: chId, otp: '000000' }),
          }),
        ),
      ),
    );

    const payloads = await Promise.all(responses.map((r) => r.json()));
    for (const r of responses) expect(r.status).toBe(400);
    for (const body of payloads) {
      expect(body).toEqual(payloads[0]);
      expect(JSON.stringify(body).toLowerCase()).not.toContain('attempt');
    }

    const row = state.challenges.get(chId)!;
    expect(row.attempts).toBe(5);
    expect(row.consumed_at).not.toBeNull();
  });

  it('allows at most ONE concurrent verification with the correct OTP', async () => {
    const chId = seedChallenge('654321');
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        verifyOtpPost(
          new Request('http://localhost/api/auth/verify-otp', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': `203.0.113.${40 + idx}` },
            body: JSON.stringify({ challengeId: chId, otp: '654321' }),
          }),
        ),
      ),
    );

    expect(responses.filter((r) => r.status === 200).length).toBe(1);
    expect(responses.filter((r) => r.status === 400).length).toBe(4);
  });

  it('encrypts OTP payloads in email_outbox, registers waitUntil before HTTP 200, and scrubs after delivery', async () => {
    const vercelHookCalls: Promise<unknown>[] = [];
    const sym = Symbol.for('@vercel/request-context');
    (globalThis as Record<symbol, unknown>)[sym] = {
      get: () => ({ waitUntil: (p: Promise<unknown>) => vercelHookCalls.push(p) }),
    };

    try {
      state.mailerDelayMs = 150;
      const t0 = Date.now();
      const validRes = await requestOtpPost(
        new Request('http://localhost/api/auth/request-otp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.10' },
          body: JSON.stringify({ purpose: 'register', accountType: 'student', identifier: '22A91A1201' }),
        }),
      );
      const validDurationMs = Date.now() - t0;

      expect(validRes.status).toBe(200);
      expect(validDurationMs).toBeLessThan(120);
      expect(state.waitUntilCalls.length).toBe(1);
      expect(vercelHookCalls.length).toBe(1);

      const stored = Array.from(state.outbox.values())[0];
      expect(stored.recipient_email).toBeNull();
      expect(stored.subject).toBeNull();
      expect(stored.text_body).toBeNull();
      expect(stored.html_body).toBeNull();
      expect(stored.encrypted_payload).toMatch(/^v1:/);
      expect(stored.encrypted_payload).not.toContain('22a91a1201@aec.edu.in');

      await Promise.all(state.waitUntilCalls);
      expect(state.sentMailCount).toBe(1);
      expect(state.sentSubjects[0]).toContain('22A91A1201');
      expect(stored.status).toBe('sent');
      // Encrypted payload and recipient metadata must be scrubbed upon completion.
      expect(stored.encrypted_payload).toBeNull();
      expect(stored.recipient_email).toBeNull();
    } finally {
      delete (globalThis as Record<symbol, unknown>)[sym];
    }
  });

  it('fails closed with 503 when OUTBOX_ENCRYPTION_KEY is missing or short', async () => {
    const prevKey = process.env.OUTBOX_ENCRYPTION_KEY;
    process.env.OUTBOX_ENCRYPTION_KEY = 'too-short';
    try {
      const otpRes = await requestOtpPost(
        new Request('http://localhost/api/auth/request-otp', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ purpose: 'register', accountType: 'student', identifier: '22A91A1201' }),
        }),
      );
      expect(otpRes.status).toBe(503);

      const workerRes = await processOutboxGet(
        new Request('http://localhost/api/internal/process-outbox', {
          method: 'GET',
          headers: { authorization: `Bearer ${TEST_CRON_SECRET}` },
        }),
      );
      expect(workerRes.status).toBe(503);
    } finally {
      process.env.OUTBOX_ENCRYPTION_KEY = prevKey;
    }
  });

  it('hides mail delivery failure behind generic HTTP 200 and preserves encrypted retry payload', async () => {
    state.mailerMode = 'fail';
    const res = await requestOtpPost(
      new Request('http://localhost/api/auth/request-otp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.12' },
        body: JSON.stringify({ purpose: 'register', accountType: 'student', identifier: '22A91A1201' }),
      }),
    );

    expect(res.status).toBe(200);
    await Promise.all(state.waitUntilCalls);

    const outboxRow = Array.from(state.outbox.values())[0];
    expect(outboxRow.status).toBe('pending');
    expect(outboxRow.attempts).toBe(1);
    expect(outboxRow.encrypted_payload).toMatch(/^v1:/);
    expect(state.audits.some((a) => a.action === 'auth.otp_delivery_failed')).toBe(true);
  });
});

describe('Scheduled worker batching, bounded concurrency, timeouts, and retention', () => {
  it('enforces CRON_SECRET authentication on GET and POST requests', async () => {
    const noHeader = await processOutboxGet(new Request('http://localhost/api/internal/process-outbox', { method: 'GET' }));
    expect(noHeader.status).toBe(401);

    const wrongToken = await processOutboxGet(
      new Request('http://localhost/api/internal/process-outbox', {
        method: 'GET',
        headers: { authorization: 'Bearer wrong-token-value' },
      }),
    );
    expect(wrongToken.status).toBe(401);

    const okPost = await processOutboxPost(
      new Request('http://localhost/api/internal/process-outbox', {
        method: 'POST',
        headers: { authorization: `Bearer ${TEST_CRON_SECRET}` },
      }),
    );
    expect(okPost.status).toBe(200);
  });

  it('processes a large queue in bounded batches using concurrent workers under slow provider latency', async () => {
    for (let i = 0; i < 18; i++) {
      seedEncryptedOutboxRow();
    }
    state.mailerDelayMs = 60;

    const sb = createClient('https://example.supabase.co', 'sb_secret_test');
    const t0 = Date.now();
    const res = await drainEmailOutbox(sb, {
      batchSize: 6,
      concurrency: 3,
      timeBudgetMs: 1_500,
      providerTimeoutMs: 500,
    });
    const elapsedMs = Date.now() - t0;

    // 6 claimed out of 18, run as 2 waves of 3 concurrent 60ms sends (~120ms, much less than 360ms sequential).
    expect(res).toEqual({ claimed: 6, sent: 6, failed: 0, skippedInvalid: 0, released: 0 });
    expect(elapsedMs).toBeLessThan(300);

    const pendingRest = Array.from(state.outbox.values()).filter((r) => r.status === 'pending');
    expect(pendingRest.length).toBe(12);
    expect(pendingRest.every((r) => r.attempts === 0)).toBe(true);
  });

  it('releases unattempted claimed jobs without burning retry attempts when execution budget expires', async () => {
    for (let i = 0; i < 6; i++) {
      seedEncryptedOutboxRow();
    }
    state.mailerDelayMs = 120;

    const sb = createClient('https://example.supabase.co', 'sb_secret_test');
    // Budget 160ms with concurrency 2: wave 1 (2 jobs) runs (~120ms); remaining ~40ms < reserve -> jobs 3..6 released!
    const res = await drainEmailOutbox(sb, {
      batchSize: 6,
      concurrency: 2,
      timeBudgetMs: 160,
      providerTimeoutMs: 100,
    });

    expect(res.claimed).toBe(6);
    expect(res.sent).toBe(2);
    expect(res.released).toBe(4);
    expect(res.failed).toBe(0);

    const unreleasedOrReleased = Array.from(state.outbox.values()).filter((r) => r.status === 'pending');
    expect(unreleasedOrReleased.length).toBe(4);
    // Unattempted jobs must NOT consume any retry attempts.
    expect(unreleasedOrReleased.every((r) => r.attempts === 0)).toBe(true);
  });

  it('recovers stale locks without falsely exhausting retries and scrubs terminal failures', async () => {
    // 1. Fresh processing lock (< 2 min) must NOT be stolen
    const fresh = seedEncryptedOutboxRow({ status: 'processing', attempts: 1, locked_at: new Date(Date.now() - 15_000).toISOString() });
    // 2. Stale lock (> 2 min) with attempts=2, stale_recoveries=0 -> recovers cleanly, keeps attempts until actual send
    const recoverable = seedEncryptedOutboxRow({
      status: 'processing',
      attempts: 2,
      stale_recoveries: 0,
      locked_at: new Date(Date.now() - 180_000).toISOString(),
    });
    // 3. Stale lock (> 2 min) already at max_attempts=5 -> permanently fails and scrubs encrypted payload
    const exhausted = seedEncryptedOutboxRow({
      status: 'processing',
      attempts: 5,
      locked_at: new Date(Date.now() - 180_000).toISOString(),
    });

    const res = await processOutboxGet(
      new Request('http://localhost/api/internal/process-outbox', {
        method: 'GET',
        headers: { authorization: `Bearer ${TEST_CRON_SECRET}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, claimed: 1, sent: 1, failed: 0 });
    expect(fresh.status).toBe('processing');
    expect(recoverable.status).toBe('sent');
    expect(recoverable.stale_recoveries).toBe(1);
    expect(recoverable.attempts).toBe(3); // +1 from the actual successful send, not extra from stale recovery
    expect(recoverable.encrypted_payload).toBeNull();
    expect(exhausted.status).toBe('failed');
    expect(exhausted.encrypted_payload).toBeNull();
  });

  it('rejects already-verified, consumed, and expired OTP challenges before delivery and runs retention cleanup', async () => {
    const verifiedCh = seedChallenge('111111', 600_000, null, new Date().toISOString());
    const consumedCh = seedChallenge('222222', 600_000, new Date().toISOString(), null);
    const expiredCh = seedChallenge('333333', -60_000, null, null);
    const raceVerifiedCh = seedChallenge('444444', 600_000, null, null);

    const outVerified = seedEncryptedOutboxRow({ challenge_id: verifiedCh });
    const outConsumed = seedEncryptedOutboxRow({ challenge_id: consumedCh });
    const outExpired = seedEncryptedOutboxRow({ challenge_id: expiredCh });
    const outRaceVerified = seedEncryptedOutboxRow({ challenge_id: raceVerifiedCh });
    // Old row > 7 days to verify independent retention cleanup runs on scheduled worker invocation.
    const oldRow = seedEncryptedOutboxRow({
      status: 'sent',
      encrypted_payload: null,
      created_at: new Date(Date.now() - 8 * 86_400_000).toISOString(),
    });

    // Simulate user verifying raceVerifiedCh between SQL claim and JS pre-send check.
    state.mutateChallengeOnClaim = (challenges) => {
      const ch = challenges.get(raceVerifiedCh);
      if (ch) ch.verified_at = new Date().toISOString();
    };

    const res = await processOutboxGet(
      new Request('http://localhost/api/internal/process-outbox', {
        method: 'GET',
        headers: { authorization: `Bearer ${TEST_CRON_SECRET}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, claimed: 1, sent: 0, skippedInvalid: 1 });
    expect(state.sentMailCount).toBe(0);

    for (const row of [outVerified, outConsumed, outExpired, outRaceVerified]) {
      expect(row.status).toBe('failed');
      expect(row.encrypted_payload).toBeNull();
    }
    expect(state.outbox.has(oldRow.id)).toBe(false);
    expect(state.rpcCalls.some((c) => c.fn === 'service_cleanup_email_outbox')).toBe(true);
  });

  it('fails closed without decrypting or sending when challenge lookup errors, challenge is missing, or expiry is invalid', async () => {
    const decryptSpy = vi.spyOn(authServer, 'decryptOutboxPayload');
    const sb = createClient('https://example.supabase.co', 'sb_secret_test');

    try {
      // 1. Supabase lookup error must fail closed: do NOT decrypt, do NOT send,
      //    preserve delivery attempt count (attempts === 0), schedule backoff retry (no immediate retry loop),
      //    do NOT mark permanently failed, and succeed once DB lookup recovers.
      const lookupErrRow = seedEncryptedOutboxRow();
      state.challengeLookupError = 'connection reset by peer';
      const errRes = await drainEmailOutbox(sb, { batchSize: 6, concurrency: 1, timeBudgetMs: 1_000 });
      expect(errRes).toEqual({ claimed: 1, sent: 0, failed: 1, skippedInvalid: 0, released: 0 });
      expect(state.sentMailCount).toBe(0);
      expect(decryptSpy).not.toHaveBeenCalled();
      expect(lookupErrRow.status).toBe('pending');
      expect(lookupErrRow.locked_at).toBeNull();
      expect(lookupErrRow.attempts).toBe(0);
      expect(lookupErrRow.preflight_failures).toBe(1);
      expect(lookupErrRow.encrypted_payload).toMatch(/^v1:/);
      expect(lookupErrRow.last_error).toContain('Challenge lookup failed before dispatch');
      expect(new Date(lookupErrRow.next_attempt_at).getTime()).toBeGreaterThan(Date.now() + 10_000);

      // Immediate subsequent run before backoff window expires must NOT re-claim (no immediate retry loop).
      state.challengeLookupError = null;
      const immediatePoll = await drainEmailOutbox(sb, { batchSize: 6, concurrency: 1, timeBudgetMs: 1_000 });
      expect(immediatePoll).toEqual({ claimed: 0, sent: 0, failed: 0, skippedInvalid: 0, released: 0 });
      expect(state.sentMailCount).toBe(0);

      // Once backoff expires and DB lookup succeeds, normal delivery succeeds with attempts=1.
      lookupErrRow.next_attempt_at = new Date(Date.now() - 1_000).toISOString();
      const recoveredRes = await drainEmailOutbox(sb, { batchSize: 6, concurrency: 1, timeBudgetMs: 1_000 });
      expect(recoveredRes).toEqual({ claimed: 1, sent: 1, failed: 0, skippedInvalid: 0, released: 0 });
      expect(state.sentMailCount).toBe(1);
      expect(decryptSpy).toHaveBeenCalledTimes(1);
      decryptSpy.mockClear();
      expect(lookupErrRow.status).toBe('sent');
      expect(lookupErrRow.attempts).toBe(1);
      expect(lookupErrRow.preflight_failures).toBe(0);
      expect(lookupErrRow.encrypted_payload).toBeNull();
      state.sentMailCount = 0;
      state.outbox.delete(lookupErrRow.id);

      // 2. Missing challenge row between claim and pre-send check -> mark failed & scrub payload.
      const deletedCh = seedChallenge('555555', 600_000);
      const missingRow = seedEncryptedOutboxRow({ challenge_id: deletedCh });
      state.mutateChallengeOnClaim = (challenges) => {
        challenges.delete(deletedCh);
      };
      const missRes = await drainEmailOutbox(sb, { batchSize: 6, concurrency: 1, timeBudgetMs: 1_000 });
      expect(missRes).toEqual({ claimed: 1, sent: 0, failed: 0, skippedInvalid: 1, released: 0 });
      expect(state.sentMailCount).toBe(0);
      expect(decryptSpy).not.toHaveBeenCalled();
      expect(missingRow.status).toBe('failed');
      expect(missingRow.encrypted_payload).toBeNull();
      state.outbox.delete(missingRow.id);

      // 3. Invalid / malformed expiry timestamp -> mark failed & scrub payload.
      const badExpCh = seedChallenge('666666', 600_000);
      const badExpRow = seedEncryptedOutboxRow({ challenge_id: badExpCh });
      state.mutateChallengeOnClaim = (challenges) => {
        const ch = challenges.get(badExpCh);
        if (ch) ch.expires_at = 'not-a-valid-timestamp';
      };
      const expRes = await drainEmailOutbox(sb, { batchSize: 6, concurrency: 1, timeBudgetMs: 1_000 });
      expect(expRes).toEqual({ claimed: 1, sent: 0, failed: 0, skippedInvalid: 1, released: 0 });
      expect(state.sentMailCount).toBe(0);
      expect(decryptSpy).not.toHaveBeenCalled();
      expect(badExpRow.status).toBe('failed');
      expect(badExpRow.encrypted_payload).toBeNull();
      state.outbox.delete(badExpRow.id);

      // 4. Verified, consumed, or expired between claim & pre-send check -> mark failed & scrub payload.
      for (const mutate of [
        (ch: ChallengeRow) => { ch.verified_at = new Date().toISOString(); },
        (ch: ChallengeRow) => { ch.consumed_at = new Date().toISOString(); },
        (ch: ChallengeRow) => { ch.expires_at = new Date(Date.now() - 1_000).toISOString(); },
      ]) {
        const chId = seedChallenge('777777', 600_000);
        const row = seedEncryptedOutboxRow({ challenge_id: chId });
        state.mutateChallengeOnClaim = (challenges) => {
          const ch = challenges.get(chId);
          if (ch) mutate(ch);
        };
        const res = await drainEmailOutbox(sb, { batchSize: 6, concurrency: 1, timeBudgetMs: 1_000 });
        expect(res).toEqual({ claimed: 1, sent: 0, failed: 0, skippedInvalid: 1, released: 0 });
        expect(state.sentMailCount).toBe(0);
        expect(decryptSpy).not.toHaveBeenCalled();
        expect(row.status).toBe('failed');
        expect(row.encrypted_payload).toBeNull();
        state.outbox.delete(row.id);
      }
    } finally {
      decryptSpy.mockRestore();
    }
  });

  it('leaves zero OTP plaintext in DB records/logs and handles claim DB errors, wrong keys, and timeouts safely', async () => {
    const reqRes = await requestOtpPost(
      new Request('http://localhost/api/auth/request-otp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.15' },
        body: JSON.stringify({ purpose: 'register', accountType: 'student', identifier: '22A91A1201' }),
      }),
    );
    expect(reqRes.status).toBe(200);
    const otp = state.lastGeneratedOtp;
    expect(otp).toMatch(/^\d{6}$/);

    // Before delivery: neither challenge rows, outbox rows, nor audit logs may hold plaintext OTP.
    for (const ch of state.challenges.values()) {
      expect(JSON.stringify(ch)).not.toContain(otp);
    }
    for (const row of state.outbox.values()) {
      expect(JSON.stringify(row)).not.toContain(otp);
      expect(row.recipient_email).toBeNull();
      expect(row.subject).toBeNull();
    }
    for (const log of state.audits) {
      expect(JSON.stringify(log)).not.toContain(otp);
      expect(JSON.stringify(log)).not.toContain('22a91a1201@aec.edu.in');
    }
    await Promise.all(state.waitUntilCalls);

    const sb = createClient('https://example.supabase.co', 'sb_secret_test');

    // Claim RPC database failure returns gracefully with zero sends.
    state.claimRpcError = 'pg_pool exhausted';
    const claimErrRes = await drainEmailOutbox(sb);
    expect(claimErrRes).toEqual({ claimed: 0, sent: 0, failed: 0, skippedInvalid: 0, released: 0 });
    state.claimRpcError = null;

    // Provider TimeoutError schedules retryable backoff without leaking or sending.
    const timeoutRow = seedEncryptedOutboxRow();
    state.mailerMode = 'timeout';
    const toRes = await drainEmailOutbox(sb, { batchSize: 6, concurrency: 1, timeBudgetMs: 1_000 });
    expect(toRes).toEqual({ claimed: 1, sent: 0, failed: 1, skippedInvalid: 0, released: 0 });
    expect(timeoutRow.status).toBe('pending');
    expect(timeoutRow.attempts).toBe(1);
    expect(timeoutRow.last_error).toContain('aborted due to timeout');
    state.mailerMode = 'ok';
    state.outbox.delete(timeoutRow.id);

    // Wrong 32-byte OUTBOX_ENCRYPTION_KEY fails authenticated decryption without crashing worker or sending.
    const wrongKeyRow = seedEncryptedOutboxRow();
    process.env.OUTBOX_ENCRYPTION_KEY = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const badKeyRes = await drainEmailOutbox(sb, { batchSize: 6, concurrency: 1, timeBudgetMs: 1_000 });
    expect(badKeyRes).toEqual({ claimed: 1, sent: 0, failed: 1, skippedInvalid: 0, released: 0 });
    expect(wrongKeyRow.status).toBe('pending');
    expect(wrongKeyRow.attempts).toBe(1);
  });
});

describe('Fail-closed rate limiting across all API endpoints', () => {
  it.each(['error', 'null_data', 'unexpected', 'throw'] as const)(
    'returns HTTP 503 and aborts protected operations when rate-limit RPC returns %s',
    async (mode) => {
      state.rateLimitOverride = mode;
      state.authUser = { id: '11111111-1111-4111-8111-111111111111' };

      const reqOtp = await requestOtpPost(
        new Request('http://localhost/api/auth/request-otp', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ purpose: 'register', accountType: 'student', identifier: '22A91A1201' }),
        }),
      );
      expect(reqOtp.status).toBe(503);
      expect(state.challenges.size).toBe(0);

      const verOtp = await verifyOtpPost(
        new Request('http://localhost/api/auth/verify-otp', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ challengeId: '11111111-1111-4111-8111-111111111111', otp: '123456' }),
        }),
      );
      expect(verOtp.status).toBe(503);
      expect(state.rpcCalls.some((c) => c.fn === 'service_verify_otp_challenge')).toBe(false);

      const comp = await completePost(
        new Request('http://localhost/api/auth/complete', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            challengeId: '11111111-1111-4111-8111-111111111111',
            completionToken: 'tok',
            password: 'Password2026',
          }),
        }),
      );
      expect(comp.status).toBe(503);

      const rec = await recoveryPost(
        new Request('http://localhost/api/auth/recovery-request', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            accountType: 'student',
            identifier: '22A91A1201',
            claimedName: 'Test User',
            reason: 'Institutional email not mapped.',
          }),
        }),
      );
      expect(rec.status).toBe(503);
      expect(state.recoveryRequests.length).toBe(0);

      const rep = await reportPost(
        new Request('http://localhost/api/support/report', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            category: 'bug',
            subject: 'Report during outage',
            description: 'Detailed report description during DB rate-limit outage.',
          }),
        }),
      );
      expect(rep.status).toBe(503);
      expect(state.reports.length).toBe(0);

      const chat = await chatPost(
        new Request('http://localhost/api/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer mock-jwt' },
          body: JSON.stringify({ messages: [{ role: 'user', content: 'How do I use this?' }] }),
        }),
      );
      expect(chat.status).toBe(503);
      expect(state.rpcCalls.some((c) => c.fn === 'get_my_context')).toBe(false);
    },
  );
});

describe('Anonymous support report anti-spam controls', () => {
  it('silently drops honeypot spam and enforces duplicate + rate limits', async () => {
    const botRes = await reportPost(
      new Request('http://localhost/api/support/report', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.50' },
        body: JSON.stringify({
          category: 'bug',
          subject: 'Spam subject',
          description: 'Buy cheap things online at spam.invalid',
          website: 'https://spam.invalid',
        }),
      }),
    );
    expect(botRes.status).toBe(200);
    expect(state.reports.length).toBe(0);

    const validReport = {
      category: 'bug',
      subject: 'Broken dashboard link',
      description: 'Clicking the link on faculty page does not open.',
      pagePath: '/directory',
    };
    const first = await reportPost(
      new Request('http://localhost/api/support/report', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.51' },
        body: JSON.stringify(validReport),
      }),
    );
    expect(first.status).toBe(200);

    const duplicate = await reportPost(
      new Request('http://localhost/api/support/report', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.52' },
        body: JSON.stringify(validReport),
      }),
    );
    expect(duplicate.status).toBe(409);

    for (let i = 1; i <= 3; i++) {
      const r = await reportPost(
        new Request('http://localhost/api/support/report', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.99' },
          body: JSON.stringify({
            category: 'bug',
            subject: `Issue number ${i} on campus`,
            description: `Detailed report number ${i} for rate-limit validation.`,
          }),
        }),
      );
      expect(r.status).toBe(200);
    }

    const fourth = await reportPost(
      new Request('http://localhost/api/support/report', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.99' },
        body: JSON.stringify({
          category: 'bug',
          subject: 'Fourth report same IP',
          description: 'This fourth report from the same IP must be throttled.',
        }),
      }),
    );
    expect(fourth.status).toBe(429);
  });
});
