import {
  COMPLETION_TTL_MINUTES,
  clientIp,
  enforceRateLimit,
  generateSalt,
  generateToken,
  getAdminSupabase,
  getOtpSecret,
  hmacDigest,
  jsonResponse,
} from '../_lib/auth-server.js';

export const config = { maxDuration: 15 };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNIFORM_VERIFY_ERROR =
  'The verification code is invalid or has expired. Please check the code or request a new one.';

interface AtomicVerifyResult {
  verified?: boolean;
  purpose?: string;
  account_type?: string;
  identifier?: string;
  account_exists?: boolean;
  masked_email?: string;
  prefill?: {
    fullName: string;
    department: string | null;
    academicYear: string | null;
    section: string | null;
  } | null;
}

export async function POST(req: Request): Promise<Response> {
  const sb = getAdminSupabase();
  if (!sb) return jsonResponse({ error: 'Server is missing Supabase service configuration.' }, 503);

  let secret: string;
  try {
    secret = getOtpSecret();
  } catch {
    return jsonResponse({ error: 'Verification service is not properly configured.' }, 503);
  }

  let body: { challengeId?: string; otp?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid request payload.' }, 400);
  }

  const challengeId = String(body.challengeId ?? '').trim();
  const otp = String(body.otp ?? '').trim();
  if (!UUID_RE.test(challengeId) || !/^\d{6}$/.test(otp)) {
    return jsonResponse({ error: UNIFORM_VERIFY_ERROR }, 400);
  }

  const ip = clientIp(req);
  const ipLimitResp = await enforceRateLimit(
    sb,
    'service_check_rate_limit',
    { p_bucket: 'otp_verify_ip', p_subject: ip, p_max_hits: 30, p_window_seconds: 900 },
    'Too many verification attempts. Please wait a few minutes.',
  );
  if (ipLimitResp) return ipLimitResp;

  // Fetch immutable challenge salt (falling back to dummy salt on unknown challenge IDs
  // so HMAC computation happens consistently without keeping OTP_HMAC_SECRET in Postgres).
  const { data: saltRow, error: saltErr } = await sb
    .from('identity_verification_challenges')
    .select('otp_salt')
    .eq('id', challengeId)
    .maybeSingle();

  if (saltErr) {
    return jsonResponse({ error: 'Verification service is temporarily unavailable. Please try again shortly.' }, 503);
  }

  const effectiveSalt = typeof saltRow?.otp_salt === 'string' && saltRow.otp_salt ? saltRow.otp_salt : generateSalt();
  const candidateHash = hmacDigest(otp, effectiveSalt, secret);
  const completionToken = generateToken();
  const completionTokenHash = hmacDigest(completionToken, effectiveSalt, secret);

  // Atomic row-locked verification & attempt increment inside PostgreSQL.
  const { data: verifyData, error: verifyErr } = await sb.rpc('service_verify_otp_challenge', {
    p_challenge_id: challengeId,
    p_candidate_hash: candidateHash,
    p_completion_token_hash: completionTokenHash,
    p_completion_ttl_minutes: COMPLETION_TTL_MINUTES,
  });

  if (verifyErr || !verifyData || typeof verifyData !== 'object') {
    return jsonResponse({ error: 'Verification service is temporarily unavailable. Please try again shortly.' }, 503);
  }

  const result = verifyData as AtomicVerifyResult;
  if (result.verified !== true) {
    return jsonResponse({ error: UNIFORM_VERIFY_ERROR }, 400);
  }

  return jsonResponse({
    ok: true,
    verified: true,
    completionToken,
    purpose: result.purpose,
    accountType: result.account_type,
    identifier: result.identifier,
    accountExists: Boolean(result.account_exists),
    maskedEmail: result.masked_email,
    prefill: result.prefill ?? null,
  });
}
