/** Small local-time date helpers for the calendar (weeks start on Monday). */
export const DAY_MS = 86_400_000;

export function startOfDay(d: Date) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
export function addDays(d: Date, n: number) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
export function addMinutes(d: Date, n: number) { return new Date(d.getTime() + n * 60_000); }
export function startOfWeek(d: Date) { const x = startOfDay(d); const dow = (x.getDay() + 6) % 7; return addDays(x, -dow); }
export function startOfMonth(d: Date) { return new Date(d.getFullYear(), d.getMonth(), 1); }
export function addMonths(d: Date, n: number) { return new Date(d.getFullYear(), d.getMonth() + n, 1); }
export function sameDay(a: Date, b: Date) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
export function minutesIntoDay(d: Date) { return d.getHours() * 60 + d.getMinutes(); }

const pad = (n: number) => String(n).padStart(2, '0');
/** yyyy-mm-dd for <input type="date"> in local time. */
export function toDateInput(d: Date) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
/** HH:mm for <input type="time"> in local time. */
export function toTimeInput(d: Date) { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
export function fromInputs(date: string, time = '00:00') { const [y, m, d] = date.split('-').map(Number); const [h, mi] = time.split(':').map(Number); return new Date(y, m - 1, d, h, mi); }

/** Monday-first 6×7 grid covering the month that contains `d`. */
export function monthGrid(d: Date) { const first = startOfWeek(startOfMonth(d)); return Array.from({ length: 42 }, (_, i) => addDays(first, i)); }

export const fmt = {
  time: (d: Date | string) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }),
  hour: (h: number) => (h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`),
  weekday: (d: Date) => d.toLocaleDateString('en-IN', { weekday: 'short' }),
  dayMonth: (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
  monthYear: (d: Date) => d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
  long: (d: Date) => d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
};

/** "December 7–11, 2026" style label for a range [from, to). */
export function rangeLabel(from: Date, to: Date) {
  const last = addDays(to, -1);
  if (sameDay(from, last)) return fmt.long(from);
  const sameMonth = from.getMonth() === last.getMonth() && from.getFullYear() === last.getFullYear();
  const m1 = from.toLocaleDateString('en-IN', { month: 'long' });
  const m2 = last.toLocaleDateString('en-IN', { month: 'long' });
  return sameMonth ? `${m1} ${from.getDate()}–${last.getDate()}, ${last.getFullYear()}` : `${m1} ${from.getDate()} – ${m2} ${last.getDate()}, ${last.getFullYear()}`;
}

/** Side-by-side layout for overlapping timed events in one day column. */
export function layoutDay<T extends { start: number; end: number }>(items: T[]) {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: (T & { col: number; cols: number })[] = [];
  let cluster: (T & { col: number; cols: number })[] = [];
  let clusterEnd = -1;
  const flush = () => { const n = Math.max(1, ...cluster.map((c) => c.col + 1)); cluster.forEach((c) => (c.cols = n)); out.push(...cluster); cluster = []; };
  for (const it of sorted) {
    if (it.start >= clusterEnd && cluster.length) { flush(); clusterEnd = -1; }
    const used = new Set(cluster.filter((c) => c.end > it.start).map((c) => c.col));
    let col = 0; while (used.has(col)) col++;
    cluster.push({ ...it, col, cols: 1 });
    clusterEnd = Math.max(clusterEnd, it.end);
  }
  if (cluster.length) flush();
  return out;
}
