-- Campus Presence — academic demonstration data (fictional people only).
-- Safe to re-run: every statement is an upsert. Real university faculty are never linked here.

insert into public.schools (code, name) values
  ('SOC', 'School of Computing'),
  ('SOE', 'School of Engineering'),
  ('SOB', 'School of Business'),
  ('SOS', 'School of Sciences'),
  ('ADMIN', 'University Administration'),
  ('DEMO', 'Academic Demonstration')
on conflict (code) do update set name = excluded.name;

insert into public.departments (code, name, school_id, aliases, sort_order)
select v.code, v.name, (select id from public.schools s where s.code = v.school), v.aliases, v.sort_order
from (values
  ('ADMIN', 'University Administration', 'ADMIN', array['leadership','administration','university officials','senior officials'], 1),
  ('DEMO',  'Academic Demonstration',    'DEMO',  array['demo','demonstration','sample'], 999)
) as v(code, name, school, aliases, sort_order)
on conflict (code) do update set name = excluded.name, school_id = excluded.school_id, aliases = excluded.aliases, sort_order = excluded.sort_order;

insert into public.faculty_profiles (external_key, full_name, display_name, normalized_name, designation, department_id, school,
  qualifications, experience, specialization, cabin, building, seniority_rank, is_hod, is_dean, is_demo, search_text, source_url)
select v.key, v.full_name, v.display_name, public.normalize_person_name(v.full_name), v.designation,
       (select id from public.departments where code = 'DEMO'), 'Academic Demonstration',
       v.quals, v.exp, v.spec, v.cabin, v.building, v.rank, v.hod, v.dean, true,
       lower(v.full_name || ' ' || v.designation || ' demo academic demonstration ' || coalesce(v.spec, '') || ' ' || coalesce(v.cabin, '') || ' ' || coalesce(v.building, '')),
       'fictional://campus-presence/demo'
from (values
  ('demo:ananya-rao',   'Dr. Ananya Rao (Demo)',   'Dr. Ananya Rao',   'Professor & Head (Demo)',            'Ph.D. (Computer Science)', '14 Years', 'Distributed Systems',  'D-204', 'Demo Block',  20, true,  false),
  ('demo:kiran-varma',  'Dr. Kiran Varma (Demo)',  'Dr. Kiran Varma',  'Associate Professor (Demo)',         'Ph.D. (Data Science)',     '9 Years',  'Machine Learning',      'D-210', 'Demo Block',  60, false, false),
  ('demo:meera-iyer',   'Dr. Meera Iyer (Demo)',   'Dr. Meera Iyer',   'Dean - Training & Placements (Demo)', 'Ph.D. (Management)',       '18 Years', 'Career Development',    'D-101', 'Demo Block',  10, false, true),
  ('demo:farhan-ali',   'Dr. Farhan Ali (Demo)',   'Dr. Farhan Ali',   'Assistant Professor (Demo)',         'M.Tech., (Ph.D.)',         '6 Years',  'Cyber Security',        'D-215', 'Demo Block',  80, false, false),
  ('demo:lakshmi-devi', 'Dr. Lakshmi Devi (Demo)', 'Dr. Lakshmi Devi', 'Associate Dean (Demo)',              'Ph.D. (Electronics)',      '16 Years', 'VLSI Design',           'D-105', 'Demo Block',  15, false, true)
) as v(key, full_name, display_name, designation, quals, exp, spec, cabin, building, rank, hod, dean)
on conflict (external_key) do update set
  full_name = excluded.full_name, display_name = excluded.display_name, designation = excluded.designation,
  qualifications = excluded.qualifications, experience = excluded.experience, specialization = excluded.specialization,
  cabin = excluded.cabin, building = excluded.building, seniority_rank = excluded.seniority_rank,
  is_hod = excluded.is_hod, is_dean = excluded.is_dean, search_text = excluded.search_text;

-- Trusted registry (demo identities only). auto_link = registration links automatically.
insert into public.employee_registry (employee_id, full_name, email, eligible_role, faculty_id, department, can_manage_placements, auto_link, is_demo, is_active, notes)
select v.emp, v.name, v.email, v.role::public.account_type,
       (select id from public.faculty_profiles where external_key = v.fkey), v.dept, v.placements, true, true, true, v.notes
from (values
  ('DEMO-OFF-01', 'Dr. Ananya Rao (Demo)',        'demo.ananya@demo.campus-presence.invalid',   'official', 'demo:ananya-rao',   'DEMO', false, 'Demo official'),
  ('DEMO-OFF-02', 'Dr. Kiran Varma (Demo)',       'demo.kiran@demo.campus-presence.invalid',    'official', 'demo:kiran-varma',  'DEMO', false, 'Second demo official (authorization boundary tests)'),
  ('DEMO-OFF-03', 'Dr. Farhan Ali (Demo)',        'demo.farhan@demo.campus-presence.invalid',   'official', 'demo:farhan-ali',   'DEMO', false, 'Unclaimed — register to see automatic linking'),
  ('DEMO-PLC-01', 'Dr. Meera Iyer (Demo)',        'demo.meera@demo.campus-presence.invalid',    'official', 'demo:meera-iyer',   'DEMO', true,  'Demo placement faculty'),
  ('DEMO-ADM-01', 'Campus Presence Admin (Demo)', 'demo.admin@demo.campus-presence.invalid',    'official', null,                'ADMIN', true, 'Demo administrator'),
  ('DEMO-OPR-01', 'Ravi Teja (Demo Operator)',    'demo.operator1@demo.campus-presence.invalid','operator', null,                'DEMO', false, 'Assigned to Dr. Ananya Rao and Dr. Meera Iyer'),
  ('DEMO-OPR-02', 'Sana Begum (Demo Operator)',   'demo.operator2@demo.campus-presence.invalid','operator', null,                'DEMO', false, 'Unclaimed — assigned to Dr. Farhan Ali and Dr. Lakshmi Devi')
) as v(emp, name, email, role, fkey, dept, placements, notes)
on conflict (employee_id) do update set full_name = excluded.full_name, email = excluded.email, eligible_role = excluded.eligible_role,
  faculty_id = excluded.faculty_id, department = excluded.department, can_manage_placements = excluded.can_manage_placements,
  auto_link = true, is_demo = true, is_active = true, notes = excluded.notes;

insert into public.student_registry (roll_no, full_name, email, department, academic_year, section, is_active, is_demo, notes)
values
  ('DEMO-STU-001', 'Aarav Kumar (Demo Student)', 'demo.student1@demo.campus-presence.invalid', 'IT',  '4', 'A', true, true, 'Demo student account'),
  ('DEMO-STU-002', 'Diya Sharma (Demo Student)', 'demo.student2@demo.campus-presence.invalid', 'CSE', '3', 'B', true, true, 'Demo student account')
on conflict (roll_no) do update set
  full_name = excluded.full_name, email = excluded.email, department = excluded.department,
  academic_year = excluded.academic_year, section = excluded.section, is_active = true, is_demo = true, notes = excluded.notes;

insert into public.registry_operator_assignments (employee_id, faculty_id)
select v.emp, (select id from public.faculty_profiles where external_key = v.fkey)
from (values ('DEMO-OPR-01', 'demo:ananya-rao'), ('DEMO-OPR-01', 'demo:meera-iyer'),
             ('DEMO-OPR-02', 'demo:farhan-ali'), ('DEMO-OPR-02', 'demo:lakshmi-devi')) as v(emp, fkey)
on conflict do nothing;
