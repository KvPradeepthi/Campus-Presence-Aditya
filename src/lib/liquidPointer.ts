// Moves the specular highlight of liquid-glass surfaces towards the pointer.
// One passive document listener for the whole app; writes two CSS custom properties
// (--mx / --my, registered with @property so they animate smoothly) on the glass element
// under the pointer, and lets the previous one drift back to its resting light.
const GLASS = '.glass, .glass-clear, .glass-navy, .glass-panel, .glass-card';

export function startLiquidPointer() {
  if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  if (!window.matchMedia('(hover: hover)').matches) return () => {};
  let current: HTMLElement | null = null;
  let frame = 0;
  let last: PointerEvent | null = null;

  const release = (el: HTMLElement | null) => { if (el) { el.style.removeProperty('--mx'); el.style.removeProperty('--my'); } };
  const apply = () => {
    frame = 0;
    if (!last) return;
    const el = (last.target as Element | null)?.closest?.(GLASS) as HTMLElement | null;
    if (el !== current) { release(current); current = el; }
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${(((last.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
    el.style.setProperty('--my', `${(((last.clientY - r.top) / r.height) * 100).toFixed(1)}%`);
  };
  const onMove = (e: PointerEvent) => { last = e; if (!frame) frame = requestAnimationFrame(apply); };
  const onLeave = () => { release(current); current = null; };

  document.addEventListener('pointermove', onMove, { passive: true });
  document.documentElement.addEventListener('pointerleave', onLeave);
  return () => {
    document.removeEventListener('pointermove', onMove);
    document.documentElement.removeEventListener('pointerleave', onLeave);
    cancelAnimationFrame(frame);
  };
}
