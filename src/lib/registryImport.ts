import { normHeader, parseSpreadsheet, type RowIssue } from './roster';

export { parseSpreadsheet };

export type StudentRegistryField = 'roll_no' | 'full_name' | 'email' | 'department' | 'academic_year' | 'section';
export const STUDENT_FIELD_LABELS: Record<StudentRegistryField, string> = {
  roll_no: 'Roll number *',
  full_name: 'Full name *',
  email: 'Institutional email *',
  department: 'Department',
  academic_year: 'Year',
  section: 'Section',
};

const STUDENT_ALIASES: Record<StudentRegistryField, string[]> = {
  roll_no: ['roll no', 'roll number', 'rollno', 'roll', 'reg no', 'registration number', 'hall ticket no', 'student id'],
  full_name: ['full name', 'student name', 'name'],
  email: ['institutional email', 'email', 'email id', 'student email', 'e mail', 'university email'],
  department: ['department', 'dept', 'branch'],
  academic_year: ['year', 'academic year', 'study year', 'yr'],
  section: ['section', 'sec'],
};

export type EmployeeRegistryField = 'employee_id' | 'full_name' | 'email' | 'eligible_role' | 'department' | 'faculty_external_key' | 'can_manage_placements' | 'auto_link';
export const EMPLOYEE_FIELD_LABELS: Record<EmployeeRegistryField, string> = {
  employee_id: 'Employee ID *',
  full_name: 'Full name *',
  email: 'Institutional email *',
  eligible_role: 'Eligible role *',
  department: 'Department',
  faculty_external_key: 'Faculty external key',
  can_manage_placements: 'Placement access',
  auto_link: 'Auto link',
};

const EMPLOYEE_ALIASES: Record<EmployeeRegistryField, string[]> = {
  employee_id: ['employee id', 'emp id', 'empid', 'staff id', 'id'],
  full_name: ['full name', 'employee name', 'faculty name', 'name'],
  email: ['institutional email', 'email', 'email id', 'official email', 'e mail'],
  eligible_role: ['eligible role', 'role', 'category', 'account type'],
  department: ['department', 'dept', 'branch'],
  faculty_external_key: ['faculty external key', 'external key', 'faculty key', 'directory key'],
  can_manage_placements: ['can manage placements', 'placements', 'placement access'],
  auto_link: ['auto link', 'autolink'],
};

export function detectRegistryColumns<T extends string>(
  headers: string[],
  aliases: Record<T, string[]>,
): Partial<Record<T, number>> {
  const out: Partial<Record<T, number>> = {};
  const used = new Set<number>();
  const norm = headers.map((h) => normHeader(String(h ?? '')));
  const fields = Object.keys(aliases) as T[];
  for (const f of fields) {
    const idx = norm.findIndex((h, i) => !used.has(i) && aliases[f].includes(h));
    if (idx >= 0) { out[f] = idx; used.add(idx); }
  }
  for (const f of fields) {
    if (out[f] !== undefined) continue;
    const idx = norm.findIndex((h, i) => !used.has(i) && h && aliases[f].some((a) => a.length > 2 && h.includes(a)));
    if (idx >= 0) { out[f] = idx; used.add(idx); }
  }
  return out;
}

export const detectStudentColumns = (headers: string[]) => detectRegistryColumns(headers, STUDENT_ALIASES);
export const detectEmployeeColumns = (headers: string[]) => detectRegistryColumns(headers, EMPLOYEE_ALIASES);

const IDENT_RE = /^[A-Z0-9][A-Z0-9_-]{1,31}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function cellStr(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'object' && v && 'text' in v) return String((v as { text: unknown }).text ?? '');
  if (typeof v === 'object' && v && 'result' in v) return String((v as { result: unknown }).result ?? '');
  return String(v);
}

const normIdent = (s: string) => s.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');

export interface StudentRegistryImportRow {
  roll_no: string;
  full_name: string;
  email: string;
  department?: string;
  academic_year?: string;
  section?: string;
}

export function validateStudentRegistryRows(
  rows: unknown[][],
  map: Partial<Record<StudentRegistryField, number>>,
  headerRow = 1,
) {
  const valid: StudentRegistryImportRow[] = [];
  const invalid: RowIssue[] = [];
  const duplicates: RowIssue[] = [];
  const seenIds = new Map<string, number>();
  const seenEmails = new Map<string, number>();
  let blank = 0;

  rows.forEach((r, i) => {
    const rowNo = headerRow + 1 + i;
    const get = (f: StudentRegistryField) => (map[f] === undefined ? '' : cellStr(r[map[f]!]).trim());
    if (r.every((c) => cellStr(c).trim() === '')) { blank++; return; }

    const roll = normIdent(get('roll_no'));
    const fullName = get('full_name').replace(/\s+/g, ' ');
    const email = get('email').toLowerCase();
    const problems: string[] = [];

    if (!roll || !IDENT_RE.test(roll)) problems.push('invalid roll number');
    if (fullName.length < 2 || fullName.length > 120) problems.push('invalid name');
    if (!EMAIL_RE.test(email)) problems.push(`invalid email "${email || 'missing'}"`);
    if (problems.length) { invalid.push({ row: rowNo, message: problems.join('; ') }); return; }

    if (seenIds.has(roll)) { duplicates.push({ row: rowNo, message: `duplicate roll number ${roll} (row ${seenIds.get(roll)})` }); return; }
    if (seenEmails.has(email)) { duplicates.push({ row: rowNo, message: `duplicate email ${email} (row ${seenEmails.get(email)})` }); return; }

    seenIds.set(roll, rowNo);
    seenEmails.set(email, rowNo);
    valid.push({
      roll_no: roll,
      full_name: fullName,
      email,
      department: get('department') || undefined,
      academic_year: get('academic_year') || undefined,
      section: get('section') || undefined,
    });
  });

  return { valid, invalid, duplicates, blank, total: rows.length };
}

export interface EmployeeRegistryImportRow {
  employee_id: string;
  full_name: string;
  email: string;
  eligible_role: 'official' | 'operator';
  department?: string;
  faculty_external_key?: string;
  can_manage_placements: boolean;
  auto_link: boolean;
}

const parseBool = (s: string, fallback: boolean) => {
  const v = s.trim().toLowerCase();
  if (!v) return fallback;
  if (['true', 'yes', '1', 'y'].includes(v)) return true;
  if (['false', 'no', '0', 'n'].includes(v)) return false;
  return fallback;
};

export function validateEmployeeRegistryRows(
  rows: unknown[][],
  map: Partial<Record<EmployeeRegistryField, number>>,
  headerRow = 1,
) {
  const valid: EmployeeRegistryImportRow[] = [];
  const invalid: RowIssue[] = [];
  const duplicates: RowIssue[] = [];
  const seenIds = new Map<string, number>();
  const seenEmails = new Map<string, number>();
  let blank = 0;

  rows.forEach((r, i) => {
    const rowNo = headerRow + 1 + i;
    const get = (f: EmployeeRegistryField) => (map[f] === undefined ? '' : cellStr(r[map[f]!]).trim());
    if (r.every((c) => cellStr(c).trim() === '')) { blank++; return; }

    const empId = normIdent(get('employee_id'));
    const fullName = get('full_name').replace(/\s+/g, ' ');
    const email = get('email').toLowerCase();
    const roleRaw = get('eligible_role').toLowerCase() || 'official';
    const problems: string[] = [];

    if (!empId || !IDENT_RE.test(empId)) problems.push('invalid employee ID');
    if (fullName.length < 2 || fullName.length > 120) problems.push('invalid name');
    if (!EMAIL_RE.test(email)) problems.push(`invalid email "${email || 'missing'}"`);
    if (roleRaw !== 'official' && roleRaw !== 'operator') problems.push(`role must be official or operator (got "${roleRaw}")`);
    if (problems.length) { invalid.push({ row: rowNo, message: problems.join('; ') }); return; }

    if (seenIds.has(empId)) { duplicates.push({ row: rowNo, message: `duplicate employee ID ${empId} (row ${seenIds.get(empId)})` }); return; }
    if (seenEmails.has(email)) { duplicates.push({ row: rowNo, message: `duplicate email ${email} (row ${seenEmails.get(email)})` }); return; }

    seenIds.set(empId, rowNo);
    seenEmails.set(email, rowNo);
    valid.push({
      employee_id: empId,
      full_name: fullName,
      email,
      eligible_role: roleRaw as 'official' | 'operator',
      department: get('department') || undefined,
      faculty_external_key: get('faculty_external_key') || undefined,
      can_manage_placements: parseBool(get('can_manage_placements'), false),
      auto_link: parseBool(get('auto_link'), true),
    });
  });

  return { valid, invalid, duplicates, blank, total: rows.length };
}

export const STUDENT_REGISTRY_HEADERS = ['Roll No', 'Full Name', 'Institutional Email', 'Department', 'Year', 'Section'];
export const STUDENT_REGISTRY_SAMPLE = [
  ['22A91A1201', 'Sample Student One', '22a91a1201@example.edu', 'IT', '4', 'A'],
  ['22A91A0502', 'Sample Student Two', '22a91a0502@example.edu', 'CSE', '4', 'B'],
];

export const EMPLOYEE_REGISTRY_HEADERS = ['Employee ID', 'Full Name', 'Institutional Email', 'Eligible Role', 'Department', 'Faculty External Key', 'Can Manage Placements', 'Auto Link'];
export const EMPLOYEE_REGISTRY_SAMPLE = [
  ['1067', 'Dr. Sample Faculty', 'faculty.sample@example.edu', 'official', 'IT', 'aec:1067', 'false', 'true'],
  ['4521', 'Sample Operator', 'operator.sample@example.edu', 'operator', 'CSE', '', 'false', 'true'],
];
