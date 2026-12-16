import { useEffect, useState } from 'react';
import { Button, Field, Modal, StatusDot } from '@/components/ui';
import { cn } from '@/lib/utils';
import { PICKER_STATUSES, STATUS_META, type AvailabilityStatus } from '@/lib/status';
import { DURATION_PRESETS, formatDateTime, formatTime, statusUntil, type DurationPreset } from '@/lib/time';
import { toDateInput, toTimeInput, addMinutes } from '@/lib/calendar';
import { usePublishStatus, useSetStatusNote, type Faculty } from '@/features/faculty/api';

/** Teams "Duration": pick a status and how long it should stay before resetting. */
export function DurationDialog({ faculty, open, onOpenChange }: { faculty: Faculty; open: boolean; onOpenChange: (o: boolean) => void }) {
  const publish = usePublishStatus();
  const [status, setStatus] = useState<AvailabilityStatus>('in_meeting');
  const [preset, setPreset] = useState<DurationPreset>('1h');
  const [custom, setCustom] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStatus(faculty.effective_status === 'unconfirmed' ? 'available' : faculty.effective_status);
    setPreset('1h'); setError(null);
    const d = addMinutes(new Date(), 120);
    setCustom(`${toDateInput(d)}T${toTimeInput(d)}`);
  }, [open, faculty.effective_status]);

  const until = statusUntil(preset, custom);
  const submit = () => {
    if (preset === 'custom') {
      const t = new Date(custom).getTime();
      if (!custom || t <= Date.now() + 60_000) return setError('Pick a time in the future.');
      if (t > Date.now() + 14 * 86_400_000) return setError('A status can last at most 14 days.');
    }
    publish.mutate({ facultyId: faculty.id, status, note: faculty.status_note ?? undefined, until }, { onSuccess: () => onOpenChange(false) });
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Set status duration" description="Your status resets to Unconfirmed when the time is up.">
      <div className="space-y-5">
        <div>
          <p className="label">Status</p>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2" role="radiogroup" aria-label="Status">
            {PICKER_STATUSES.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={status === s} onClick={() => setStatus(s)}
                className={cn('flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-[14px] transition', status === s ? 'border-navy bg-white ring-1 ring-navy' : 'border-line hover:border-navy/30')}>
                <StatusDot status={s} size={11} /> {STATUS_META[s].label}
              </button>
            ))}
          </div>
        </div>
        <Field label="Reset status after" htmlFor="dur-preset">
          <select id="dur-preset" className="input" value={preset} onChange={(e) => { setPreset(e.target.value as DurationPreset); setError(null); }}>
            {DURATION_PRESETS.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </Field>
        {preset === 'custom' && (
          <Field label="Until" htmlFor="dur-custom">
            <input id="dur-custom" type="datetime-local" className="input" value={custom} onChange={(e) => { setCustom(e.target.value); setError(null); }} />
          </Field>
        )}
        <p className="rounded-lg bg-canvas px-3 py-2 text-[13px] text-ink-2">
          Shows as <strong>{STATUS_META[status].label}</strong> until{' '}
          <strong>{until ? (new Date(until).toDateString() === new Date().toDateString() ? formatTime(until) : formatDateTime(until)) : 'today’s 5:00 PM reset'}</strong>.
        </p>
        {error && <p className="text-[13px] font-medium text-st-unavailable" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} loading={publish.isPending}>Done</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Teams "Set status message". */
export function StatusMessageDialog({ faculty, open, onOpenChange }: { faculty: Faculty; open: boolean; onOpenChange: (o: boolean) => void }) {
  const setNote = useSetStatusNote();
  const [text, setText] = useState('');
  useEffect(() => { if (open) setText(faculty.status_note ?? ''); }, [open, faculty.status_note]);
  const noStatus = faculty.effective_status === 'unconfirmed';
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Set status message" description="Students and staff see this next to your status.">
      <div className="space-y-4">
        <div>
          <textarea className="input resize-none" rows={3} maxLength={140} autoFocus value={text} onChange={(e) => setText(e.target.value)}
            placeholder="e.g. In the HoD cabin after 2 PM — walk in for project reviews" aria-label="Status message" disabled={noStatus} />
          <p className="mt-1 text-right text-[12px] text-muted">{text.length}/140</p>
        </div>
        {noStatus && <p className="rounded-lg bg-gold-soft px-3 py-2 text-[13px] text-ink-2">Set a status first — the message is shown alongside it and clears when the status resets.</p>}
        <div className="flex items-center justify-between gap-2">
          {faculty.status_note ? <Button variant="ghost" onClick={() => setNote.mutate({ facultyId: faculty.id, note: null }, { onSuccess: () => onOpenChange(false) })}>Clear message</Button> : <span />}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button disabled={noStatus} loading={setNote.isPending} onClick={() => setNote.mutate({ facultyId: faculty.id, note: text.trim() || null }, { onSuccess: () => onOpenChange(false) })}>Save</Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
