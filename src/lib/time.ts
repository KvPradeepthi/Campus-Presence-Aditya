export const CAMPUS_TZ = 'Asia/Kolkata';

const timeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: CAMPUS_TZ, hour: 'numeric', minute: '2-digit', hour12: true });
const dateFmt = new Intl.DateTimeFormat('en-IN', { timeZone: CAMPUS_TZ, day: 'numeric', month: 'short', year: 'numeric' });
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: CAMPUS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

export const formatTime = (iso: string | Date) => timeFmt.format(new Date(iso));
export const formatDate = (iso: string | Date) => dateFmt.format(new Date(iso));
export const formatDateTime = (iso: string | Date) => `${formatDate(iso)}, ${formatTime(iso)}`;
export const campusDay = (d: Date | string = new Date()) => dayKey.format(new Date(d));

/** True when a status is active but was confirmed more than 3 hours ago. */
export function isStaleStatus(confirmedAt: string | null | undefined, unconfirmed: boolean, now = Date.now(), thresholdMins = 180): boolean {
  if (!confirmedAt || unconfirmed) return false;
  return (now - new Date(confirmedAt).getTime()) / 60_000 >= thresholdMins;
}

/** "Updated just now" / "Updated 10 minutes ago" / "Last confirmed at 11:30 AM" / "Not confirmed today". */
export function freshness(confirmedAt: string | null | undefined, unconfirmed: boolean, now = Date.now()): string {
  if (!confirmedAt || unconfirmed) {
    if (confirmedAt && campusDay(confirmedAt) !== campusDay(new Date(now))) {
      return `Not confirmed today · last: ${formatDate(confirmedAt)}`;
    }
    return 'Not confirmed today';
  }
  const mins = Math.floor((now - new Date(confirmedAt).getTime()) / 60000);
  if (mins < 1) return 'Updated just now';
  if (mins < 60) return `Updated ${mins} minute${mins === 1 ? '' : 's'} ago`;
  return `Confirmed at ${formatTime(confirmedAt)}`;
}

/** Next 5:00 PM IST reset (Mon–Sat) after `from`, as a Date. */
export function nextDailyReset(from = new Date()): Date {
  const ist = new Date(from.getTime() + 5.5 * 3600_000);
  const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 11, 30));
  let candidate = d.getTime() > from.getTime() ? d : new Date(d.getTime() + 86400_000);
  // Skip Sunday (campus day of week computed in IST).
  while (new Date(candidate.getTime() + 5.5 * 3600_000).getUTCDay() === 0) candidate = new Date(candidate.getTime() + 86400_000);
  return candidate;
}

export function durationLabel(ms: number): string {
  if (ms <= 0) return 'now';
  const h = Math.floor(ms / 3600_000);
  const m = Math.floor((ms % 3600_000) / 60000);
  return h ? `${h}h ${m}m` : `${m}m`;
}

export function greeting(now = new Date()): string {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: CAMPUS_TZ, hour: 'numeric', hour12: false }).format(now));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export type DurationPreset = '30m' | '1h' | '2h' | 'today' | 'week' | 'custom';
export const DURATION_PRESETS: { id: DurationPreset; label: string }[] = [
  { id: '30m', label: '30 minutes' }, { id: '1h', label: '1 hour' }, { id: '2h', label: '2 hours' },
  { id: 'today', label: 'Today (until 5:00 PM reset)' }, { id: 'week', label: 'This week' }, { id: 'custom', label: 'Custom…' },
];

/** ISO end time for a status duration. `null` = server default (today's 5 PM IST reset). */
export function statusUntil(preset: DurationPreset, custom?: string, from = new Date()): string | null {
  const plus = (min: number) => new Date(from.getTime() + min * 60_000).toISOString();
  switch (preset) {
    case '30m': return plus(30);
    case '1h': return plus(60);
    case '2h': return plus(120);
    case 'today': return null;
    case 'week': {
      // Saturday 5:00 PM IST of the current campus week.
      let c = nextDailyReset(from);
      while (new Date(c.getTime() + 5.5 * 3600_000).getUTCDay() !== 6) c = new Date(c.getTime() + 86400_000);
      return c.toISOString();
    }
    case 'custom': return custom ? new Date(custom).toISOString() : null;
  }
}
