import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const supabaseConfigured = Boolean(url && key);

/** Browser client. Publishable key only — every table is protected by Row Level Security. */
export const supabase = createClient(url ?? 'http://localhost:54321', key ?? 'missing-key', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'campus-presence-auth' },
  realtime: { params: { eventsPerSecond: 10 } },
});

/** Friendly message from a Supabase/PostgREST error. */
export function errorMessage(err: unknown): string {
  if (!err) return 'Something went wrong';
  if (typeof err === 'string') return err;
  const e = err as { message?: string; code?: string };
  if (e.code === '42501') return e.message?.includes('authorised') ? e.message : 'You are not authorised to perform this action.';
  if (e.message?.includes('Failed to fetch')) return 'Network error — check your connection and try again.';
  if (e.message === 'Invalid login credentials') return 'Incorrect identifier or password.';
  return e.message ?? 'Something went wrong';
}
