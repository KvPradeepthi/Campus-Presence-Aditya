// Campus Presence — live database authorization & realtime verification.
// Uses the demo accounts from .demo-credentials.local.json (gitignored). Only touches fictional demo data.
//   npm run test:db
import { readCreds, signIn } from '../provision-demo/provision.mjs';

const creds = readCreds();
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ` — ${extra}` : ''}`); };
const facultyId = async (c, key) => (await c.from('faculty_profiles').select('id').eq('external_key', key).single()).data.id;

const [student, official, official2, operator, placement] = await Promise.all(['student', 'official', 'official2', 'operator', 'placement'].map((k) => signIn(creds, k)));
const ananya = await facultyId(student, 'demo:ananya-rao');
const kiran = await facultyId(student, 'demo:kiran-varma');
const lakshmi = await facultyId(student, 'demo:lakshmi-devi');

// --- Directory visibility
const dir = await student.from('faculty_directory').select('id', { count: 'exact', head: true });
check('student can read faculty directory', !dir.error && dir.count > 400, `${dir.count} profiles`);
const seniors = await student.from('faculty_directory').select('display_name').eq('is_senior_official', true);
for (const n of ['Dr. M Sreenivasa Reddy', 'Dr. M.B. Srinivas', 'Dr. S Rama Sree', 'Dr. A Ramesh', 'Dr. G Suresh', 'Dr. M V Rajesh']) {
  const hits = seniors.data.filter((s) => s.display_name === n);
  check(`mandatory official "${n}" present exactly once among seniors`, hits.length === 1, hits.map((h) => h.display_name).join(', '));
}

// --- Status authorization
let r = await student.rpc('publish_faculty_status', { p_faculty_id: ananya, p_status: 'available' });
check('student cannot publish faculty status', !!r.error);
r = await official.rpc('publish_faculty_status', { p_faculty_id: kiran, p_status: 'available' });
check('official cannot update another official', !!r.error);
r = await operator.rpc('publish_faculty_status', { p_faculty_id: lakshmi, p_status: 'available' });
check('operator cannot update unassigned official', !!r.error);
const direct = await official.from('faculty_current_status').update({ status: 'available' }).eq('faculty_id', ananya).select();
check('direct table writes to canonical status are blocked', !!direct.error || direct.data.length === 0);

// --- Cross-account realtime sync: official publishes, student receives
const received = new Promise((resolve) => {
  const ch = student.channel('verify-sync').on('postgres_changes', { event: '*', schema: 'public', table: 'faculty_current_status' }, (p) => { if (p.new?.faculty_id === ananya) resolve({ p, ch }); }).subscribe(async (s) => {
    if (s !== 'SUBSCRIBED') return;
    await new Promise((x) => setTimeout(x, 2000));
    const res = await official.rpc('publish_faculty_status', { p_faculty_id: ananya, p_status: 'in_meeting', p_note: 'Verification run' });
    check('official publishes own status', !res.error, res.error?.message);
  });
});
const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 15000));
const got = await Promise.race([received, timeout]);
check('student receives status change via realtime', got?.p?.new?.status === 'in_meeting');
if (got) await student.removeChannel(got.ch);
const seen = await official2.from('faculty_directory').select('effective_status').eq('id', ananya).single();
check('second account reads same canonical status', seen.data?.effective_status === 'in_meeting');
r = await operator.rpc('publish_faculty_status', { p_faculty_id: ananya, p_status: 'available' });
check('assigned operator can update official', !r.error, r.error?.message);
const after = await student.from('faculty_directory').select('effective_status').eq('id', ananya).single();
check('student sees operator update', after.data?.effective_status === 'available');

// --- Placement data protection
const progS = await student.from('placement_programs').select('id');
check('student cannot read placement programs', !progS.error && progS.data.length === 0);
const rosterS = await student.from('program_roster_entries').select('id,phone').limit(1);
check('student cannot read roster / contacts', !rosterS.error && rosterS.data.length === 0);
const rosterO = await official2.from('program_roster_entries').select('id').limit(1);
check("an official cannot read another official's program roster", !rosterO.error && rosterO.data.length === 0);
{
  const o2Uid = (await official2.auth.getUser()).data.user.id;
  const today = new Date().toISOString().slice(0, 10);
  const mine = await official2.from('placement_programs').insert({ title: 'Verification program', organization: 'Test', start_date: today, end_date: today, created_by: o2Uid }).select('id').single();
  check('any official can create a placement program (no approval)', !mine.error, mine.error?.message);
  const seen2 = (await official2.from('placement_programs').select('id,created_by')).data ?? [];
  check('an official sees only their own programs', seen2.length > 0 && seen2.every((p) => p.created_by === o2Uid));
  const stu = await student.from('placement_programs').select('id').eq('id', mine.data?.id ?? '00000000-0000-0000-0000-000000000000');
  check("students cannot see an official's program", !stu.error && stu.data.length === 0);
  const gone = await official2.from('placement_programs').delete().eq('id', mine.data?.id).select('id');
  check('program owner can delete their own program', !gone.error && gone.data?.length === 1, gone.error?.message);
}
const progP = await placement.from('program_overview').select('id,title,student_count');
check('placement faculty can read their programs', !progP.error && progP.data.length >= 3, progP.data?.map((p) => `${p.title} (${p.student_count})`).join('; '));
const sess = await placement.from('session_attendance_summary').select('*').order('session_date', { ascending: false }).limit(1).single();
check('session summary counts are consistent', sess.data && sess.data.expected === sess.data.present + sess.data.absent + sess.data.unmarked, JSON.stringify(sess.data && { expected: sess.data.expected, present: sess.data.present, absent: sess.data.absent, unmarked: sess.data.unmarked }));
r = await student.rpc('mark_attendance', { p_session_id: sess.data.session_id, p_row_ids: [crypto.randomUUID()], p_status: 'present' });
check('student cannot mark attendance', !!r.error);
const admin = await student.rpc('admin_list_users', {});
check('student cannot call admin functions', !!admin.error);

// --- Presence controls: duration and status message
const in90 = new Date(Date.now() + 90 * 60_000).toISOString();
r = await official.rpc('publish_faculty_status', { p_faculty_id: ananya, p_status: 'available', p_until: in90 });
check('official sets status with a custom duration', !r.error && Math.abs(new Date(r.data.expires_at) - new Date(in90)) < 2000, r.error?.message ?? r.data?.expires_at);
r = await official.rpc('publish_faculty_status', { p_faculty_id: ananya, p_status: 'available', p_until: new Date(Date.now() - 60_000).toISOString() });
check('duration in the past is rejected', !!r.error);
r = await official.rpc('set_faculty_status_note', { p_faculty_id: ananya, p_note: 'Project reviews after 2 PM' });
const noted = await student.from('faculty_directory').select('effective_status,status_note').eq('id', ananya).single();
check('status message is visible to students without changing status', !r.error && noted.data?.status_note === 'Project reviews after 2 PM' && noted.data?.effective_status === 'available', r.error?.message);
r = await student.rpc('set_faculty_status_note', { p_faculty_id: ananya, p_note: 'hacked' });
check('student cannot set a status message', !!r.error);

// --- Official calendar
const mk = (mins, len, extra = {}) => ({ title: 'Verification meeting', category: 'meeting', all_day: false, visibility: 'private',
  starts_at: new Date(Date.now() + mins * 60_000).toISOString(), ends_at: new Date(Date.now() + (mins + len) * 60_000).toISOString(), ...extra });
const studentUid = (await student.auth.getUser()).data.user.id;
const officialUid = (await official.auth.getUser()).data.user.id;
r = await student.from('official_events').insert(mk(60, 30)).select();
check('student cannot create calendar events', !!r.error);
r = await official.from('official_events').insert({ ...mk(60, 30), owner_id: studentUid }).select().single();
check('official creates an event; owner is forced to themselves', !r.error && r.data.owner_id === officialUid && r.data.faculty_id === ananya, r.error?.message);
const privId = r.data?.id;
r = await official.from('official_events').insert(mk(120, 60, { title: 'Open review hour', visibility: 'public' })).select().single();
const pubId = r.data?.id;
const sees = await student.from('faculty_public_events').select('id,title').eq('faculty_id', ananya);
check('students see public events but not private ones', !sees.error && sees.data.some((e) => e.id === pubId) && !sees.data.some((e) => e.id === privId));
const raw = await student.from('official_events').select('id').eq('id', privId);
check('private event is hidden from other accounts', !raw.error && raw.data.length === 0);
r = await official2.from('official_events').update({ title: 'changed' }).eq('id', pubId).select();
check('another official cannot edit the event', !r.error && r.data.length === 0);
r = await official.from('official_events').update({ status_applied: true, title: 'Renamed' }).eq('id', privId).select().single();
check('owner edits event; bookkeeping columns stay server-controlled', !r.error && r.data.title === 'Renamed' && r.data.status_applied === false, r.error?.message);
r = await official.from('official_events').insert(mk(30, -10)).select();
check('event ending before it starts is rejected', !!r.error);

// Calendar → live status (pg_cron tick, every minute): applies at start, restores the previous status at the end.
const live = await official.from('official_events').insert(mk(-1, 2.2, { title: 'Live sync check', visibility: 'public', auto_status: 'in_meeting' })).select().single();
check('auto-status event created', !live.error, live.error?.message);
const waitFor = async (pred, ms) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const d = (await student.from('faculty_directory').select('effective_status,status_note').eq('id', ananya).single()).data;
    if (pred(d)) return d;
    await new Promise((x) => setTimeout(x, 5000));
  }
  return null;
};
const applied = await waitFor((d) => d?.effective_status === 'in_meeting', 80_000);
check('calendar event switches live status to "In a meeting"', !!applied && applied.status_note === 'Live sync check', JSON.stringify(applied));
const restored = await waitFor((d) => d?.effective_status === 'available', 160_000);
check('previous status and message restored after the event ends', !!restored && restored.status_note === 'Project reviews after 2 PM', JSON.stringify(restored));
await official.from('official_events').delete().in('id', [privId, pubId, live.data?.id].filter(Boolean));
const left = await official.from('official_events').select('id').eq('title', 'Live sync check');
check('owner deletes events', !left.error && left.data.length === 0);
await official.rpc('publish_faculty_status', { p_faculty_id: ananya, p_status: 'available' });

// --- Identity verification & anti-escalation security checks
const ctx2 = async (c) => (await c.rpc('get_my_context')).data;
r = await student.rpc('claim_faculty_profile', { p_faculty_id: lakshmi });
check('student cannot claim a faculty profile', !!r.error);
r = await official2.rpc('claim_faculty_profile', { p_faculty_id: ananya });
check('official cannot claim a profile linked to someone else', !!r.error, r.error?.message);
r = await official2.rpc('claim_faculty_profile', { p_faculty_id: lakshmi });
check('official cannot claim another employee’s unlinked profile', !!r.error, r.error?.message);
r = await official2.rpc('release_my_faculty_profile');
check('official can unlink their profile', !r.error && (await ctx2(official2)).linked_faculty_id === null, r.error?.message);
const claimed = (await official2.rpc('claimed_faculty_ids')).data;
check('released profile is free to claim again', Array.isArray(claimed) && !claimed.includes(kiran) && claimed.includes(ananya));
r = await official2.rpc('publish_faculty_status', { p_faculty_id: kiran, p_status: 'available' });
check('unlinked official cannot update that profile', !!r.error);
r = await official2.rpc('claim_faculty_profile', { p_faculty_id: kiran });
check('official can re-claim only their own registry-verified profile', !r.error && (await ctx2(official2)).linked_faculty_id === kiran, r.error?.message);
r = await official2.rpc('publish_faculty_status', { p_faculty_id: kiran, p_status: 'available' });
check('newly linked official can update their status immediately', !r.error, r.error?.message);

r = await student.rpc('operator_add_official', { p_faculty_id: lakshmi });
check('student cannot add officials to manage', !!r.error);
r = await operator.rpc('operator_add_official', { p_faculty_id: lakshmi });
check('operator cannot self-assign arbitrary officials without admin', !!r.error, r.error?.message);
const myOps = (await official.rpc('get_my_operators')).data ?? [];
const opUid = (await operator.auth.getUser()).data.user.id;
check('official sees assigned operators', myOps.some((o) => o.operator_id === opUid));

const stuRegRead = await student.from('student_registry').select('*').limit(1);
check('student cannot read student_registry', !!stuRegRead.error || stuRegRead.data.length === 0);
const empRegRead = await student.from('employee_registry').select('*').limit(1);
check('student cannot read employee_registry', !!empRegRead.error || empRegRead.data.length === 0);
const chalRead = await student.from('identity_verification_challenges').select('*').limit(1);
check('student cannot read verification challenges', !!chalRead.error || chalRead.data.length === 0);
const outboxRead = await student.from('email_outbox').select('*').limit(1);
check('student cannot read email_outbox', !!outboxRead.error || outboxRead.data.length === 0);
const studentVerifyRpc = await student.rpc('service_verify_otp_challenge', {
  p_challenge_id: '00000000-0000-4000-8000-000000000001',
  p_candidate_hash: '0'.repeat(64),
  p_completion_token_hash: '0'.repeat(64),
  p_completion_ttl_minutes: 10,
});
check('student cannot invoke service_verify_otp_challenge', !!studentVerifyRpc.error);

// ── Unverified signup blocked & Delete my account ─────────────────────────────
{
  const { createClient } = await import('@supabase/supabase-js');
  const { createHmac, randomBytes } = await import('node:crypto');
  const { loadEnv } = await import('../lib/env.mjs');
  const env = loadEnv();
  const anonClient = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const unverified = await anonClient().rpc('register_account', { p_account_type: 'official', p_identifier: 'TMP-BLOCKED', p_full_name: 'Blocked User', p_password: 'Password123', p_department: null, p_academic_year: null });
  check('anonymous unverified register_account RPC is blocked', !!unverified.error, unverified.error?.message);

  if (env.SUPABASE_SERVICE_ROLE_KEY) {
    const svc = createClient(env.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

    // Live PostgreSQL concurrency check for atomic OTP verification RPC
    const testSecret = 'live-db-verification-secret-at-least-32-chars';
    const salt1 = randomBytes(16).toString('hex');
    const otpHash1 = createHmac('sha256', testSecret).update(`${salt1}:123456`).digest('hex');
    const wrongHash = createHmac('sha256', testSecret).update(`${salt1}:000000`).digest('hex');
    const tokHash = createHmac('sha256', testSecret).update(`${salt1}:tok`).digest('hex');

    const { data: chWrong } = await svc
      .from('identity_verification_challenges')
      .insert({
        purpose: 'register',
        account_type: 'student',
        identifier: 'TMP-CONC-1',
        institutional_email: 'tmp-conc-1@demo.campus-presence.invalid',
        email_masked: 'tm***1@demo.campus-presence.invalid',
        otp_hash: otpHash1,
        otp_salt: salt1,
        resend_available_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        is_decoy: false,
      })
      .select('id')
      .single();

    if (chWrong?.id) {
      const wrongFlood = await Promise.all(
        Array.from({ length: 10 }, () =>
          svc.rpc('service_verify_otp_challenge', {
            p_challenge_id: chWrong.id,
            p_candidate_hash: wrongHash,
            p_completion_token_hash: tokHash,
            p_completion_ttl_minutes: 10,
          }),
        ),
      );
      const { data: afterWrong } = await svc
        .from('identity_verification_challenges')
        .select('attempts, consumed_at')
        .eq('id', chWrong.id)
        .single();
      check(
        'live Postgres caps concurrent wrong OTP attempts strictly at 5 and locks challenge',
        wrongFlood.every((res) => !res.error && res.data?.verified === false) &&
          afterWrong?.attempts === 5 &&
          Boolean(afterWrong?.consumed_at),
      );
      await svc.from('identity_verification_challenges').delete().eq('id', chWrong.id);
    }

    const { data: chWin } = await svc
      .from('identity_verification_challenges')
      .insert({
        purpose: 'register',
        account_type: 'student',
        identifier: 'TMP-CONC-2',
        institutional_email: 'tmp-conc-2@demo.campus-presence.invalid',
        email_masked: 'tm***2@demo.campus-presence.invalid',
        otp_hash: otpHash1,
        otp_salt: salt1,
        resend_available_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        is_decoy: false,
      })
      .select('id')
      .single();

    if (chWin?.id) {
      const okRace = await Promise.all(
        Array.from({ length: 5 }, (_, idx) =>
          svc.rpc('service_verify_otp_challenge', {
            p_challenge_id: chWin.id,
            p_candidate_hash: otpHash1,
            p_completion_token_hash: createHmac('sha256', testSecret).update(`${salt1}:tok-${idx}`).digest('hex'),
            p_completion_ttl_minutes: 10,
          }),
        ),
      );
      const wins = okRace.filter((res) => !res.error && res.data?.verified === true);
      check('live Postgres allows at most 1 concurrent OTP verification to succeed', wins.length === 1);
      await svc.from('identity_verification_challenges').delete().eq('id', chWin.id);
    }

    const tmpId = `TMP-DEL-${randomBytes(3).toString('hex').toUpperCase()}`;
    const tmpEmail = `${tmpId.toLowerCase()}@students.campus-presence.app`;
    const tmpPw = 'Cp-' + randomBytes(9).toString('base64url') + '7a';
    await svc.from('student_registry').upsert({ roll_no: tmpId, full_name: 'Temporary Test Student', email: `${tmpId.toLowerCase()}@demo.campus-presence.invalid`, is_demo: true, is_active: true });
    const reg = await svc.rpc('service_create_verified_account', { p_account_type: 'student', p_identifier: tmpId, p_full_name: 'Temporary Test Student', p_password: tmpPw, p_institutional_email: `${tmpId.toLowerCase()}@demo.campus-presence.invalid` });
    check('service-verified student can register', !reg.error, reg.error?.message);
    const tmp = anonClient();
    await tmp.auth.signInWithPassword({ email: tmpEmail, password: tmpPw });
    const profRead = await tmp.from('profiles').select('id, full_name').eq('identifier', tmpId).single();
    check('authoritative registry overrides client name on account creation', profRead.data?.full_name === 'Temporary Test Student');
    if (profRead.data?.id) {
      const tamperName = await tmp.from('profiles').update({ full_name: 'Hacked Name' }).eq('id', profRead.data.id);
      check('student cannot self-edit authoritative full_name column', !!tamperName.error, tamperName.error?.message);
    }
    const del = await tmp.rpc('delete_my_account');
    check('user can delete their own account', !del.error, del.error?.message);
    const again = await anonClient().auth.signInWithPassword({ email: tmpEmail, password: tmpPw });
    check('deleted account can no longer sign in', !!again.error);
    await svc.from('student_registry').delete().eq('roll_no', tmpId);
  }
  const anonDel = await anonClient().rpc('delete_my_account');
  check('signed-out visitors cannot call delete_my_account', !!anonDel.error);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
