import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage, supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';

/** Faculty profiles that are already linked to an account (ids only). */
export function useClaimedIds() {
  return useQuery({
    queryKey: ['claimed-faculty'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('claimed_faculty_ids');
      if (error) throw error;
      return new Set((data as string[] | null) ?? []);
    },
  });
}

export function useClaimProfile() {
  const qc = useQueryClient();
  const { refreshContext } = useAuth();
  return useMutation({
    mutationFn: async (facultyId: string) => {
      const { data, error } = await supabase.rpc('claim_faculty_profile', { p_faculty_id: facultyId });
      if (error) throw error;
      return data as { display_name: string };
    },
    onSuccess: async (d) => {
      await refreshContext();
      qc.invalidateQueries({ queryKey: ['claimed-faculty'] });
      toast.success(`Welcome, ${d.display_name}`, { description: 'Your verified faculty profile is now linked.' });
    },
    onError: (e) => toast.error('Could not link this profile', { description: errorMessage(e) }),
  });
}

export function useReleaseProfile() {
  const qc = useQueryClient();
  const { refreshContext } = useAuth();
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('release_my_faculty_profile');
      if (error) throw error;
    },
    onSuccess: async () => {
      await refreshContext();
      qc.invalidateQueries({ queryKey: ['claimed-faculty'] });
      toast.success('Profile unlinked', { description: 'You can re-link your verified faculty profile any time.' });
    },
    onError: (e) => toast.error('Could not unlink', { description: errorMessage(e) }),
  });
}

export function useOperatorUnassign() {
  const { refreshContext } = useAuth();
  return useMutation({
    mutationFn: async (facultyId: string) => {
      const { error } = await supabase.rpc('operator_remove_official', { p_faculty_id: facultyId });
      if (error) throw error;
      return facultyId;
    },
    onSuccess: async () => {
      await refreshContext();
      toast.success('Official removed from your list');
    },
    onError: (e) => toast.error('Could not update your officials', { description: errorMessage(e) }),
  });
}

export interface MyOperator { operator_id: string; full_name: string; identifier: string; since: string }

export function useMyOperators(enabled: boolean) {
  return useQuery({
    queryKey: ['my-operators'],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_my_operators');
      if (error) throw error;
      return data as MyOperator[];
    },
  });
}

export function useRemoveOperator() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (operatorId: string) => {
      const { error } = await supabase.rpc('official_remove_operator', { p_operator_id: operatorId });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['my-operators'] }); toast.success('Operator removed'); },
    onError: (e) => toast.error('Could not remove operator', { description: errorMessage(e) }),
  });
}
