import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Search, SlidersHorizontal, X } from 'lucide-react';
import { Button, EmptyState, ErrorState, PageHeader, Spinner, StatusDot } from '@/components/ui';
import { FacultyCard, FacultyDialog } from '@/components/faculty/FacultyParts';
import { useBookmarks, useDirectory, type Faculty } from '@/features/faculty/api';
import { useAuth } from '@/contexts/AuthContext';
import { FILTER_STATUSES, STATUS_META, type EffectiveStatus } from '@/lib/status';
import { cn, searchScore } from '@/lib/utils';
import { supabase } from '@/lib/supabase';

type Sort = 'rank' | 'name' | 'department' | 'available' | 'recent';
type Group = 'all' | 'senior' | 'hod' | 'dean' | 'bookmarked';
const PAGE = 24;
const statusOrder: Record<EffectiveStatus, number> = { available: 0, at_lunch: 1, in_meeting: 2, unavailable: 3, on_leave: 4, unconfirmed: 5 };

export function useCanEdit() {
  const { ctx, isAdmin, isOfficial, isOperator } = useAuth();
  return (id: string) => isAdmin || (isOfficial && ctx?.linked_faculty_id === id) || (isOperator && !!ctx?.assigned_faculty_ids?.includes(id));
}

export function filterFaculty(list: Faculty[], o: { q: string; dept: string; status: EffectiveStatus | 'all'; group: Group; sort: Sort; bookmarks: Set<string> }) {
  let rows = list.map((f) => ({ f, score: searchScore(f.search_text + ' ' + (f.cabin ?? '') + ' ' + (f.building ?? ''), f.display_name + ' ' + f.full_name, o.q) })).filter((r) => r.score > 0);
  if (o.dept !== 'all') rows = rows.filter((r) => r.f.department_code === o.dept);
  if (o.status !== 'all') rows = rows.filter((r) => r.f.effective_status === o.status);
  if (o.group === 'senior') rows = rows.filter((r) => r.f.is_senior_official);
  if (o.group === 'hod') rows = rows.filter((r) => r.f.is_hod);
  if (o.group === 'dean') rows = rows.filter((r) => r.f.is_dean);
  if (o.group === 'bookmarked') rows = rows.filter((r) => o.bookmarks.has(r.f.id));
  const cmp: Record<Sort, (a: Faculty, b: Faculty) => number> = {
    rank: (a, b) => a.seniority_rank - b.seniority_rank || a.display_name.localeCompare(b.display_name),
    name: (a, b) => a.display_name.replace(/^(dr|mr|mrs|ms|prof)\.?\s*/i, '').localeCompare(b.display_name.replace(/^(dr|mr|mrs|ms|prof)\.?\s*/i, '')),
    department: (a, b) => (a.department_name ?? '').localeCompare(b.department_name ?? '') || a.seniority_rank - b.seniority_rank,
    available: (a, b) => statusOrder[a.effective_status] - statusOrder[b.effective_status] || a.seniority_rank - b.seniority_rank,
    recent: (a, b) => (b.confirmed_at ?? '').localeCompare(a.confirmed_at ?? ''),
  };
  return rows.sort((a, b) => (o.q ? b.score - a.score : 0) || cmp[o.sort](a.f, b.f)).map((r) => r.f);
}

export default function Directory() {
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const { data, isPending, error, refetch } = useDirectory();
  const { ids: bookmarks } = useBookmarks();
  const canEdit = useCanEdit();
  const [q, setQ] = useState(params.get('q') ?? '');
  const dq = useDeferredValue(q);
  const dept = params.get('dept') ?? 'all';
  const status = (params.get('status') ?? 'all') as EffectiveStatus | 'all';
  const group = (params.get('group') ?? 'all') as Group;
  const sort = (params.get('sort') ?? 'rank') as Sort;
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<Faculty | null>(null);
  const [showFilters, setShowFilters] = useState(false);

  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v === 'all' || v === '' || (k === 'sort' && v === 'rank')) next.delete(k); else next.set(k, v);
    setParams(next, { replace: true });
    setLimit(PAGE);
  };
  useEffect(() => {
    const t = setTimeout(() => set('q', q.trim()), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const departments = useMemo(() => {
    const m = new Map<string, string>();
    data?.forEach((f) => f.department_code && m.set(f.department_code, f.department_name ?? f.department_code));
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [data]);
  const filtered = useMemo(() => (data ? filterFaculty(data, { q: dq, dept, status, group, sort, bookmarks }) : []), [data, dq, dept, status, group, sort, bookmarks]);
  const live = open ? data?.find((f) => f.id === open.id) ?? open : null;
  const counts = useMemo(() => {
    const c: Partial<Record<EffectiveStatus, number>> = {};
    data?.forEach((f) => { c[f.effective_status] = (c[f.effective_status] ?? 0) + 1; });
    return c;
  }, [data]);

  const openFaculty = (f: Faculty) => {
    setOpen(f);
    supabase.rpc('record_faculty_view', { p_faculty_id: f.id }).then(() => {
      qc.invalidateQueries({ queryKey: ['recently-viewed'] });
    });
  };

  return (
    <div>
      <PageHeader eyebrow="Live" title="Cabin Directory" description={data ? `${data.length} faculty members and university officials · updates appear instantly` : 'Loading faculty…'} />
      <div className="card sticky top-[72px] z-20 mb-5 p-3 sm:p-4">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, initials, department, designation or cabin…" className="input !pl-10 !text-[15px]" aria-label="Search faculty" autoFocus />
            {q && <button onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted hover:text-ink" aria-label="Clear search"><X className="h-4 w-4" /></button>}
          </div>
          <Button variant="secondary" onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters} className="sm:hidden" aria-label="Filters"><SlidersHorizontal className="h-4 w-4" /></Button>
        </div>
        <div className={cn('mt-3 flex-col gap-3 sm:flex', showFilters ? 'flex' : 'hidden')}>
          <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter by availability">
            <button className={cn('chip shrink-0', status === 'all' && 'chip-active')} onClick={() => set('status', 'all')}>All</button>
            {FILTER_STATUSES.map((s) => (
              <button key={s} className={cn('chip shrink-0', status === s && 'chip-active')} onClick={() => set('status', status === s ? 'all' : s)} aria-pressed={status === s}>
                <StatusDot status={s} size={8} /> {STATUS_META[s].label} <span className="opacity-60">{counts[s] ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <select className="input !py-2" value={dept} onChange={(e) => set('dept', e.target.value)} aria-label="Department">
              <option value="all">All Departments</option>
              {departments.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
            <select className="input !py-2" value={group} onChange={(e) => set('group', e.target.value)} aria-label="Group">
              <option value="all">Everyone</option>
              <option value="senior">Senior Officials</option>
              <option value="dean">Deans</option>
              <option value="hod">Heads of Departments</option>
              <option value="bookmarked">Bookmarked Faculty</option>
            </select>
            <select className="input !py-2" value={sort} onChange={(e) => set('sort', e.target.value)} aria-label="Sort">
              <option value="rank">Sort: Seniority</option>
              <option value="name">Sort: Alphabetical</option>
              <option value="department">Sort: Department</option>
              <option value="available">Sort: Available first</option>
              <option value="recent">Sort: Recently updated</option>
            </select>
          </div>
        </div>
      </div>

      {error ? <ErrorState error={error} onRetry={() => refetch()} /> : isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <div key={i} className="card h-48 p-4"><div className="flex gap-3"><div className="skeleton h-14 w-14 rounded-full" /><div className="flex-1 space-y-2"><div className="skeleton h-4 w-3/4" /><div className="skeleton h-3 w-1/2" /></div></div><div className="skeleton mt-6 h-6 w-24 rounded-full" /></div>)}</div>
      ) : filtered.length === 0 ? (
        <EmptyState title="No faculty match your search" description={status === 'available' ? 'Nobody matching these filters has confirmed Available right now.' : 'Try a shorter name, initials, or clear some filters.'} action={<Button variant="secondary" onClick={() => { setQ(''); setParams({}); }}>Clear filters</Button>} />
      ) : (
        <>
          <p className="mb-3 text-[13px] text-muted" aria-live="polite">{filtered.length} result{filtered.length === 1 ? '' : 's'}</p>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {filtered.slice(0, limit).map((f, i) => <FacultyCard key={f.id} f={f} onOpen={openFaculty} index={i % PAGE} />)}
          </div>
          {limit < filtered.length && <div className="mt-6 text-center"><Button variant="secondary" onClick={() => setLimit((l) => l + PAGE)}>Show more ({filtered.length - limit} remaining)</Button></div>}
        </>
      )}
      <FacultyDialog f={live} open={!!open} onOpenChange={(o) => !o && setOpen(null)} canEdit={live ? canEdit(live.id) : false} />
    </div>
  );
}

export function FacultyPage() {
  const { facultyId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data, isPending } = useDirectory();
  const canEdit = useCanEdit();
  const f = data?.find((x) => x.id === facultyId) ?? null;
  useEffect(() => {
    if (facultyId) {
      supabase.rpc('record_faculty_view', { p_faculty_id: facultyId }).then(() => {
        qc.invalidateQueries({ queryKey: ['recently-viewed'] });
      });
    }
  }, [facultyId, qc]);
  if (isPending) return <Spinner label="Loading faculty profile" />;
  if (!f) return <EmptyState title="Faculty profile not found" action={<Button onClick={() => navigate('/directory')}>Back to directory</Button>} />;
  return (
    <div>
      <Button variant="ghost" size="sm" onClick={() => navigate('/directory')} className="mb-3"><ArrowLeft className="h-4 w-4" /> Back to directory</Button>
      <FacultyDialog f={f} open onOpenChange={(o) => !o && navigate('/directory')} canEdit={canEdit(f.id)} />
    </div>
  );
}
