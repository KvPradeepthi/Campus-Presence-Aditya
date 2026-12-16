import { describe, expect, it } from 'vitest';
import { detectColumns, safeCell, toCSV, validateRows, normalizeRoll } from '@/lib/roster';

describe('detectColumns', () => {
  it('maps common university headers', () => {
    const m = detectColumns(['S.No', 'Roll No.', 'Name of the Student', 'Branch', 'Sec', 'Mobile Number', 'Proctor Name', 'Proctor Contact']);
    expect(m).toMatchObject({ roll_no: 1, full_name: 2, department: 3, section: 4, phone: 5, proctor_name: 6, proctor_phone: 7 });
  });
  it('does not confuse proctor mobile with student phone', () => {
    const m = detectColumns(['Hall Ticket No', 'Student Name', 'Proctor Mobile', 'Student Mobile']);
    expect(m.proctor_phone).toBe(2);
    expect(m.phone).toBe(3);
  });
});

describe('validateRows', () => {
  const map = { roll_no: 0, full_name: 1, phone: 2 };
  it('keeps leading zeros, skips blanks, flags invalid and duplicate rows', () => {
    const r = validateRows([
      ['0022A91A4203', 'Rohan  Rao', '09000000003'],
      ['', '', ''],
      ['22A91A1201', '', ''],
      ['22a91a1202', 'Diya', 'abc'],
      ['0022a91a4203', 'Dup', ''],
    ], map);
    expect(r.valid).toHaveLength(1);
    expect(r.valid[0]).toMatchObject({ roll_no: '0022A91A4203', full_name: 'Rohan Rao', phone: '09000000003' });
    expect(r.blank).toBe(1);
    expect(r.invalid.map((i) => i.row)).toEqual([4, 5]);
    expect(r.duplicates).toHaveLength(1);
  });
  it('normalizes roll numbers', () => expect(normalizeRoll(' 22a91 a1201 ')).toBe('22A91A1201'));
});

describe('export safety', () => {
  it('neutralises spreadsheet formula injection', () => {
    expect(safeCell('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`);
    expect(safeCell('+1')).toBe("'+1");
    expect(safeCell('@SUM')).toBe("'@SUM");
    expect(safeCell('Normal')).toBe('Normal');
    expect(safeCell(42)).toBe(42);
  });
  it('escapes CSV quotes and commas', () => {
    const csv = toCSV(['a', 'b'], [['x, y', 'he said "hi"']]);
    expect(csv).toContain('"x, y","he said ""hi"""');
  });
});
