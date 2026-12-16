-- Campus Presence — users can permanently delete their own account.
--   * Runs as a security-definer function, so no service-role key ever reaches the browser.
--   * Deletes the auth user; every user-owned row cascades (profile, roles, links, bookmarks,
--     notifications, calendar events …) and shared records (status history, attendance marks,
--     audit log) keep the event but lose the actor reference.
--   * A linked faculty directory profile is NOT deleted — it simply becomes unlinked and can be
--     claimed again. The last administrator cannot delete themselves.

create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  prof public.profiles;
  linked uuid;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if not public.check_rate_limit('delete_account', 3, 3600) then
    raise exception 'Too many attempts. Please try again later.' using errcode = '54000';
  end if;

  if exists (select 1 from public.user_roles where user_id = uid and role = 'admin')
     and (select count(distinct user_id) from public.user_roles where role = 'admin') <= 1 then
    raise exception 'You are the only administrator. Make someone else an administrator before deleting this account.' using errcode = '42501';
  end if;

  select * into prof from public.profiles where id = uid;
  select faculty_id into linked from public.employee_profile_links where user_id = uid;

  -- Record the deletion without keeping personal details (no name, no identifier).
  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (null, 'account.self_deleted', 'profiles', uid::text,
          jsonb_build_object('account_type', prof.account_type, 'released_faculty_id', linked));

  -- Remove audited rows first, while the user still exists (their audit triggers record the actor);
  -- deleting the auth user afterwards clears the actor on those audit rows.
  delete from public.employee_profile_links where user_id = uid;
  delete from public.operator_assignments where operator_id = uid;
  delete from public.placement_staff_permissions where user_id = uid;

  delete from auth.users where id = uid;
end $$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
