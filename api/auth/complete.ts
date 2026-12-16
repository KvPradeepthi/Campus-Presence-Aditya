import {
  clientIp,
  enforceRateLimit,
  getAdminSupabase,
  getOtpSecret,
  hmacDigest,
  isValidPassword,
  jsonResponse,
  safeEqualHex,
} from '../_lib/auth-server.js';

export const config = { maxDuration: 15 };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request): Promise<Response> {
  const sb = getAdminSupabase();
  if (!sb) return jsonResponse({ error: 'Server is missing Supabase service configuration.' }, 503);

  let secret: string;
  try {
    secret = getOtpSecret();
  } catch {
    return jsonResponse({ error: 'Verification service is not properly configured.' }, 503);
  }

  let body: {
    challengeId?: string;
    completionToken?: string;
    password?: string;
  };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid request payload.' }, 400);
  }

  const challengeId = String(body.challengeId ?? '').trim();
  const completionToken = String(body.completionToken ?? '').trim();
  const password = String(body.password ?? '');

  if (!UUID_RE.test(challengeId) || !completionToken) {
    return jsonResponse({ error: 'Your verification session is invalid. Please start again.' }, 400);
  }
  if (!isValidPassword(password)) {
    return jsonResponse({ error: 'Password must be 8–72 characters and include both letters and numbers.' }, 400);
  }

  const ip = clientIp(req);
  const ipLimitResp = await enforceRateLimit(
    sb,
    'service_check_rate_limit',
    { p_bucket: 'auth_complete_ip', p_subject: ip, p_max_hits: 15, p_window_seconds: 900 },
    'Too many requests. Please wait a few minutes.',
  );
  if (ipLimitResp) return ipLimitResp;

  const { data: ch } = await sb
    .from('identity_verification_challenges')
    .select('*')
    .eq('id', challengeId)
    .maybeSingle();

  if (
    !ch ||
    ch.is_decoy ||
    !ch.institutional_email ||
    !ch.verified_at ||
    ch.consumed_at ||
    !ch.completion_token_hash ||
    !ch.completion_expires_at ||
    new Date(ch.completion_expires_at).getTime() <= Date.now()
  ) {
    return jsonResponse({ error: 'Your verification has expired. Please request a new code.' }, 400);
  }

  const candidateHash = hmacDigest(completionToken, ch.otp_salt, secret);
  if (!safeEqualHex(candidateHash, ch.completion_token_hash)) {
    return jsonResponse({ error: 'Invalid verification token.' }, 403);
  }

  // Atomically consume the challenge so it cannot be replayed.
  const { data: consumed } = await sb
    .from('identity_verification_challenges')
    .update({ consumed_at: new Date().toISOString() })
    .eq('id', ch.id)
    .is('consumed_at', null)
    .select('id')
    .maybeSingle();

  if (!consumed) {
    return jsonResponse({ error: 'This verification has already been used. Please start again.' }, 409);
  }

  const isStudent = ch.account_type === 'student';
  const { data: existingProfiles } = await sb
    .from('profiles')
    .select('id, account_type')
    .eq('identifier', ch.identifier);

  const existing = (existingProfiles ?? []).find((p) => (p.account_type === 'student') === isStudent) ?? null;

  if (existing) {
    const { data, error } = await sb.rpc('service_reset_verified_password', {
      p_account_type: ch.account_type,
      p_identifier: ch.identifier,
      p_new_password: password,
      p_institutional_email: ch.institutional_email,
      p_purpose: ch.purpose,
    });
    if (error) {
      return jsonResponse({ error: error.message || 'Could not reset password.' }, 400);
    }
    const res = data as { login_email: string; account_type: string };
    return jsonResponse({
      ok: true,
      action: 'recovered',
      accountType: res.account_type,
      identifier: ch.identifier,
      loginEmail: res.login_email,
    });
  }

  if (ch.purpose === 'recovery') {
    return jsonResponse({
      error: 'No existing account was found for this ID. Please use Create Account instead.',
    }, 404);
  }

  // Authoritative identity & academic fields come strictly from student_registry / employee_registry in Postgres.
  const { data, error } = await sb.rpc('service_create_verified_account', {
    p_account_type: ch.account_type,
    p_identifier: ch.identifier,
    p_full_name: '',
    p_password: password,
    p_institutional_email: ch.institutional_email,
    p_department: null,
    p_academic_year: null,
    p_section: null,
  });

  if (error) {
    return jsonResponse({ error: error.message || 'Could not complete registration.' }, 400);
  }

  const res = data as {
    login_email: string;
    linked_faculty_id?: string | null;
    assignments?: number;
    placements?: boolean;
  };

  return jsonResponse({
    ok: true,
    action: 'registered',
    accountType: ch.account_type,
    identifier: ch.identifier,
    loginEmail: res.login_email,
    linkedFacultyId: res.linked_faculty_id ?? null,
    assignments: res.assignments ?? 0,
    placements: Boolean(res.placements),
  });
}
