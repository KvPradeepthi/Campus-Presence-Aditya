import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage, supabase } from '@/lib/supabase';
import { effectiveStatus, type AvailabilityStatus, type EffectiveStatus } from '@/lib/status';
import { useAuth } from '@/contexts/AuthContext';

export interface Faculty {
  id: string;
  full_name: string;
  display_name: string;
  designation: string;
  secondary_designation: string | null;
  department_id: string | null;
  department_code: string | null;
  department_name: string | null;
  school: string | null;
  photo_url: string | null;
  qualifications: string | null;
  experience: string | null;
  specialization: string | null;
  cabin: string | null;
  building: string | null;
  profile_url: string | null;
  public_email: string | null;
  public_phone: string | null;
  seniority_rank: number;
  is_senior_official: boolean;
  is_hod: boolean;
  is_dean: boolean;
  is_demo: boolean;
  search_text: string;
  source_url: string | null;
  effective_status: EffectiveStatus;
  status_note: string | null;
  expected_return: string | null;
  confirmed_at: string | null;
  expires_at: string | null;
  status_updated_at: string | null;
  set_via: string | null;
  status_version: number;
  // client-side raw status for local expiry evaluation
  raw_status?: AvailabilityStatus | null;
}

export const DIRECTORY_KEY = ['faculty-directory'] as const;

async function fetchDirectory(): Promise<Faculty[]> {
  const all: Faculty[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('faculty_directory').select('*').order('seniority_rank').order('display_name').range(from, from + 999);
    if (error) throw error;
    all.push(...(data as Faculty[]).map((f) => ({ ...f, raw_status: f.effective_status === 'unconfirmed' ? null : (f.effective_status as AvailabilityStatus) })));
    if (!data || data.length < 1000) break;
  }
  return all;
}

/** Whole directory (≈460 rows, ~150 KB) cached once and kept live by a single shared realtime channel. */
export function useDirectory() {
  const { session } = useAuth();
  const q = useQuery({ queryKey: DIRECTORY_KEY, queryFn: fetchDirectory, enabled: !!session, staleTime: 5 * 60_000 });
  // Re-evaluate expiry locally so an open page flips to Unconfirmed at 5 PM even before the server event arrives.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const next = (q.data ?? []).map((f) => (f.expires_at ? new Date(f.expires_at).getTime() : Infinity)).filter((t) => t > Date.now());
    const soonest = next.length ? Math.min(...next) : Infinity;
    const wait = Math.min(Math.max(soonest - Date.now() + 500, 1000), 60_000);
    const t = setTimeout(() => setTick((n) => n + 1), wait);
    return () => clearTimeout(t);
  }, [q.data, tick]);
  const data = useMemo(() => {
    void tick;
    return q.data?.map((f) => ({ ...f, effective_status: effectiveStatus(f.raw_status ?? null, f.expires_at) }));
  }, [q.data, tick]);
  return { ...q, data };
}

export function useFacultyMap() {
  const { data } = useDirectory();
  return useMemo(() => new Map((data ?? []).map((f) => [f.id, f])), [data]);
}

interface StatusRow {
  faculty_id: string;
  status: AvailabilityStatus | null;
  note: string | null;
  expected_return: string | null;
  confirmed_at: string | null;
  expires_at: string | null;
  updated_at: string;
  set_via: string | null;
  version: number;
}

export function applyStatusRow(qc: QueryClient, row: StatusRow) {
  qc.setQueryData<Faculty[]>(DIRECTORY_KEY, (prev) =>
    prev?.map((f) => {
      if (f.id !== row.faculty_id || f.status_version > row.version) return f; // ignore stale/out-of-order events
      const eff = effectiveStatus(row.status, row.expires_at);
      return {
        ...f,
        raw_status: row.status,
        effective_status: eff,
        status_note: eff === 'unconfirmed' ? null : row.note,
        expected_return: eff === 'unconfirmed' ? null : row.expected_return,
        confirmed_at: row.confirmed_at,
        expires_at: row.expires_at,
        status_updated_at: row.updated_at,
        set_via: row.set_via,
        status_version: row.version,
      };
    }),
  );
}

export type LiveState = 'connecting' | 'live' | 'reconnecting' | 'offline';

/** One app-wide realtime subscription for canonical faculty status. Refetches after reconnect. */
export function useLiveStatusChannel(): LiveState {
  const qc = useQueryClient();
  const { session } = useAuth();
  const [state, setState] = useState<LiveState>('connecting');
  useEffect(() => {
    if (!session) return;
    let wasLive = false;
    const channel = supabase
      .channel('faculty-status')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'faculty_current_status' }, (payload) => {
        if (payload.new && 'faculty_id' in payload.new) applyStatusRow(qc, payload.new as StatusRow);
        qc.invalidateQueries({ queryKey: ['status-history'] });
      })
      .subscribe((s) => {
        if (s === 'SUBSCRIBED') {
          if (wasLive) qc.invalidateQueries({ queryKey: DIRECTORY_KEY });
          wasLive = true;
          setState('live');
        } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') setState(navigator.onLine ? 'reconnecting' : 'offline');
      });
    const onOffline = () => setState('offline');
    const onOnline = () => {
      setState('reconnecting');
      qc.invalidateQueries({ queryKey: DIRECTORY_KEY });
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      supabase.removeChannel(channel);
    };
  }, [qc, session]);
  return state;
}

/** Publish to the canonical database row. Success is shown only after the database confirms. */
export function usePublishStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { facultyId: string; status: AvailabilityStatus | null; note?: string; expectedReturn?: string; until?: string | null }) => {
      const { data, error } = v.status
        ? await supabase.rpc('publish_faculty_status', { p_faculty_id: v.facultyId, p_status: v.status, p_note: v.note ?? null, p_expected_return: v.expectedReturn ?? null, p_until: v.until ?? null })
        : await supabase.rpc('clear_faculty_status', { p_faculty_id: v.facultyId });
      if (error) throw error;
      return data as StatusRow & { effective_status: EffectiveStatus };
    },
    onSuccess: (row, v) => {
      applyStatusRow(qc, { ...row, faculty_id: v.facultyId, updated_at: new Date().toISOString(), note: row.note ?? null, expected_return: row.expected_return ?? null, expires_at: row.expires_at ?? null, set_via: row.set_via ?? null });
      qc.invalidateQueries({ queryKey: ['status-history'] });
      qc.invalidateQueries({ queryKey: ['my-status-updates'] });
      toast.success(v.status ? 'Availability published to everyone' : 'Status cleared', { description: v.status ? 'Students and staff now see this update live.' : undefined });
    },
    onError: (e) => toast.error('Update failed', { description: errorMessage(e) }),
  });
}

/** Status message only (shown next to the current status until it expires). */
export function useSetStatusNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { facultyId: string; note: string | null }) => {
      const { data, error } = await supabase.rpc('set_faculty_status_note', { p_faculty_id: v.facultyId, p_note: v.note });
      if (error) throw error;
      return data as StatusRow;
    },
    onSuccess: (row, v) => {
      applyStatusRow(qc, { ...row, faculty_id: v.facultyId, updated_at: new Date().toISOString() });
      toast.success(v.note ? 'Status message updated' : 'Status message cleared');
    },
    onError: (e) => toast.error('Could not update the message', { description: errorMessage(e) }),
  });
}

export function useBookmarks() {
  const { session } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['bookmarks', session?.user.id],
    enabled: !!session,
    queryFn: async () => {
      const { data, error } = await supabase.from('faculty_bookmarks').select('faculty_id');
      if (error) throw error;
      return new Set(data.map((r) => r.faculty_id as string));
    },
  });
  const toggle = useMutation({
    mutationFn: async (facultyId: string) => {
      const has = q.data?.has(facultyId);
      const { error } = has
        ? await supabase.from('faculty_bookmarks').delete().eq('faculty_id', facultyId)
        : await supabase.from('faculty_bookmarks').insert({ faculty_id: facultyId, user_id: session!.user.id });
      if (error) throw error;
      return !has;
    },
    onSuccess: (added) => {
      qc.invalidateQueries({ queryKey: ['bookmarks'] });
      toast.success(added ? 'Added to bookmarks' : 'Removed from bookmarks');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return { ids: q.data ?? new Set<string>(), toggle };
}

export function useSubscriptions() {
  const { session } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['subscriptions', session?.user.id],
    enabled: !!session,
    queryFn: async () => {
      const { data, error } = await supabase.from('availability_subscriptions').select('faculty_id');
      if (error) throw error;
      return new Set(data.map((r) => r.faculty_id as string));
    },
  });
  const toggle = useMutation({
    mutationFn: async (facultyId: string) => {
      const has = q.data?.has(facultyId);
      const { error } = has
        ? await supabase.from('availability_subscriptions').delete().eq('faculty_id', facultyId)
        : await supabase.from('availability_subscriptions').insert({ faculty_id: facultyId, user_id: session!.user.id });
      if (error) throw error;
      return !has;
    },
    onSuccess: (added) => {
      qc.invalidateQueries({ queryKey: ['subscriptions'] });
      toast.success(added ? "You'll be notified when they become available" : 'Notifications turned off');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return { ids: q.data ?? new Set<string>(), toggle };
}

export function useRecentlyViewed() {
  const { session } = useAuth();
  return useQuery({
    queryKey: ['recently-viewed', session?.user.id],
    enabled: !!session,
    queryFn: async () => {
      const { data, error } = await supabase.from('recently_viewed_faculty').select('faculty_id, viewed_at').order('viewed_at', { ascending: false }).limit(8);
      if (error) throw error;
      return data.map((r) => r.faculty_id as string);
    },
  });
}
