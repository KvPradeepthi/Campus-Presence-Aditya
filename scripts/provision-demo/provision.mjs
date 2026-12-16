// Campus Presence — demo provisioning.
//   node scripts/provision-demo/provision.mjs accounts   → registers demo accounts, writes .demo-credentials.local.json (gitignored)
//   node scripts/provision-demo/provision.mjs data       → creates demo placement programs, rosters, sessions, attendance, statuses
// Passwords are generated locally and never printed.
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadEnv } from '../lib/env.mjs';

const env = loadEnv();
const URL = env.VITE_SUPABASE_URL;
const KEY = env.VITE_SUPABASE_PUBLISHABLE_KEY;
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const CRED_FILE = '.demo-credentials.local.json';
const client = () => createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const serviceClient = () => {
  if (!SERVICE_KEY) throw new Error('SUPABASE_SERVICE_ROLE_KEY is required in .env.local to provision demo accounts.');
  return createClient(URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
};
const pw = () => 'Cp-' + randomBytes(9).toString('base64url') + '7a';
const emailFor = (kind, id) => `${id.toLowerCase()}@${kind === 'student' ? 'students' : 'staff'}.campus-presence.app`;

const ACCOUNTS = [
  { key: 'student', account_type: 'student', identifier: 'DEMO-STU-001', full_name: 'Aarav Kumar (Demo Student)', department: 'IT', academic_year: '4' },
  { key: 'student2', account_type: 'student', identifier: 'DEMO-STU-002', full_name: 'Diya Sharma (Demo Student)', department: 'CSE', academic_year: '3' },
  { key: 'official', account_type: 'official', identifier: 'DEMO-OFF-01', full_name: 'Dr. Ananya Rao' },
  { key: 'official2', account_type: 'official', identifier: 'DEMO-OFF-02', full_name: 'Dr. Kiran Varma' },
  { key: 'placement', account_type: 'official', identifier: 'DEMO-PLC-01', full_name: 'Dr. Meera Iyer' },
  { key: 'operator', account_type: 'operator', identifier: 'DEMO-OPR-01', full_name: 'Ravi Teja' },
  { key: 'admin', account_type: 'official', identifier: 'DEMO-ADM-01', full_name: 'Campus Presence Admin' },
];

export function readCreds() {
  if (!existsSync(CRED_FILE)) throw new Error(`Missing ${CRED_FILE}. Run: node scripts/provision-demo/provision.mjs accounts`);
  return JSON.parse(readFileSync(CRED_FILE, 'utf8'));
}

export async function signIn(creds, key) {
  const c = client();
  const a = creds[key];
  const { error } = await c.auth.signInWithPassword({ email: emailFor(a.account_type, a.identifier), password: a.password });
  if (error) throw new Error(`Sign-in failed for ${key}: ${error.message}`);
  return c;
}

async function accounts() {
  const creds = existsSync(CRED_FILE) ? JSON.parse(readFileSync(CRED_FILE, 'utf8')) : {};
  const sb = serviceClient();
  for (const a of ACCOUNTS) {
    if (creds[a.key]) { console.log(`= ${a.key} (${a.identifier}) already provisioned`); continue; }
    const password = pw();
    const { data, error } = await sb.rpc('service_create_verified_account', {
      p_account_type: a.account_type,
      p_identifier: a.identifier,
      p_full_name: a.full_name,
      p_password: password,
      p_institutional_email: `demo.${a.key.toLowerCase()}@demo.campus-presence.invalid`,
      p_department: a.department ?? null,
      p_academic_year: a.academic_year ?? null,
      p_section: null,
    });
    if (error) { console.error(`! ${a.key}: ${error.message}`); continue; }
    creds[a.key] = { ...a, password };
    writeFileSync(CRED_FILE, JSON.stringify(creds, null, 2));
    console.log(`+ ${a.key} (${a.identifier}) linked=${!!data.linked_faculty_id} assignments=${data.assignments} placements=${data.placements}`);
  }
  console.log(`Credentials saved to ${CRED_FILE} (gitignored).`);
}

const iso = (d) => d.toISOString().slice(0, 10);
const DEPTS = ['IT', 'CSE', 'AIML', 'ECE', 'CSEDS'];
const FIRST = ['Aarav', 'Diya', 'Vihaan', 'Ananya', 'Arjun', 'Saanvi', 'Reyansh', 'Ishita', 'Kabir', 'Meera', 'Rohan', 'Kavya', 'Aditya', 'Sneha', 'Karthik', 'Pooja', 'Nikhil', 'Harini', 'Sai', 'Lavanya'];
const LAST = ['Reddy', 'Naidu', 'Sharma', 'Varma', 'Rao', 'Kumar', 'Chowdary', 'Patnaik', 'Iyer', 'Das'];

function roster(n, seed) {
  return Array.from({ length: n }, (_, i) => {
    const k = i + seed;
    const dept = DEPTS[k % DEPTS.length];
    return {
      roll_no: `99DEMO${String(1000 + k)}`,
      full_name: `${FIRST[k % FIRST.length]} ${LAST[(k * 7) % LAST.length]} (Demo)`,
      department: dept, section: ['A', 'B', 'C'][k % 3], academic_year: '4', batch: '2023-2027',
      phone: `90000${String(10000 + k).padStart(5, '0')}`, email: `demo.student${k}@example.edu`,
      proctor_name: `Prof. Proctor ${LAST[k % LAST.length]} (Demo)`, proctor_phone: `98000${String(20000 + k).padStart(5, '0')}`,
      proctor_email: `proctor${k % 10}@example.edu`,
    };
  });
}

async function data() {
  const creds = readCreds();
  const plc = await signIn(creds, 'placement');
  const today = new Date();
  const programs = [
    { title: 'IBM Placement Preparation', organization: 'IBM', description: 'Company-specific preparation: aptitude, technical rounds and HR mock interviews.', n: 60, seed: 1 },
    { title: 'Advanced Coding Training', organization: 'Department of Technical Training', description: 'Data structures, algorithms and competitive programming practice.', n: 45, seed: 100 },
    { title: 'Campus Recruitment Training', organization: 'Training & Placement Cell', description: 'General campus recruitment readiness: communication, aptitude and group discussions.', n: 50, seed: 200 },
  ];
  const { data: existing } = await plc.from('placement_programs').select('id,title');
  for (const p of programs) {
    let pid = existing?.find((e) => e.title === p.title)?.id;
    if (!pid) {
      const start = new Date(today); start.setDate(start.getDate() - 7);
      const end = new Date(today); end.setDate(end.getDate() + 30);
      const { data: row, error } = await plc.from('placement_programs').insert({
        title: p.title, organization: p.organization, description: p.description, start_date: iso(start), end_date: iso(end),
        target_departments: DEPTS, academic_year: '4', location: 'Seminar Hall (Demo)', responsible_faculty: 'Dr. Meera Iyer (Demo)',
        is_demo: true, created_by: (await plc.auth.getUser()).data.user.id,
      }).select('id').single();
      if (error) throw error;
      pid = row.id;
    }
    const imp = await plc.rpc('import_program_roster', { p_program_id: pid, p_rows: roster(p.n, p.seed), p_file_name: 'demo-roster.xlsx', p_sheet_name: 'Sheet1' });
    if (imp.error) throw imp.error;
    const { data: sessions } = await plc.from('placement_sessions').select('id,label,session_date').eq('program_id', pid);
    for (const [label, offset] of [['Morning Session', -1], ['Evening Session', -1], ['Morning Session', 0]]) {
      const d = new Date(today); d.setDate(d.getDate() + offset);
      if (sessions?.some((s) => s.label === label && s.session_date === iso(d))) continue;
      const s = await plc.rpc('create_placement_session', { p_program_id: pid, p_session_date: iso(d), p_label: label,
        p_start_time: label.startsWith('Morning') ? '09:30' : '14:00', p_end_time: label.startsWith('Morning') ? '12:30' : '16:30', p_venue: 'Seminar Hall (Demo)' });
      if (s.error) throw s.error;
      const { data: rows } = await plc.from('session_roster').select('id').eq('session_id', s.data.session_id);
      // Deterministic sample: ~70% present, ~15% absent, rest unmarked (today's morning partially marked).
      const ratio = offset === 0 ? 0.6 : 1;
      const marked = rows.slice(0, Math.floor(rows.length * ratio));
      const present = marked.filter((_, i) => i % 7 !== 3 && i % 11 !== 5).map((r) => r.id);
      const absent = marked.filter((_, i) => i % 7 === 3 || i % 11 === 5).map((r) => r.id);
      if (present.length) await plc.rpc('mark_attendance', { p_session_id: s.data.session_id, p_row_ids: present, p_status: 'present' });
      if (absent.length) await plc.rpc('mark_attendance', { p_session_id: s.data.session_id, p_row_ids: absent, p_status: 'absent' });
    }
    console.log(`✓ ${p.title}: roster ${JSON.stringify(imp.data)}`);
  }
}

const cmd = process.argv[2];
if (cmd === 'accounts') await accounts();
else if (cmd === 'data') await data();
else if (import.meta.url.endsWith(process.argv[1]?.replaceAll('\\', '/') ?? '')) console.log('Usage: provision.mjs accounts|data');
