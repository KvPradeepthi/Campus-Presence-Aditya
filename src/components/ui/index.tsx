import { forwardRef, useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Dialog as RDialog } from 'radix-ui';
import { AnimatePresence, animate, motion, useMotionValue, useTransform } from 'motion/react';
import { Loader2, X, Inbox } from 'lucide-react';
import { cn } from '@/lib/utils';
import { STATUS_META, ATTENDANCE_META, type EffectiveStatus } from '@/lib/status';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'gold';
const VARIANTS: Record<Variant, string> = {
  primary: 'glass-navy glass-sheen text-white hover:brightness-110',
  secondary: 'bg-white text-ink border border-line hover:border-navy/30 hover:text-navy',
  ghost: 'text-ink-2 hover:bg-subtle hover:text-ink',
  danger: 'bg-st-unavailable text-white hover:bg-red-700',
  gold: 'glass-sheen bg-gold text-navy hover:bg-[#C9A55C] shadow-sm',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'sm' | 'md' | 'lg' | 'icon';
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'inline-flex select-none items-center justify-center gap-2 rounded-lg font-medium tracking-[0.02em] transition duration-150 active:scale-[0.98] disabled:opacity-60 disabled:active:scale-100',
        size === 'sm' && 'h-8 px-3 text-[13px]',
        size === 'md' && 'h-10 px-4 text-[14px]',
        size === 'lg' && 'h-12 px-6 text-[15px]',
        size === 'icon' && 'h-9 w-9',
        VARIANTS[variant],
        className,
      )}
      {...rest}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
});

export function StatusDot({ status, size = 10, ring = false }: { status: EffectiveStatus; size?: number; ring?: boolean }) {
  return (
    <motion.span
      key={status}
      initial={{ scale: 0.6, opacity: 0.4 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: 0.2 }}
      aria-hidden
      className={cn('inline-block shrink-0 rounded-full', ring && 'ring-2 ring-white')}
      style={{ width: size, height: size, background: STATUS_META[status].color }}
    />
  );
}

export function StatusBadge({ status, className }: { status: EffectiveStatus; className?: string }) {
  const m = STATUS_META[status];
  return (
    <span
      className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold', className)}
      style={{ background: m.bg, color: m.fg }}
    >
      <StatusDot status={status} size={8} />
      {m.label}
      <span className="sr-only">availability status</span>
    </span>
  );
}

export function AttendanceBadge({ status }: { status: 'present' | 'absent' | null }) {
  const m = ATTENDANCE_META[status ?? 'unmarked'];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold" style={{ background: m.bg, color: m.fg }}>
      <span className="h-2 w-2 rounded-full" style={{ background: m.color }} aria-hidden />
      {m.label}
    </span>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('card', className)}>{children}</div>;
}

/** Counts up from 0 to `value` when it first appears (instant when reduced motion is on). */
export function CountUp({ value, duration = 0.9 }: { value: number; duration?: number }) {
  const mv = useMotionValue(0);
  const text = useTransform(mv, (v) => Math.round(v).toLocaleString('en-IN'));
  useEffect(() => {
    const c = animate(mv, value, { duration, ease: [0.22, 1, 0.36, 1] });
    return () => c.stop();
  }, [mv, value, duration]);
  return <motion.span>{text}</motion.span>;
}

export function StatCard({ label, value, hint, icon, accent = '#1F4D3A' }: { label: string; value: ReactNode; hint?: ReactNode; icon?: ReactNode; accent?: string }) {
  return (
    <div className="card lift group relative h-full overflow-hidden p-4 sm:p-5">
      <div className="absolute inset-y-4 left-0 w-[3px] rounded-r-full" style={{ background: accent }} />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11.5px] font-medium uppercase tracking-[0.16em] text-muted">{label}</p>
          <p className="mt-1.5 font-display text-[38px] font-semibold leading-none text-navy tabular-nums lining-nums">{typeof value === 'number' ? <CountUp value={value} /> : value}</p>
          {hint && <p className="mt-2 text-[12px] text-muted">{hint}</p>}
        </div>
        {icon && <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-rotate-6 group-hover:scale-110" style={{ background: accent + '14', color: accent }}>{icon}</div>}
      </div>
    </div>
  );
}

export function EmptyState({ title, description, action, icon }: { title: string; description?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 grid h-12 w-12 place-items-center rounded-full bg-sky text-brand">{icon ?? <Inbox className="h-6 w-6" />}</div>
      <h3 className="text-[19px] font-semibold">{title}</h3>
      {description && <p className="mt-1 max-w-md text-[14px] text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = (error as { message?: string })?.message ?? 'Request failed';
  return (
    <div role="alert" className="card border-red-200 bg-red-50/60 p-5 text-[14px] text-red-800">
      <p className="font-semibold">We couldn't load this data.</p>
      <p className="mt-1 text-red-700">{msg}</p>
      {onRetry && <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export { Spinner } from './Spinner';

export function PageHeader({ title, description, actions, eyebrow }: { title: string; description?: ReactNode; actions?: ReactNode; eyebrow?: string }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow && <p className="eyebrow mb-2">{eyebrow}</p>}
        <h1 className="page-title">{title}</h1>
        {description && <p className="mt-1.5 text-[14px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Modal({ open, onOpenChange, title, description, children, wide }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; children: ReactNode; wide?: boolean }) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <RDialog.Portal forceMount>
            <RDialog.Overlay asChild forceMount>
              <motion.div className="fixed inset-0 z-50 bg-navy/30 backdrop-blur-md" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />
            </RDialog.Overlay>
            <RDialog.Content asChild forceMount>
              <motion.div
                className={cn('glass-card fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[calc(100vw-24px)] overflow-y-auto rounded-3xl p-5 sm:p-6', wide ? 'max-w-3xl' : 'max-w-lg')}
                initial={{ opacity: 0, scale: 0.92, x: '-50%', y: '-46%', filter: 'blur(6px)' }}
                animate={{ opacity: 1, scale: 1, x: '-50%', y: '-50%', filter: 'blur(0px)' }}
                exit={{ opacity: 0, scale: 0.96, x: '-50%', y: '-48%', filter: 'blur(4px)' }}
                transition={{ type: 'spring', damping: 26, stiffness: 320, mass: 0.8 }}
              >
                <div className="mb-4 flex items-start justify-between gap-4">
                  <div>
                    <RDialog.Title className="text-[18px] font-semibold">{title}</RDialog.Title>
                    {description ? <RDialog.Description className="mt-0.5 text-[13px] text-muted">{description}</RDialog.Description> : <RDialog.Description className="sr-only">{title}</RDialog.Description>}
                  </div>
                  <RDialog.Close className="rounded-lg p-1.5 text-muted hover:bg-subtle hover:text-ink" aria-label="Close">
                    <X className="h-5 w-5" />
                  </RDialog.Close>
                </div>
                {children}
              </motion.div>
            </RDialog.Content>
          </RDialog.Portal>
        )}
      </AnimatePresence>
    </RDialog.Root>
  );
}

export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel = 'Confirm', onConfirm, loading, danger }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string; confirmLabel?: string; onConfirm: () => void; loading?: boolean; danger?: boolean;
}) {
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={title}>
      <p className="text-[14px] text-ink-2">{description}</p>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </Modal>
  );
}

export function Field({ label, error, children, hint, htmlFor }: { label: string; error?: string; children: ReactNode; hint?: string; htmlFor?: string }) {
  return (
    <div>
      <label className="label" htmlFor={htmlFor}>{label}</label>
      {children}
      {error ? <p className="mt-1 text-[12px] font-medium text-st-unavailable" role="alert">{error}</p> : hint ? <p className="mt-1 text-[12px] text-muted">{hint}</p> : null}
    </div>
  );
}
