import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Plus, Radio, Trash2 } from 'lucide-react';
import { Button, ConfirmDialog, Field, Modal, StatusDot } from '@/components/ui';
import { cn } from '@/lib/utils';
import { STATUS_META, PICKER_STATUSES, type AvailabilityStatus } from '@/lib/status';
import {
  CATEGORY_META, useDeleteEvent, useMyEvents, useSaveEvent, type CalendarEvent, type EventCategory, type EventInput,
} from '@/features/calendar/api';
import {
  addDays, addMinutes, addMonths, DAY_MS, fmt, fromInputs, layoutDay, minutesIntoDay, monthGrid, rangeLabel, sameDay,
  startOfDay, startOfMonth, startOfWeek, toDateInput, toTimeInput,
} from '@/lib/calendar';
import { useAuth } from '@/contexts/AuthContext';
import { useNow } from '@/components/calendar/PublicEventList';

type View = 'day' | 'workweek' | 'week' | 'month';
const VIEWS: { id: View; label: string }[] = [
  { id: 'day', label: 'Day' }, { id: 'workweek', label: 'Work week' }, { id: 'week', label: 'Week' }, { id: 'month', label: 'Month' },
];
const HOUR_PX = 52;

function viewRange(view: View, anchor: Date): [Date, Date] {
  if (view === 'day') { const s = startOfDay(anchor); return [s, addDays(s, 1)]; }
  if (view === 'month') { const g = monthGrid(anchor); return [g[0], addDays(g[41], 1)]; }
  const weekend = anchor.getDay() === 0 || anchor.getDay() === 6;
  const s = view === 'workweek' && weekend ? addDays(startOfWeek(anchor), 7) : startOfWeek(anchor); // like Teams: weekends show the coming work week
  return [s, addDays(s, view === 'workweek' ? 5 : 7)];
}

function step(view: View, anchor: Date, dir: 1 | -1) {
  if (view === 'day') return addDays(anchor, dir);
  if (view === 'month') return addMonths(anchor, dir);
  return addDays(anchor, 7 * dir);
}

type DialogState = { open: boolean; event?: CalendarEvent; start?: Date; end?: Date; allDay?: boolean };

export default function CalendarPage() {
  const { ctx } = useAuth();
  const [view, setView] = useState<View>(() => (typeof window !== 'undefined' && window.innerWidth < 768 ? 'day' : 'workweek'));
  const [anchor, setAnchor] = useState(() => new Date());
  const [dialog, setDialog] = useState<DialogState>({ open: false });
  const [from, to] = useMemo(() => viewRange(view, anchor), [view, anchor]);
  const { data: events = [], isPending } = useMyEvents(from, to);
  const today = startOfDay(new Date());
  const upcoming = useMyEvents(today, addDays(today, 14));

  const openNew = (start?: Date, allDay = false) => {
    const s = start ?? (() => { const n = new Date(); n.setMinutes(n.getMinutes() < 30 ? 30 : 60, 0, 0); return n; })();
    setDialog({ open: true, start: s, end: allDay ? addDays(s, 1) : addMinutes(s, 60), allDay });
  };

  return (
    <div className="-mx-4 -my-6 flex min-h-[calc(100dvh-64px)] sm:-mx-6 lg:-mx-8">
      {/* Side panel */}
      <aside className="hidden w-[272px] shrink-0 flex-col gap-6 border-r border-line bg-white p-5 xl:flex">
        <Button onClick={() => openNew()} className="w-full !rounded-full"><Plus className="h-4 w-4" /> New event</Button>
        <MiniMonth anchor={anchor} range={[from, to]} onPick={(d) => setAnchor(d)} />
        <div>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.16em] text-muted">Next 14 days</p>
          {upcoming.data?.filter((e) => new Date(e.ends_at) > new Date()).slice(0, 6).map((e) => (
            <button key={e.id} onClick={() => setDialog({ open: true, event: e })} className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-subtle">
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: CATEGORY_META[e.category].color }} />
              <span className="min-w-0">
                <span className="block truncate text-[13.5px] font-medium">{e.title}</span>
                <span className="block text-[12px] text-muted">{fmt.dayMonth(new Date(e.starts_at))} · {e.all_day ? 'All day' : fmt.time(e.starts_at)}</span>
              </span>
            </button>
          ))}
          {upcoming.data && upcoming.data.length === 0 && <p className="px-2 text-[13px] text-muted">Nothing scheduled.</p>}
        </div>
        {!ctx?.linked_faculty_id && (
          <p className="rounded-lg bg-gold-soft p-3 text-[12px] text-ink-2">Your account isn’t linked to a faculty profile yet, so events can’t update your live status. They are still saved privately.</p>
        )}
      </aside>

      {/* Main */}
      <section className="flex min-w-0 flex-1 flex-col bg-white">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 sm:px-5">
          <h1 className="mr-2 font-display text-[22px] font-semibold">Calendar</h1>
          <Button variant="secondary" size="sm" onClick={() => setAnchor(new Date())}>Today</Button>
          <div className="flex">
            <button onClick={() => setAnchor(step(view, anchor, -1))} className="rounded-lg p-2 text-ink-2 hover:bg-subtle" aria-label="Previous"><ChevronLeft className="h-5 w-5" /></button>
            <button onClick={() => setAnchor(step(view, anchor, 1))} className="rounded-lg p-2 text-ink-2 hover:bg-subtle" aria-label="Next"><ChevronRight className="h-5 w-5" /></button>
          </div>
          <p className="text-[15px] font-semibold text-ink" aria-live="polite">{view === 'month' ? fmt.monthYear(anchor) : rangeLabel(from, to)}</p>
          <div className="ml-auto flex items-center gap-2">
            <div className="hidden rounded-full border border-line p-0.5 sm:flex" role="tablist" aria-label="Calendar view">
              {VIEWS.map((v) => (
                <button key={v.id} role="tab" aria-selected={view === v.id} onClick={() => setView(v.id)}
                  className={cn('rounded-full px-3 py-1.5 text-[13px] font-medium transition', view === v.id ? 'bg-navy text-white' : 'text-ink-2 hover:text-navy')}>{v.label}</button>
              ))}
            </div>
            <select className="input !w-auto !py-1.5 sm:hidden" value={view} onChange={(e) => setView(e.target.value as View)} aria-label="Calendar view">
              {VIEWS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
            </select>
            <Button size="sm" onClick={() => openNew()} className="xl:hidden"><Plus className="h-4 w-4" /> New</Button>
          </div>
        </div>

        {view === 'month'
          ? <MonthView anchor={anchor} events={events} onDay={(d) => { setAnchor(d); setView('day'); }} onEvent={(e) => setDialog({ open: true, event: e })} onNew={(d) => openNew(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9), false)} />
          : <TimeGrid days={Array.from({ length: Math.round((to.getTime() - from.getTime()) / DAY_MS) }, (_, i) => addDays(from, i))} events={events} loading={isPending}
              onSlot={(d, allDay) => openNew(d, allDay)} onEvent={(e) => setDialog({ open: true, event: e })} />}
      </section>

      <EventDialog state={dialog} onClose={() => setDialog({ open: false })} />
    </div>
  );
}

/* ------------------------------------------------------------------ mini month */
function MiniMonth({ anchor, range, onPick }: { anchor: Date; range: [Date, Date]; onPick: (d: Date) => void }) {
  const [month, setMonth] = useState(() => startOfMonth(anchor));
  useEffect(() => setMonth(startOfMonth(anchor)), [anchor]);
  const days = monthGrid(month);
  const today = new Date();
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[14px] font-semibold">{fmt.monthYear(month)}</p>
        <div className="flex">
          <button onClick={() => setMonth(addMonths(month, -1))} className="rounded p-1 text-muted hover:bg-subtle" aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></button>
          <button onClick={() => setMonth(addMonths(month, 1))} className="rounded p-1 text-muted hover:bg-subtle" aria-label="Next month"><ChevronRight className="h-4 w-4" /></button>
        </div>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-muted">{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i} className="py-1">{d}</span>)}</div>
      <div className="grid grid-cols-7 text-center text-[12.5px]">
        {days.map((d) => {
          const inRange = range[1].getTime() - range[0].getTime() <= 7 * DAY_MS && d >= range[0] && d < range[1];
          const isToday = sameDay(d, today);
          return (
            <button key={d.toISOString()} onClick={() => onPick(d)}
              className={cn('mx-auto my-0.5 grid h-8 w-8 place-items-center rounded-full transition', d.getMonth() !== month.getMonth() && 'text-muted/60', inRange && !isToday && 'bg-sky text-navy', isToday && 'bg-navy font-semibold text-white', !inRange && !isToday && 'hover:bg-subtle')}>
              {d.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ time grid */
function TimeGrid({ days, events, loading, onSlot, onEvent }: { days: Date[]; events: CalendarEvent[]; loading: boolean; onSlot: (d: Date, allDay: boolean) => void; onEvent: (e: CalendarEvent) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const now = useNow();
  useEffect(() => { scroller.current?.scrollTo({ top: HOUR_PX * 7.5 }); }, []);
  const allDay = events.filter((e) => e.all_day || new Date(e.ends_at).getTime() - new Date(e.starts_at).getTime() >= DAY_MS);
  const timed = events.filter((e) => !allDay.includes(e));
  const cols = `56px repeat(${days.length}, minmax(0, 1fr))`;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-x-auto">
      <div className={cn('flex min-h-0 flex-1 flex-col', days.length > 1 && 'min-w-[640px]')}>
      {/* Day headers + all-day row */}
      <div className="grid border-b border-line" style={{ gridTemplateColumns: cols }}>
        <div />
        {days.map((d) => {
          const isToday = sameDay(d, now);
          return (
            <div key={d.toISOString()} className="border-l border-line px-3 py-2.5">
              <p className={cn('text-[22px] font-semibold leading-none', isToday ? 'text-brand' : 'text-ink')}>{d.getDate()}</p>
              <p className={cn('mt-1 text-[12.5px]', isToday ? 'font-semibold text-brand' : 'text-muted')}>{fmt.weekday(d)}</p>
            </div>
          );
        })}
        <div className="border-t border-line py-1 pr-2 text-right text-[10.5px] text-muted">All day</div>
        {days.map((d) => {
          const items = allDay.filter((e) => new Date(e.starts_at) < addDays(d, 1) && new Date(e.ends_at) > d);
          return (
            <div key={d.toISOString()} onDoubleClick={() => onSlot(d, true)} className="min-h-8 space-y-1 border-l border-t border-line p-1">
              {items.map((e) => <EventChip key={e.id} e={e} onClick={() => onEvent(e)} />)}
            </div>
          );
        })}
      </div>

      {/* Hours */}
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto" style={{ maxHeight: 'calc(100dvh - 230px)' }}>
        {loading && <div className="absolute inset-x-0 top-0 z-20 h-0.5 animate-pulse bg-brand/60" />}
        <div className="grid" style={{ gridTemplateColumns: cols }}>
          <div>
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="relative pr-2 text-right text-[11px] text-muted" style={{ height: HOUR_PX }}>
                {h > 0 && <span className="absolute -top-2 right-2">{fmt.hour(h)}</span>}
              </div>
            ))}
          </div>
          {days.map((d) => {
            const dayStart = d.getTime();
            const items = layoutDay(
              timed.filter((e) => new Date(e.starts_at).getTime() < dayStart + DAY_MS && new Date(e.ends_at).getTime() > dayStart)
                .map((e) => ({ e, start: Math.max(0, (new Date(e.starts_at).getTime() - dayStart) / 60_000), end: Math.min(1440, (new Date(e.ends_at).getTime() - dayStart) / 60_000) })),
            );
            const isToday = sameDay(d, now);
            return (
              <div key={d.toISOString()} className={cn('relative border-l border-line', isToday && 'bg-sky/30')}>
                {Array.from({ length: 48 }, (_, i) => (
                  <button key={i} type="button" aria-label={`New event ${fmt.dayMonth(d)} ${fmt.hour(Math.floor(i / 2))}${i % 2 ? ':30' : ''}`}
                    onClick={() => onSlot(new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(i / 2), (i % 2) * 30), false)}
                    className={cn('block w-full transition-colors hover:bg-brand/5', i % 2 ? 'border-b border-line' : 'border-b border-dashed border-line/60')}
                    style={{ height: HOUR_PX / 2 }} />
                ))}
                {items.map(({ e, start, end, col, cols: n }) => (
                  <motion.button key={e.id} type="button" onClick={() => onEvent(e)} initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }}
                    className="absolute overflow-hidden rounded-md border-l-[3px] px-2 py-1 text-left text-[12px] shadow-sm transition hover:z-10 hover:shadow-md"
                    style={{
                      top: (start / 60) * HOUR_PX + 1, height: Math.max(22, ((end - start) / 60) * HOUR_PX - 2),
                      left: `calc(${(col / n) * 100}% + 2px)`, width: `calc(${100 / n}% - 4px)`,
                      background: CATEGORY_META[e.category].bg, borderColor: CATEGORY_META[e.category].color, color: '#1C1F1A',
                    }}>
                    <span className="flex items-center gap-1 font-semibold leading-tight">
                      {e.auto_status && <StatusDot status={e.auto_status} size={7} />}
                      <span className="truncate">{e.title}</span>
                    </span>
                    {end - start >= 45 && <span className="block truncate text-[11px] opacity-75">{fmt.time(e.starts_at)} – {fmt.time(e.ends_at)}{e.location ? ` · ${e.location}` : ''}</span>}
                  </motion.button>
                ))}
                {isToday && (
                  <div className="pointer-events-none absolute inset-x-0 z-10 flex items-center" style={{ top: (minutesIntoDay(now) / 60) * HOUR_PX }}>
                    <span className="-ml-1 h-2.5 w-2.5 rounded-full bg-orange" /><span className="h-[2px] flex-1 bg-orange" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      </div>
    </div>
  );
}

function EventChip({ e, onClick }: { e: CalendarEvent; onClick: () => void }) {
  return (
    <button type="button" onClick={(ev) => { ev.stopPropagation(); onClick(); }}
      className="block w-full truncate rounded px-1.5 py-0.5 text-left text-[11.5px] font-medium"
      style={{ background: CATEGORY_META[e.category].bg, color: CATEGORY_META[e.category].color }}>
      {!e.all_day && <span className="mr-1 opacity-75">{fmt.time(e.starts_at)}</span>}{e.title}
    </button>
  );
}

/* ------------------------------------------------------------------ month view */
function MonthView({ anchor, events, onDay, onEvent, onNew }: { anchor: Date; events: CalendarEvent[]; onDay: (d: Date) => void; onEvent: (e: CalendarEvent) => void; onNew: (d: Date) => void }) {
  const days = monthGrid(anchor);
  const today = new Date();
  return (
    <div className="flex flex-1 flex-col">
      <div className="grid grid-cols-7 border-b border-line text-[12px] font-semibold text-muted">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="px-2 py-2">{d}</div>)}
      </div>
      <div className="grid flex-1 grid-cols-7 grid-rows-6">
        {days.map((d) => {
          const items = events.filter((e) => new Date(e.starts_at) < addDays(d, 1) && new Date(e.ends_at) > d);
          return (
            <div key={d.toISOString()} onDoubleClick={() => onNew(d)} className={cn('min-h-[92px] border-b border-l border-line p-1.5', d.getMonth() !== anchor.getMonth() && 'bg-canvas')}>
              <button onClick={() => onDay(d)} className={cn('mb-1 grid h-6 min-w-6 place-items-center rounded-full px-1 text-[12px] font-semibold hover:bg-subtle', sameDay(d, today) && 'bg-navy text-white hover:bg-navy', d.getMonth() !== anchor.getMonth() && !sameDay(d, today) && 'text-muted')}>{d.getDate()}</button>
              <div className="space-y-1">
                {items.slice(0, 3).map((e) => <EventChip key={e.id} e={e} onClick={() => onEvent(e)} />)}
                {items.length > 3 && <button onClick={() => onDay(d)} className="px-1.5 text-[11px] font-semibold text-brand">+{items.length - 3} more</button>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ create / edit */
function EventDialog({ state, onClose }: { state: DialogState; onClose: () => void }) {
  const save = useSaveEvent();
  const del = useDeleteEvent();
  const [confirm, setConfirm] = useState(false);
  const e = state.event;
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<EventCategory>('meeting');
  const [allDay, setAllDay] = useState(false);
  const [date, setDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('10:00');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'private' | 'public'>('private');
  const [autoStatus, setAutoStatus] = useState<AvailabilityStatus | ''>('in_meeting');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!state.open) return;
    const s = e ? new Date(e.starts_at) : state.start ?? new Date();
    const en = e ? new Date(e.ends_at) : state.end ?? addMinutes(s, 60);
    const ad = e ? e.all_day : !!state.allDay;
    setTitle(e?.title ?? ''); setCategory(e?.category ?? 'meeting'); setAllDay(ad);
    setDate(toDateInput(s)); setEndDate(toDateInput(ad ? addDays(en, -1) : en));
    setStart(toTimeInput(s)); setEnd(toTimeInput(en));
    setLocation(e?.location ?? ''); setDescription(e?.description ?? '');
    setVisibility(e?.visibility ?? 'private');
    setAutoStatus(e ? e.auto_status ?? '' : CATEGORY_META.meeting.defaultStatus ?? '');
    setError(null);
  }, [state, e]);

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!title.trim()) return setError('Give the event a title.');
    const s = allDay ? fromInputs(date) : fromInputs(date, start);
    const en = allDay ? addDays(fromInputs(endDate || date), 1) : fromInputs(endDate || date, end);
    if (en <= s) return setError('The event must end after it starts.');
    if (en.getTime() - s.getTime() > 31 * DAY_MS) return setError('Events can span at most 31 days.');
    const input: EventInput = {
      title: title.trim(), category, all_day: allDay, starts_at: s.toISOString(), ends_at: en.toISOString(),
      location: location.trim() || null, description: description.trim() || null, visibility, auto_status: autoStatus || null,
    };
    save.mutate({ id: e?.id, input }, { onSuccess: onClose });
  };

  const started = e && new Date(e.starts_at) <= new Date();
  return (
    <>
      <Modal open={state.open} onOpenChange={(o) => !o && onClose()} title={e ? 'Edit event' : 'New event'} description={e ? undefined : 'Only you see private events. Public events appear on your faculty profile.'}>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label="Title" htmlFor="ev-title">
            <input id="ev-title" className="input" maxLength={120} autoFocus value={title} onChange={(x) => setTitle(x.target.value)} placeholder="e.g. Academic council meeting" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type" htmlFor="ev-cat">
              <select id="ev-cat" className="input" value={category} onChange={(x) => { const c = x.target.value as EventCategory; setCategory(c); if (!e) setAutoStatus(CATEGORY_META[c].defaultStatus ?? ''); }}>
                {(Object.keys(CATEGORY_META) as EventCategory[]).map((c) => <option key={c} value={c}>{CATEGORY_META[c].label}</option>)}
              </select>
            </Field>
            <label className="mt-7 flex items-center gap-2 text-[14px] text-ink-2">
              <input type="checkbox" className="h-4 w-4 accent-[var(--color-navy)]" checked={allDay} onChange={(x) => setAllDay(x.target.checked)} /> All day
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={allDay ? 'From' : 'Start date'} htmlFor="ev-date"><input id="ev-date" type="date" className="input" value={date} onChange={(x) => { setDate(x.target.value); if (!endDate || endDate < x.target.value) setEndDate(x.target.value); }} /></Field>
            {!allDay ? <Field label="Start time" htmlFor="ev-start"><input id="ev-start" type="time" step={300} className="input" value={start} onChange={(x) => setStart(x.target.value)} /></Field> : <span />}
            <Field label={allDay ? 'To' : 'End date'} htmlFor="ev-end-date"><input id="ev-end-date" type="date" className="input" min={date} value={endDate} onChange={(x) => setEndDate(x.target.value)} /></Field>
            {!allDay && <Field label="End time" htmlFor="ev-end"><input id="ev-end" type="time" step={300} className="input" value={end} onChange={(x) => setEnd(x.target.value)} /></Field>}
          </div>
          <Field label="Location" htmlFor="ev-loc"><input id="ev-loc" className="input" maxLength={120} value={location} onChange={(x) => setLocation(x.target.value)} placeholder="e.g. Board room, Admin block" /></Field>
          <Field label="Notes" htmlFor="ev-desc"><textarea id="ev-desc" rows={2} className="input resize-none" maxLength={1000} value={description} onChange={(x) => setDescription(x.target.value)} /></Field>

          <div className="grid gap-3 rounded-xl border border-line bg-canvas p-3 sm:grid-cols-2">
            <Field label="Who can see it" htmlFor="ev-vis">
              <select id="ev-vis" className="input" value={visibility} onChange={(x) => setVisibility(x.target.value as 'private' | 'public')}>
                <option value="private">Only me</option>
                <option value="public">Everyone (shown on my profile)</option>
              </select>
            </Field>
            <Field label="My status during this event" htmlFor="ev-status">
              <select id="ev-status" className="input" value={autoStatus} onChange={(x) => setAutoStatus(x.target.value as AvailabilityStatus | '')}>
                <option value="">Don’t change my status</option>
                {PICKER_STATUSES.map((s) => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
              </select>
            </Field>
            <p className="flex items-start gap-1.5 text-[12px] text-muted sm:col-span-2">
              <Radio className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {autoStatus ? `Your live status switches to “${STATUS_META[autoStatus].label}” when the event starts and returns to the previous one when it ends. Times use your local clock; campus resets follow IST.` : 'Your live status will not change for this event.'}
            </p>
          </div>

          {error && <p className="text-[13px] font-medium text-st-unavailable" role="alert">{error}</p>}
          {started && e?.status_applied && <p className="text-[12px] text-muted">This event has started; time changes apply to the calendar but not to the status already published.</p>}

          <div className="flex items-center justify-between gap-2 pt-1">
            {e ? <Button type="button" variant="ghost" className="!text-st-unavailable" onClick={() => setConfirm(true)}><Trash2 className="h-4 w-4" /> Delete</Button> : <span />}
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
              <Button type="submit" loading={save.isPending}>{e ? 'Save changes' : 'Save event'}</Button>
            </div>
          </div>
        </form>
      </Modal>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Delete this event?" description={e ? `“${e.title}” will be removed from your calendar.` : ''} confirmLabel="Delete" danger loading={del.isPending}
        onConfirm={() => e && del.mutate(e.id, { onSuccess: () => { setConfirm(false); onClose(); } })} />
    </>
  );
}
