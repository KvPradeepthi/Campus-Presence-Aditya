import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage, supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import type { AvailabilityStatus } from '@/lib/status';

export type EventCategory = 'meeting' | 'class' | 'event' | 'deadline' | 'leave' | 'personal';

export interface CalendarEvent {
  id: string;
  owner_id: string;
  faculty_id: string | null;
  title: string;
  description: string | null;
  location: string | null;
  category: EventCategory;
  starts_at: string;
  ends_at: string;
  all_day: boolean;
  visibility: 'private' | 'public';
  auto_status: AvailabilityStatus | null;
  status_applied: boolean;
}

export type EventInput = Pick<CalendarEvent, 'title' | 'description' | 'location' | 'category' | 'starts_at' | 'ends_at' | 'all_day' | 'visibility' | 'auto_status'>;

export interface PublicEvent { id: string; faculty_id: string; title: string; location: string | null; category: EventCategory; starts_at: string; ends_at: string; all_day: boolean }

export const CATEGORY_META: Record<EventCategory, { label: string; color: string; bg: string; defaultStatus: AvailabilityStatus | null }> = {
  meeting: { label: 'Meeting', color: '#1F4D3A', bg: '#E4EEE1', defaultStatus: 'in_meeting' },
  class: { label: 'Class / lecture', color: '#3E6B5A', bg: '#E2ECE6', defaultStatus: 'unavailable' },
  event: { label: 'Campus event', color: '#A9823A', bg: '#F3EAD3', defaultStatus: 'unavailable' },
  deadline: { label: 'Deadline', color: '#7A2E2E', bg: '#F3E0DC', defaultStatus: null },
  leave: { label: 'Leave', color: '#6B6F66', bg: '#ECEAE3', defaultStatus: 'on_leave' },
  personal: { label: 'Personal', color: '#5B4A6E', bg: '#ECE7EF', defaultStatus: null },
};

const COLS = 'id, owner_id, faculty_id, title, description, location, category, starts_at, ends_at, all_day, visibility, auto_status, status_applied';

/** The signed-in official's own events overlapping [from, to). */
export function useMyEvents(from: Date, to: Date) {
  const { session } = useAuth();
  return useQuery({
    queryKey: ['my-events', session?.user.id, from.toISOString(), to.toISOString()],
    enabled: !!session,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const { data, error } = await supabase.from('official_events').select(COLS)
        .eq('owner_id', session!.user.id)
        .lt('starts_at', to.toISOString()).gt('ends_at', from.toISOString())
        .order('starts_at');
      if (error) throw error;
      return data as CalendarEvent[];
    },
  });
}

/** Next public events on a faculty member's profile (visible to every signed-in user). */
export function usePublicEvents(facultyId: string | undefined, limit = 3) {
  return useQuery({
    queryKey: ['public-events', facultyId],
    enabled: !!facultyId,
    queryFn: async () => {
      const { data, error } = await supabase.from('faculty_public_events').select('*')
        .eq('faculty_id', facultyId!).gt('ends_at', new Date().toISOString())
        .order('starts_at').limit(limit);
      if (error) throw error;
      return data as PublicEvent[];
    },
  });
}

export function useSaveEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input }: { id?: string; input: EventInput }) => {
      const q = id
        ? supabase.from('official_events').update(input).eq('id', id).select(COLS).single()
        : supabase.from('official_events').insert(input as EventInput & { owner_id?: string }).select(COLS).single();
      const { data, error } = await q;
      if (error) throw error;
      return data as CalendarEvent;
    },
    onSuccess: (_, v) => {
      qc.invalidateQueries({ queryKey: ['my-events'] });
      qc.invalidateQueries({ queryKey: ['public-events'] });
      toast.success(v.id ? 'Event updated' : 'Event added to your calendar');
    },
    onError: (e) => toast.error('Could not save the event', { description: errorMessage(e) }),
  });
}

export function useDeleteEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('official_events').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['my-events'] });
      qc.invalidateQueries({ queryKey: ['public-events'] });
      toast.success('Event deleted');
    },
    onError: (e) => toast.error('Could not delete the event', { description: errorMessage(e) }),
  });
}
