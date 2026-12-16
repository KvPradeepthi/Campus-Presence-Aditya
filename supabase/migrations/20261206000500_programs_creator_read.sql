
-- 20261206000500: creators can read their programs (INSERT ... RETURNING runs before the owner trigger)
drop policy "programs read" on public.placement_programs;
create policy "programs read" on public.placement_programs for select to authenticated
  using (public.can_access_program(id) or (created_by = (select auth.uid()) and (select public.can_manage_placements())));
