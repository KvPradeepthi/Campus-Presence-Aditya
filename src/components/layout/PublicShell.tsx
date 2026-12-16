import { useEffect, useState, type ReactNode } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { AnimatePresence, motion, useScroll, useSpring } from 'motion/react';
import { Menu, X } from 'lucide-react';
import { scrollToTop } from '@/lib/smoothScroll';
import { cn } from '@/lib/utils';
import { useScrolled } from '@/lib/useScrolled';
import { BrandMark } from './BrandMark';

// Public pages only need this light shell; the signed-in AppLayout (menus, dialogs, live data)
// lives in Layout.tsx and is loaded on demand after sign-in.

export function Logo({ light = false, compact = false }: { light?: boolean; compact?: boolean }) {
  return (
    <Link to="/" className="group flex items-center gap-2.5" aria-label="Campus Presence home">
      <BrandMark size={34} light={light} className="drop-shadow-[0_4px_10px_rgb(22_58_44/0.35)] transition-transform duration-500 ease-[var(--ease-apple)] group-hover:-rotate-6 group-hover:scale-105" />
      <span className={cn('leading-none', compact && 'hidden sm:block')}>
        <span className={cn('block whitespace-nowrap font-display text-[21px] font-semibold tracking-[-0.005em]', light ? 'text-white' : 'text-ink')}>Campus Presence</span>
        <span className={cn('mt-1 block whitespace-nowrap text-[9.5px] font-medium uppercase tracking-[0.24em]', light ? 'text-white/60' : 'text-muted')}>Aditya University</span>
      </span>
    </Link>
  );
}

export function Footer() {
  return (
    <footer className="mt-auto border-t border-line bg-subtle text-[12.5px] text-muted">
      <div className="mx-auto grid max-w-[1100px] gap-6 px-4 py-10 sm:px-6 md:grid-cols-[1.2fr_1.4fr] md:items-center">
        <div>
          <Logo />
          <p className="mt-3 max-w-md leading-relaxed">Academic project. Not an official university service.</p>
        </div>
        <nav className="flex flex-wrap gap-x-5 gap-y-2 md:justify-end" aria-label="Footer">
          <Link to="/help" className="transition hover:text-ink">Help Center</Link>
          <Link to="/help#report" className="transition hover:text-ink">Report a problem</Link>
          <Link to="/privacy" className="transition hover:text-ink">Privacy Policy</Link>
          <Link to="/terms" className="transition hover:text-ink">Terms of Use</Link>
          <Link to="/login" className="transition hover:text-ink">Sign in</Link>
        </nav>
      </div>
      <div className="border-t border-line">
        <p className="mx-auto max-w-[1100px] px-4 py-4 text-center text-[12.5px] font-medium text-ink-2 sm:px-6">
          Developed and maintained by Veera Pradeepthi Kamichetty
        </p>
      </div>
    </footer>
  );
}

/** Thin green→brass reading-progress line plus scroll-to-top on every route change. */
export function ScrollChrome() {
  const { pathname } = useLocation();
  useEffect(() => { scrollToTop(); }, [pathname]);
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, { stiffness: 220, damping: 32, mass: 0.25 });
  return <motion.div aria-hidden className="scroll-progress" style={{ scaleX }} />;
}

export const pageMotion = {
  initial: { opacity: 0, y: 10, filter: 'blur(4px)' },
  // filter is cleared afterwards so it never becomes a backdrop root for the glass inside.
  animate: { opacity: 1, y: 0, filter: 'blur(0px)', transitionEnd: { filter: 'none' } },
  transition: { duration: 0.6, ease: [0.28, 0.11, 0.32, 1] as const },
};

export function PublicLayout({ children }: { children?: ReactNode }) {
  const scrolled = useScrolled();
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => { setMenuOpen(false); }, [pathname]);

  return (
    <div className="flex min-h-dvh flex-col">
      <ScrollChrome />
      {/* At the top: a plain white bar. Once you scroll it lifts into a floating liquid-glass pill. */}
      <header className={cn('sticky top-0 z-40 transition-[padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]', scrolled ? 'px-3 pt-2.5 sm:px-6' : 'px-0 pt-0')}>
        <div className={cn('mx-auto flex items-center justify-between transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
          scrolled ? 'glass h-[60px] max-w-6xl rounded-full px-4 sm:px-5' : 'h-[72px] max-w-[1920px] border-b border-line/60 bg-canvas px-4 sm:px-[max(1.5rem,calc((100vw-80rem)/2+1.5rem))]')}>
          <Logo />
          <nav className="hidden items-center gap-1 sm:flex sm:gap-2" aria-label="Primary">
            <Link to="/help" className="rounded-full px-4 py-2 text-[14px] font-medium text-ink-2 transition hover:text-brand">How it works</Link>
            <Link to="/login" className={cn('whitespace-nowrap rounded-full px-4 py-2 text-[14px] font-semibold text-navy transition', scrolled ? 'hover:bg-white/60' : 'hover:bg-subtle')}>Sign in</Link>
            <Link to="/register" className="glass-navy glass-sheen whitespace-nowrap rounded-full px-5 py-2 text-[14px] font-medium text-white transition hover:brightness-110">Create account</Link>
          </nav>
          <div className="flex items-center gap-1.5 sm:hidden">
            <Link to="/login" className="whitespace-nowrap rounded-full px-3 py-1.5 text-[13.5px] font-semibold text-navy hover:bg-subtle">Sign in</Link>
            <button type="button" onClick={() => setMenuOpen((o) => !o)} className="rounded-lg p-2 text-ink-2 hover:bg-subtle" aria-expanded={menuOpen} aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}>
              {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>
        <AnimatePresence>
          {menuOpen && (
            <motion.nav initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} aria-label="Mobile primary"
              className="glass-card mx-3 mt-2 flex flex-col gap-1 rounded-2xl p-3 sm:hidden">
              <Link to="/register" className="rounded-xl bg-navy px-4 py-2.5 text-center text-[14px] font-medium text-white">Create account</Link>
              <Link to="/login" className="rounded-xl px-4 py-2 text-[14px] font-medium text-ink hover:bg-subtle">Sign in</Link>
              <Link to="/help" className="rounded-xl px-4 py-2 text-[14px] font-medium text-ink-2 hover:bg-subtle">How it works &amp; Help</Link>
              <Link to="/forgot-password" className="rounded-xl px-4 py-2 text-[14px] font-medium text-ink-2 hover:bg-subtle">Forgot password</Link>
            </motion.nav>
          )}
        </AnimatePresence>
      </header>
      <main className="flex-1"><motion.div key={pathname} {...pageMotion}>{children ?? <Outlet />}</motion.div></main>
      <Footer />
    </div>
  );
}
