-- Campus Presence — every official can run placement programs (no administrator grant needed).
--   * Any signed-in official can create a placement program and becomes its owner.
--   * Programs stay private to their staff: an official only sees programs they own or were added to,
--     so rosters and student contact details are never visible to other officials or students.
--   * Owners can delete their own programs (previously admin-only).
--   placement_staff_permissions still works for non-official staff the administrator chooses.

create or replace function public.can_manage_placements()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin()
      or public.has_role('official')
      or exists (select 1 from public.placement_staff_permissions where user_id = (select auth.uid()))
$$;

create or replace function public.can_access_program(pid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin()
      or (exists (select 1 from public.program_staff ps where ps.program_id = pid and ps.user_id = (select auth.uid()))
          and (public.has_role('official')
               or exists (select 1 from public.placement_staff_permissions p where p.user_id = (select auth.uid()))))
$$;

drop policy if exists "programs delete" on public.placement_programs;
create policy "programs delete" on public.placement_programs for delete to authenticated
  using ((select public.is_program_owner(id)));
