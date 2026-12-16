import { describe, expect, it } from 'vitest';
import {
  detectEmployeeColumns,
  detectStudentColumns,
  validateEmployeeRegistryRows,
  validateStudentRegistryRows,
} from '@/lib/registryImport';

describe('student registry import', () => {
  it('detects standard student registry columns', () => {
    const map = detectStudentColumns(['Roll No', 'Full Name', 'Institutional Email', 'Department', 'Year', 'Section']);
    expect(map).toEqual({
      roll_no: 0,
      full_name: 1,
      email: 2,
      department: 3,
      academic_year: 4,
      section: 5,
    });
  });

  it('validates rows and flags invalid emails and duplicate roll/email entries', () => {
    const map = { roll_no: 0, full_name: 1, email: 2, department: 3 };
    const res = validateStudentRegistryRows([
      ['22a91a1201', 'Aarav Kumar', 'Aarav@Example.EDU', 'IT'],
      ['', '', '', ''],
      ['22A91A1202', 'Bad Email', 'not-an-email', 'CSE'],
      ['22A91A1201', 'Dup Roll', 'unique@example.edu', 'IT'],
      ['22A91A1203', 'Dup Email', 'aarav@example.edu', 'ECE'],
    ], map);

    expect(res.valid).toHaveLength(1);
    expect(res.valid[0]).toMatchObject({ roll_no: '22A91A1201', email: 'aarav@example.edu' });
    expect(res.blank).toBe(1);
    expect(res.invalid).toHaveLength(1);
    expect(res.duplicates).toHaveLength(2);
  });
});

describe('employee registry import', () => {
  it('detects employee registry columns and validates roles', () => {
    const map = detectEmployeeColumns(['Employee ID', 'Full Name', 'Institutional Email', 'Eligible Role', 'Department', 'Faculty External Key', 'Can Manage Placements', 'Auto Link']);
    expect(map).toMatchObject({ employee_id: 0, full_name: 1, email: 2, eligible_role: 3 });

    const res = validateEmployeeRegistryRows([
      ['1067', 'Dr. Sample', 'sample@example.edu', 'official', 'IT', 'aec:1067', 'yes', 'true'],
      ['9999', 'Escalator', 'admin@example.edu', 'admin', 'ADMIN', '', 'true', 'true'],
      ['4521', 'Operator One', 'op@example.edu', 'operator', 'CSE', '', 'no', 'yes'],
    ], map);

    expect(res.valid).toHaveLength(2);
    expect(res.valid[0]).toMatchObject({ employee_id: '1067', eligible_role: 'official', can_manage_placements: true, auto_link: true });
    expect(res.valid[1]).toMatchObject({ employee_id: '4521', eligible_role: 'operator', can_manage_placements: false, auto_link: true });
    expect(res.invalid).toHaveLength(1);
    expect(res.invalid[0].message).toContain('official or operator');
  });
});
