import { useState, type ReactNode } from 'react';
import { usePublicEvents } from '@/features/calendar/api';
import { PublicEventList } from '@/components/calendar/PublicEventList';
import { Link } from 'react-router';
import { motion } from 'motion/react';
import { Popover } from 'radix-ui';
import { Bell, BellOff, Bookmark, BookmarkCheck, Building2, ExternalLink, MapPin, X, Clock, Lock } from 'lucide-react';
import { Button, Modal, StatusBadge, StatusDot } from '@/components/ui';
import { PICKER_STATUSES, STATUS_META, type AvailabilityStatus, type EffectiveStatus } from '@/lib/status';
import { cn, initials, optimizedPhoto } from '@/lib/utils';
import { freshness, formatDateTime, formatTime, isStaleStatus, DURATION_PRESETS, statusUntil, type DurationPreset } from '@/lib/time';
import { useBookmarks, usePublishStatus, useSubscriptions, type Faculty } from '@/features/faculty/api';

export function Avatar({ name, src, size = 48, status, className }: { name: string; src?: string | null; size?: number; status?: EffectiveStatus | null; className?: string }) {
  const [failed, setFailed] = useState(false);
  const url = optimizedPhoto(src, size > 96 ? 384 : 192);
  return (
    <span className={cn('relative inline-block shrink-0', className)} style={{ width: size, height: size }}>
      {url && !failed ? (
        <img src={url} alt="" width={size} height={size} loading="lazy" decoding="async" onError={() => setFailed(true)}
          className="h-full w-full rounded-full bg-subtle object-cover object-top" />
      ) : (
        <span className="grid h-full w-full place-items-center rounded-full bg-gradient-to-br from-navy to-brand-deep font-semibold text-white" style={{ fontSize: size * 0.36 }} aria-hidden>
          {initials(name)}
        </span>
      )}
      {status && (
        <span className="absolute bottom-0 right-0" title={STATUS_META[status].label}>
          <StatusDot status={status} size={Math.max(10, size * 0.28)} ring />
        </span>
      )}
    </span>
  );
}

export function FacultyCard({ f, onOpen, index = 0 }: { f: Faculty; onOpen: (f: Faculty) => void; index?: number }) {
  const { ids, toggle } = useBookmarks();
  const saved = ids.has(f.id);
  return (
    <motion.article
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: Math.min(index, 12) * 0.025, ease: [0.22, 1, 0.36, 1] }}
      whileHover={{ y: -3 }}
      className="card group flex flex-col p-4 transition-shadow hover:shadow-[var(--shadow-lift)]"
    >
      <div className="flex items-start gap-3">
        <Avatar name={f.display_name} src={f.photo_url} size={56} status={f.effective_status} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[18px] font-semibold leading-snug" title={f.display_name}>{f.display_name}</h3>
          <p className="line-clamp-2 text-[12.5px] text-ink-2">{f.designation}</p>
          <p className="truncate text-[12px] text-muted">{f.department_name}</p>
        </div>
        <button
          onClick={() => toggle.mutate(f.id)}
          aria-label={saved ? `Remove ${f.display_name} from bookmarks` : `Bookmark ${f.display_name}`}
          aria-pressed={saved}
          className={cn('rounded-lg p-1.5 transition', saved ? 'text-gold' : 'text-muted/60 hover:bg-subtle hover:text-brand')}
        >
          {saved ? <BookmarkCheck className="h-5 w-5" /> : <Bookmark className="h-5 w-5" />}
        </button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <StatusBadge status={f.effective_status} />
        {isStaleStatus(f.confirmed_at, f.effective_status === 'unconfirmed') && (
          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800" title="Confirmed over 3 hours ago">Aging</span>
        )}
        {f.is_demo && <span className="rounded-full bg-orange/10 px-2 py-0.5 text-[11px] font-semibold text-orange">Demo</span>}
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-[12px] text-muted">
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="truncate">{freshness(f.confirmed_at, f.effective_status === 'unconfirmed')}</span>
      </p>
      {(f.cabin || f.building) && (
        <p className="mt-1 flex items-center gap-1.5 text-[12px] text-muted"><MapPin className="h-3.5 w-3.5" aria-hidden />{[f.cabin, f.building].filter(Boolean).join(', ')}</p>
      )}
      <div className="mt-auto pt-3">
        <Button variant="secondary" size="sm" className="w-full" onClick={() => onOpen(f)}>View profile</Button>
      </div>
    </motion.article>
  );
}

export function StatusPickerPanel({ current, onSelect, onClear, busy, extras = true }: {
  current: EffectiveStatus; onSelect: (s: AvailabilityStatus, note?: string, ret?: string, until?: string | null) => void; onClear: () => void; busy?: boolean; extras?: boolean;
}) {
  const [note, setNote] = useState('');
  const [ret, setRet] = useState('');
  const [dur, setDur] = useState<DurationPreset>('today');
  const [pending, setPending] = useState<AvailabilityStatus | null>(null);
  return (
    <div className="w-full" role="group" aria-label="Set availability">
      <ul className="space-y-1">
        {PICKER_STATUSES.map((s, i) => {
          const m = STATUS_META[s];
          const Icon = m.icon;
          const selected = current === s;
          return (
            <motion.li key={s} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.03, duration: 0.18 }}>
              <button
                disabled={busy}
                onClick={() => { setPending(s); onSelect(s, note || undefined, ret || undefined, statusUntil(dur)); }}
                className={cn('flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[14px] transition hover:bg-subtle disabled:opacity-60', selected && 'bg-sky font-semibold')}
                aria-pressed={selected}
              >
                <StatusDot status={s} size={12} />
                <span className="flex-1">{m.label}</span>
                {busy && pending === s ? <span className="text-[12px] text-muted">Saving…</span> : <Icon className="h-4 w-4 text-muted" aria-hidden />}
              </button>
            </motion.li>
          );
        })}
      </ul>
      {extras && (
        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-line pt-3">
          <input className="input !py-2 !text-[13px]" placeholder="Back by (e.g. 2:30 PM)" maxLength={40} value={ret} onChange={(e) => setRet(e.target.value)} aria-label="Expected return time (optional)" />
          <input className="input !py-2 !text-[13px]" placeholder="Short note (optional)" maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note (optional)" />
          <select className="input col-span-2 !py-2 !text-[13px]" value={dur} onChange={(e) => setDur(e.target.value as DurationPreset)} aria-label="Status duration">
            {DURATION_PRESETS.filter((d) => d.id !== 'custom').map((d) => <option key={d.id} value={d.id}>Keep for: {d.label}</option>)}
          </select>
        </div>
      )}
      <button onClick={onClear} disabled={busy || current === 'unconfirmed'} className="mt-2 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-[13px] text-muted hover:bg-subtle disabled:opacity-50">
        <X className="h-4 w-4" /> Reset status
      </button>
    </div>
  );
}

/** Compact Teams-style popover; writes to the canonical database row only. */
export function StatusPopover({ faculty, children, align = 'end' }: { faculty: Faculty; children: ReactNode; align?: 'start' | 'end' | 'center' }) {
  const [open, setOpen] = useState(false);
  const publish = usePublishStatus();
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align={align} sideOffset={8} className="z-50 w-[300px] rounded-xl border border-line bg-white p-2 shadow-xl data-[state=open]:animate-in" asChild>
          <motion.div initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.18 }}>
            <p className="px-3 pb-2 pt-1 text-[12px] font-semibold uppercase tracking-wide text-muted">Set availability · {faculty.display_name}</p>
            <StatusPickerPanel
              current={faculty.effective_status}
              busy={publish.isPending}
              onSelect={(s, note, ret, until) => publish.mutate({ facultyId: faculty.id, status: s, note, expectedReturn: ret, until }, { onSuccess: () => setOpen(false) })}
              onClear={() => publish.mutate({ facultyId: faculty.id, status: null }, { onSuccess: () => setOpen(false) })}
            />
          </motion.div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid grid-cols-[130px_1fr] gap-3 py-2 text-[14px]">
      <dt className="text-muted">{label}</dt>
      <dd className="text-ink">{value || <span className="text-muted">Not provided</span>}</dd>
    </div>
  );
}

export function FacultyDialog({ f, open, onOpenChange, canEdit }: { f: Faculty | null; open: boolean; onOpenChange: (o: boolean) => void; canEdit?: boolean }) {
  const { ids: saved, toggle: toggleSave } = useBookmarks();
  const { ids: subs, toggle: toggleSub } = useSubscriptions();
  const { data: upcoming = [] } = usePublicEvents(open ? f?.id : undefined);
  if (!f) return null;
  const m = STATUS_META[f.effective_status];
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={f.display_name} description={`${f.designation} · ${f.department_name ?? ''}`} wide>
      <div className="grid gap-6 sm:grid-cols-[180px_1fr]">
        <div className="flex flex-col items-center gap-3">
          <Avatar name={f.display_name} src={f.photo_url} size={148} status={f.effective_status} />
          <div className="flex w-full flex-col gap-2">
            <Button variant="secondary" size="sm" onClick={() => toggleSave.mutate(f.id)}>
              {saved.has(f.id) ? <BookmarkCheck className="h-4 w-4 text-gold" /> : <Bookmark className="h-4 w-4" />}
              {saved.has(f.id) ? 'Bookmarked' : 'Bookmark'}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => toggleSub.mutate(f.id)}>
              {subs.has(f.id) ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
              {subs.has(f.id) ? 'Stop notifying me' : 'Notify when available'}
            </Button>
          </div>
        </div>
        <div>
          <div className="rounded-xl p-4" style={{ background: m.bg }} aria-live="polite">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge status={f.effective_status} className="!bg-white" />
              {canEdit && (
                <StatusPopover faculty={f}>
                  <Button size="sm">Update availability</Button>
                </StatusPopover>
              )}
            </div>
            <p className="mt-2 text-[13px]" style={{ color: m.fg }}>
              {f.effective_status === 'unconfirmed'
                ? 'The current availability has not been confirmed today. Please check before visiting.'
                : `${m.description}. ${freshness(f.confirmed_at, false)}.`}
            </p>
            {f.effective_status !== 'unconfirmed' && (f.expected_return || f.status_note) && (
              <p className="mt-1 text-[13px]" style={{ color: m.fg }}>
                {f.expected_return && <>Expected back: <strong>{f.expected_return}</strong>. </>}
                {f.status_note && <>Note: “{f.status_note}”</>}
              </p>
            )}
            {f.effective_status !== 'unconfirmed' && f.expires_at && (
              <p className="mt-1 text-[12px] opacity-80" style={{ color: m.fg }}>
                Valid until {new Date(f.expires_at).getTime() - Date.now() > 86_400_000 ? formatDateTime(f.expires_at) : formatTime(f.expires_at)} IST.
                {isStaleStatus(f.confirmed_at, false) && ' (Confirmed over 3 hours ago — may have changed.)'}
              </p>
            )}
          </div>
          <PublicEventList events={upcoming} />
          <dl className="mt-3 divide-y divide-line">
            <Row label="Designation" value={f.designation} />
            {f.secondary_designation && <Row label="Also" value={f.secondary_designation} />}
            <Row label="Department" value={f.department_name} />
            <Row label="School" value={f.school} />
            <Row label="Qualifications" value={f.qualifications} />
            <Row label="Experience" value={f.experience} />
            <Row label="Specialization" value={f.specialization} />
            <Row label="Cabin" value={f.cabin || f.building ? <span className="inline-flex items-center gap-1.5"><Building2 className="h-4 w-4 text-muted" />{[f.cabin, f.building].filter(Boolean).join(', ')}</span> : null} />
            <Row label="Last confirmed" value={f.confirmed_at ? formatDateTime(f.confirmed_at) + ' IST' : null} />
            <Row label="Public profile" value={f.profile_url ? <a href={f.profile_url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-brand hover:underline">Open profile <ExternalLink className="h-3.5 w-3.5" /></a> : null} />
          </dl>
          <div className="mt-3 flex items-center justify-between text-[12px] text-muted">
            <span>{f.is_demo ? 'Fictional profile for academic demonstration.' : f.source_url ? 'Source: official Aditya University public pages.' : ''}</span>
            <Link to={`/directory/${f.id}`} className="text-brand hover:underline" onClick={() => onOpenChange(false)}>Open full page</Link>
          </div>
        </div>
      </div>
    </Modal>
  );
}

export function ReadOnlyNotice() {
  return (
    <p className="flex items-center gap-2 rounded-lg bg-subtle px-3 py-2 text-[13px] text-ink-2">
      <Lock className="h-4 w-4" /> Read-only — this profile isn't linked to your account, so you can view but not update it.
    </p>
  );
}
