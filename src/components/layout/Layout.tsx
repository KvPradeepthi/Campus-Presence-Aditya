import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { DropdownMenu } from 'radix-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell, BookMarked, Bot, CalendarDays, Check, ChevronDown, ChevronRight, Clock3, MessageSquareText, RotateCcw, ClipboardCheck, FileBarChart, HelpCircle, LayoutDashboard, LogOut, Menu, Search, Settings, Shield,
  UserCircle2, UserCog, X, Activity, Wifi, WifiOff, RefreshCw,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { STATUS_META, PICKER_STATUSES } from '@/lib/status';
import { StatusDot } from '@/components/ui';
import { Avatar } from '@/components/faculty/FacultyParts';
import { useFacultyMap, useLiveStatusChannel, usePublishStatus, type LiveState } from '@/features/faculty/api';
import { AskCampusWidget } from '@/components/ai/AskCampus';
import { useScrolled } from '@/lib/useScrolled';
import { Footer, Logo, ScrollChrome, pageMotion } from './PublicShell';
import { DurationDialog, StatusMessageDialog } from '@/components/presence/PresenceDialogs';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { formatDateTime, formatTime } from '@/lib/time';

interface NavItem { to: string; label: string; icon: typeof Bell; show: boolean }

function useNav(): NavItem[] {
  const { isOfficial, isOperator, isAdmin, ctx } = useAuth();
  return [
    { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, show: true },
    { to: '/directory', label: 'Cabin Directory', icon: Search, show: true },
    { to: '/availability', label: 'Update Availability', icon: Activity, show: isOfficial || isAdmin },
    { to: '/calendar', label: 'Calendar', icon: CalendarDays, show: isOfficial },
    { to: '/operator', label: 'My Assigned Officials', icon: UserCog, show: isOperator },
    { to: '/programs', label: 'Placement Programs', icon: ClipboardCheck, show: !!ctx?.can_manage_placements },
    { to: '/reports', label: 'Reports', icon: FileBarChart, show: !!ctx?.can_manage_placements },
    { to: '/bookmarks', label: 'Bookmarks', icon: BookMarked, show: true },
    { to: '/ask-campus', label: 'Ask Campus', icon: Bot, show: true },
    { to: '/admin', label: 'Administration', icon: Shield, show: isAdmin },
    { to: '/help', label: 'Help Center', icon: HelpCircle, show: true },
  ].filter((n) => n.show);
}

function LiveIndicator({ state }: { state: LiveState }) {
  const cfg = {
    live: { icon: Wifi, text: 'Live', cls: 'text-st-available' },
    connecting: { icon: RefreshCw, text: 'Connecting', cls: 'text-muted animate-pulse' },
    reconnecting: { icon: RefreshCw, text: 'Reconnecting', cls: 'text-st-meeting' },
    offline: { icon: WifiOff, text: 'Offline', cls: 'text-st-unavailable' },
  }[state];
  const Icon = cfg.icon;
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full bg-subtle px-2 py-1 text-[12px] font-medium sm:px-2.5', cfg.cls)} role="status" aria-live="polite" title={`Realtime connection: ${cfg.text}`}>
      {state === 'live' ? <span className="pulse-ring grid h-2 w-2 place-items-center rounded-full bg-st-available text-st-available" /> : <Icon className="h-3.5 w-3.5" />}
      <span className="hidden md:inline">{cfg.text}</span>
    </span>
  );
}

function NotificationBell() {
  const { session } = useAuth();
  const qc = useQueryClient();
  const { data: unread = 0 } = useQuery({
    queryKey: ['notifications-unread', session?.user.id],
    enabled: !!session,
    queryFn: async () => {
      const { count } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null);
      return count ?? 0;
    },
  });
  useEffect(() => {
    if (!session) return;
    const ch = supabase
      .channel('my-notifications')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${session.user.id}` }, (p) => {
        qc.invalidateQueries({ queryKey: ['notifications-unread'] });
        qc.invalidateQueries({ queryKey: ['notifications'] });
        const n = p.new as { title: string; body: string | null };
        import('sonner').then(({ toast }) => toast(n.title, { description: n.body ?? undefined, icon: <Bell className="h-4 w-4 text-brand" /> }));
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) new Notification(n.title, { body: n.body ?? undefined, icon: '/logo.svg' });
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [session, qc]);
  return (
    <Link to="/notifications" className="relative rounded-lg p-2 text-ink-2 hover:bg-subtle hover:text-brand" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
      <Bell className="h-5 w-5" />
      <AnimatePresence>
        {unread > 0 && (
          <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-orange px-1 text-[10px] font-bold text-white">
            {unread > 9 ? '9+' : unread}
          </motion.span>
        )}
      </AnimatePresence>
    </Link>
  );
}

const itemCls = 'flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-[14px] outline-none data-[highlighted]:bg-subtle';

function AvatarMenu() {
  const { ctx, isOfficial, isAdmin, isOperator, signOut } = useAuth();
  const navigate = useNavigate();
  const facultyMap = useFacultyMap();
  const publish = usePublishStatus();
  const [dialog, setDialog] = useState<'duration' | 'message' | null>(null);
  const linked = ctx?.linked_faculty_id ? facultyMap.get(ctx.linked_faculty_id) : undefined;
  const p = ctx?.profile;
  if (!p) return <span className="skeleton h-9 w-9 rounded-full" />;
  const roleLabel = isAdmin ? 'Administrator' : isOfficial ? 'Official' : isOperator ? 'Operator' : 'Student';
  const canPresence = isOfficial && !!linked;
  const cur = linked?.effective_status ?? 'unconfirmed';
  const until = linked?.expires_at && cur !== 'unconfirmed' ? linked.expires_at : null;
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger className="flex items-center gap-2 rounded-full p-0.5 pr-2 hover:bg-subtle" aria-label="Open account menu">
          <Avatar name={p.full_name} src={linked?.photo_url ?? p.avatar_url} size={36} status={canPresence ? cur : null} />
          <ChevronDown className="hidden h-4 w-4 text-muted sm:block" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={8} className="glass-card z-50 w-[320px] overflow-hidden rounded-2xl data-[state=open]:animate-[rise_0.22s_cubic-bezier(0.22,1,0.36,1)]">
            <div className="flex items-center justify-between bg-canvas px-4 py-2.5">
              <span className="text-[12px] font-semibold text-ink-2">Campus Presence · {roleLabel}</span>
              <DropdownMenu.Item onSelect={async () => { await signOut(); navigate('/login'); }} className="cursor-pointer rounded px-1.5 py-0.5 text-[12.5px] font-medium text-brand outline-none data-[highlighted]:underline">Sign out</DropdownMenu.Item>
            </div>
            <div className="flex items-center gap-3 px-4 py-4">
              <Avatar name={p.full_name} src={linked?.photo_url ?? p.avatar_url} size={56} status={canPresence ? cur : null} />
              <div className="min-w-0">
                <p className="truncate text-[15px] font-semibold">{p.full_name}</p>
                <p className="truncate text-[12.5px] text-muted">{p.account_type === 'student' ? 'Roll No.' : 'Employee ID'} {p.identifier}</p>
                <DropdownMenu.Item onSelect={() => navigate('/profile')} className="mt-0.5 inline-block cursor-pointer text-[12.5px] font-medium text-brand outline-none data-[highlighted]:underline">View profile</DropdownMenu.Item>
              </div>
            </div>
            {canPresence && linked && (
              <div className="border-t border-line p-1.5">
                <DropdownMenu.Sub>
                  <DropdownMenu.SubTrigger className={cn(itemCls, 'cursor-default')}>
                    <StatusDot status={cur} size={11} />
                    <span className="flex-1">
                      <span className="block font-medium">{STATUS_META[cur].label}</span>
                      {until && <span className="block text-[11.5px] text-muted">Until {new Date(until).getTime() - Date.now() > 86_400_000 ? formatDateTime(until) : formatTime(until)}</span>}
                    </span>
                    <ChevronRight className="h-4 w-4 text-muted" />
                  </DropdownMenu.SubTrigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.SubContent sideOffset={6} className="glass-card z-50 w-56 rounded-xl p-1.5 data-[state=open]:animate-[rise_0.18s_cubic-bezier(0.22,1,0.36,1)]">
                      {PICKER_STATUSES.map((s) => (
                        <DropdownMenu.Item key={s} onSelect={() => publish.mutate({ facultyId: linked.id, status: s, note: linked.status_note ?? undefined })}
                          className={cn(itemCls, cur === s && 'font-semibold')}>
                          <StatusDot status={s} size={11} /> <span className="flex-1">{STATUS_META[s].label}</span>
                          {cur === s && <Check className="h-4 w-4 text-brand" />}
                        </DropdownMenu.Item>
                      ))}
                      <DropdownMenu.Separator className="my-1 h-px bg-line" />
                      <DropdownMenu.Item onSelect={() => setDialog('duration')} className={itemCls}><Clock3 className="h-4 w-4 text-muted" /> Duration…</DropdownMenu.Item>
                      <DropdownMenu.Item disabled={cur === 'unconfirmed'} onSelect={() => publish.mutate({ facultyId: linked.id, status: null })} className={cn(itemCls, 'data-[disabled]:opacity-50')}><RotateCcw className="h-4 w-4 text-muted" /> Reset status</DropdownMenu.Item>
                    </DropdownMenu.SubContent>
                  </DropdownMenu.Portal>
                </DropdownMenu.Sub>
                <DropdownMenu.Item onSelect={() => setDialog('message')} className={itemCls}>
                  <MessageSquareText className="h-4 w-4 text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block">Set status message</span>
                    {linked.status_note && <span className="block truncate text-[11.5px] text-muted">“{linked.status_note}”</span>}
                  </span>
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => navigate('/calendar')} className={itemCls}><CalendarDays className="h-4 w-4 text-muted" /> My calendar</DropdownMenu.Item>
              </div>
            )}
            <div className="border-t border-line p-1.5">
              <DropdownMenu.Item onSelect={() => navigate('/profile')} className={itemCls}><UserCircle2 className="h-4 w-4 text-muted" /> My Profile</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => navigate('/settings')} className={itemCls}><Settings className="h-4 w-4 text-muted" /> Settings</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={async () => { await signOut(); navigate('/login'); }} className={cn(itemCls, 'text-st-unavailable data-[highlighted]:bg-red-50')}><LogOut className="h-4 w-4" /> Sign out</DropdownMenu.Item>
            </div>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {canPresence && linked && (
        <>
          <DurationDialog faculty={linked} open={dialog === 'duration'} onOpenChange={(o) => setDialog(o ? 'duration' : null)} />
          <StatusMessageDialog faculty={linked} open={dialog === 'message'} onOpenChange={(o) => setDialog(o ? 'message' : null)} />
        </>
      )}
    </>
  );
}

export function AppLayout() {
  const nav = useNav();
  const scrolled = useScrolled();
  const live = useLiveStatusChannel();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setMobileOpen(false), [location.pathname]);

  const links = (
    <nav className="flex flex-col gap-0.5" aria-label="Main">
      {nav.map((n) => (
        <NavLink key={n.to} to={n.to} end={n.to === '/dashboard'}
          className={({ isActive }) => cn('group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] font-medium transition-colors duration-300', isActive ? 'text-white' : 'text-ink-2 hover:bg-subtle hover:text-navy')}>
          {({ isActive }) => (
            <>
              {isActive && (
                <motion.span layoutId="nav-active" className="absolute inset-0 -z-0 rounded-xl bg-navy ring-1 ring-inset ring-gold/25 shadow-[0_8px_20px_-12px_rgb(0_0_0/0.5),inset_0_1px_0_rgb(255_255_255/0.12)]" transition={{ type: 'spring', stiffness: 420, damping: 34 }}>
                  <span className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-gold" />
                </motion.span>
              )}
              <n.icon className="relative h-[18px] w-[18px] opacity-90 transition-transform duration-300 group-hover:scale-110" />
              <span className="relative">{n.label}</span>
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <ScrollChrome />
      <div aria-hidden className="aurora" />
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:p-2">Skip to content</a>
      <header className={cn('sticky top-0 z-40 border-b transition-all duration-500', scrolled ? 'glass !rounded-none !border-x-0 !border-t-0 border-white/60' : 'border-line bg-white')}>
        <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-3 px-4 sm:px-6">
          <button className="rounded-lg p-2 text-ink-2 hover:bg-subtle lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu className="h-5 w-5" /></button>
          <Logo compact />
          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            <LiveIndicator state={live} />
            <Link to="/directory" className="rounded-lg p-2 text-ink-2 hover:bg-subtle hover:text-brand" aria-label="Search faculty"><Search className="h-5 w-5" /></Link>
            <NotificationBell />
            <AvatarMenu />
          </div>
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-[1440px] flex-1">
        <aside className="sticky top-16 hidden h-[calc(100dvh-64px)] w-60 shrink-0 overflow-y-auto border-r border-line bg-white px-3 py-5 lg:block">
          <p className="mb-2 px-3 text-[10.5px] font-bold uppercase tracking-[0.18em] text-muted">Menu</p>
          {links}
        </aside>
        <AnimatePresence>
          {mobileOpen && (
            <>
              <motion.div className="fixed inset-0 z-50 bg-navy/40 lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMobileOpen(false)} />
              <motion.aside className="glass-card fixed inset-y-0 left-0 z-50 w-72 overflow-y-auto !rounded-none p-4 lg:hidden" initial={{ x: -300 }} animate={{ x: 0 }} exit={{ x: -300 }} transition={{ type: 'spring', damping: 30, stiffness: 300 }}>
                <div className="mb-4 flex items-center justify-between"><Logo /><button onClick={() => setMobileOpen(false)} className="rounded-lg p-2 hover:bg-subtle" aria-label="Close navigation"><X className="h-5 w-5" /></button></div>
                {links}
              </motion.aside>
            </>
          )}
        </AnimatePresence>
        <main id="main" className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <ErrorBoundary>
            <motion.div key={location.pathname} {...pageMotion}>
              <Outlet />
            </motion.div>
          </ErrorBoundary>
        </main>
      </div>
      <AskCampusWidget />
      <Footer />
    </div>
  );
}
