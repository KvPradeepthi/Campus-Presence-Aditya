// Spreadsheet roster parsing, header recognition and validation (client side; the server re-validates).

export type RosterField = 'roll_no' | 'full_name' | 'department' | 'section' | 'academic_year' | 'batch' | 'phone' | 'email' | 'proctor_name' | 'proctor_phone' | 'proctor_email';

export const FIELD_LABELS: Record<RosterField, string> = {
  roll_no: 'Roll number *', full_name: 'Student name *', department: 'Department', section: 'Section', academic_year: 'Year', batch: 'Batch',
  phone: 'Student phone', email: 'Student email', proctor_name: 'Proctor name', proctor_phone: 'Proctor phone', proctor_email: 'Proctor email',
};

const HEADER_ALIASES: Record<RosterField, string[]> = {
  roll_no: ['roll no', 'roll number', 'rollno', 'roll', 'registration number', 'reg no', 'regno', 'registration no', 'hall ticket number', 'hall ticket no', 'ht no', 'htno', 'student id', 'pin', 'admission number'],
  full_name: ['student name', 'name', 'full name', 'name of the student', 'student full name', 'candidate name'],
  department: ['department', 'dept', 'branch', 'program', 'course'],
  section: ['section', 'sec', 'class'],
  academic_year: ['year', 'academic year', 'study year', 'yr'],
  batch: ['batch', 'passing year', 'year of passing', 'graduation year'],
  phone: ['mobile', 'mobile number', 'mobile no', 'phone number', 'phone', 'contact number', 'contact no', 'student mobile', 'student phone', 'student contact'],
  email: ['email', 'email id', 'e-mail', 'mail id', 'student email', 'email address'],
  proctor_name: ['proctor name', 'proctor', 'mentor name', 'mentor', 'counsellor', 'counselor', 'faculty advisor'],
  proctor_phone: ['proctor contact', 'proctor mobile', 'proctor phone', 'proctor number', 'mentor mobile', 'mentor phone', 'mentor contact'],
  proctor_email: ['proctor email', 'mentor email', 'proctor mail'],
};

export const normHeader = (h: string) => h.toLowerCase().replace(/[._/\\()#:-]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Map spreadsheet headers to roster fields. Returns {field: columnIndex}. Exact alias wins over partial. */
export function detectColumns(headers: string[]): Partial<Record<RosterField, number>> {
  const out: Partial<Record<RosterField, number>> = {};
  const used = new Set<number>();
  const norm = headers.map((h) => normHeader(String(h ?? '')));
  // Pass 1: exact alias matches (proctor fields first so "proctor mobile" doesn't become student phone)
  const order: RosterField[] = ['proctor_phone', 'proctor_email', 'proctor_name', 'roll_no', 'full_name', 'phone', 'email', 'department', 'section', 'academic_year', 'batch'];
  for (const f of order) {
    const idx = norm.findIndex((h, i) => !used.has(i) && HEADER_ALIASES[f].includes(h));
    if (idx >= 0) { out[f] = idx; used.add(idx); }
  }
  // Pass 2: contains-match for remaining fields
  for (const f of order) {
    if (out[f] !== undefined) continue;
    const idx = norm.findIndex((h, i) => !used.has(i) && h && HEADER_ALIASES[f].some((a) => a.length > 3 && h.includes(a)) && (f.startsWith('proctor') || !/proctor|mentor/.test(h)));
    if (idx >= 0) { out[f] = idx; used.add(idx); }
  }
  return out;
}

export interface RosterRow { roll_no: string; full_name: string; department?: string; section?: string; academic_year?: string; batch?: string; phone?: string; email?: string; proctor_name?: string; proctor_phone?: string; proctor_email?: string }
export interface RowIssue { row: number; message: string }
export interface ValidationResult { valid: RosterRow[]; invalid: RowIssue[]; duplicates: RowIssue[]; blank: number; total: number }

const cellText = (v: unknown): string => {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object' && v && 'text' in v) return String((v as { text: unknown }).text ?? '');
  if (typeof v === 'object' && v && 'result' in v) return String((v as { result: unknown }).result ?? '');
  return String(v);
};
export const normalizeRoll = (s: string) => s.replace(/\s+/g, '').toUpperCase();
const PHONE = /^\+?[0-9 ()-]{7,20}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function validateRows(rows: unknown[][], map: Partial<Record<RosterField, number>>, headerRow = 1): ValidationResult {
  const valid: RosterRow[] = [];
  const invalid: RowIssue[] = [];
  const duplicates: RowIssue[] = [];
  const seen = new Map<string, number>();
  let blank = 0;
  rows.forEach((r, i) => {
    const rowNo = headerRow + 1 + i;
    const get = (f: RosterField) => (map[f] === undefined ? '' : cellText(r[map[f]!]).trim());
    if (r.every((c) => cellText(c).trim() === '')) { blank++; return; }
    const roll = get('roll_no');
    const name = get('full_name').replace(/\s+/g, ' ');
    const problems: string[] = [];
    if (!roll) problems.push('missing roll number');
    else if (!/^[A-Za-z0-9/_\- ]{2,32}$/.test(roll)) problems.push(`roll number "${roll}" has invalid characters`);
    if (!name) problems.push('missing student name');
    const phone = get('phone').replace(/\.0$/, '');
    const pphone = get('proctor_phone').replace(/\.0$/, '');
    const email = get('email').toLowerCase();
    const pemail = get('proctor_email').toLowerCase();
    if (phone && !PHONE.test(phone)) problems.push(`invalid phone "${phone}"`);
    if (pphone && !PHONE.test(pphone)) problems.push(`invalid proctor phone "${pphone}"`);
    if (email && !EMAIL.test(email)) problems.push(`invalid email "${email}"`);
    if (pemail && !EMAIL.test(pemail)) problems.push(`invalid proctor email "${pemail}"`);
    if (problems.length) { invalid.push({ row: rowNo, message: problems.join('; ') }); return; }
    const key = normalizeRoll(roll);
    if (seen.has(key)) { duplicates.push({ row: rowNo, message: `duplicate of row ${seen.get(key)} (${roll})` }); return; }
    seen.set(key, rowNo);
    valid.push({
      roll_no: roll, full_name: name, department: get('department') || undefined, section: get('section') || undefined,
      academic_year: get('academic_year') || undefined, batch: get('batch') || undefined, phone: phone || undefined, email: email || undefined,
      proctor_name: get('proctor_name') || undefined, proctor_phone: pphone || undefined, proctor_email: pemail || undefined,
    });
  });
  return { valid, invalid, duplicates, blank, total: rows.length };
}

export interface ParsedSheet { name: string; headers: string[]; rows: unknown[][] }

/** Parse .xlsx / .csv into sheets. Identifiers are read as text; CSV is parsed without type coercion. */
export async function parseSpreadsheet(file: File): Promise<ParsedSheet[]> {
  const ext = file.name.toLowerCase().split('.').pop();
  if (file.size === 0) throw new Error('The file is empty.');
  if (file.size > 10 * 1024 * 1024) throw new Error('Files larger than 10 MB are not supported.');
  if (ext === 'csv') {
    const Papa = (await import('papaparse')).default;
    const text = await file.text();
    const res = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy', dynamicTyping: false });
    const [headers = [], ...rows] = res.data;
    if (!headers.length) throw new Error('No header row found in the CSV file.');
    return [{ name: 'CSV', headers: headers.map(String), rows }];
  }
  if (ext === 'xlsx') {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    const sheets: ParsedSheet[] = [];
    wb.eachSheet((ws) => {
      const all: unknown[][] = [];
      ws.eachRow({ includeEmpty: false }, (row) => {
        const vals = (row.values as unknown[]).slice(1);
        all.push(vals.map((v) => (v && typeof v === 'object' && 'richText' in (v as object) ? ((v as { richText: { text: string }[] }).richText.map((t) => t.text).join('')) : v)));
      });
      // header = first row containing at least two non-empty text cells
      const hIdx = all.findIndex((r) => r.filter((c) => typeof c === 'string' && c.trim()).length >= 2);
      if (hIdx >= 0) sheets.push({ name: ws.name, headers: all[hIdx].map((c) => cellText(c)), rows: all.slice(hIdx + 1) });
      else if (all.length) sheets.push({ name: ws.name, headers: [], rows: [] });
    });
    if (!sheets.length) throw new Error('No worksheets with data were found.');
    return sheets;
  }
  throw new Error('Unsupported file type. Upload an .xlsx or .csv file (.xls is not supported — save it as .xlsx).');
}

/** Neutralise spreadsheet formula injection (=, +, -, @, tab, CR) in exported cells. */
export function safeCell(v: unknown): string | number {
  if (typeof v === 'number') return v;
  const s = v == null ? '' : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export function toCSV(headers: string[], rows: unknown[][]): string {
  const esc = (v: unknown) => {
    const s = String(safeCell(v));
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
}

export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadXLSX(name: string, title: string, headers: string[], rows: unknown[][]) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Campus Presence';
  const ws = wb.addWorksheet('Report');
  ws.addRow([title]).font = { bold: true, size: 14, color: { argb: 'FF03519B' } };
  ws.addRow([`Generated ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST · Campus Presence`]).font = { italic: true, color: { argb: 'FF64748B' } };
  ws.addRow([]);
  const h = ws.addRow(headers);
  h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  h.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF03519B' } }; });
  rows.forEach((r) => ws.addRow(r.map(safeCell)));
  headers.forEach((_, i) => { ws.getColumn(i + 1).width = Math.min(40, Math.max(12, headers[i].length + 4)); });
  ws.eachRow((row) => row.eachCell((c) => { if (typeof c.value === 'string') c.numFmt = '@'; }));
  download(name, await wb.xlsx.writeBuffer(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

export const TEMPLATE_HEADERS = ['Roll No', 'Student Name', 'Department', 'Section', 'Year', 'Batch', 'Mobile Number', 'Email ID', 'Proctor Name', 'Proctor Contact', 'Proctor Email'];
export const TEMPLATE_ROWS = [
  ['22A91A1201', 'Aarav Kumar (Sample)', 'IT', 'A', '4', '2022-2026', '9000000001', 'aarav.sample@example.edu', 'Prof. R. Sample', '9800000001', 'proctor.sample@example.edu'],
  ['22A91A0502', 'Diya Sharma (Sample)', 'CSE', 'B', '4', '2022-2026', '9000000002', 'diya.sample@example.edu', 'Prof. K. Sample', '9800000002', 'proctor2.sample@example.edu'],
  ['0022A91A4203', 'Rohan Rao (Sample, leading zero kept)', 'AIML', 'A', '4', '2022-2026', '09000000003', '', '', '', ''],
];
