import {
  clientIp,
  enforceRateLimit,
  getAdminSupabase,
  isValidIdentifier,
  jsonResponse,
  logVerificationAudit,
  normalizeIdentifier,
  type AccountType,
} from '../_lib/auth-server.js';

export const config = { maxDuration: 15 };

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export async function POST(req: Request): Promise<Response> {
  const sb = getAdminSupabase();
  if (!sb) return jsonResponse({ error: 'Server is missing Supabase service configuration.' }, 503);

  let body: {
    accountType?: string;
    identifier?: string;
    claimedName?: string;
    contactEmail?: string;
    reason?: string;
  };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid request payload.' }, 400);
  }

  const accountType = (['student', 'operator', 'official'].includes(body.accountType ?? '') ? body.accountType : null) as AccountType | null;
  const identifier = normalizeIdentifier(body.identifier ?? '');
  const claimedName = String(body.claimedName ?? '').trim();
  const contactEmail = String(body.contactEmail ?? '').trim().toLowerCase();
  const reason = String(body.reason ?? '').trim();

  if (!accountType || !isValidIdentifier(identifier)) {
    return jsonResponse({ error: 'Enter a valid account category and roll number or employee ID.' }, 400);
  }
  if (claimedName.length < 2 || claimedName.length > 120) {
    return jsonResponse({ error: 'Enter your full name (2–120 characters).' }, 400);
  }
  if (contactEmail && !EMAIL_RE.test(contactEmail)) {
    return jsonResponse({ error: 'Enter a valid contact email or leave it blank.' }, 400);
  }
  if (reason.length < 5 || reason.length > 1000) {
    return jsonResponse({ error: 'Briefly explain the issue (5–1000 characters).' }, 400);
  }

  const ip = clientIp(req);
  const ipLimitResp = await enforceRateLimit(
    sb,
    'service_check_rate_limit',
    { p_bucket: 'recovery_req_ip', p_subject: ip, p_max_hits: 5, p_window_seconds: 3600 },
    'Too many recovery requests from this network. Please try again later.',
  );
  if (ipLimitResp) return ipLimitResp;

  const idLimitResp = await enforceRateLimit(
    sb,
    'service_check_rate_limit',
    { p_bucket: 'recovery_req_id', p_subject: `${accountType}:${identifier}`, p_max_hits: 3, p_window_seconds: 3600 },
    'A recovery request for this ID was already submitted recently. Please wait before trying again.',
  );
  if (idLimitResp) return idLimitResp;

  const { data: inserted, error } = await sb
    .from('account_recovery_requests')
    .insert({
      account_type: accountType,
      identifier,
      claimed_name: claimedName,
      contact_email: contactEmail || null,
      reason,
      status: 'pending',
    })
    .select('id')
    .single();

  if (error || !inserted) {
    return jsonResponse({ error: 'Could not submit your request right now.' }, 500);
  }

  await logVerificationAudit(sb, 'auth.recovery_requested', 'account_recovery_requests', inserted.id, {
    account_type: accountType,
    identifier,
  });

  return jsonResponse({
    ok: true,
    message:
      'Your verification assistance request has been logged for the Campus Presence administrator. Please contact the administration office if urgent.',
  });
}
