import { randomBytes } from 'node:crypto';
import {
  OTP_TTL_MINUTES,
  RESEND_COOLDOWN_SECONDS,
  MAX_OTP_ATTEMPTS,
  clientIp,
  encryptOutboxPayload,
  enforceRateLimit,
  generateOtpCode,
  generateSalt,
  getAdminSupabase,
  getOtpSecret,
  getOutboxEncryptionKey,
  hmacDigest,
  isValidIdentifier,
  jsonResponse,
  logVerificationAudit,
  maskEmail,
  normalizeIdentifier,
  outboxAad,
  scheduleBackground,
  type AccountType,
  type ChallengePurpose,
} from '../_lib/auth-server.js';
import { buildOtpEmail, isEmailDeliveryConfigured } from '../_lib/mailer.js';
import { drainEmailOutbox } from '../_lib/outbox.js';

export const config = { maxDuration: 15 };

const GENERIC_SUCCESS_MESSAGE =
  'If this ID matches an active institutional record with a registered email, a 6-digit verification code has been sent.';

export async function POST(req: Request): Promise<Response> {
  const sb = getAdminSupabase();
  if (!sb) return jsonResponse({ error: 'Server is missing Supabase service configuration.' }, 503);

  let secret: string;
  try {
    secret = getOtpSecret();
    getOutboxEncryptionKey();
  } catch {
    return jsonResponse({ error: 'Verification service is not properly configured.' }, 503);
  }

  if (!isEmailDeliveryConfigured()) {
    return jsonResponse({ error: 'Verification email delivery is not configured yet. Please contact the administrator.' }, 503);
  }

  let body: { purpose?: string; accountType?: string; identifier?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid request payload.' }, 400);
  }

  const purpose = body.purpose === 'recovery' ? 'recovery' : body.purpose === 'register' ? 'register' : null;
  const accountType = (['student', 'operator', 'official'].includes(body.accountType ?? '') ? body.accountType : null) as AccountType | null;
  const identifier = normalizeIdentifier(body.identifier ?? '');

  if (!purpose || !accountType || !isValidIdentifier(identifier)) {
    return jsonResponse({ error: 'Enter a valid account category and roll number or employee ID.' }, 400);
  }

  const ip = clientIp(req);
  const ipLimitResp = await enforceRateLimit(
    sb,
    'service_check_rate_limit',
    { p_bucket: 'otp_req_ip', p_subject: ip, p_max_hits: 20, p_window_seconds: 900 },
    'Too many verification requests from this network. Please try again later.',
  );
  if (ipLimitResp) return ipLimitResp;

  const idLimitResp = await enforceRateLimit(
    sb,
    'service_check_rate_limit',
    { p_bucket: 'otp_req_id', p_subject: `${accountType}:${identifier}`, p_max_hits: 5, p_window_seconds: 900 },
    'Too many verification codes requested for this ID. Please wait 15 minutes.',
  );
  if (idLimitResp) return idLimitResp;

  // Enforce resend cooldown identically for both matched and unmatched IDs.
  const { data: latest, error: latestErr } = await sb
    .from('identity_verification_challenges')
    .select('id, resend_available_at')
    .eq('purpose', purpose as ChallengePurpose)
    .eq('account_type', accountType)
    .eq('identifier', identifier)
    .is('consumed_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (latestErr) {
    return jsonResponse({ error: 'Unable to start verification right now.' }, 503);
  }

  if (latest?.resend_available_at) {
    const waitMs = new Date(latest.resend_available_at).getTime() - Date.now();
    if (waitMs > 0) {
      const retryAfterSeconds = Math.ceil(waitMs / 1000);
      return jsonResponse({
        error: `Please wait ${retryAfterSeconds}s before requesting another code.`,
        retryAfterSeconds,
      }, 429);
    }
  }

  let institutionalEmail: string | null = null;
  let skipReason: string | null = null;

  if (accountType === 'student') {
    const { data: stu, error: stuErr } = await sb
      .from('student_registry')
      .select('roll_no, email, is_active')
      .eq('roll_no', identifier)
      .maybeSingle();
    if (stuErr) return jsonResponse({ error: 'Unable to start verification right now.' }, 503);
    if (!stu) skipReason = 'not_in_student_registry';
    else if (!stu.is_active) skipReason = 'inactive_student_record';
    else if (!stu.email) skipReason = 'missing_student_email';
    else institutionalEmail = String(stu.email).trim().toLowerCase();
  } else {
    const { data: emp, error: empErr } = await sb
      .from('employee_registry')
      .select('employee_id, email, eligible_role, is_active')
      .eq('employee_id', identifier)
      .maybeSingle();
    if (empErr) return jsonResponse({ error: 'Unable to start verification right now.' }, 503);
    if (!emp) skipReason = 'not_in_employee_registry';
    else if (!emp.is_active) skipReason = 'inactive_employee_record';
    else if (!emp.email) skipReason = 'missing_employee_email';
    else if (emp.eligible_role !== accountType) {
      if (purpose === 'register') {
        skipReason = 'role_not_authorised';
      } else {
        const { data: existingProf, error: profErr } = await sb
          .from('profiles')
          .select('id')
          .eq('identifier', identifier)
          .eq('account_type', accountType)
          .maybeSingle();
        if (profErr) return jsonResponse({ error: 'Unable to start verification right now.' }, 503);
        if (!existingProf) skipReason = 'role_not_authorised';
        else institutionalEmail = String(emp.email).trim().toLowerCase();
      }
    } else {
      institutionalEmail = String(emp.email).trim().toLowerCase();
    }
  }

  // Invalidate prior unconsumed challenges for this tuple.
  await sb
    .from('identity_verification_challenges')
    .update({ consumed_at: new Date().toISOString() })
    .eq('purpose', purpose)
    .eq('account_type', accountType)
    .eq('identifier', identifier)
    .is('consumed_at', null);

  const now = Date.now();
  const salt = generateSalt();
  const isDecoy = !institutionalEmail;
  const otp = isDecoy ? null : generateOtpCode();
  const otpHash = isDecoy
    ? hmacDigest(`decoy:${randomBytes(24).toString('hex')}`, salt, secret)
    : hmacDigest(otp!, salt, secret);
  const masked = isDecoy ? '***' : maskEmail(institutionalEmail!);

  const { data: created, error: insertErr } = await sb
    .from('identity_verification_challenges')
    .insert({
      purpose,
      account_type: accountType,
      identifier,
      institutional_email: institutionalEmail ?? '',
      email_masked: masked,
      otp_hash: otpHash,
      otp_salt: salt,
      attempts: 0,
      max_attempts: MAX_OTP_ATTEMPTS,
      resend_available_at: new Date(now + RESEND_COOLDOWN_SECONDS * 1000).toISOString(),
      expires_at: new Date(now + OTP_TTL_MINUTES * 60_000).toISOString(),
      requested_ip: ip,
      is_decoy: isDecoy,
    })
    .select('id')
    .single();

  if (insertErr || !created) {
    return jsonResponse({ error: 'Unable to start verification right now.' }, 500);
  }

  if (isDecoy) {
    await logVerificationAudit(sb, 'auth.otp_skipped', 'identity_verification_challenges', created.id, {
      purpose,
      account_type: accountType,
      identifier,
      reason: skipReason ?? 'unmatched',
    });
  } else {
    // Queue persistent outbox message and return immediately; real email delivery runs asynchronously
    // so response timing and errors never leak account existence.
    const emailPayload = buildOtpEmail({
      otp: otp!,
      purpose,
      identifier,
      expiresMinutes: OTP_TTL_MINUTES,
    });
    const encryptedPayload = encryptOutboxPayload(
      {
        to: institutionalEmail!,
        subject: emailPayload.subject,
        text: emailPayload.text,
        html: emailPayload.html,
      },
      outboxAad(accountType, identifier, purpose),
    );
    const { error: outboxErr } = await sb.from('email_outbox').insert({
      challenge_id: created.id,
      purpose,
      account_type: accountType,
      identifier,
      encrypted_payload: encryptedPayload,
      recipient_email: null,
      subject: null,
      text_body: null,
      html_body: null,
      status: 'pending',
    });

    if (outboxErr) {
      await logVerificationAudit(sb, 'auth.otp_delivery_failed', 'identity_verification_challenges', created.id, {
        purpose,
        account_type: accountType,
        identifier,
        error: outboxErr.message.slice(0, 120),
      });
    } else {
      await logVerificationAudit(sb, 'auth.otp_requested', 'identity_verification_challenges', created.id, {
        purpose,
        account_type: accountType,
        identifier,
        masked_email: masked,
      });
    }
  }

  scheduleBackground(() =>
    drainEmailOutbox(sb, {
      batchSize: 4,
      concurrency: 2,
      timeBudgetMs: 10_000,
      providerTimeoutMs: 8_000,
    }),
  );

  return jsonResponse({
    ok: true,
    challengeId: created.id,
    cooldownSeconds: RESEND_COOLDOWN_SECONDS,
    expiresInMinutes: OTP_TTL_MINUTES,
    message: GENERIC_SUCCESS_MESSAGE,
  });
}
