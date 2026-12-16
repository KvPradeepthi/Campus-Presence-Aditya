import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft, Check, Copy, Download, History, Phone, Printer, RotateCcw, Search, X } from 'lucide-react';
import { AttendanceBadge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Modal, PageHeader, Spinner, StatCard } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';
import { cn, pct } from '@/lib/utils';
import { formatDate, formatDateTime } from '@/lib/time';
import { download, downloadXLSX, toCSV } from '@/lib/roster';

interface Row {
  id: string; status: 'present' | 'absent' | null; marked_at: string | null;
  e: { roll_no: string; full_name: string; department: string | null; section: string | null; academic_year: string | null; phone: string | null; email: string | null; proctor_name: string | null; proctor_phone: string | null; proctor_email: string | null };
}
type Filter = 'all' | 'present' | 'absent' | 'unmarked';

interface ChangeLogRow {
  id: number;
  session_roster_id: string;
  previous_status: 'present' | 'absent' | null;
  new_status: 'present' | 'absent' | null;
  changed_at: string;
}

export default function SessionAttendance() {
  const { programId, sessionId } = useParams();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [dept, setDept] = useState('all');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<{ ids: string[]; status: 'present' | 'absent' | null; reason?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<Row | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [contactsExport, setContactsExport] = useState(false);

  const session = useQuery({ queryKey: ['session', sessionId], queryFn: async () => {
    const { data, error } = await supabase.from('placement_sessions').select('*, placement_programs(title, organization)').eq('id', sessionId!).single();
    if (error) throw error; return data as { id: string; label: string; session_date: string; start_time: string | null; end_time: string | null; venue: string | null; responsible_faculty: string | null; placement_programs: { title: string; organization: string } };
  } });
  const rows = useQuery({ queryKey: ['session-roster', sessionId], queryFn: async () => {
    const { data, error } = await supabase.from('session_roster')
      .select('id,status,marked_at,e:program_roster_entries(roll_no,full_name,department,section,academic_year,phone,email,proctor_name,proctor_phone,proctor_email)')
      .eq('session_id', sessionId!).limit(10000);
    if (error) throw error;
    return (data as unknown as Row[]).sort((a, b) => a.e.roll_no.localeCompare(b.e.roll_no));
  } });
  const changes = useQuery({
    queryKey: ['attendance-changes', sessionId],
    enabled: Boolean(sessionId && (historyOpen || detail)),
    queryFn: async () => {
      const ids = (rows.data ?? []).map((r) => r.id);
      if (!ids.length) return [];
      const { data, error } = await supabase
        .from('attendance_change_history')
        .select('id,session_roster_id,previous_status,new_status,changed_at')
        .in('session_roster_id', ids.slice(0, 1000))
        .order('changed_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return data as ChangeLogRow[];
    },
  });

  // Realtime: other coordinators marking the same session
  useEffect(() => {
    const ch = supabase.channel(`session-${sessionId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'session_roster', filter: `session_id=eq.${sessionId}` }, (p) => {
        const n = p.new as { id: string; status: Row['status']; marked_at: string | null };
        qc.setQueryData<Row[]>(['session-roster', sessionId], (old) => old?.map((r) => (r.id === n.id ? { ...r, status: n.status, marked_at: n.marked_at } : r)));
      }).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [sessionId, qc]);

  const all = useMemo(() => rows.data ?? [], [rows.data]);
  const rowById = useMemo(() => new Map(all.map((r) => [r.id, r])), [all]);
  const depts = useMemo(() => [...new Set(all.map((r) => r.e.department ?? 'Not provided'))].sort(), [all]);
  const list = useMemo(() => all.filter((r) =>
    (filter === 'all' || (filter === 'unmarked' ? r.status === null : r.status === filter)) &&
    (dept === 'all' || (r.e.department ?? 'Not provided') === dept) &&
    `${r.e.roll_no} ${r.e.full_name}`.toLowerCase().includes(q.toLowerCase())), [all, filter, dept, q]);
  const c = { expected: all.length, present: all.filter((r) => r.status === 'present').length, absent: all.filter((r) => r.status === 'absent').length };
  const unmarked = c.expected - c.present - c.absent;

  async function apply(ids: string[], status: 'present' | 'absent' | null) {
    setBusy(true);
    const prev = qc.getQueryData<Row[]>(['session-roster', sessionId]);
    qc.setQueryData<Row[]>(['session-roster', sessionId], (old) => old?.map((r) => (ids.includes(r.id) ? { ...r, status } : r)));
    const { data, error } = await supabase.rpc('mark_attendance', { p_session_id: sessionId, p_row_ids: ids, p_status: status });
    setBusy(false);
    setPending(null);
    if (error) { qc.setQueryData(['session-roster', sessionId], prev); return toast.error('Attendance not saved', { description: errorMessage(error) }); }
    setSel(new Set());
    const label = status ? status[0].toUpperCase() + status.slice(1) : 'Unmarked';
    toast.success(`${ids.length} student${ids.length === 1 ? '' : 's'} marked ${label}`, { description: `${(data as { changed: number }).changed} changed` });
    qc.invalidateQueries({ queryKey: ['sessions'] });
    qc.invalidateQueries({ queryKey: ['programs'] });
    qc.invalidateQueries({ queryKey: ['attendance-changes', sessionId] });
  }

  const request = (ids: string[], status: 'present' | 'absent' | null) => {
    if (ids.length > 1) {
      return setPending({ ids, status });
    }
    const existing = rowById.get(ids[0]);
    if (existing && existing.status !== null && existing.status !== status) {
      return setPending({
        ids,
        status,
        reason: `${existing.e.full_name} is currently marked ${existing.status}. Confirm changing to ${status ?? 'unmarked'}.`,
      });
    }
    return apply(ids, status);
  };

  async function exportFile(kind: 'csv' | 'xlsx', onlyAbsent: boolean) {
    const src = all.filter((r) => !onlyAbsent || r.status === 'absent');
    if (!src.length) return toast.info('Nothing to export');
    const head = ['Roll No', 'Student Name', 'Department', 'Section', 'Year', 'Attendance', ...(contactsExport ? ['Student Phone', 'Student Email', 'Proctor Name', 'Proctor Phone'] : [])];
    const data = src.map((r) => [r.e.roll_no, r.e.full_name, r.e.department ?? '', r.e.section ?? '', r.e.academic_year ?? '', r.status ? r.status[0].toUpperCase() + r.status.slice(1) : 'Unmarked',
      ...(contactsExport ? [r.e.phone ?? '', r.e.email ?? '', r.e.proctor_name ?? '', r.e.proctor_phone ?? ''] : [])]);
    const s = session.data!;
    const base = `${s.placement_programs.title}-${s.label}-${s.session_date}${onlyAbsent ? '-absent' : ''}`.replace(/[^A-Za-z0-9-]+/g, '-');
    if (kind === 'csv') download(`${base}.csv`, toCSV(head, data), 'text/csv');
    else await downloadXLSX(`${base}.xlsx`, `${s.placement_programs.title} — ${s.label} (${s.session_date})${onlyAbsent ? ' — Absent students' : ''}`, head, data);
  }

  if (session.error || rows.error) return <ErrorState error={session.error ?? rows.error} onRetry={() => { session.refetch(); rows.refetch(); }} />;
  if (session.isPending || rows.isPending) return <Spinner />;
  const s = session.data;
  const allSelected = list.length > 0 && list.every((r) => sel.has(r.id));
  const detailChanges = detail ? (changes.data ?? []).filter((ch) => ch.session_roster_id === detail.id) : [];

  return (
    <div>
      <Link to={`/programs/${programId}/sessions`} className="mb-3 inline-flex items-center gap-1 text-[13px] font-semibold text-brand hover:underline print:hidden"><ArrowLeft className="h-4 w-4" /> {s.placement_programs.title}</Link>
      <PageHeader eyebrow={s.placement_programs.organization} title={`${s.label} · ${formatDate(s.session_date)}`}
        description={[s.start_time && `${s.start_time.slice(0, 5)}${s.end_time ? `–${s.end_time.slice(0, 5)}` : ''}`, s.venue, s.responsible_faculty].filter(Boolean).join(' · ') || 'Attendance session'}
        actions={<div className="flex flex-wrap gap-2 print:hidden">
          <Button variant="secondary" size="sm" onClick={() => setHistoryOpen(true)}><History className="h-4 w-4" /> Audit trail</Button>
          <Button variant="secondary" size="sm" onClick={() => exportFile('xlsx', false)}><Download className="h-4 w-4" /> Excel</Button>
          <Button variant="secondary" size="sm" onClick={() => exportFile('csv', false)}><Download className="h-4 w-4" /> CSV</Button>
          <Button variant="secondary" size="sm" onClick={() => exportFile('xlsx', true)}><Download className="h-4 w-4" /> Absent list</Button>
          <Button variant="secondary" size="sm" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
        </div>} />
      <label className="mb-4 flex items-center gap-2 text-[12.5px] text-ink-2 print:hidden"><input type="checkbox" className="accent-[#1F4D3A]" checked={contactsExport} onChange={(e) => setContactsExport(e.target.checked)} /> Include student &amp; proctor contact details in exports (handle responsibly)</label>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Expected" value={c.expected} />
        <StatCard label="Present" value={c.present} accent="#2F6B3F" hint={`${pct(c.present, c.expected)}%`} />
        <StatCard label="Absent" value={c.absent} accent="#9B2C2C" hint={`${pct(c.absent, c.expected)}%`} />
        <StatCard label="Unmarked" value={unmarked} accent="#A39E90" />
        <StatCard label="Completion" value={`${pct(c.present + c.absent, c.expected)}%`} accent="#7A2E2E" />
      </div>

      <Card className="mt-4 flex flex-col gap-2 p-3 lg:flex-row lg:items-center print:hidden">
        <div className="relative flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input className="input !pl-9" placeholder="Search roll number or name…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search students" /></div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Attendance filter">
          {(['all', 'present', 'absent', 'unmarked'] as Filter[]).map((f) => <button key={f} className={cn('chip capitalize', filter === f && 'chip-active')} onClick={() => setFilter(f)} aria-pressed={filter === f}>{f}</button>)}
        </div>
        <select className="input lg:w-44" value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department filter"><option value="all">All departments</option>{depts.map((d) => <option key={d}>{d}</option>)}</select>
      </Card>

      {sel.size > 0 && (
        <div className="sticky top-16 z-20 mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-navy px-4 py-2.5 text-white shadow-lg print:hidden" role="toolbar" aria-label="Bulk actions">
          <span className="text-[13.5px] font-semibold">{sel.size} selected</span>
          <Button size="sm" className="!bg-st-available" onClick={() => request([...sel], 'present')} disabled={busy}><Check className="h-4 w-4" /> Present</Button>
          <Button size="sm" className="!bg-st-unavailable" onClick={() => request([...sel], 'absent')} disabled={busy}><X className="h-4 w-4" /> Absent</Button>
          <Button size="sm" variant="secondary" onClick={() => request([...sel], null)} disabled={busy}><RotateCcw className="h-4 w-4" /> Clear</Button>
          <button className="ml-auto text-[13px] underline" onClick={() => setSel(new Set())}>Deselect</button>
        </div>
      )}

      {!all.length ? <div className="mt-4"><EmptyState title="No students in this session" /></div> : (
        <div className="card mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] text-[13.5px]">
            <thead className="bg-subtle text-left text-[12.5px] text-ink-2">
              <tr>
                <th className="w-10 px-3 py-2.5 print:hidden"><input type="checkbox" className="accent-[#1F4D3A]" aria-label="Select all visible" checked={allSelected} onChange={() => setSel(allSelected ? new Set() : new Set(list.map((r) => r.id)))} /></th>
                <th className="px-3 py-2.5">Roll No</th><th className="px-3 py-2.5">Name</th><th className="px-3 py-2.5">Dept</th><th className="px-3 py-2.5">Sec</th><th className="px-3 py-2.5">Attendance</th><th className="px-3 py-2.5 text-right print:hidden">Mark</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.map((r) => (
                <tr key={r.id} className={cn(sel.has(r.id) && 'bg-sky/60')}>
                  <td className="px-3 py-2 print:hidden"><input type="checkbox" className="accent-[#1F4D3A]" aria-label={`Select ${r.e.full_name}`} checked={sel.has(r.id)} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })} /></td>
                  <td className="px-3 py-2 font-mono text-[12.5px]">{r.e.roll_no}</td>
                  <td className="px-3 py-2"><button className="font-medium hover:text-brand hover:underline" onClick={() => setDetail(r)}>{r.e.full_name}</button></td>
                  <td className="px-3 py-2">{r.e.department ?? '—'}</td><td className="px-3 py-2">{r.e.section ?? '—'}</td>
                  <td className="px-3 py-2"><AttendanceBadge status={r.status} /></td>
                  <td className="px-3 py-2 print:hidden">
                    <div className="flex justify-end gap-1">
                      <button onClick={() => request([r.id], 'present')} disabled={busy || r.status === 'present'} aria-label={`Mark ${r.e.full_name} present`} className={cn('rounded-lg border px-2.5 py-1 text-[12px] font-semibold transition', r.status === 'present' ? 'border-st-available bg-st-available text-white' : 'border-line hover:border-st-available hover:text-st-available')}>P</button>
                      <button onClick={() => request([r.id], 'absent')} disabled={busy || r.status === 'absent'} aria-label={`Mark ${r.e.full_name} absent`} className={cn('rounded-lg border px-2.5 py-1 text-[12px] font-semibold transition', r.status === 'absent' ? 'border-st-unavailable bg-st-unavailable text-white' : 'border-line hover:border-st-unavailable hover:text-st-unavailable')}>A</button>
                      {r.status && <button onClick={() => request([r.id], null)} disabled={busy} aria-label={`Clear mark for ${r.e.full_name}`} className="rounded-lg px-1.5 text-muted hover:text-ink"><RotateCcw className="h-3.5 w-3.5" /></button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.length && <p className="p-6 text-center text-[13px] text-muted">No students match these filters.</p>}
        </div>
      )}

      <ConfirmDialog open={!!pending} onOpenChange={(o) => !o && setPending(null)} loading={busy}
        title={pending?.ids.length === 1 ? 'Change existing attendance mark?' : `Mark ${pending?.ids.length} students ${pending?.status ?? 'unmarked'}?`}
        description={pending?.reason ?? 'This updates attendance for every selected student in this session only. Each change is recorded in the attendance history.'}
        confirmLabel="Confirm" onConfirm={() => pending && apply(pending.ids, pending.status)} />

      <Modal open={!!detail} onOpenChange={(o) => !o && setDetail(null)} title={detail?.e.full_name ?? ''} description={`${detail?.e.roll_no} · ${detail?.e.department ?? 'Department not provided'}${detail?.e.section ? ` · Section ${detail.e.section}` : ''}`}>
        {detail && (
          <div className="space-y-4 text-[14px]">
            <div className="flex items-center justify-between rounded-xl bg-subtle px-4 py-3"><span>{s.label} attendance</span><AttendanceBadge status={detail.status} /></div>
            {detail.marked_at && <p className="text-[12.5px] text-muted">Last marked {formatDateTime(detail.marked_at)}</p>}
            {[['Student mobile', detail.e.phone], ['Student email', detail.e.email], ['Proctor', detail.e.proctor_name], ['Proctor contact', detail.e.proctor_phone], ['Proctor email', detail.e.proctor_email]].map(([l, v]) => (
              <div key={l} className="flex items-center justify-between gap-3 border-b border-line pb-2">
                <span className="text-muted">{l}</span>
                {v ? <span className="flex items-center gap-2 font-medium">{v}
                  {/phone|mobile|contact/i.test(l!) && <a href={`tel:${v.replace(/[^+\d]/g, '')}`} className="rounded p-1 text-brand hover:bg-sky" aria-label={`Call ${l}`}><Phone className="h-4 w-4" /></a>}
                  <button className="rounded p-1 text-muted hover:bg-subtle" aria-label={`Copy ${l}`} onClick={() => { navigator.clipboard.writeText(v); toast.success('Copied'); }}><Copy className="h-4 w-4" /></button></span> : <span className="text-muted">Not provided</span>}
              </div>
            ))}
            {detailChanges.length > 0 && (
              <div>
                <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-muted">Change history</p>
                <ul className="max-h-36 space-y-1 overflow-y-auto rounded-lg bg-canvas p-2.5 text-[12px]">
                  {detailChanges.map((ch) => (
                    <li key={ch.id} className="flex justify-between gap-2">
                      <span>{ch.previous_status ?? 'unmarked'} → <strong>{ch.new_status ?? 'unmarked'}</strong></span>
                      <span className="text-muted">{formatDateTime(ch.changed_at)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex gap-2">
              <Button size="sm" className="!bg-st-available" onClick={() => { request([detail.id], 'present'); setDetail(null); }}>Mark present</Button>
              <Button size="sm" className="!bg-st-unavailable" onClick={() => { request([detail.id], 'absent'); setDetail(null); }}>Mark absent</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={historyOpen} onOpenChange={setHistoryOpen} title="Session attendance audit trail" description="Recent marking and correction events in this session." wide>
        {changes.isPending ? <Spinner /> : !changes.data?.length ? (
          <EmptyState title="No attendance changes logged yet" description="Every mark and correction is automatically logged here." />
        ) : (
          <div className="max-h-96 overflow-y-auto rounded-xl border border-line">
            <table className="w-full text-[13px]">
              <thead className="bg-subtle text-left text-[12px] text-ink-2">
                <tr><th className="px-3 py-2">When</th><th className="px-3 py-2">Roll No</th><th className="px-3 py-2">Student</th><th className="px-3 py-2">Change</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {changes.data.map((ch) => {
                  const row = rowById.get(ch.session_roster_id);
                  return (
                    <tr key={ch.id}>
                      <td className="whitespace-nowrap px-3 py-2 text-muted">{formatDateTime(ch.changed_at)}</td>
                      <td className="px-3 py-2 font-mono text-[12px]">{row?.e.roll_no ?? '—'}</td>
                      <td className="px-3 py-2">{row?.e.full_name ?? '—'}</td>
                      <td className="px-3 py-2 capitalize">{ch.previous_status ?? 'unmarked'} → <strong>{ch.new_status ?? 'unmarked'}</strong></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </div>
  );
}
