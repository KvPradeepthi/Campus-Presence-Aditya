import { useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Tabs } from 'radix-ui';
import { toast } from 'sonner';
import { BadgeCheck, FileSpreadsheet, KeyRound, Link2, Plus, Search, Trash2, Upload, UserCog } from 'lucide-react';
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, Modal, PageHeader, Spinner, StatCard } from '@/components/ui';
import { useDirectory } from '@/features/faculty/api';
import { useAuth } from '@/contexts/AuthContext';
import { errorMessage, supabase } from '@/lib/supabase';
import { formatDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { download, downloadXLSX, toCSV, type ParsedSheet } from '@/lib/roster';
import {
  detectEmployeeColumns,
  detectStudentColumns,
  EMPLOYEE_FIELD_LABELS,
  EMPLOYEE_REGISTRY_HEADERS,
  EMPLOYEE_REGISTRY_SAMPLE,
  parseSpreadsheet,
  STUDENT_FIELD_LABELS,
  STUDENT_REGISTRY_HEADERS,
  STUDENT_REGISTRY_SAMPLE,
  validateEmployeeRegistryRows,
  validateStudentRegistryRows,
  type EmployeeRegistryField,
  type StudentRegistryField,
} from '@/lib/registryImport';

type Role = 'student' | 'operator' | 'official' | 'admin';
interface AdminUser {
  id: string;
  account_type: 'student' | 'operator' | 'official';
  identifier: string;
  full_name: string;
  department: string | null;
  academic_year: string | null;
  section: string | null;
  roles: Role[];
  linked_faculty_id: string | null;
  linked_faculty_name: string | null;
  assignment_count: number;
  can_manage_placements: boolean;
  verified_institutional_email: string | null;
  email_verified_at: string | null;
  created_at: string;
}

function FacultyPicker({ value, onChange, label = 'Faculty profile' }: { value: string; onChange: (id: string) => void; label?: string }) {
  const { data } = useDirectory();
  const [q, setQ] = useState('');
  const matches = useMemo(() => (data ?? []).filter((f) => `${f.display_name} ${f.department_name ?? ''} ${f.designation}`.toLowerCase().includes(q.toLowerCase())).slice(0, 30), [data, q]);
  const selected = data?.find((f) => f.id === value);
  return (
    <Field label={label} htmlFor="fp">
      <input id="fp" className="input" placeholder="Search faculty…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="mt-2 max-h-48 overflow-y-auto rounded-xl border border-line">
        {matches.map((f) => (
          <button type="button" key={f.id} onClick={() => onChange(f.id)} className={cn('block w-full px-3 py-1.5 text-left text-[13px] hover:bg-subtle', value === f.id && 'bg-sky font-semibold')}>
            {f.display_name} <span className="text-muted">· {f.designation}{f.department_name ? ` · ${f.department_name}` : ''}</span>
          </button>
        ))}
      </div>
      {selected && <p className="mt-1 text-[12.5px] text-brand">Selected: {selected.display_name}</p>}
    </Field>
  );
}

function UsersTab() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<AdminUser | null>(null);
  const [linkTo, setLinkTo] = useState('');
  const [pw, setPw] = useState('');
  const [assign, setAssign] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [idForm, setIdForm] = useState({ full_name: '', department: '', academic_year: '', section: '', sync_registry: true });
  const users = useQuery({ queryKey: ['admin-users', q], queryFn: async () => { const { data, error } = await supabase.rpc('admin_list_users', { p_search: q || null, p_limit: 200 }); if (error) throw error; return data as AdminUser[]; } });
  const assignments = useQuery({ queryKey: ['admin-assignments', edit?.id], enabled: !!edit, queryFn: async () => (await supabase.from('operator_assignments').select('faculty_id, faculty_profiles(display_name)').eq('operator_id', edit!.id)).data ?? [] });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['admin-users'] }); qc.invalidateQueries({ queryKey: ['admin-assignments'] }); };
  const run = async (p: PromiseLike<{ error: unknown }>, ok: string) => { const { error } = await p; if (error) toast.error(errorMessage(error)); else { toast.success(ok); refresh(); } };
  const setRole = (u: AdminUser, role: Role, grant: boolean) => run(supabase.rpc('admin_set_role', { p_user_id: u.id, p_role: role, p_grant: grant }), `${role} ${grant ? 'granted' : 'revoked'}`);
  const live = edit ? users.data?.find((u) => u.id === edit.id) ?? edit : null;
  const pwValid = pw.length >= 8 && pw.length <= 72 && /[A-Za-z]/.test(pw) && /\d/.test(pw);

  return (
    <div>
      <div className="relative mb-3"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input className="input !pl-9" placeholder="Search by name or ID…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users" /></div>
      {users.error ? <ErrorState error={users.error} /> : users.isPending ? <Spinner /> : !users.data.length ? <EmptyState title="No users found" /> : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[820px] text-[13.5px]">
            <thead className="bg-subtle text-left text-[12.5px] text-ink-2"><tr><th className="px-4 py-2.5">Name</th><th className="px-4 py-2.5">ID</th><th className="px-4 py-2.5">Category</th><th className="px-4 py-2.5">Verified</th><th className="px-4 py-2.5">Roles</th><th className="px-4 py-2.5">Linked profile</th><th className="px-4 py-2.5">Joined</th><th /></tr></thead>
            <tbody className="divide-y divide-line">
              {users.data.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-2 font-medium">{u.full_name}</td>
                  <td className="px-4 py-2 font-mono text-[12.5px]">{u.identifier}</td>
                  <td className="px-4 py-2 capitalize">{u.account_type}</td>
                  <td className="px-4 py-2 text-[12px]">
                    {u.email_verified_at ? <span className="inline-flex items-center gap-1 text-st-available" title={u.verified_institutional_email ?? ''}><BadgeCheck className="h-3.5 w-3.5" /> Verified</span> : <span className="text-muted">Legacy</span>}
                  </td>
                  <td className="px-4 py-2"><div className="flex flex-wrap gap-1">{u.roles.map((r) => <span key={r} className="rounded-full bg-sky px-2 py-0.5 text-[11.5px] font-semibold capitalize text-brand">{r}</span>)}{u.can_manage_placements && <span className="rounded-full bg-orange/10 px-2 py-0.5 text-[11.5px] font-semibold text-orange">placements</span>}</div></td>
                  <td className="px-4 py-2">{u.linked_faculty_name ?? (u.account_type === 'operator' ? `${u.assignment_count} assigned` : '—')}</td>
                  <td className="px-4 py-2 text-muted">{formatDateTime(u.created_at)}</td>
                  <td className="px-4 py-2 text-right"><Button size="sm" variant="secondary" onClick={() => { setEdit(u); setLinkTo(''); setPw(''); setAssign(''); setIdForm({ full_name: u.full_name, department: u.department ?? '', academic_year: u.academic_year ?? '', section: u.section ?? '', sync_registry: true }); }}><UserCog className="h-4 w-4" /> Manage</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={!!live} onOpenChange={(o) => !o && setEdit(null)} title={live?.full_name ?? ''} description={`${live?.identifier} · ${live?.account_type}${live?.verified_institutional_email ? ` · ${live.verified_institutional_email}` : ''}`} wide>
        {live && (
          <div className="space-y-6 text-[14px]">
            <section>
              <h3 className="mb-1 text-[18px] font-semibold">Institutional identity &amp; academic record</h3>
              <p className="mb-2 text-[12.5px] text-muted">Only administrators may correct authoritative names or student academic details. Changes are audited.</p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <Field label="Full name" htmlFor="adm-fn"><input id="adm-fn" className="input" value={idForm.full_name} onChange={(e) => setIdForm({ ...idForm, full_name: e.target.value })} /></Field>
                <Field label="Department" htmlFor="adm-dp"><input id="adm-dp" className="input" value={idForm.department} onChange={(e) => setIdForm({ ...idForm, department: e.target.value })} /></Field>
                {live.account_type === 'student' && (
                  <>
                    <Field label="Academic year" htmlFor="adm-yr"><input id="adm-yr" className="input" value={idForm.academic_year} onChange={(e) => setIdForm({ ...idForm, academic_year: e.target.value })} /></Field>
                    <Field label="Section" htmlFor="adm-sc"><input id="adm-sc" className="input" value={idForm.section} onChange={(e) => setIdForm({ ...idForm, section: e.target.value })} /></Field>
                  </>
                )}
              </div>
              <label className="mt-2 flex items-center gap-2 text-[13px]"><input type="checkbox" className="accent-[#1F4D3A]" checked={idForm.sync_registry} onChange={(e) => setIdForm({ ...idForm, sync_registry: e.target.checked })} /> Also update matching institutional registry entry</label>
              <Button className="mt-2" size="sm" variant="secondary" disabled={idForm.full_name.trim().length < 2} onClick={() => run(supabase.rpc('admin_update_profile_identity', {
                p_user_id: live.id,
                p_full_name: idForm.full_name.trim(),
                p_department: idForm.department.trim() || null,
                p_academic_year: live.account_type === 'student' ? (idForm.academic_year.trim() || null) : null,
                p_section: live.account_type === 'student' ? (idForm.section.trim() || null) : null,
                p_sync_registry: idForm.sync_registry,
              }), 'Institutional identity corrected')}>Save identity correction</Button>
            </section>
            <section>
              <h3 className="mb-2 text-[18px] font-semibold">Roles</h3>
              <div className="flex flex-wrap gap-2">
                {(['operator', 'official', 'admin'] as Role[]).map((r) => {
                  const has = live.roles.includes(r);
                  return <Button key={r} size="sm" variant={has ? 'primary' : 'secondary'} disabled={r === 'admin' && live.id === session?.user.id} onClick={() => setRole(live, r, !has)}>{has ? '✓ ' : '+ '}{r}</Button>;
                })}
                <Button size="sm" variant={live.can_manage_placements ? 'primary' : 'secondary'} onClick={() => run(live.can_manage_placements
                  ? supabase.from('placement_staff_permissions').delete().eq('user_id', live.id)
                  : supabase.from('placement_staff_permissions').insert({ user_id: live.id, granted_by: session!.user.id }), 'Placement permission updated')}>
                  {live.can_manage_placements ? '✓ ' : '+ '}placement management
                </Button>
              </div>
            </section>
            {live.account_type !== 'student' && (
              <section>
                <h3 className="mb-1 text-[18px] font-semibold"><Link2 className="mr-1 inline h-4 w-4" />Link to faculty profile (identity verified)</h3>
                <p className="mb-2 text-[12.5px] text-muted">Currently: {live.linked_faculty_name ?? 'not linked'}. Only link after verifying the person's institutional identity.</p>
                <FacultyPicker value={linkTo} onChange={setLinkTo} />
                <Button className="mt-2" size="sm" disabled={!linkTo} onClick={() => run(supabase.rpc('admin_link_official', { p_user_id: live.id, p_faculty_id: linkTo }), 'Profile linked')}>Link profile</Button>
              </section>
            )}
            {live.roles.includes('operator') && (
              <section>
                <h3 className="mb-2 text-[18px] font-semibold">Operator assignments</h3>
                <ul className="mb-2 space-y-1">{(assignments.data ?? []).map((a) => (
                  <li key={a.faculty_id} className="flex items-center justify-between rounded-lg bg-subtle px-3 py-1.5 text-[13px]">{(a.faculty_profiles as unknown as { display_name: string })?.display_name}
                    <button aria-label="Remove assignment" className="text-muted hover:text-st-unavailable" onClick={() => run(supabase.from('operator_assignments').delete().eq('operator_id', live.id).eq('faculty_id', a.faculty_id), 'Assignment removed')}><Trash2 className="h-4 w-4" /></button></li>
                ))}{!assignments.data?.length && <li className="text-[13px] text-muted">No assignments.</li>}</ul>
                <FacultyPicker value={assign} onChange={setAssign} label="Assign an official" />
                <Button className="mt-2" size="sm" disabled={!assign} onClick={() => run(supabase.from('operator_assignments').insert({ operator_id: live.id, faculty_id: assign, assigned_by: session!.user.id }), 'Official assigned')}><Plus className="h-4 w-4" /> Assign</Button>
              </section>
            )}
            <section>
              <h3 className="mb-2 text-[18px] font-semibold"><KeyRound className="mr-1 inline h-4 w-4" />Reset password</h3>
              <p className="mb-2 text-[12.5px] text-muted">Must be 8–72 characters with both letters and numbers. Resets also revoke active sessions.</p>
              <div className="flex gap-2">
                <input type="password" autoComplete="new-password" className="input" placeholder="New temporary password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="New password" />
                <Button size="sm" disabled={!pwValid} onClick={() => setConfirmReset(true)}>Reset</Button>
              </div>
            </section>
          </div>
        )}
      </Modal>
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        danger
        title="Reset this user's password?"
        description={live ? `This replaces ${live.full_name} (${live.identifier})'s password and signs out any active sessions.` : ''}
        confirmLabel="Reset password"
        onConfirm={async () => {
          if (!live) return;
          await run(supabase.rpc('admin_reset_password', { p_user_id: live.id, p_new_password: pw }), 'Password reset — share it with the user privately');
          setPw('');
          setConfirmReset(false);
        }}
      />
    </div>
  );
}

interface StudentRegRow {
  roll_no: string;
  full_name: string;
  email: string;
  department: string | null;
  academic_year: string | null;
  section: string | null;
  is_active: boolean;
  is_demo: boolean;
  notes: string | null;
}

function StudentRegistryTab() {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const reg = useQuery({
    queryKey: ['student-registry'],
    queryFn: async () => {
      const { data, error } = await supabase.from('student_registry').select('*').order('roll_no').limit(2000);
      if (error) throw error;
      return data as StudentRegRow[];
    },
  });
  const [open, setOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [del, setDel] = useState<StudentRegRow | null>(null);
  const [form, setForm] = useState({ roll_no: '', full_name: '', email: '', department: '', academic_year: '', section: '', is_active: true, notes: '' });

  // Bulk import state
  const [sheets, setSheets] = useState<ParsedSheet[]>([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [map, setMap] = useState<Partial<Record<StudentRegistryField, number>>>({});
  const [importBusy, setImportBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const sheet = sheets[sheetIdx];
  const validation = useMemo(() => (sheet && map.roll_no !== undefined && map.full_name !== undefined && map.email !== undefined ? validateStudentRegistryRows(sheet.rows, map) : null), [sheet, map]);

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('student_registry').upsert({
        roll_no: form.roll_no.trim().toUpperCase(),
        full_name: form.full_name.trim(),
        email: form.email.trim().toLowerCase(),
        department: form.department.trim() || null,
        academic_year: form.academic_year.trim() || null,
        section: form.section.trim() || null,
        is_active: form.is_active,
        notes: form.notes.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['student-registry'] }); setOpen(false); toast.success('Student registry saved'); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const remove = useMutation({
    mutationFn: async (r: StudentRegRow) => { const { error } = await supabase.from('student_registry').delete().eq('roll_no', r.roll_no); if (error) throw error; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['student-registry'] }); setDel(null); toast.success('Student record removed'); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const loadFile = async (f: File) => {
    setImportBusy(true);
    try {
      const parsed = await parseSpreadsheet(f);
      setSheets(parsed);
      setSheetIdx(0);
      setMap(detectStudentColumns(parsed[0].headers));
    } catch (e) { toast.error('Could not read file', { description: errorMessage(e) }); }
    finally { setImportBusy(false); }
  };

  const commitImport = async () => {
    if (!validation?.valid.length) return;
    setImportBusy(true);
    const { data, error } = await supabase.rpc('admin_import_student_registry', { p_rows: validation.valid });
    setImportBusy(false);
    if (error) return toast.error('Import failed', { description: errorMessage(error) });
    const res = data as { added: number; updated: number };
    toast.success(`Student registry updated: ${res.added} added, ${res.updated} updated`);
    qc.invalidateQueries({ queryKey: ['student-registry'] });
    setImportOpen(false);
    setSheets([]);
  };

  const rows = (reg.data ?? []).filter((r) => `${r.roll_no} ${r.full_name} ${r.email} ${r.department ?? ''}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-muted">Authoritative student roll numbers and institutional emails used for OTP registration &amp; password recovery.</p>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => { setSheets([]); setImportOpen(true); }}><Upload className="h-4 w-4" /> Import CSV / Excel</Button>
          <Button size="sm" onClick={() => { setForm({ roll_no: '', full_name: '', email: '', department: '', academic_year: '', section: '', is_active: true, notes: '' }); setOpen(true); }}><Plus className="h-4 w-4" /> Add student</Button>
        </div>
      </div>
      <input className="input mb-3" placeholder="Search roll number, name, or email…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search student registry" />
      {reg.isPending ? <Spinner /> : !rows.length ? <EmptyState title="No student registry entries" description="Import a CSV or Excel sheet of verified university roll numbers and institutional emails." /> : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[760px] text-[13.5px]">
            <thead className="bg-subtle text-left text-[12.5px] text-ink-2"><tr><th className="px-4 py-2.5">Roll No</th><th className="px-4 py-2.5">Name</th><th className="px-4 py-2.5">Institutional Email</th><th className="px-4 py-2.5">Dept / Year</th><th className="px-4 py-2.5">Status</th><th /></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.slice(0, 200).map((r) => (
                <tr key={r.roll_no}>
                  <td className="px-4 py-2 font-mono text-[12.5px]">{r.roll_no}</td>
                  <td className="px-4 py-2 font-medium">{r.full_name}</td>
                  <td className="px-4 py-2 text-[12.5px]">{r.email}</td>
                  <td className="px-4 py-2 text-muted">{[r.department, r.academic_year, r.section].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="px-4 py-2 text-[12px]">{r.is_active ? <span className="text-st-available">Active</span> : <span className="text-muted">Inactive</span>}{r.is_demo && ' · demo'}</td>
                  <td className="px-4 py-2 text-right">
                    <button className="mr-2 text-[12.5px] font-semibold text-brand" onClick={() => { setForm({ roll_no: r.roll_no, full_name: r.full_name, email: r.email, department: r.department ?? '', academic_year: r.academic_year ?? '', section: r.section ?? '', is_active: r.is_active, notes: r.notes ?? '' }); setOpen(true); }}>Edit</button>
                    <button className="text-muted hover:text-st-unavailable" aria-label={`Delete ${r.roll_no}`} onClick={() => setDel(r)}><Trash2 className="inline h-4 w-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} onOpenChange={setOpen} title="Student registry entry" wide>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <Field label="Roll number *" htmlFor="sr-r"><input id="sr-r" required className="input uppercase" value={form.roll_no} onChange={(e) => setForm({ ...form, roll_no: e.target.value })} /></Field>
          <Field label="Full name *" htmlFor="sr-n"><input id="sr-n" required className="input" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></Field>
          <div className="sm:col-span-2"><Field label="Institutional email *" htmlFor="sr-e"><input id="sr-e" type="email" required className="input" placeholder="22a91a1201@university.edu" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field></div>
          <Field label="Department" htmlFor="sr-d"><input id="sr-d" className="input" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Year" htmlFor="sr-y"><input id="sr-y" className="input" value={form.academic_year} onChange={(e) => setForm({ ...form, academic_year: e.target.value })} /></Field>
            <Field label="Section" htmlFor="sr-s"><input id="sr-s" className="input" value={form.section} onChange={(e) => setForm({ ...form, section: e.target.value })} /></Field>
          </div>
          <label className="flex items-center gap-2 text-[13.5px] sm:col-span-2"><input type="checkbox" className="accent-[#1F4D3A]" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} /> Active (eligible for OTP registration &amp; recovery)</label>
          <div className="sm:col-span-2"><Button type="submit" loading={save.isPending}>Save entry</Button></div>
        </form>
      </Modal>

      <Modal open={importOpen} onOpenChange={setImportOpen} title="Import student registry" description="Upload .xlsx or .csv containing roll numbers, names, and institutional emails." wide>
        {!sheets.length ? (
          <div className="space-y-4">
            <div className="flex flex-col items-center rounded-2xl border-2 border-dashed border-line bg-canvas p-8 text-center">
              <FileSpreadsheet className="h-9 w-9 text-brand" />
              <p className="mt-2 text-[14.5px] font-semibold">Select a Student Registry Excel (.xlsx) or CSV file</p>
              <p className="mt-1 text-[12.5px] text-muted">Required columns: Roll No, Full Name, Institutional Email. Optional: Department, Year, Section.</p>
              <input ref={fileRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && loadFile(e.target.files[0])} />
              <Button className="mt-4" loading={importBusy} onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4" /> Choose file</Button>
            </div>
            <div className="flex flex-wrap gap-3 text-[13px]">
              <span className="text-muted">Templates:</span>
              <button type="button" className="font-semibold text-brand hover:underline" onClick={() => downloadXLSX('student-registry-template.xlsx', 'Student Registry Import Template', STUDENT_REGISTRY_HEADERS, STUDENT_REGISTRY_SAMPLE)}>Excel template</button>
              <button type="button" className="font-semibold text-brand hover:underline" onClick={() => download('student-registry-template.csv', toCSV(STUDENT_REGISTRY_HEADERS, STUDENT_REGISTRY_SAMPLE), 'text/csv')}>CSV template</button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {(Object.keys(STUDENT_FIELD_LABELS) as StudentRegistryField[]).map((f) => (
                <label key={f} className="flex items-center gap-2 text-[13px]">
                  <span className="w-32 shrink-0 text-ink-2">{STUDENT_FIELD_LABELS[f]}</span>
                  <select className="input !py-1.5 !text-[13px]" value={map[f] ?? ''} onChange={(e) => setMap((m) => ({ ...m, [f]: e.target.value === '' ? undefined : Number(e.target.value) }))}>
                    <option value="">— not mapped —</option>
                    {sheet.headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                  </select>
                </label>
              ))}
            </div>
            {validation && (
              <>
                <p className="text-[13px]">Valid: <strong>{validation.valid.length}</strong> · Invalid: <strong>{validation.invalid.length}</strong> · Duplicates: <strong>{validation.duplicates.length}</strong></p>
                {(validation.invalid.length > 0 || validation.duplicates.length > 0) && (
                  <div className="max-h-36 overflow-y-auto rounded-xl border border-amber-200 bg-amber-50 p-3 text-[12px] text-amber-900">
                    <ul className="list-disc pl-4">{[...validation.invalid, ...validation.duplicates].slice(0, 40).map((it) => <li key={it.row + it.message}>Row {it.row}: {it.message}</li>)}</ul>
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <Button variant="secondary" onClick={() => setSheets([])}>Back</Button>
                  <Button loading={importBusy} disabled={!validation.valid.length || validation.valid.length > 5000} onClick={commitImport}>Import {validation.valid.length} students</Button>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog open={!!del} onOpenChange={(o) => !o && setDel(null)} danger title="Delete student registry entry?" description={`${del?.roll_no} will no longer be eligible for new registration or OTP recovery.`} confirmLabel="Delete" onConfirm={() => del && remove.mutate(del)} loading={remove.isPending} />
    </div>
  );
}

interface RegistryRow { employee_id: string; full_name: string; email: string | null; eligible_role: 'operator' | 'official'; faculty_id: string | null; department: string | null; can_manage_placements: boolean; auto_link: boolean; is_active: boolean; is_demo: boolean; notes: string | null }
function RegistryTab() {
  const qc = useQueryClient();
  const { data: dir } = useDirectory();
  const reg = useQuery({ queryKey: ['registry'], queryFn: async () => { const { data, error } = await supabase.from('employee_registry').select('*').order('employee_id'); if (error) throw error; return data as RegistryRow[]; } });
  const [open, setOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [del, setDel] = useState<RegistryRow | null>(null);
  const [form, setForm] = useState({ employee_id: '', full_name: '', email: '', eligible_role: 'official' as 'official' | 'operator', faculty_id: '', department: '', can_manage_placements: false, auto_link: true, is_active: true, notes: '' });
  const [opAssignFaculty, setOpAssignFaculty] = useState('');

  const regOpAssignments = useQuery({
    queryKey: ['reg-op-assignments', form.employee_id],
    enabled: open && form.eligible_role === 'operator' && Boolean(form.employee_id.trim()),
    queryFn: async () => {
      const { data, error } = await supabase.from('registry_operator_assignments').select('faculty_id, faculty_profiles(display_name)').eq('employee_id', form.employee_id.trim().toUpperCase());
      if (error) throw error;
      return data as unknown as { faculty_id: string; faculty_profiles: { display_name: string } | null }[];
    },
  });

  const [sheets, setSheets] = useState<ParsedSheet[]>([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [map, setMap] = useState<Partial<Record<EmployeeRegistryField, number>>>({});
  const [importBusy, setImportBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const sheet = sheets[sheetIdx];
  const validation = useMemo(() => (sheet && map.employee_id !== undefined && map.full_name !== undefined && map.email !== undefined ? validateEmployeeRegistryRows(sheet.rows, map) : null), [sheet, map]);

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('employee_registry').upsert({
        employee_id: form.employee_id.trim().toUpperCase(),
        full_name: form.full_name.trim(),
        email: form.email.trim().toLowerCase() || null,
        eligible_role: form.eligible_role,
        faculty_id: form.eligible_role === 'official' ? (form.faculty_id || null) : null,
        department: form.department.trim() || null,
        can_manage_placements: form.can_manage_placements,
        auto_link: form.auto_link,
        is_active: form.is_active,
        notes: form.notes.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['registry'] }); setOpen(false); toast.success('Registry entry saved'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: async (r: RegistryRow) => { const { error } = await supabase.from('employee_registry').delete().eq('employee_id', r.employee_id); if (error) throw error; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['registry'] }); setDel(null); toast.success('Entry removed'); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const loadFile = async (f: File) => {
    setImportBusy(true);
    try {
      const parsed = await parseSpreadsheet(f);
      setSheets(parsed);
      setSheetIdx(0);
      setMap(detectEmployeeColumns(parsed[0].headers));
    } catch (e) { toast.error('Could not read file', { description: errorMessage(e) }); }
    finally { setImportBusy(false); }
  };

  const commitImport = async () => {
    if (!validation?.valid.length) return;
    setImportBusy(true);
    const { data, error } = await supabase.rpc('admin_import_employee_registry', { p_rows: validation.valid });
    setImportBusy(false);
    if (error) return toast.error('Import failed', { description: errorMessage(error) });
    const res = data as { added: number; updated: number };
    toast.success(`Employee registry updated: ${res.added} added, ${res.updated} updated`);
    qc.invalidateQueries({ queryKey: ['registry'] });
    setImportOpen(false);
    setSheets([]);
  };

  const name = (id: string | null) => (id ? dir?.find((f) => f.id === id)?.display_name ?? '—' : '—');
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-muted">Verified employee IDs, institutional emails, and eligible roles. Only entries listed here can register as Official or Operator.</p>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => { setSheets([]); setImportOpen(true); }}><Upload className="h-4 w-4" /> Import CSV / Excel</Button>
          <Button size="sm" onClick={() => { setForm({ employee_id: '', full_name: '', email: '', eligible_role: 'official', faculty_id: '', department: '', can_manage_placements: false, auto_link: true, is_active: true, notes: '' }); setOpen(true); }}><Plus className="h-4 w-4" /> Add entry</Button>
        </div>
      </div>
      {reg.isPending ? <Spinner /> : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[820px] text-[13.5px]">
            <thead className="bg-subtle text-left text-[12.5px] text-ink-2"><tr><th className="px-4 py-2.5">Employee ID</th><th className="px-4 py-2.5">Name</th><th className="px-4 py-2.5">Institutional Email</th><th className="px-4 py-2.5">Role</th><th className="px-4 py-2.5">Faculty profile</th><th className="px-4 py-2.5">Flags</th><th /></tr></thead>
            <tbody className="divide-y divide-line">{reg.data?.map((r) => (
              <tr key={r.employee_id}>
                <td className="px-4 py-2 font-mono text-[12.5px]">{r.employee_id}</td>
                <td className="px-4 py-2">{r.full_name}</td>
                <td className="px-4 py-2 text-[12.5px]">{r.email ?? <span className="text-st-unavailable">Missing email</span>}</td>
                <td className="px-4 py-2 capitalize">{r.eligible_role}</td>
                <td className="px-4 py-2">{name(r.faculty_id)}</td>
                <td className="px-4 py-2 text-[12px] text-muted">{[r.is_active ? 'active' : 'inactive', r.auto_link && 'auto-link', r.can_manage_placements && 'placements', r.is_demo && 'demo'].filter(Boolean).join(' · ')}</td>
                <td className="px-4 py-2 text-right">
                  <button className="mr-2 text-[12.5px] font-semibold text-brand" onClick={() => { setForm({ employee_id: r.employee_id, full_name: r.full_name, email: r.email ?? '', eligible_role: r.eligible_role, faculty_id: r.faculty_id ?? '', department: r.department ?? '', can_manage_placements: r.can_manage_placements, auto_link: r.auto_link, is_active: r.is_active, notes: r.notes ?? '' }); setOpen(true); }}>Edit</button>
                  <button className="text-muted hover:text-st-unavailable" aria-label={`Delete ${r.employee_id}`} onClick={() => setDel(r)}><Trash2 className="inline h-4 w-4" /></button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <Modal open={open} onOpenChange={setOpen} title="Employee registry entry" wide>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <Field label="Employee ID *" htmlFor="re"><input id="re" required className="input uppercase" value={form.employee_id} onChange={(e) => setForm({ ...form, employee_id: e.target.value })} /></Field>
          <Field label="Full name *" htmlFor="rn"><input id="rn" required className="input" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></Field>
          <Field label="Institutional email *" htmlFor="rem"><input id="rem" type="email" required className="input" placeholder="name@university.edu" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label="Department" htmlFor="red"><input id="red" className="input" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} /></Field>
          <Field label="Eligible category" htmlFor="rr"><select id="rr" className="input" value={form.eligible_role} onChange={(e) => setForm({ ...form, eligible_role: e.target.value as never })}><option value="official">Official</option><option value="operator">Operator</option></select></Field>
          <div className="flex flex-col justify-end gap-2 text-[13.5px]">
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-[#1F4D3A]" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} /> Active</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-[#1F4D3A]" checked={form.auto_link} onChange={(e) => setForm({ ...form, auto_link: e.target.checked })} /> Auto-link on registration</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-[#1F4D3A]" checked={form.can_manage_placements} onChange={(e) => setForm({ ...form, can_manage_placements: e.target.checked })} /> Placement management</label>
          </div>
          {form.eligible_role === 'official' && <div className="sm:col-span-2"><FacultyPicker value={form.faculty_id} onChange={(id) => setForm({ ...form, faculty_id: id })} /></div>}
          {form.eligible_role === 'operator' && form.employee_id.trim() && (
            <div className="rounded-xl border border-line bg-canvas p-3 sm:col-span-2">
              <p className="mb-2 text-[13px] font-semibold">Pre-provisioned operator assignments</p>
              <ul className="mb-2 space-y-1">
                {(regOpAssignments.data ?? []).map((ra) => (
                  <li key={ra.faculty_id} className="flex items-center justify-between rounded-lg bg-white px-3 py-1.5 text-[13px]">
                    <span>{ra.faculty_profiles?.display_name ?? ra.faculty_id}</span>
                    <button type="button" className="text-muted hover:text-st-unavailable" onClick={async () => {
                      const { error } = await supabase.from('registry_operator_assignments').delete().eq('employee_id', form.employee_id.trim().toUpperCase()).eq('faculty_id', ra.faculty_id);
                      if (error) toast.error(errorMessage(error));
                      else qc.invalidateQueries({ queryKey: ['reg-op-assignments', form.employee_id] });
                    }}><Trash2 className="h-4 w-4" /></button>
                  </li>
                ))}
              </ul>
              <FacultyPicker value={opAssignFaculty} onChange={setOpAssignFaculty} label="Pre-assign official (save entry first)" />
              <Button type="button" size="sm" variant="secondary" className="mt-2" disabled={!opAssignFaculty} onClick={async () => {
                const { error } = await supabase.from('registry_operator_assignments').upsert({ employee_id: form.employee_id.trim().toUpperCase(), faculty_id: opAssignFaculty });
                if (error) toast.error(errorMessage(error));
                else { setOpAssignFaculty(''); qc.invalidateQueries({ queryKey: ['reg-op-assignments', form.employee_id] }); toast.success('Pre-assignment saved'); }
              }}><Plus className="h-4 w-4" /> Add pre-assignment</Button>
            </div>
          )}
          <div className="sm:col-span-2"><Field label="Verification notes" htmlFor="rno"><input id="rno" className="input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field></div>
          <div className="sm:col-span-2"><Button type="submit" loading={save.isPending}>Save entry</Button></div>
        </form>
      </Modal>

      <Modal open={importOpen} onOpenChange={setImportOpen} title="Import employee registry" description="Upload .xlsx or .csv containing employee IDs, institutional emails, and eligible roles." wide>
        {!sheets.length ? (
          <div className="space-y-4">
            <div className="flex flex-col items-center rounded-2xl border-2 border-dashed border-line bg-canvas p-8 text-center">
              <FileSpreadsheet className="h-9 w-9 text-brand" />
              <p className="mt-2 text-[14.5px] font-semibold">Select an Employee Registry Excel (.xlsx) or CSV file</p>
              <p className="mt-1 text-[12.5px] text-muted">Required columns: Employee ID, Full Name, Institutional Email, Eligible Role (official/operator).</p>
              <input ref={fileRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && loadFile(e.target.files[0])} />
              <Button className="mt-4" loading={importBusy} onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4" /> Choose file</Button>
            </div>
            <div className="flex flex-wrap gap-3 text-[13px]">
              <span className="text-muted">Templates:</span>
              <button type="button" className="font-semibold text-brand hover:underline" onClick={() => downloadXLSX('employee-registry-template.xlsx', 'Employee Registry Import Template', EMPLOYEE_REGISTRY_HEADERS, EMPLOYEE_REGISTRY_SAMPLE)}>Excel template</button>
              <button type="button" className="font-semibold text-brand hover:underline" onClick={() => download('employee-registry-template.csv', toCSV(EMPLOYEE_REGISTRY_HEADERS, EMPLOYEE_REGISTRY_SAMPLE), 'text/csv')}>CSV template</button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {(Object.keys(EMPLOYEE_FIELD_LABELS) as EmployeeRegistryField[]).map((f) => (
                <label key={f} className="flex items-center gap-2 text-[13px]">
                  <span className="w-32 shrink-0 text-ink-2">{EMPLOYEE_FIELD_LABELS[f]}</span>
                  <select className="input !py-1.5 !text-[13px]" value={map[f] ?? ''} onChange={(e) => setMap((m) => ({ ...m, [f]: e.target.value === '' ? undefined : Number(e.target.value) }))}>
                    <option value="">— not mapped —</option>
                    {sheet.headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                  </select>
                </label>
              ))}
            </div>
            {validation && (
              <>
                <p className="text-[13px]">Valid: <strong>{validation.valid.length}</strong> · Invalid: <strong>{validation.invalid.length}</strong> · Duplicates: <strong>{validation.duplicates.length}</strong></p>
                {(validation.invalid.length > 0 || validation.duplicates.length > 0) && (
                  <div className="max-h-36 overflow-y-auto rounded-xl border border-amber-200 bg-amber-50 p-3 text-[12px] text-amber-900">
                    <ul className="list-disc pl-4">{[...validation.invalid, ...validation.duplicates].slice(0, 40).map((it) => <li key={it.row + it.message}>Row {it.row}: {it.message}</li>)}</ul>
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <Button variant="secondary" onClick={() => setSheets([])}>Back</Button>
                  <Button loading={importBusy} disabled={!validation.valid.length || validation.valid.length > 5000} onClick={commitImport}>Import {validation.valid.length} employees</Button>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog open={!!del} onOpenChange={(o) => !o && setDel(null)} danger title="Delete registry entry?" description={`${del?.employee_id} will no longer auto-link or pass OTP verification. Existing linked accounts are not deleted.`} confirmLabel="Delete" onConfirm={() => del && remove.mutate(del)} loading={remove.isPending} />
    </div>
  );
}

interface AdminFacultyRow {
  id: string;
  display_name: string;
  designation: string;
  public_email: string | null;
  cabin: string | null;
  is_active: boolean;
  is_senior_official: boolean;
  departments: { name: string } | null;
}

function FacultyTab() {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<AdminFacultyRow | null>(null);
  const [form, setForm] = useState({ display_name: '', designation: '', email: '', cabin: '', is_active: true });

  const fac = useQuery({
    queryKey: ['admin-faculty'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('faculty_profiles')
        .select('id,display_name,designation,public_email,cabin,is_active,is_senior_official,departments(name)')
        .order('seniority_rank')
        .order('display_name')
        .limit(1000);
      if (error) throw error;
      return data as unknown as AdminFacultyRow[];
    },
  });

  const list = (fac.data ?? []).filter((f) => `${f.display_name} ${f.designation} ${f.departments?.name ?? ''}`.toLowerCase().includes(q.toLowerCase())).slice(0, 100);
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('faculty_profiles').update({
        display_name: form.display_name.trim(),
        designation: form.designation.trim(),
        public_email: form.email.trim() || null,
        cabin: form.cabin.trim() || null,
        is_active: form.is_active,
      }).eq('id', edit!.id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries(); setEdit(null); toast.success('Faculty profile saved'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div>
      <input className="input mb-3" placeholder="Search faculty (includes inactive profiles)…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search faculty" />
      {fac.isPending ? <Spinner /> : (
        <ul className="card divide-y divide-line">{list.map((f) => (
          <li key={f.id} className={cn('flex items-center justify-between gap-3 px-4 py-2.5 text-[13.5px]', !f.is_active && 'bg-canvas opacity-70')}>
            <div className="min-w-0">
              <p className="truncate font-medium">
                {f.display_name} {f.is_senior_official && <span className="text-gold">★</span>}
                {!f.is_active && <span className="ml-2 rounded-full bg-subtle px-2 py-0.5 text-[11px] text-muted">Inactive</span>}
              </p>
              <p className="truncate text-[12px] text-muted">{f.designation}{f.departments?.name ? ` · ${f.departments.name}` : ''}</p>
            </div>
            <Button size="sm" variant="secondary" onClick={() => { setEdit(f); setForm({ display_name: f.display_name, designation: f.designation, email: f.public_email ?? '', cabin: f.cabin ?? '', is_active: f.is_active }); }}>Edit</Button>
          </li>
        ))}</ul>
      )}
      <Modal open={!!edit} onOpenChange={(o) => !o && setEdit(null)} title="Edit faculty profile" description="Imported from official public sources — changes apply immediately to the Cabin Directory.">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <Field label="Display name" htmlFor="fn"><input id="fn" className="input" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} /></Field>
          <Field label="Designation" htmlFor="fd"><input id="fd" className="input" value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} /></Field>
          <Field label="Public email" htmlFor="fe"><input id="fe" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label="Cabin / location" htmlFor="fc"><input id="fc" className="input" value={form.cabin} onChange={(e) => setForm({ ...form, cabin: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" className="accent-[#1F4D3A]" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} /> Active (shown in directory)</label>
          <Button type="submit" loading={save.isPending}>Save</Button>
        </form>
      </Modal>
    </div>
  );
}

interface RecoveryReq { id: string; account_type: string; identifier: string; claimed_name: string; contact_email: string | null; reason: string; status: 'pending' | 'resolved' | 'rejected'; admin_notes: string | null; created_at: string }
interface ProblemRep { id: string; reporter_identifier: string | null; reporter_email: string | null; category: string; subject: string; description: string; status: 'open' | 'in_progress' | 'resolved'; admin_notes: string | null; created_at: string }

function RequestsTab() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const rec = useQuery({ queryKey: ['admin-recovery'], queryFn: async () => (await supabase.from('account_recovery_requests').select('*').order('created_at', { ascending: false }).limit(100)).data as RecoveryReq[] });
  const reps = useQuery({ queryKey: ['admin-reports'], queryFn: async () => (await supabase.from('problem_reports').select('*').order('created_at', { ascending: false }).limit(100)).data as ProblemRep[] });

  const updateRec = async (id: string, status: RecoveryReq['status']) => {
    const { error } = await supabase.from('account_recovery_requests').update({ status, resolved_by: session?.user.id, resolved_at: new Date().toISOString() }).eq('id', id);
    if (error) toast.error(errorMessage(error));
    else { toast.success(`Recovery request marked ${status}`); qc.invalidateQueries({ queryKey: ['admin-recovery'] }); }
  };

  const updateRep = async (id: string, status: ProblemRep['status']) => {
    const { error } = await supabase.from('problem_reports').update({ status, resolved_by: session?.user.id }).eq('id', id);
    if (error) toast.error(errorMessage(error));
    else { toast.success(`Problem report marked ${status}`); qc.invalidateQueries({ queryKey: ['admin-reports'] }); }
  };

  return (
    <div className="space-y-8">
      <section>
        <h3 className="mb-3 text-[19px] font-semibold">Account recovery &amp; verification assistance</h3>
        {rec.isPending ? <Spinner /> : !rec.data?.length ? <EmptyState title="No recovery requests" /> : (
          <div className="card divide-y divide-line">
            {rec.data.map((r) => (
              <div key={r.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium">{r.claimed_name} <span className="font-mono text-[12.5px] text-muted">({r.account_type} · {r.identifier})</span></p>
                  <p className="mt-0.5 text-[13px] text-ink-2">{r.reason}</p>
                  <p className="mt-1 text-[12px] text-muted">{r.contact_email ? `Contact: ${r.contact_email} · ` : ''}{formatDateTime(r.created_at)} · Status: <strong className="capitalize">{r.status}</strong></p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {r.status === 'pending' && (
                    <>
                      <Button size="sm" onClick={() => updateRec(r.id, 'resolved')}>Mark resolved</Button>
                      <Button size="sm" variant="secondary" onClick={() => updateRec(r.id, 'rejected')}>Reject</Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-3 text-[19px] font-semibold">Problem reports</h3>
        {reps.isPending ? <Spinner /> : !reps.data?.length ? <EmptyState title="No problem reports" /> : (
          <div className="card divide-y divide-line">
            {reps.data.map((p) => (
              <div key={p.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium"><span className="mr-2 rounded-full bg-subtle px-2 py-0.5 text-[11px] uppercase">{p.category}</span>{p.subject}</p>
                  <p className="mt-1 text-[13px] text-ink-2">{p.description}</p>
                  <p className="mt-1 text-[12px] text-muted">{p.reporter_identifier ?? 'Guest'}{p.reporter_email ? ` · ${p.reporter_email}` : ''} · {formatDateTime(p.created_at)} · <strong className="capitalize">{p.status.replace('_', ' ')}</strong></p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <select className="input !w-auto !py-1.5 !text-[12.5px]" value={p.status} onChange={(e) => updateRep(p.id, e.target.value as ProblemRep['status'])} aria-label={`Status for ${p.subject}`}>
                    <option value="open">Open</option>
                    <option value="in_progress">In progress</option>
                    <option value="resolved">Resolved</option>
                  </select>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

interface AuditRow { id: number; action: string; entity: string; entity_id: string | null; details: Record<string, unknown>; created_at: string }
function AuditTab() {
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<AuditRow | null>(null);
  const { data, isPending, error } = useQuery({ queryKey: ['audit'], queryFn: async () => { const { data, error } = await supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(200); if (error) throw error; return data as AuditRow[]; } });
  if (error) return <ErrorState error={error} />;
  if (isPending) return <Spinner />;
  const rows = data.filter((a) => `${a.action} ${a.entity} ${a.entity_id ?? ''} ${JSON.stringify(a.details)}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <input className="input mb-3" placeholder="Filter audit log by action, entity, or ID…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter audit logs" />
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead className="bg-subtle text-left text-[12.5px] text-ink-2"><tr><th className="px-4 py-2.5">When</th><th className="px-4 py-2.5">Action</th><th className="px-4 py-2.5">Entity</th><th className="px-4 py-2.5">Details</th></tr></thead>
          <tbody className="divide-y divide-line">{rows.map((a) => (
            <tr key={a.id} className="cursor-pointer hover:bg-subtle/50" onClick={() => setSelected(a)}>
              <td className="whitespace-nowrap px-4 py-2 text-muted">{formatDateTime(a.created_at)}</td>
              <td className="px-4 py-2 font-mono text-[12px]">{a.action}</td>
              <td className="px-4 py-2">{a.entity}</td>
              <td className="max-w-[360px] truncate px-4 py-2 font-mono text-[11.5px] text-muted">{JSON.stringify(a.details)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <Modal open={!!selected} onOpenChange={(o) => !o && setSelected(null)} title={selected?.action ?? 'Audit entry'} description={selected ? `${selected.entity} · ${formatDateTime(selected.created_at)}` : undefined}>
        {selected && (
          <pre className="max-h-80 overflow-auto rounded-xl bg-canvas p-4 font-mono text-[12px] text-ink">
            {JSON.stringify({ entity: selected.entity, entity_id: selected.entity_id, details: selected.details }, null, 2)}
          </pre>
        )}
      </Modal>
    </div>
  );
}

export default function Admin() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const tab = pathname.split('/')[2] || 'users';
  const stats = useQuery({ queryKey: ['admin-stats'], queryFn: async () => {
    const [u, f, p] = await Promise.all([
      supabase.from('profiles').select('id', { count: 'exact', head: true }),
      supabase.from('faculty_profiles').select('id', { count: 'exact', head: true }),
      supabase.from('placement_programs').select('id', { count: 'exact', head: true }),
    ]);
    return { users: u.count ?? 0, faculty: f.count ?? 0, programs: p.count ?? 0 };
  } });
  return (
    <div>
      <PageHeader eyebrow="Administration" title="Admin Console" description="Users, roles, student & employee verification registries, faculty data, recovery requests, and audit trail." />
      <div className="mb-5 grid grid-cols-3 gap-3">
        <StatCard label="Accounts" value={stats.data?.users ?? '…'} />
        <StatCard label="Faculty profiles" value={stats.data?.faculty ?? '…'} accent="#1C1F1A" />
        <StatCard label="Placement programs" value={stats.data?.programs ?? '…'} accent="#7A2E2E" />
      </div>
      <Tabs.Root value={tab} onValueChange={(t) => navigate(`/admin/${t}`, { replace: true })}>
        <Tabs.List className="mb-5 flex gap-1 overflow-x-auto border-b border-line" aria-label="Admin sections">
          {[
            ['users', 'Users & roles'],
            ['students', 'Student registry'],
            ['registry', 'Employee registry'],
            ['faculty', 'Faculty data'],
            ['requests', 'Recovery & reports'],
            ['audit', 'Audit log'],
          ].map(([v, l]) => (
            <Tabs.Trigger key={v} value={v} className="-mb-px shrink-0 border-b-2 border-transparent px-4 py-2.5 text-[14px] font-medium text-muted data-[state=active]:border-brand data-[state=active]:text-brand hover:text-ink">{l}</Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="users"><UsersTab /></Tabs.Content>
        <Tabs.Content value="students"><StudentRegistryTab /></Tabs.Content>
        <Tabs.Content value="registry"><RegistryTab /></Tabs.Content>
        <Tabs.Content value="faculty"><FacultyTab /></Tabs.Content>
        <Tabs.Content value="requests"><RequestsTab /></Tabs.Content>
        <Tabs.Content value="audit"><AuditTab /></Tabs.Content>
      </Tabs.Root>
      <Card className="mt-6 p-4 text-[12.5px] text-muted">Every registration verification, role, link, assignment, registry import, and password change is written to the audit log. Privileged credentials never reach the browser.</Card>
    </div>
  );
}
