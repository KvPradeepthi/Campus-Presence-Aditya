import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { Tabs } from 'radix-ui';
import { toast } from 'sonner';
import { Archive, CalendarPlus, Download, FileSpreadsheet, Pencil, Plus, Search, Trash2, Upload, UserMinus, Users } from 'lucide-react';
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, Modal, PageHeader, Spinner, StatCard } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';
import { cn, pct } from '@/lib/utils';
import { formatDate } from '@/lib/time';
import { detectColumns, download, downloadXLSX, FIELD_LABELS, parseSpreadsheet, TEMPLATE_HEADERS, TEMPLATE_ROWS, toCSV, validateRows, type ParsedSheet, type RosterField, type ValidationResult } from '@/lib/roster';
import type { SessionSummary } from '@/components/charts/AttendanceCharts';

const DistributionDonut = lazy(() => import('@/components/charts/AttendanceCharts').then((m) => ({ default: m.DistributionDonut })));
const DepartmentBars = lazy(() => import('@/components/charts/AttendanceCharts').then((m) => ({ default: m.DepartmentBars })));
const TrendLine = lazy(() => import('@/components/charts/AttendanceCharts').then((m) => ({ default: m.TrendLine })));
const MorningEvening = lazy(() => import('@/components/charts/AttendanceCharts').then((m) => ({ default: m.MorningEvening })));

export interface ProgramOverview {
  id: string; title: string; organization: string; description: string | null; start_date: string; end_date: string; target_departments: string[];
  academic_year: string | null; location: string | null; responsible_faculty: string | null; coordinator: string | null; archived_at: string | null; is_demo: boolean;
  status: 'upcoming' | 'active' | 'completed' | 'archived'; student_count: number; session_count: number; latest_attendance_pct: number | null; updated_at: string;
}
const STATUS_STYLE: Record<ProgramOverview['status'], string> = { upcoming: 'bg-sky text-brand', active: 'bg-green-50 text-green-700', completed: 'bg-subtle text-ink-2', archived: 'bg-amber-50 text-amber-700' };

export function usePrograms() {
  return useQuery({ queryKey: ['programs'], queryFn: async () => { const { data, error } = await supabase.from('program_overview').select('*').order('start_date', { ascending: false }); if (error) throw error; return data as ProgramOverview[]; } });
}

export function ProgramsList() {
  const { data, isPending, error, refetch } = usePrograms();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState<'recent' | 'title' | 'start'>('recent');
  const list = useMemo(() => (data ?? []).filter((p) => (status === 'all' ? p.status !== 'archived' : p.status === status) && `${p.title} ${p.organization}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (sort === 'title' ? a.title.localeCompare(b.title) : sort === 'start' ? a.start_date.localeCompare(b.start_date) : b.updated_at.localeCompare(a.updated_at))), [data, q, status, sort]);
  return (
    <div>
      <PageHeader eyebrow="Placement module" title="Placement Programs" description="Company training, campus recruitment and special placement sessions." actions={<Link to="/programs/new"><Button><Plus className="h-4 w-4" /> Add Placement Program</Button></Link>} />
      <Card className="mb-4 flex flex-col gap-2 p-3 sm:flex-row">
        <div className="relative flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input className="input !pl-9" placeholder="Search programs…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search programs" /></div>
        <select className="input sm:w-44" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status filter"><option value="all">All (not archived)</option><option value="upcoming">Upcoming</option><option value="active">Active</option><option value="completed">Completed</option><option value="archived">Archived</option></select>
        <select className="input sm:w-44" value={sort} onChange={(e) => setSort(e.target.value as never)} aria-label="Sort"><option value="recent">Recently updated</option><option value="title">Title</option><option value="start">Start date</option></select>
      </Card>
      {error ? <ErrorState error={error} onRetry={() => refetch()} /> : isPending ? <Spinner /> : list.length === 0 ? (
        <EmptyState title="No placement programs yet" description="Create a program, upload the eligible students from Excel and start taking attendance." action={<Link to="/programs/new"><Button>Create program</Button></Link>} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map((p) => (
            <Link key={p.id} to={`/programs/${p.id}`} className="card group block p-5 transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0"><p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-gold">{p.organization}</p><h3 className="mt-0.5 text-[19px] font-semibold group-hover:text-brand">{p.title}</h3></div>
                <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold capitalize', STATUS_STYLE[p.status])}>{p.status}</span>
              </div>
              {p.description && <p className="mt-2 line-clamp-2 text-[13px] text-ink-2">{p.description}</p>}
              <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3 text-center">
                <div><p className="text-[18px] font-bold">{p.student_count}</p><p className="text-[11px] text-muted">Students</p></div>
                <div><p className="text-[18px] font-bold">{p.session_count}</p><p className="text-[11px] text-muted">Sessions</p></div>
                <div><p className="text-[18px] font-bold">{p.latest_attendance_pct ?? '—'}{p.latest_attendance_pct != null && '%'}</p><p className="text-[11px] text-muted">Latest attendance</p></div>
              </div>
              <p className="mt-3 text-[12px] text-muted">{formatDate(p.start_date)} – {formatDate(p.end_date)}{p.responsible_faculty ? ` · ${p.responsible_faculty}` : ''}</p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

const programSchema = z.object({
  title: z.string().trim().min(3, 'At least 3 characters').max(140),
  organization: z.string().trim().min(1, 'Required').max(120),
  description: z.string().max(2000).optional(),
  start_date: z.string().min(1, 'Required'),
  end_date: z.string().min(1, 'Required'),
  target_departments: z.string().optional(),
  academic_year: z.string().max(20).optional(),
  location: z.string().max(120).optional(),
  responsible_faculty: z.string().max(120).optional(),
  coordinator: z.string().max(120).optional(),
}).refine((v) => v.end_date >= v.start_date, { path: ['end_date'], message: 'End date must be on or after start date' });
type ProgramValues = z.infer<typeof programSchema>;

export function ProgramForm() {
  const { programId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: programs } = usePrograms();
  const existing = programs?.find((p) => p.id === programId);
  const { register, handleSubmit, formState } = useForm<ProgramValues>({
    resolver: zodResolver(programSchema),
    values: existing ? { ...existing, description: existing.description ?? '', target_departments: existing.target_departments.join(', '), academic_year: existing.academic_year ?? '', location: existing.location ?? '', responsible_faculty: existing.responsible_faculty ?? '', coordinator: existing.coordinator ?? '' } : undefined,
  });
  const onSubmit = handleSubmit(async (v) => {
    const { data: u } = await supabase.auth.getUser();
    const row = { ...v, description: v.description || null, target_departments: (v.target_departments ?? '').split(',').map((s) => s.trim()).filter(Boolean), academic_year: v.academic_year || null, location: v.location || null, responsible_faculty: v.responsible_faculty || null, coordinator: v.coordinator || null };
    const res = programId ? await supabase.from('placement_programs').update(row).eq('id', programId).select('id').single() : await supabase.from('placement_programs').insert({ ...row, created_by: u.user!.id }).select('id').single();
    if (res.error) return toast.error('Could not save program', { description: errorMessage(res.error) });
    toast.success(programId ? 'Program updated' : 'Program created');
    qc.invalidateQueries({ queryKey: ['programs'] });
    navigate(`/programs/${res.data.id}${programId ? '' : '/roster'}`);
  });
  const e = formState.errors;
  return (
    <div className="max-w-3xl">
      <PageHeader title={programId ? 'Edit placement program' : 'Create placement program'} description="Any company or training activity — each program keeps its own independent roster." />
      <Card className="p-6">
        <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
          <div className="sm:col-span-2"><Field label="Program title *" htmlFor="t" error={e.title?.message}><input id="t" className="input" placeholder="e.g. IBM Placement Preparation" {...register('title')} /></Field></div>
          <Field label="Company / organization *" htmlFor="o" error={e.organization?.message}><input id="o" className="input" placeholder="IBM" {...register('organization')} /></Field>
          <Field label="Academic year" htmlFor="ay"><input id="ay" className="input" placeholder="4" {...register('academic_year')} /></Field>
          <Field label="Start date *" htmlFor="sd" error={e.start_date?.message}><input id="sd" type="date" className="input" {...register('start_date')} /></Field>
          <Field label="End date *" htmlFor="ed" error={e.end_date?.message}><input id="ed" type="date" className="input" {...register('end_date')} /></Field>
          <div className="sm:col-span-2"><Field label="Target departments" htmlFor="td" hint="Comma-separated, e.g. IT, CSE, AIML"><input id="td" className="input" {...register('target_departments')} /></Field></div>
          <Field label="Responsible faculty" htmlFor="rf"><input id="rf" className="input" {...register('responsible_faculty')} /></Field>
          <Field label="Training coordinator" htmlFor="tc"><input id="tc" className="input" {...register('coordinator')} /></Field>
          <div className="sm:col-span-2"><Field label="Location" htmlFor="l"><input id="l" className="input" placeholder="Seminar Hall, Block B" {...register('location')} /></Field></div>
          <div className="sm:col-span-2"><Field label="Description" htmlFor="d"><textarea id="d" rows={3} className="input" {...register('description')} /></Field></div>
          <div className="flex gap-2 sm:col-span-2"><Button type="submit" loading={formState.isSubmitting}>{programId ? 'Save changes' : 'Create program'}</Button><Button type="button" variant="secondary" onClick={() => navigate(-1)}>Cancel</Button></div>
        </form>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Roster import wizard
// ---------------------------------------------------------------------------
function ImportWizard({ programId, onDone }: { programId: string; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<ParsedSheet[]>([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [map, setMap] = useState<Partial<Record<RosterField, number>>>({});
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [existing, setExisting] = useState<Set<string>>(new Set());
  const inputRef = useRef<HTMLInputElement>(null);
  const sheet = sheets[sheetIdx];
  const result: ValidationResult | null = useMemo(() => (sheet && map.roll_no !== undefined && map.full_name !== undefined ? validateRows(sheet.rows, map) : null), [sheet, map]);
  const newCount = result ? result.valid.filter((r) => !existing.has(r.roll_no.replace(/\s+/g, '').toUpperCase())).length : 0;

  const load = async (f: File) => {
    setBusy(true);
    try {
      const parsed = await parseSpreadsheet(f);
      setFile(f); setSheets(parsed); setSheetIdx(0); setMap(detectColumns(parsed[0].headers));
      const { data } = await supabase.from('program_roster_entries').select('roll_no_norm').eq('program_id', programId);
      setExisting(new Set((data ?? []).map((r) => r.roll_no_norm)));
    } catch (e) { toast.error('Could not read the file', { description: errorMessage(e) }); }
    finally { setBusy(false); }
  };
  const commit = async () => {
    if (!result?.valid.length) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('import_program_roster', { p_program_id: programId, p_rows: result.valid, p_file_name: file?.name ?? null, p_sheet_name: sheet?.name ?? null });
    setBusy(false);
    if (error) return toast.error('Import failed — nothing was saved', { description: errorMessage(error) });
    const r = data as { added: number; updated: number };
    toast.success(`Roster imported: ${r.added} added, ${r.updated} updated`);
    onDone();
  };

  if (!sheets.length) {
    return (
      <div>
        <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) load(f); }}
          className={cn('flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-10 text-center transition', drag ? 'border-brand bg-sky' : 'border-line bg-canvas')}>
          <FileSpreadsheet className="h-10 w-10 text-brand" />
          <p className="mt-3 text-[15px] font-semibold">Drag & drop an Excel (.xlsx) or CSV file</p>
          <p className="mt-1 text-[13px] text-muted">Tip: format Roll No. and phone columns as <strong>Text</strong> in Excel to keep leading zeros.</p>
          <input ref={inputRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
          <Button className="mt-4" onClick={() => inputRef.current?.click()} loading={busy}><Upload className="h-4 w-4" /> Browse files</Button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-[13px]">
          <span className="text-muted">Templates (fictional data):</span>
          <button className="font-semibold text-brand hover:underline" onClick={() => downloadXLSX('campus-presence-roster-template.xlsx', 'Placement roster template — format ID/phone columns as Text', TEMPLATE_HEADERS, TEMPLATE_ROWS)}>Excel template</button>
          <button className="font-semibold text-brand hover:underline" onClick={() => download('campus-presence-roster-template.csv', toCSV(TEMPLATE_HEADERS, TEMPLATE_ROWS), 'text/csv')}>CSV template</button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-subtle px-4 py-3 text-[13px]">
        <span><strong>{file?.name}</strong> · {((file?.size ?? 0) / 1024).toFixed(1)} KB</span>
        <button className="font-semibold text-brand" onClick={() => { setSheets([]); setFile(null); }}>Choose another file</button>
      </div>
      {sheets.length > 1 && (
        <Field label="Worksheet" htmlFor="ws"><select id="ws" className="input" value={sheetIdx} onChange={(e) => { const i = Number(e.target.value); setSheetIdx(i); setMap(detectColumns(sheets[i].headers)); }}>{sheets.map((s, i) => <option key={s.name} value={i}>{s.name} ({s.rows.length} rows)</option>)}</select></Field>
      )}
      <div>
        <p className="label">Column mapping {(map.roll_no === undefined || map.full_name === undefined) && <span className="text-st-unavailable">— map Roll number and Student name to continue</span>}</p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(FIELD_LABELS) as RosterField[]).map((f) => (
            <label key={f} className="flex items-center gap-2 text-[13px]">
              <span className="w-32 shrink-0 text-ink-2">{FIELD_LABELS[f]}</span>
              <select className="input !py-1.5 !text-[13px]" value={map[f] ?? ''} onChange={(e) => setMap((m) => ({ ...m, [f]: e.target.value === '' ? undefined : Number(e.target.value) }))}>
                <option value="">— not mapped —</option>
                {sheet.headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
              </select>
            </label>
          ))}
        </div>
      </div>
      {result && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[['Detected rows', result.total - result.blank], ['Valid', result.valid.length], ['Invalid', result.invalid.length], ['Duplicates', result.duplicates.length], ['New / update', `${newCount} / ${result.valid.length - newCount}`]].map(([l, v]) => (
              <div key={l as string} className="rounded-xl border border-line bg-white p-3"><p className="text-[11.5px] text-muted">{l}</p><p className="text-[18px] font-bold">{v}</p></div>
            ))}
          </div>
          {(result.invalid.length > 0 || result.duplicates.length > 0) && (
            <div className="max-h-44 overflow-y-auto rounded-xl border border-amber-200 bg-amber-50 p-3 text-[12.5px] text-amber-900" role="alert">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">These rows will be skipped ({result.invalid.length + result.duplicates.length}):</p>
                <button type="button" className="font-semibold text-brand underline"
                  onClick={() => download('skipped-roster-rows.csv', toCSV(['Row', 'Type', 'Issue'], [
                    ...result.invalid.map((i) => [i.row, 'Invalid', i.message]),
                    ...result.duplicates.map((d) => [d.row, 'Duplicate', d.message]),
                  ]), 'text/csv')}>
                  Download error report (.csv)
                </button>
              </div>
              <ul className="mt-1 list-disc pl-5">{[...result.invalid, ...result.duplicates].slice(0, 50).map((i) => <li key={i.row + i.message}>Row {i.row}: {i.message}</li>)}</ul>
            </div>
          )}
          {result.valid.length > 5000 && (
            <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-[12.5px] font-medium text-st-unavailable" role="alert">
              This sheet has {result.valid.length} valid rows, which exceeds the 5,000-row single import limit. Split the file into smaller batches.
            </p>
          )}
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[640px] text-[12.5px]">
              <thead className="bg-subtle text-left text-ink-2"><tr>{['Roll No', 'Name', 'Dept', 'Sec', 'Phone', 'Proctor'].map((h) => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-line">{result.valid.slice(0, 8).map((r) => <tr key={r.roll_no}><td className="px-3 py-1.5 font-mono">{r.roll_no}</td><td className="px-3 py-1.5">{r.full_name}</td><td className="px-3 py-1.5">{r.department ?? '—'}</td><td className="px-3 py-1.5">{r.section ?? '—'}</td><td className="px-3 py-1.5">{r.phone ?? '—'}</td><td className="px-3 py-1.5">{r.proctor_name ?? '—'}</td></tr>)}</tbody>
            </table>
            {result.valid.length > 8 && <p className="bg-subtle px-3 py-1.5 text-[12px] text-muted">…and {result.valid.length - 8} more</p>}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setSheets([])}>Cancel</Button>
            <Button onClick={commit} loading={busy} disabled={!result.valid.length || result.valid.length > 5000}>Import {result.valid.length} students</Button>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Program detail
// ---------------------------------------------------------------------------
interface RosterEntry { id: string; roll_no: string; full_name: string; department: string | null; section: string | null; phone: string | null; proctor_name: string | null; is_active: boolean }

function SessionForm({ programId, onDone }: { programId: string; onDone: (id: string) => void }) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const { register, handleSubmit, formState, setValue, watch } = useForm({ defaultValues: { label: 'Morning Session', session_date: today, start_time: '', end_time: '', venue: '', responsible_faculty: '' } });
  const label = watch('label');
  const submit = handleSubmit(async (v) => {
    const { data, error } = await supabase.rpc('create_placement_session', { p_program_id: programId, p_session_date: v.session_date, p_label: v.label, p_start_time: v.start_time || null, p_end_time: v.end_time || null, p_venue: v.venue || null, p_responsible_faculty: v.responsible_faculty || null });
    if (error) return toast.error('Could not create session', { description: errorMessage(error) });
    const r = data as { session_id: string; expected: number };
    toast.success(`Session created with ${r.expected} expected students`);
    onDone(r.session_id);
  });
  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="flex flex-wrap gap-2">{['Morning Session', 'Afternoon Session', 'Evening Session', 'Technical Training', 'Aptitude Training', 'Coding Practice', 'Mock Interview'].map((l) => <button type="button" key={l} className={cn('chip', label === l && 'chip-active')} onClick={() => setValue('label', l)}>{l}</button>)}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Session name *" htmlFor="sl"><input id="sl" className="input" {...register('label', { required: true, minLength: 2 })} /></Field>
        <Field label="Date *" htmlFor="sdt"><input id="sdt" type="date" className="input" {...register('session_date', { required: true })} /></Field>
        <Field label="Start time" htmlFor="st"><input id="st" type="time" className="input" {...register('start_time')} /></Field>
        <Field label="End time" htmlFor="et"><input id="et" type="time" className="input" {...register('end_time')} /></Field>
        <Field label="Venue" htmlFor="vn"><input id="vn" className="input" {...register('venue')} /></Field>
        <Field label="Responsible faculty" htmlFor="rsf"><input id="rsf" className="input" {...register('responsible_faculty')} /></Field>
      </div>
      <p className="text-[12.5px] text-muted">The session snapshots the current active roster. Later imports won't change this session's expected students. Everyone starts as Unmarked.</p>
      <Button type="submit" loading={formState.isSubmitting}><CalendarPlus className="h-4 w-4" /> Create session</Button>
    </form>
  );
}

export function ProgramDetail() {
  const { programId, tab = 'overview' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: programs, isPending } = usePrograms();
  const p = programs?.find((x) => x.id === programId);
  const [importOpen, setImportOpen] = useState(false);
  const [sessionOpen, setSessionOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [rq, setRq] = useState('');
  const [removing, setRemoving] = useState<RosterEntry | null>(null);

  const roster = useQuery({ queryKey: ['roster', programId], enabled: !!programId, queryFn: async () => { const { data, error } = await supabase.from('program_roster_entries').select('id,roll_no,full_name,department,section,phone,proctor_name,is_active').eq('program_id', programId!).order('roll_no'); if (error) throw error; return data as RosterEntry[]; } });
  const sessions = useQuery({ queryKey: ['sessions', programId], enabled: !!programId, queryFn: async () => { const { data, error } = await supabase.from('session_attendance_summary').select('*').eq('program_id', programId!).order('session_date', { ascending: false }).order('start_time', { ascending: false }); if (error) throw error; return data as (SessionSummary & { start_time: string | null; venue: string | null })[]; } });
  const imports = useQuery({ queryKey: ['imports', programId], enabled: !!programId, queryFn: async () => (await supabase.from('roster_import_history').select('*').eq('program_id', programId!).order('created_at', { ascending: false }).limit(5)).data ?? [] });
  const [deptSession, setDeptSession] = useState<string | null>(null);
  const deptRows = useQuery({ queryKey: ['dept-summary', deptSession ?? sessions.data?.[0]?.session_id], enabled: !!(deptSession ?? sessions.data?.[0]?.session_id), queryFn: async () => (await supabase.from('session_department_summary').select('*').eq('session_id', (deptSession ?? sessions.data?.[0]?.session_id)!)).data ?? [] });

  const archive = useMutation({
    mutationFn: async () => { const { error } = await supabase.from('placement_programs').update({ archived_at: p?.archived_at ? null : new Date().toISOString() }).eq('id', programId!); if (error) throw error; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['programs'] }); setArchiveOpen(false); toast.success(p?.archived_at ? 'Program restored' : 'Program archived'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const deleteProgram = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('delete_placement_program', { p_program_id: programId!, p_force: true });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['programs'] });
      setDeleteOpen(false);
      toast.success('Program deleted');
      navigate('/programs', { replace: true });
    },
    onError: (e) => toast.error('Could not delete program', { description: errorMessage(e) }),
  });
  const deactivate = useMutation({
    mutationFn: async (r: RosterEntry) => { const { error } = await supabase.from('program_roster_entries').update({ is_active: !r.is_active }).eq('id', r.id); if (error) throw error; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['roster', programId] }); qc.invalidateQueries({ queryKey: ['programs'] }); setRemoving(null); toast.success('Roster updated'); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (isPending) return <Spinner />;
  if (!p) return <EmptyState title="Program not found" description="It may not exist, or you're not on its staff." action={<Link to="/programs"><Button>All programs</Button></Link>} />;
  const all = sessions.data ?? [];
  const totals = all.reduce((a, s) => ({ expected: a.expected + s.expected, present: a.present + s.present, absent: a.absent + s.absent, unmarked: a.unmarked + s.unmarked }), { expected: 0, present: 0, absent: 0, unmarked: 0 });
  const filteredRoster = (roster.data ?? []).filter((r) => `${r.roll_no} ${r.full_name} ${r.department ?? ''}`.toLowerCase().includes(rq.toLowerCase()));
  const refreshAll = () => { ['roster', 'programs', 'imports', 'sessions'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); };

  return (
    <div>
      <PageHeader eyebrow={p.organization} title={p.title} description={`${formatDate(p.start_date)} – ${formatDate(p.end_date)}${p.location ? ` · ${p.location}` : ''}${p.responsible_faculty ? ` · ${p.responsible_faculty}` : ''}`}
        actions={<>
          <Link to={`/programs/${p.id}/edit`}><Button variant="secondary" size="sm"><Pencil className="h-4 w-4" /> Edit</Button></Link>
          <Button variant="secondary" size="sm" onClick={() => setArchiveOpen(true)}><Archive className="h-4 w-4" /> {p.archived_at ? 'Restore' : 'Archive'}</Button>
          <Button variant="ghost" size="sm" className="!text-st-unavailable" onClick={() => setDeleteOpen(true)}><Trash2 className="h-4 w-4" /> Delete</Button>
          <Button size="sm" onClick={() => setSessionOpen(true)} disabled={!!p.archived_at || !p.student_count}><CalendarPlus className="h-4 w-4" /> New session</Button>
        </>} />
      <Tabs.Root value={tab} onValueChange={(t) => navigate(`/programs/${p.id}${t === 'overview' ? '' : `/${t}`}`, { replace: true })}>
        <Tabs.List className="mb-5 flex gap-1 overflow-x-auto border-b border-line" aria-label="Program sections">
          {[['overview', 'Overview'], ['roster', `Roster (${p.student_count})`], ['sessions', `Sessions (${p.session_count})`], ['analytics', 'Analytics']].map(([v, l]) => (
            <Tabs.Trigger key={v} value={v} className="-mb-px shrink-0 border-b-2 border-transparent px-4 py-2.5 text-[14px] font-medium text-muted transition data-[state=active]:border-brand data-[state=active]:text-brand hover:text-ink">{l}</Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value="overview">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Eligible students" value={p.student_count} icon={<Users className="h-5 w-5" />} />
            <StatCard label="Sessions" value={p.session_count} accent="#1C1F1A" />
            <StatCard label="Overall attendance" value={`${pct(totals.present, totals.expected)}%`} hint="present ÷ expected, all sessions" accent="#2F6B3F" />
            <StatCard label="Marking completion" value={`${pct(totals.present + totals.absent, totals.expected)}%`} hint={`${totals.unmarked} unmarked`} accent="#7A2E2E" />
          </div>
          {p.description && <Card className="mt-4 p-5 text-[14px] text-ink-2">{p.description}</Card>}
          {!p.student_count && <div className="mt-4"><EmptyState icon={<FileSpreadsheet className="h-6 w-6" />} title="No students uploaded yet" description="Upload the eligible students from an Excel or CSV sheet to start creating sessions." action={<Button onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" /> Import roster</Button>} /></div>}
        </Tabs.Content>

        <Tabs.Content value="roster">
          <div className="mb-3 flex flex-col gap-2 sm:flex-row">
            <input className="input" placeholder="Search by name, roll number or department…" value={rq} onChange={(e) => setRq(e.target.value)} aria-label="Search roster" />
            <Button onClick={() => setImportOpen(true)} disabled={!!p.archived_at}><Upload className="h-4 w-4" /> Import Excel / CSV</Button>
          </div>
          {imports.data && imports.data.length > 0 && <p className="mb-3 text-[12.5px] text-muted">Last import: {imports.data[0].file_name ?? 'file'} — {imports.data[0].added} added, {imports.data[0].updated} updated ({formatDate(imports.data[0].created_at)})</p>}
          {roster.isPending ? <Spinner /> : !roster.data?.length ? <EmptyState title="No students yet" description="Import a roster to get started." /> : (
            <div className="card overflow-x-auto">
              <table className="w-full min-w-[720px] text-[13.5px]">
                <thead className="bg-subtle text-left text-[12.5px] text-ink-2"><tr><th className="px-4 py-2.5">#</th><th className="px-4 py-2.5">Roll No</th><th className="px-4 py-2.5">Name</th><th className="px-4 py-2.5">Department</th><th className="px-4 py-2.5">Section</th><th className="px-4 py-2.5">Proctor</th><th className="px-4 py-2.5">Status</th><th /></tr></thead>
                <tbody className="divide-y divide-line">
                  {filteredRoster.map((r, i) => (
                    <tr key={r.id} className={r.is_active ? '' : 'opacity-50'}>
                      <td className="px-4 py-2 text-muted">{i + 1}</td><td className="px-4 py-2 font-mono text-[12.5px]">{r.roll_no}</td><td className="px-4 py-2 font-medium">{r.full_name}</td><td className="px-4 py-2">{r.department ?? '—'}</td><td className="px-4 py-2">{r.section ?? '—'}</td><td className="px-4 py-2">{r.proctor_name ?? '—'}</td>
                      <td className="px-4 py-2">{r.is_active ? 'Active' : 'Removed'}</td>
                      <td className="px-4 py-2 text-right"><button className="rounded p-1 text-muted hover:text-st-unavailable" onClick={() => setRemoving(r)} aria-label={r.is_active ? `Remove ${r.full_name} from future sessions` : `Restore ${r.full_name}`}><UserMinus className="h-4 w-4" /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Tabs.Content>

        <Tabs.Content value="sessions">
          {sessions.isPending ? <Spinner /> : !all.length ? <EmptyState title="No sessions yet" description={p.student_count ? 'Create Morning and Evening sessions — each keeps independent attendance.' : 'Import students first.'} action={p.student_count ? <Button onClick={() => setSessionOpen(true)}>Create session</Button> : undefined} /> : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {all.map((s) => (
                <Link key={s.session_id} to={`/programs/${p.id}/sessions/${s.session_id}`} className="card block p-4 transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]">
                  <div className="flex items-center justify-between"><h3 className="font-semibold">{s.label}</h3><span className="text-[12px] text-muted">{formatDate(s.session_date)}</span></div>
                  <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-subtle" aria-hidden>
                    <span style={{ width: `${pct(s.present, s.expected)}%` }} className="bg-st-available" /><span style={{ width: `${pct(s.absent, s.expected)}%` }} className="bg-st-unavailable" />
                  </div>
                  <p className="mt-2 text-[12.5px] text-ink-2"><strong className="text-st-available">{s.present}</strong> present · <strong className="text-st-unavailable">{s.absent}</strong> absent · <strong className="text-muted">{s.unmarked}</strong> unmarked · {s.expected} expected</p>
                  <p className="mt-1 text-[12px] text-muted">Attendance {pct(s.present, s.expected)}% · Completion {pct(s.present + s.absent, s.expected)}%</p>
                </Link>
              ))}
            </div>
          )}
        </Tabs.Content>

        <Tabs.Content value="analytics">
          {!all.length ? <EmptyState title="No attendance data yet" /> : (
            <Suspense fallback={<Spinner />}>
              <div className="grid gap-4 lg:grid-cols-3">
                <Card className="p-5"><h3 className="text-[18px] font-semibold">Distribution (all sessions)</h3><DistributionDonut present={totals.present} absent={totals.absent} unmarked={totals.unmarked} /></Card>
                <Card className="p-5 lg:col-span-2"><h3 className="text-[18px] font-semibold">Attendance trend</h3><TrendLine sessions={all} /></Card>
                <Card className="p-5 lg:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-[18px] font-semibold">Department-wise attendance</h3>
                    <select className="input !w-auto !py-1.5 !text-[13px]" value={deptSession ?? all[0].session_id} onChange={(e) => setDeptSession(e.target.value)} aria-label="Session">{all.map((s) => <option key={s.session_id} value={s.session_id}>{s.label} · {s.session_date}</option>)}</select></div>
                  <DepartmentBars rows={deptRows.data ?? []} />
                </Card>
                <Card className="p-5"><h3 className="text-[18px] font-semibold">Morning vs Evening</h3><MorningEvening sessions={all} /></Card>
              </div>
              <table className="sr-only"><caption>Session attendance</caption><tbody>{all.map((s) => <tr key={s.session_id}><td>{s.label} {s.session_date}</td><td>{s.present} present</td><td>{s.absent} absent</td><td>{s.unmarked} unmarked</td></tr>)}</tbody></table>
            </Suspense>
          )}
        </Tabs.Content>
      </Tabs.Root>

      <Modal open={importOpen} onOpenChange={setImportOpen} title="Import student roster" description="Existing students are updated, new ones are added; students not in the file are kept." wide>
        <ImportWizard programId={p.id} onDone={() => { setImportOpen(false); refreshAll(); }} />
      </Modal>
      <Modal open={sessionOpen} onOpenChange={setSessionOpen} title="Create attendance session" wide>
        <SessionForm programId={p.id} onDone={(sid) => { setSessionOpen(false); refreshAll(); navigate(`/programs/${p.id}/sessions/${sid}`); }} />
      </Modal>
      <ConfirmDialog open={archiveOpen} onOpenChange={setArchiveOpen} title={p.archived_at ? 'Restore program?' : 'Archive program?'} description={p.archived_at ? 'The program becomes active again.' : 'Archived programs keep all rosters and attendance history but no new sessions can be created.'} confirmLabel={p.archived_at ? 'Restore' : 'Archive'} onConfirm={() => archive.mutate()} loading={archive.isPending} />
      <ConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} danger title="Permanently delete program?" description={`This permanently deletes “${p.title}”, its roster, sessions, and all recorded attendance history. Consider archiving instead if you need historical records.`} confirmLabel="Delete permanently" onConfirm={() => deleteProgram.mutate()} loading={deleteProgram.isPending} />
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} danger={removing?.is_active} title={removing?.is_active ? 'Remove student from future sessions?' : 'Restore student?'} description={removing?.is_active ? `${removing?.full_name} won't be included in new sessions. Past attendance history is preserved.` : `${removing?.full_name} will be included in new sessions again.`} confirmLabel={removing?.is_active ? 'Remove' : 'Restore'} onConfirm={() => removing && deactivate.mutate(removing)} loading={deactivate.isPending} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
export function Reports() {
  const { data: programs } = usePrograms();
  const [programId, setProgramId] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  async function fetchRows(onlyAbsent = false) {
    if (from && to && to < from) throw new Error('End date must be on or after start date.');
    let sq = supabase.from('placement_sessions').select('id,label,session_date,program_id').order('session_date');
    if (programId !== 'all') sq = sq.eq('program_id', programId);
    if (from) sq = sq.gte('session_date', from);
    if (to) sq = sq.lte('session_date', to);
    const { data: sessions, error } = await sq;
    if (error) throw error;
    if (!sessions.length) return [];
    let rq = supabase.from('session_roster').select('session_id,status,program_roster_entries(roll_no,full_name,department,section)').in('session_id', sessions.map((s) => s.id)).limit(20000);
    if (onlyAbsent) rq = rq.eq('status', 'absent');
    const { data: rows, error: e2 } = await rq;
    if (e2) throw e2;
    const sById = new Map(sessions.map((s) => [s.id, s]));
    const pName = new Map((programs ?? []).map((p) => [p.id, p.title]));
    return rows.map((r) => {
      const s = sById.get(r.session_id)!;
      const e = r.program_roster_entries as unknown as { roll_no: string; full_name: string; department: string | null; section: string | null };
      return [pName.get(s.program_id) ?? '', s.label, s.session_date, e.roll_no, e.full_name, e.department ?? '', e.section ?? '', r.status ? r.status[0].toUpperCase() + r.status.slice(1) : 'Unmarked'];
    });
  }
  const HEAD = ['Program', 'Session', 'Date', 'Roll No', 'Student Name', 'Department', 'Section', 'Attendance'];
  async function run(kind: string, fn: () => Promise<void>) {
    setBusy(kind);
    try { await fn(); } catch (e) { toast.error('Export failed', { description: errorMessage(e) }); } finally { setBusy(null); }
  }
  const stamp = new Date().toISOString().slice(0, 10);
  return (
    <div className="max-w-4xl">
      <PageHeader title="Attendance Reports" description="Exports exclude student and proctor contact details. Formula injection is neutralised automatically." />
      <Card className="grid gap-3 p-5 sm:grid-cols-3">
        <Field label="Program" htmlFor="rp"><select id="rp" className="input" value={programId} onChange={(e) => setProgramId(e.target.value)}><option value="all">All my programs</option>{programs?.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></Field>
        <Field label="From" htmlFor="rf2"><input id="rf2" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To" htmlFor="rt"><input id="rt" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </Card>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {[
          ['Attendance (CSV)', 'csv', async () => { const r = await fetchRows(); if (!r.length) return void toast.info('No records for these filters'); download(`attendance-${stamp}.csv`, toCSV(HEAD, r), 'text/csv'); }],
          ['Attendance (Excel)', 'xlsx', async () => { const r = await fetchRows(); if (!r.length) return void toast.info('No records for these filters'); await downloadXLSX(`attendance-${stamp}.xlsx`, 'Campus Presence — Attendance Report', HEAD, r); }],
          ['Absent students (Excel)', 'absent', async () => { const r = await fetchRows(true); if (!r.length) return void toast.info('No absent students for these filters'); await downloadXLSX(`absent-students-${stamp}.xlsx`, 'Campus Presence — Absent Students', HEAD, r); }],
          ['Department-wise summary (CSV)', 'dept', async () => {
            const r = await fetchRows();
            if (!r.length) return void toast.info('No records for these filters');
            const m = new Map<string, number[]>();
            r.forEach((x) => { const k = `${x[0]}|${x[1]}|${x[2]}|${x[5] || 'Not provided'}`; const v = m.get(k) ?? [0, 0, 0]; v[x[7] === 'Present' ? 0 : x[7] === 'Absent' ? 1 : 2]++; m.set(k, v); });
            const rows = [...m.entries()].map(([k, v]) => [...k.split('|'), v[0] + v[1] + v[2], v[0], v[1], v[2], pct(v[0], v[0] + v[1] + v[2])]);
            download(`department-summary-${stamp}.csv`, toCSV(['Program', 'Session', 'Date', 'Department', 'Expected', 'Present', 'Absent', 'Unmarked', 'Attendance %'], rows), 'text/csv');
          }],
        ].map(([label, key, fn]) => (
          <Card key={key as string} className="flex items-center justify-between p-4"><span className="text-[14px] font-medium">{label as string}</span><Button size="sm" variant="secondary" loading={busy === key} onClick={() => run(key as string, fn as () => Promise<void>)}><Download className="h-4 w-4" /> Download</Button></Card>
        ))}
      </div>
      <p className="mt-4 text-[13px] text-muted">For a print-friendly report, open any session and use <strong>Print</strong>.</p>
    </div>
  );
}
