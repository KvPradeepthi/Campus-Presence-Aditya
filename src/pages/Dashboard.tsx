import { CampusImage } from '@/components/media/CampusImage';
import { lazy, Suspense, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Activity, BookMarked, Bot, CalendarClock, ClipboardCheck, Crown, Search, UserCheck, Users, UserX, HelpCircle } from 'lucide-react';
import { Button, Card, StatCard, Spinner, StatusBadge } from '@/components/ui';
import { Avatar, FacultyDialog } from '@/components/faculty/FacultyParts';
import { useBookmarks, useDirectory, useRecentlyViewed, type Faculty } from '@/features/faculty/api';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/lib/supabase';
import { TodayAgenda } from '@/components/calendar/PublicEventList';
import { durationLabel, freshness, greeting, nextDailyReset } from '@/lib/time';
import { pct } from '@/lib/utils';
import { StatusControlCard } from './Availability';
import { useCanEdit } from './Directory';

const AttendanceOverviewCharts = lazy(() => import('@/components/charts/AttendanceCharts').then((m) => ({ default: m.OverviewCharts })));

function MiniList({ title, items, onOpen, empty, action }: { title: string; items: Faculty[]; onOpen: (f: Faculty) => void; empty: string; action?: React.ReactNode }) {
  return (
    <Card className="min-w-0 p-5">
      <div className="mb-3 flex items-center justify-between"><h2 className="text-[19px] font-semibold">{title}</h2>{action}</div>
      {items.length === 0 ? <p className="py-4 text-[14px] text-muted">{empty}</p> : (
        <ul className="divide-y divide-line">
          {items.map((f) => (
            <li key={f.id}>
              <button onClick={() => onOpen(f)} className="flex w-full items-center gap-3 py-2.5 text-left hover:opacity-80">
                <Avatar name={f.display_name} src={f.photo_url} size={38} status={f.effective_status} />
                <div className="min-w-0 flex-1"><p className="truncate text-[14px] font-medium">{f.display_name}</p><p className="truncate text-[12px] text-muted">{f.designation}</p></div>
                <div className="text-right"><StatusBadge status={f.effective_status} /><p className="mt-0.5 hidden text-[11px] text-muted sm:block">{freshness(f.confirmed_at, f.effective_status === 'unconfirmed')}</p></div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function PlacementOverview() {
  const { data, isPending } = useQuery({
    queryKey: ['placement-overview'],
    queryFn: async () => {
      const [programs, sessions] = await Promise.all([
        supabase.from('program_overview').select('*'),
        supabase.from('session_attendance_summary').select('*').order('session_date', { ascending: false }),
      ]);
      if (programs.error) throw programs.error;
      if (sessions.error) throw sessions.error;
      return { programs: programs.data, sessions: sessions.data };
    },
  });
  if (isPending || !data) return <Spinner />;
  const active = data.programs.filter((p) => p.status === 'active').length;
  const students = data.programs.reduce((a, p) => a + p.student_count, 0);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const todays = data.sessions.filter((s) => s.session_date === today);
  const sum = (k: 'expected' | 'present' | 'absent' | 'unmarked') => todays.reduce((a, s) => a + s[k], 0);
  return (
    <section className="mt-8">
      <div className="mb-3 flex items-center justify-between"><h2 className="section-title">Placement overview</h2><Link to="/programs"><Button variant="secondary" size="sm">Manage programs</Button></Link></div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Placement programs" value={data.programs.length} hint={`${active} active`} icon={<ClipboardCheck className="h-5 w-5" />} />
        <StatCard label="Eligible students" value={students} hint="across your programs" icon={<Users className="h-5 w-5" />} accent="#1C1F1A" />
        <StatCard label="Today: present" value={sum('present')} hint={`${pct(sum('present'), sum('expected'))}% of ${sum('expected')} expected`} icon={<UserCheck className="h-5 w-5" />} accent="#2F6B3F" />
        <StatCard label="Today: absent / unmarked" value={`${sum('absent')} / ${sum('unmarked')}`} hint={`${todays.length} session(s) today`} icon={<UserX className="h-5 w-5" />} accent="#9B2C2C" />
      </div>
      <Suspense fallback={<Spinner />}><AttendanceOverviewCharts sessions={data.sessions} programs={data.programs} /></Suspense>
    </section>
  );
}

export default function Dashboard() {
  const { ctx, isOfficial, isOperator, isAdmin } = useAuth();
  const { data, isPending } = useDirectory();
  const { ids: bookmarks } = useBookmarks();
  const { data: recent } = useRecentlyViewed();
  const canEdit = useCanEdit();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Faculty | null>(null);
  const byId = useMemo(() => new Map((data ?? []).map((f) => [f.id, f])), [data]);
  const available = (data ?? []).filter((f) => f.effective_status === 'available');
  const seniors = (data ?? []).filter((f) => f.is_senior_official).slice(0, 6);
  const mine = ctx?.linked_faculty_id ? byId.get(ctx.linked_faculty_id) : undefined;
  const assigned = (ctx?.assigned_faculty_ids ?? []).map((id) => byId.get(id)).filter(Boolean) as Faculty[];
  const name = ctx?.profile?.full_name?.split(' ').filter((w) => !/^(dr|mr|mrs|ms|prof)\.?$/i.test(w))[0] ?? '';
  const live = open ? byId.get(open.id) ?? open : null;

  return (
    <div>
      <section className="relative isolate mb-6 overflow-hidden rounded-[28px] bg-ink px-5 py-8 text-white shadow-[var(--shadow-card)] sm:px-9 sm:py-11">
        <CampusImage photo="aerial" priority alt="" sizes="(min-width: 1440px) 1150px, 100vw" className="absolute inset-0 -z-20 h-full w-full" imgClassName="object-[center_55%]" />
        <div className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,rgba(0,0,0,0.62)_0%,rgba(0,0,0,0.35)_50%,rgba(0,0,0,0.05)_100%)]" />
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-white/75">{isAdmin ? 'Administrator' : isOfficial ? 'Official' : isOperator ? 'Operator' : 'Student'}</p>
        <h1 className="mt-2 text-[30px] font-semibold leading-tight tracking-[-0.012em] text-white sm:text-[40px]">{`${greeting()}${name ? `, ${name}` : ''}`}</h1>
        <form onSubmit={(e) => { e.preventDefault(); navigate(`/directory${q ? `?q=${encodeURIComponent(q)}` : ''}`); }} className="glass-card mt-6 flex max-w-2xl items-center gap-2 rounded-full p-1.5 pl-5 transition-shadow focus-within:shadow-[0_0_0_4px_rgb(255_255_255/0.25),0_12px_40px_-10px_rgb(0_0_0/0.4)]">
          <Search className="h-5 w-5 shrink-0 text-navy/70" />
          <input value={q} onChange={(e) => setQ(e.target.value)} className="min-w-0 flex-1 bg-transparent py-2 text-[15px] text-ink outline-none" placeholder="Search faculty by name, department or designation…" style={{ color: '#1C1F1A' }} aria-label="Search faculty" />
          <Button type="submit" className="!rounded-full">Search</Button>
        </form>
      </section>

      {(isOfficial && mine) && (
        <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-[1.3fr_1fr]">
          <StatusControlCard f={mine} />
          <Card className="p-5">
            <h2 className="text-[19px] font-semibold">Your presence today</h2>
            <dl className="mt-3 space-y-2 text-[14px]">
              <div className="flex justify-between"><dt className="text-muted">Current status</dt><dd><StatusBadge status={mine.effective_status} /></dd></div>
              <div className="flex justify-between"><dt className="text-muted">Last confirmation</dt><dd>{freshness(mine.confirmed_at, mine.effective_status === 'unconfirmed')}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Daily reset in</dt><dd>{durationLabel(nextDailyReset().getTime() - Date.now())}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Updated by</dt><dd className="capitalize">{mine.set_via === 'self' ? 'You' : mine.set_via ?? '—'}</dd></div>
            </dl>
            <Link to="/availability/history" className="mt-4 inline-block text-[13px] font-semibold text-brand hover:underline">View availability history →</Link>
          </Card>
        </div>
      )}
      {isOfficial && <div className="mb-6"><TodayAgenda /></div>}
      {isOfficial && !mine && !isAdmin && (
        <Card className="mb-6 flex flex-col gap-3 border-gold/40 bg-gold-soft p-5 sm:flex-row sm:items-center"><p className="flex-1 text-[14px] text-ink-2"><strong className="text-ink">Link your profile.</strong> Find yourself in the directory to start.</p><Link to="/claim-profile"><Button>Find my profile</Button></Link></Card>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Link to="/directory"><StatCard label="Faculty directory" value={isPending ? '…' : data?.length ?? 0} hint="profiles" icon={<Search className="h-5 w-5" />} /></Link>
        <Link to="/directory?status=available"><StatCard label="Available now" value={isPending ? '…' : available.length} hint="confirmed today" icon={<Activity className="h-5 w-5" />} accent="#2F6B3F" /></Link>
        <Link to="/bookmarks"><StatCard label="My bookmarks" value={bookmarks.size} hint="saved faculty" icon={<BookMarked className="h-5 w-5" />} accent="#A9823A" /></Link>
        <Link to="/ask-campus"><StatCard label="Campus assistant" value="Ask" hint="AI-powered answers" icon={<Bot className="h-5 w-5" />} accent="#7A2E2E" /></Link>
      </div>

      {isOperator && (
        <div className="mt-6"><MiniList title="My assigned officials" items={assigned} onOpen={setOpen} empty="No officials assigned yet." action={<Link to="/operator" className="text-[13px] font-semibold text-brand">Update →</Link>} /></div>
      )}

      <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <MiniList title="Available now" items={available.slice(0, 6)} onOpen={setOpen} empty="No one has confirmed Available yet today. Statuses not confirmed show as Unconfirmed." action={<Link to="/directory?status=available" className="text-[13px] font-semibold text-brand">See all →</Link>} />
        <MiniList title="Senior university officials" items={seniors} onOpen={setOpen} empty="—" action={<Crown className="h-4 w-4 text-gold" />} />
        <MiniList title="My bookmarks" items={[...bookmarks].map((id) => byId.get(id)).filter(Boolean).slice(0, 6) as Faculty[]} onOpen={setOpen} empty="Bookmark faculty you visit often to see their live status here." />
        <MiniList title="Recently viewed" items={(recent ?? []).map((id) => byId.get(id)).filter(Boolean).slice(0, 6) as Faculty[]} onOpen={setOpen} empty="Profiles you open will appear here." action={<CalendarClock className="h-4 w-4 text-muted" />} />
      </div>

      {ctx?.can_manage_placements && <PlacementOverview />}
      {!isPending && !data?.length && <Card className="mt-6 p-5 text-[14px] text-muted"><HelpCircle className="mr-2 inline h-4 w-4" />No faculty data yet.</Card>}
      <FacultyDialog f={live} open={!!open} onOpenChange={(o) => !o && setOpen(null)} canEdit={live ? canEdit(live.id) : false} />
    </div>
  );
}
