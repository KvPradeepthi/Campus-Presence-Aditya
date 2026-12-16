// Campus Presence — faculty import from official public sources.
//   Source 1: https://aec.edu.in/api/data/staff  (public JSON used by the department pages, e.g. /departments/it)
//   Source 2: https://www.adityauniversity.in/about-us/leadership (university leadership & deans)
// Idempotent: upserts on a stable external_key; never touches faculty_current_status / history.
// Usage: node scripts/import-faculty/import.mjs [--dry-run]
import { createClient } from '@supabase/supabase-js';
import { loadEnv } from '../lib/env.mjs';
import { readCreds } from '../provision-demo/provision.mjs';

const DRY = process.argv.includes('--dry-run');
const UA = { 'User-Agent': 'CampusPresence-AcademicProject/1.0 (faculty directory import)' };
const STAFF_URL = 'https://aec.edu.in/api/data/staff';
const LEADERSHIP_URL = 'https://www.adityauniversity.in/about-us/leadership';
const PHOTO_BASE = 'https://aec.edu.in/uploads/images/teaching_staff/';

export const DEPARTMENTS = {
  IT: ['Information Technology', 'SOC', ['it', 'info tech']],
  CSE: ['Computer Science and Engineering', 'SOC', ['cse', 'computer science', 'cs']],
  AIML: ['Artificial Intelligence and Machine Learning', 'SOC', ['aiml', 'ai', 'ml', 'ai&ml']],
  CSEDS: ['Data Science', 'SOC', ['cse-ds', 'ds', 'data science', 'cseds']],
  MCA: ['Master of Computer Applications', 'SOC', ['mca']],
  ECE: ['Electronics and Communication Engineering', 'SOE', ['ece', 'electronics']],
  EEE: ['Electrical and Electronics Engineering', 'SOE', ['eee', 'electrical']],
  MECH: ['Mechanical Engineering', 'SOE', ['mech', 'mechanical']],
  CIVIL: ['Civil Engineering', 'SOE', ['civil', 'ce']],
  Mining: ['Mining Engineering', 'SOE', ['mining']],
  PT: ['Petroleum Technology', 'SOE', ['pt', 'petroleum']],
  AGRI: ['Agricultural Engineering', 'SOE', ['agri', 'agriculture']],
  MBA: ['Master of Business Administration', 'SOB', ['mba', 'management', 'business']],
  HBS: ['Humanities and Basic Sciences', 'SOS', ['hbs', 'humanities', 'basic sciences', 'maths', 'physics', 'chemistry', 'english']],
};

// leadership name (normalized) → AEC department-page record. Reviewed manually; see docs/FACULTY_DATA.md.
const VERIFIED_MERGES = {
  'm v rajesh': 'aec:514', // Dr. Masina Venkata Rajesh, IT
  's rama sree': 'aec:212', // Dr. Sripada Rama Sree, CSE
  'm sreenivasa reddy': 'aec:1', // Dr. M. Sreenivasa Reddy, MECH
};

const clean = (s) => (s ?? '').toString().replace(/\u00c2|\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
export function normalizeName(s) {
  return clean(s).toLowerCase().replace(/^(dr|mr|mrs|ms|prof|sri|smt|shri)\.?\s*/i, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
export function displayName(raw) {
  let s = clean(raw).replace(/^(dr|mr|mrs|ms|prof)\.\s*/i, (m) => m.trim() + ' ').replace(/\s+rn$/i, '');
  if (s === s.toUpperCase()) s = s.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/^(Dr|Mr|Mrs|Ms)\b/, (m) => m);
  return s.replace(/^(dr|mr|mrs|ms)\.?\s+/i, (m) => m[0].toUpperCase() + m.slice(1, m.trimEnd().endsWith('.') ? m.trimEnd().length - 1 : m.trimEnd().length).toLowerCase() + '. ');
}
/** Initials token so "M V Rajesh" matches "Masina Venkata Rajesh". */
export function initialsKey(name) {
  const parts = normalizeName(name).split(' ').filter(Boolean);
  if (!parts.length) return '';
  const last = parts[parts.length - 1];
  return parts.slice(0, -1).map((p) => p[0]).join('') + ':' + last;
}
function rankFor(designation) {
  const d = designation.toLowerCase();
  if (/chancellor/.test(d)) return /vice/.test(d) && !/pro/.test(d) ? 3 : /pro vice|pro-vice/.test(d) ? 5 : 2;
  if (/registrar/.test(d)) return 6;
  if (/associate dean/.test(d)) return 12;
  if (/dean|controller/.test(d)) return 10;
  if (/principal/.test(d)) return 8;
  if (/hod|head/.test(d)) return 20;
  if (/^professor|professor &/.test(d)) return 40;
  if (/associate professor/.test(d)) return 60;
  if (/assistant professor/.test(d)) return 80;
  return 100;
}

async function fetchLeadership() {
  const html = await (await fetch(LEADERSHIP_URL, { headers: UA })).text();
  const imgs = [...html.matchAll(/<img[^>]*src="([^"]*\/leadership\/[^"]+)"[^>]*alt="([^"]+)"/g)].map((m) => ({ photo: m[1], name: clean(m[2]) }));
  const text = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, '\n').split('\n').map(clean).filter(Boolean)
    .map((t) => t.replace(/&amp;/g, '&'));
  const out = [];
  for (const img of imgs) {
    const idx = text.findIndex((t) => t === img.name);
    const designation = idx >= 0 ? text[idx + 1] : null;
    if (designation && /chancellor|registrar|dean|controller/i.test(designation)) out.push({ ...img, designation });
  }
  return out;
}

async function main() {
  const env = loadEnv();
  const retrievedAt = new Date().toISOString();
  const staff = await (await fetch(STAFF_URL, { headers: UA })).json();
  const leaders = await fetchLeadership();
  console.log(`Fetched ${staff.length} AEC staff records, ${leaders.length} leadership records`);

  const records = new Map();
  for (const r of staff) {
    const dept = clean(r.Department);
    if (!DEPARTMENTS[dept]) { console.warn('Unknown department', dept); continue; }
    const emp = clean(r.employee).replace(/[^A-Za-z0-9]/g, '');
    const key = /^\d+$/.test(emp) ? `aec:${emp}` : `aec:${dept.toLowerCase()}:${normalizeName(r.name).replace(/ /g, '-')}`;
    const file = clean(r.attachment).split(/[/\\]/).pop();
    const designation = clean(r.designation) || 'Faculty';
    records.set(key, {
      external_key: key, full_name: clean(r.name), display_name: displayName(r.name), normalized_name: normalizeName(r.name),
      designation, dept, photo_url: file ? PHOTO_BASE + encodeURIComponent(file) : null,
      qualifications: clean(r.QUALIFICATION) || null, experience: clean(r.Experience) || null,
      profile_url: clean(r.vidwan_link) || clean(r.personal_website_link) || null,
      is_hod: /\bhod\b|head/i.test(designation), is_dean: /dean/i.test(designation), is_senior_official: false,
      seniority_rank: rankFor(designation), source_url: STAFF_URL, raw: r,
    });
  }

  // Merge leadership into existing AEC profiles where the identity match is strong (same initials+surname, unique),
  // otherwise create a dedicated University Administration profile.
  const discrepancies = [];
  for (const l of leaders) {
    const ik = initialsKey(l.name);
    const matches = [...records.values()].filter((r) => r.external_key.startsWith('aec:') && initialsKey(r.full_name) === ik);
    // Reviewed identity merges (full name on the department page expands the leadership initials unambiguously).
    const target = records.get(VERIFIED_MERGES[normalizeName(l.name)] ?? '') ?? null;
    if (target) {
      if (target.designation !== l.designation) discrepancies.push(`${l.name}: department page says "${target.designation}" (${target.dept}); leadership page says "${l.designation}" — using leadership title`);
      target.secondary_designation = `${target.designation}, ${DEPARTMENTS[target.dept][0]}`;
      target.designation = l.designation; target.display_name = l.name; target.photo_url = l.photo;
      target.is_senior_official = true; target.is_dean = /dean/i.test(l.designation); target.seniority_rank = rankFor(l.designation);
      target.leadership = true;
    } else {
      const key = `leadership:${normalizeName(l.name).replace(/ /g, '-')}`;
      if (matches.length) discrepancies.push(`${l.name} (${l.designation}): ${matches.length} similarly named department profile(s) (${matches.map((m) => m.dept).join(', ')}) — kept separate, identity not confirmed`);
      records.set(key, {
        external_key: key, full_name: l.name, display_name: l.name, normalized_name: normalizeName(l.name), designation: l.designation,
        dept: 'ADMIN', photo_url: l.photo, qualifications: null, experience: null, profile_url: LEADERSHIP_URL,
        is_hod: false, is_dean: /dean/i.test(l.designation), is_senior_official: true, seniority_rank: rankFor(l.designation),
        source_url: LEADERSHIP_URL, raw: l, leadership: true,
      });
    }
  }

  const list = [...records.values()];
  console.log(`Prepared ${list.length} faculty profiles (${list.filter((r) => r.is_senior_official).length} senior officials)`);
  discrepancies.forEach((d) => console.log('  ⚠', d));
  if (DRY) return;

  const sb = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const creds = env.CP_ADMIN_IDENTIFIER ? { admin: { account_type: 'official', identifier: env.CP_ADMIN_IDENTIFIER, password: env.CP_ADMIN_PASSWORD } } : readCreds();
  const { error: authErr } = await sb.auth.signInWithPassword({ email: `${creds.admin.identifier.toLowerCase()}@staff.campus-presence.app`, password: creds.admin.password });
  if (authErr) throw authErr;

  const { data: schools } = await sb.from('schools').select('id,code');
  const schoolId = Object.fromEntries(schools.map((s) => [s.code, s.id]));
  const deptRows = Object.entries(DEPARTMENTS).map(([code, [name, school, aliases]], i) => ({ code, name, school_id: schoolId[school], aliases, sort_order: 10 + i }));
  const { error: dErr } = await sb.from('departments').upsert(deptRows, { onConflict: 'code' });
  if (dErr) throw dErr;
  const { data: depts } = await sb.from('departments').select('id,code,name,aliases,school_id');
  const byCode = Object.fromEntries(depts.map((d) => [d.code, d]));
  const schoolName = Object.fromEntries(schools.map((s) => [s.id, s.code]));
  const SCHOOL_LABEL = { SOC: 'School of Computing', SOE: 'School of Engineering', SOB: 'School of Business', SOS: 'School of Sciences', ADMIN: 'University Administration' };

  const rows = list.map((r) => {
    const d = byCode[r.dept];
    const school = SCHOOL_LABEL[schoolName[d.school_id]] ?? null;
    return {
      external_key: r.external_key, full_name: r.full_name, display_name: r.display_name, normalized_name: r.normalized_name,
      designation: r.designation, secondary_designation: r.secondary_designation ?? null, department_id: d.id, school,
      photo_url: r.photo_url, qualifications: r.qualifications, experience: r.experience, profile_url: r.profile_url,
      seniority_rank: r.seniority_rank, is_senior_official: r.is_senior_official, is_hod: r.is_hod, is_dean: r.is_dean,
      is_demo: false, is_active: true, source_url: r.source_url, retrieved_at: retrievedAt, last_synced_at: retrievedAt,
      search_text: [r.full_name, r.display_name, r.normalized_name, initialsKey(r.full_name).replace(':', ' '), r.designation, r.secondary_designation,
        d.code, d.name, ...(d.aliases ?? []), school, r.qualifications].filter(Boolean).join(' ').toLowerCase(),
    };
  });
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await sb.from('faculty_profiles').upsert(rows.slice(i, i + 200), { onConflict: 'external_key' });
    if (error) throw error;
  }
  const { data: saved } = await sb.from('faculty_profiles').select('id,external_key').eq('is_demo', false);
  const idByKey = Object.fromEntries(saved.map((s) => [s.external_key, s.id]));
  const sources = list.map((r) => ({ faculty_id: idByKey[r.external_key], source_url: r.source_url, source_record: r.raw, retrieved_at: retrievedAt }));
  for (let i = 0; i < sources.length; i += 200) {
    const { error } = await sb.from('faculty_profile_sources').upsert(sources.slice(i, i + 200), { onConflict: 'faculty_id,source_url' });
    if (error) throw error;
  }
  const { count } = await sb.from('faculty_profiles').select('*', { count: 'exact', head: true }).eq('is_demo', false);
  console.log(`✓ Imported/updated ${rows.length} profiles. Real faculty profiles in database: ${count}. Departments: ${Object.keys(DEPARTMENTS).length + 1}`);
}

if (process.argv[1]?.replaceAll('\\', '/').endsWith('import-faculty/import.mjs')) await main();
