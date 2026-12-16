import { clientIp, enforceRateLimit, getAdminSupabase, getPublicSupabase, jsonResponse } from '../_lib/auth-server.js';

export const config = { maxDuration: 15 };

const CATEGORIES = new Set(['bug', 'availability', 'placement', 'account', 'other']);
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export async function POST(req: Request): Promise<Response> {
  const adminSb = getAdminSupabase();
  const publicSb = getPublicSupabase();
  if (!adminSb || !publicSb) {
    return jsonResponse({ error: 'Server is missing Supabase configuration.' }, 503);
  }

  let body: {
    category?: string;
    subject?: string;
    description?: string;
    contactEmail?: string;
    pagePath?: string;
    website?: string; // honeypot field
  };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid request payload.' }, 400);
  }

  // Silent honeypot drop for automated spam bots.
  if (typeof body.website === 'string' && body.website.trim().length > 0) {
    return jsonResponse({
      ok: true,
      message: 'Report submitted. Thank you for helping improve Campus Presence.',
    });
  }

  const category = CATEGORIES.has(body.category ?? '') ? body.category! : 'bug';
  const subject = String(body.subject ?? '').trim();
  const description = String(body.description ?? '').trim();
  const contactEmail = String(body.contactEmail ?? '').trim().toLowerCase();
  const pagePath = String(body.pagePath ?? '').trim().slice(0, 200);

  if (subject.length < 3 || subject.length > 140) {
    return jsonResponse({ error: 'Subject must be between 3 and 140 characters.' }, 400);
  }
  if (description.length < 10 || description.length > 2000) {
    return jsonResponse({ error: 'Description must be between 10 and 2000 characters.' }, 400);
  }
  if (contactEmail && !EMAIL_RE.test(contactEmail)) {
    return jsonResponse({ error: 'Enter a valid contact email or leave it blank.' }, 400);
  }

  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  let reporterId: string | null = null;
  let reporterIdentifier: string | null = null;

  if (token) {
    const { data: userData } = await publicSb.auth.getUser(token);
    if (userData?.user) {
      reporterId = userData.user.id;
      const { data: prof } = await adminSb
        .from('profiles')
        .select('identifier')
        .eq('id', reporterId)
        .maybeSingle();
      reporterIdentifier = prof?.identifier ?? null;
    }
  }

  const ip = clientIp(req);
  if (reporterId) {
    const userLimitResp = await enforceRateLimit(
      adminSb,
      'service_check_rate_limit',
      { p_bucket: 'problem_report_user', p_subject: reporterId, p_max_hits: 10, p_window_seconds: 3600 },
      'Too many problem reports submitted recently. Please try again later.',
      'Unable to submit reports right now. Please try again shortly.',
    );
    if (userLimitResp) return userLimitResp;
  } else {
    // Strict anonymous anti-spam: per-IP cap + global unauthenticated hourly cap (both fail closed).
    const ipLimitResp = await enforceRateLimit(
      adminSb,
      'service_check_rate_limit',
      { p_bucket: 'problem_report_anon_ip', p_subject: ip, p_max_hits: 3, p_window_seconds: 3600 },
      'Too many problem reports submitted from this network. Please sign in or try again later.',
      'Unable to submit reports right now. Please try again shortly.',
    );
    if (ipLimitResp) return ipLimitResp;

    const globalLimitResp = await enforceRateLimit(
      adminSb,
      'service_check_rate_limit',
      { p_bucket: 'problem_report_anon_global', p_subject: 'global', p_max_hits: 30, p_window_seconds: 3600 },
      'Anonymous report submissions are temporarily busy. Please sign in or try again shortly.',
      'Unable to submit reports right now. Please try again shortly.',
    );
    if (globalLimitResp) return globalLimitResp;
  }

  // Deduplicate identical reports within the last hour.
  const oneHourAgo = new Date(Date.now() - 3600_000).toISOString();
  const { data: dup } = await adminSb
    .from('problem_reports')
    .select('id')
    .eq('subject', subject)
    .eq('description', description)
    .gte('created_at', oneHourAgo)
    .limit(1)
    .maybeSingle();
  if (dup) {
    return jsonResponse({ error: 'This exact report was already submitted recently.' }, 409);
  }

  const { data, error } = await adminSb
    .from('problem_reports')
    .insert({
      reporter_id: reporterId,
      reporter_identifier: reporterIdentifier,
      reporter_email: contactEmail || null,
      category,
      subject,
      description,
      page_path: pagePath || null,
      status: 'open',
    })
    .select('id')
    .single();

  if (error || !data) {
    return jsonResponse({ error: 'Unable to save your report right now.' }, 500);
  }

  return jsonResponse({
    ok: true,
    reportId: data.id,
    message: 'Report submitted. Thank you for helping improve Campus Presence.',
  });
}
