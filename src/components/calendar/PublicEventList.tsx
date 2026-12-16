import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { CalendarDays, Clock, Globe2, Lock, MapPin } from 'lucide-react';
import { Card } from '@/components/ui';
import { cn } from '@/lib/utils';
import { CATEGORY_META, useMyEvents, type EventCategory } from '@/features/calendar/api';
import { addDays, fmt, startOfDay } from '@/lib/calendar';

export function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), intervalMs); return () => clearInterval(t); }, [intervalMs]);
  return now;
}

/* ------------------------------------------------------------------ dashboard agenda */
export function TodayAgenda() {
  const today = useMemo(() => startOfDay(new Date()), []);
  const { data = [], isPending } = useMyEvents(today, addDays(today, 1));
  const now = useNow();
  return (
    <Card className="p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-[19px] font-semibold">Today’s schedule</h2>
        <Link to="/calendar" className="text-[13px] font-semibold text-brand hover:underline">Open calendar →</Link>
      </div>
      {isPending ? <div className="skeleton mt-4 h-16" /> : data.length === 0 ? (
        <p className="mt-3 text-[14px] text-muted">Nothing scheduled today. <Link to="/calendar" className="font-semibold text-brand">Add an event</Link></p>
      ) : (
        <ul className="mt-3 space-y-2">
          {data.map((e) => {
            const live = new Date(e.starts_at) <= now && new Date(e.ends_at) > now;
            return (
              <li key={e.id} className={cn('flex items-center gap-3 rounded-lg border-l-[3px] px-3 py-2', live ? 'bg-sky' : 'bg-canvas')} style={{ borderColor: CATEGORY_META[e.category].color }}>
                <span className="w-[108px] shrink-0 text-[12.5px] text-muted"><Clock className="mr-1 inline h-3.5 w-3.5" />{e.all_day ? 'All day' : `${fmt.time(e.starts_at)}`}</span>
                <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{e.title}</span>
                {e.location && <span className="hidden items-center gap-1 text-[12px] text-muted sm:inline-flex"><MapPin className="h-3.5 w-3.5" />{e.location}</span>}
                {e.visibility === 'public' ? <Globe2 className="h-3.5 w-3.5 text-muted" aria-label="Public" /> : <Lock className="h-3.5 w-3.5 text-muted" aria-label="Private" />}
                {live && <span className="rounded-full bg-brand px-2 py-0.5 text-[10.5px] font-bold uppercase text-white">Now</span>}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ public profile list */
export function PublicEventList({ events }: { events: { id: string; title: string; location: string | null; category: EventCategory; starts_at: string; ends_at: string; all_day: boolean }[] }) {
  if (!events.length) return null;
  return (
    <div className="mt-4">
      <p className="mb-2 flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.14em] text-muted"><CalendarDays className="h-3.5 w-3.5" /> Upcoming</p>
      <ul className="space-y-1.5">
        {events.map((e) => (
          <li key={e.id} className="flex items-center gap-3 rounded-lg border-l-[3px] bg-canvas px-3 py-2 text-[13.5px]" style={{ borderColor: CATEGORY_META[e.category].color }}>
            <span className="w-[120px] shrink-0 text-[12.5px] text-muted">{fmt.dayMonth(new Date(e.starts_at))} · {e.all_day ? 'All day' : fmt.time(e.starts_at)}</span>
            <span className="min-w-0 flex-1 truncate font-medium">{e.title}</span>
            {e.location && <span className="hidden truncate text-[12px] text-muted sm:block">{e.location}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
