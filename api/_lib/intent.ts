// Deterministic intent detection for Ask Campus (fast path, no LLM needed).
export type Intent =
  | { kind: 'help' }
  | { kind: 'assigned_officials' }
  | { kind: 'available_in_dept'; dept: string }
  | { kind: 'senior_available' }
  | { kind: 'who_is'; role: string }
  | { kind: 'faculty_status'; name: string }
  | { kind: 'cabin'; name: string }
  | { kind: 'attendance'; scope: string }
  | { kind: 'none' };

export const DEPT_ALIASES: Record<string, string[]> = {
  IT: ['it', 'information technology'],
  CSE: ['cse', 'computer science'],
  AIML: ['aiml', 'ai&ml', 'ai ml', 'artificial intelligence', 'machine learning'],
  CSEDS: ['data science', 'cse-ds', 'cseds', 'ds'],
  ECE: ['ece', 'electronics and communication', 'electronics'],
  EEE: ['eee', 'electrical'],
  MECH: ['mech', 'mechanical'],
  CIVIL: ['civil'],
  MBA: ['mba', 'management'],
  MCA: ['mca'],
  HBS: ['hbs', 'humanities', 'basic sciences'],
  AGRI: ['agri', 'agricultural'],
  Mining: ['mining'],
  PT: ['petroleum', 'pt'],
  ADMIN: ['administration', 'leadership'],
  DEMO: ['demo'],
};

const ROLE_WORDS = ['vice-chancellor', 'vice chancellor', 'vc', 'registrar', 'pro vice-chancellor', 'pro vice chancellor', 'pro-chancellor', 'chancellor', 'associate dean', 'dean', 'principal', 'controller of examinations'];

export function detectDept(q: string): string | null {
  const s = ` ${q.toLowerCase().replace(/[^a-z&\s-]/g, ' ')} `;
  for (const [code, aliases] of Object.entries(DEPT_ALIASES)) {
    if (aliases.some((a) => s.includes(` ${a} `))) return code;
  }
  return null;
}

export function detectIntent(raw: string): Intent {
  const q = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (/^(help|how (do|can) i (use|search)|how does (campus presence|this) work)/.test(q)) return { kind: 'help' };
  if (/(my assigned officials|assigned officials|officials i manage)/.test(q)) return { kind: 'assigned_officials' };
  if (/(absent|attendance|present|unmarked|session|placement)/.test(q)) return { kind: 'attendance', scope: q };
  if (/(senior|leadership|top) officials?.*(available|free)|available.*(senior|leadership) officials?/.test(q)) return { kind: 'senior_available' };
  const dept = detectDept(q);
  if (dept && /(available|free|in (the )?cabin|who('s| is) (in|around))/.test(q) && /(faculty|staff|members|professors|who|which|show|list)/.test(q)) {
    return { kind: 'available_in_dept', dept };
  }
  const who = q.match(/^who (is|are) (the )?(.+?)\??$/);
  if (who) {
    const role = ROLE_WORDS.find((r) => who[3].includes(r));
    if (role) return { kind: 'who_is', role };
  }
  const cabin = q.match(/where (is|can i find) (.+?)('s)? (cabin|office|room)/);
  if (cabin) return { kind: 'cabin', name: cleanName(cabin[2]) };
  const st = q.match(/^(is|are) (.+?) (available|free|in (the |his |her )?cabin|around|in)( now| today| right now)?\??$/)
    ?? q.match(/(?:status|availability) of (.+?)\??$/)
    ?? q.match(/when was (.+?)('s)? status (last )?updated/);
  if (st) {
    const name = cleanName(st[2] ?? st[1]);
    const role = ROLE_WORDS.find((r) => name === r || name === `the ${r}`);
    if (role) return { kind: 'faculty_status', name: role };
    return { kind: 'faculty_status', name };
  }
  return { kind: 'none' };
}

export function cleanName(s: string) {
  return s.replace(/^(the|dr\.?|prof\.?|mr\.?|mrs\.?|ms\.?)\s+/g, '').replace(/[?.!]/g, '').trim();
}

/** Strip anything that looks like an instruction injection from untrusted DB text before it reaches the model. */
export function sanitizeForModel(s: string | null | undefined, max = 140) {
  return (s ?? '').replace(/[\r\n]+/g, ' ').replace(/(ignore|disregard) (all|previous|the above) (instructions|rules)/gi, '[removed]').slice(0, max);
}
