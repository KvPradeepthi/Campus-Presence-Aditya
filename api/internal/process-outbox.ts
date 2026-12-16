import { createHash, timingSafeEqual } from 'node:crypto';
import { getAdminSupabase, getOutboxEncryptionKey, jsonResponse } from '../_lib/auth-server.js';
import { isEmailDeliveryConfigured } from '../_lib/mailer.js';
import { drainEmailOutbox } from '../_lib/outbox.js';

export const config = { maxDuration: 30 };

function tokensMatch(expected: string, actual: string): boolean {
  const digestA = createHash('sha256').update(expected).digest();
  const digestB = createHash('sha256').update(actual).digest();
  return timingSafeEqual(digestA, digestB);
}

/**
 * Scheduled Vercel Cron (GET) and manual trigger (POST) handler for processing
 * pending, failed-backoff, and stale email_outbox deliveries within a strict
 * execution budget, plus independent retention cleanup. Fail-closed on CRON_SECRET.
 */
async function handleProcessOutbox(req: Request): Promise<Response> {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret || cronSecret.length < 32) {
    return jsonResponse({ error: 'Outbox worker secret is not configured.' }, 503);
  }

  const provided = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() ?? '';
  if (!provided || !tokensMatch(cronSecret, provided)) {
    return jsonResponse({ error: 'Unauthorized.' }, 401);
  }

  try {
    getOutboxEncryptionKey();
  } catch {
    return jsonResponse({ error: 'Outbox encryption key is not properly configured.' }, 503);
  }

  const sb = getAdminSupabase();
  if (!sb) return jsonResponse({ error: 'Server is missing Supabase service configuration.' }, 503);
  if (!isEmailDeliveryConfigured()) {
    return jsonResponse({ error: 'Email delivery is not configured.' }, 503);
  }

  const summary = await drainEmailOutbox(sb, {
    batchSize: 6,
    concurrency: 3,
    timeBudgetMs: 20_000,
    providerTimeoutMs: 10_000,
  });

  // Run retention cleanup independently of delivery completions.
  await sb.rpc('service_cleanup_email_outbox', { p_retention_days: 7 }).then(undefined, () => undefined);

  return jsonResponse({ ok: true, ...summary });
}

export async function GET(req: Request): Promise<Response> {
  return handleProcessOutbox(req);
}

export async function POST(req: Request): Promise<Response> {
  return handleProcessOutbox(req);
}
