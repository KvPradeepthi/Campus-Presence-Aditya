import Lenis from 'lenis';
import 'lenis/dist/lenis.css';

/**
 * Inertial "butter" scrolling for the whole page (Lenis). Nested scrollers (menus, dialogs,
 * tables, the Ask Campus panel) keep their own native scroll, and visitors who ask for
 * reduced motion get the browser's normal scrolling.
 */
let lenis: Lenis | null = null;

export function startSmoothScroll() {
  if (typeof window === 'undefined' || lenis) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  lenis = new Lenis({
    autoRaf: true,
    duration: 1.1,
    easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
    smoothWheel: true,
    anchors: { offset: -84 },
    allowNestedScroll: true,
    stopInertiaOnNavigate: true,
    prevent: (node) => !!node.closest?.('[role="dialog"], [data-radix-popper-content-wrapper], [data-lenis-prevent], textarea'),
  });
}

/** Jump to the top on route changes without a long glide. */
export function scrollToTop() {
  if (lenis) lenis.scrollTo(0, { immediate: true, force: true });
  else window.scrollTo(0, 0);
}
