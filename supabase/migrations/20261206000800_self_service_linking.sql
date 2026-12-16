-- Campus Presence — self-service identity linking (no administrator approval)
--   * Officials claim their own faculty profile from the directory right after registering.
--     One profile ↔ one account; the first claim wins. Changing it later is allowed.
--   * Operators choose the officials they assist and can update their status immediately.
--   * Officials can see which operators manage their status and remove any of them.
--   Every action is written to audit_logs; administrators can still unlink or reassign.

alter table public.employee_profile_links drop constraint if exists employee_profile_links_method_check;
alter table public.employee_profile_links add constraint employee_profile_links_method_check
  check (method in ('registry', 'admin', 'self'));

-- Which profiles are already taken (ids only — never who took them).
create or replace function public.claimed_faculty_ids()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(faculty_id), '{}') from public.employee_profile_links
$$;

create or replace function public.claim_faculty_profile(p_faculty_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  prof public.profiles;
  fac public.faculty_profiles;
  taken uuid;
  previous uuid;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  select * into prof from public.profiles where id = uid;
  if prof.account_type <> 'official' or not public.has_role('official') then
    raise exception 'Only official accounts can claim a faculty profile' using errcode = '42501';
  end if;
  if not public.check_rate_limit('claim_profile', 5, 3600) then
    raise exception 'Too many attempts. Please try again later.' using errcode = '54000';
  end if;
  select * into fac from public.faculty_profiles where id = p_faculty_id and is_active;
  if fac.id is null then raise exception 'Faculty profile not found' using errcode = 'P0002'; end if;

  select user_id into taken from public.employee_profile_links where faculty_id = p_faculty_id;
  if taken is not null and taken <> uid then
    raise exception 'This profile is already linked to another account. If it is yours, contact the Campus Presence administrator.' using errcode = '23505';
  end if;

  select faculty_id into previous from public.employee_profile_links where user_id = uid;
  delete from public.employee_profile_links where user_id = uid and faculty_id <> p_faculty_id;
  insert into public.employee_profile_links (user_id, faculty_id, method, linked_by)
  values (uid, p_faculty_id, 'self', uid)
  on conflict (user_id) do nothing;

  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (uid, 'identity.self_claimed', 'faculty_profiles', p_faculty_id::text,
          jsonb_build_object('employee_id', prof.identifier, 'faculty_name', fac.display_name, 'previous_faculty_id', previous));

  return jsonb_build_object('linked', true, 'faculty_id', p_faculty_id, 'display_name', fac.display_name);
end $$;

create or replace function public.release_my_faculty_profile()
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); fid uuid;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  delete from public.employee_profile_links where user_id = uid returning faculty_id into fid;
  if fid is not null then
    insert into public.audit_logs (actor_id, action, entity, entity_id, details)
    values (uid, 'identity.released', 'faculty_profiles', fid::text, '{}'::jsonb);
  end if;
end $$;

-- Operators pick the officials they assist.
create or replace function public.operator_add_official(p_faculty_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); n int;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if not public.has_role('operator') then
    raise exception 'Only operator accounts can manage officials' using errcode = '42501';
  end if;
  if not exists (select 1 from public.faculty_profiles where id = p_faculty_id and is_active) then
    raise exception 'Faculty profile not found' using errcode = 'P0002';
  end if;
  select count(*) into n from public.operator_assignments where operator_id = uid;
  if n >= 25 then raise exception 'You can manage at most 25 officials' using errcode = '54000'; end if;
  insert into public.operator_assignments (operator_id, faculty_id, assigned_by)
  values (uid, p_faculty_id, uid) on conflict do nothing;
  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (uid, 'operator.self_assigned', 'faculty_profiles', p_faculty_id::text, '{}'::jsonb);
end $$;

create or replace function public.operator_remove_official(p_faculty_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  delete from public.operator_assignments where operator_id = uid and faculty_id = p_faculty_id;
  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (uid, 'operator.self_unassigned', 'faculty_profiles', p_faculty_id::text, '{}'::jsonb);
end $$;

-- Officials see and control who may update their status.
create or replace function public.get_my_operators()
returns table (operator_id uuid, full_name text, identifier text, since timestamptz)
language sql stable security definer set search_path = '' as $$
  select a.operator_id, p.full_name, p.identifier, a.created_at
  from public.operator_assignments a
  join public.profiles p on p.id = a.operator_id
  join public.employee_profile_links l on l.faculty_id = a.faculty_id and l.user_id = (select auth.uid())
  order by a.created_at
$$;

create or replace function public.official_remove_operator(p_operator_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); fid uuid;
begin
  select faculty_id into fid from public.employee_profile_links where user_id = uid;
  if fid is null then raise exception 'Link your faculty profile first' using errcode = '42501'; end if;
  delete from public.operator_assignments where operator_id = p_operator_id and faculty_id = fid;
  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (uid, 'official.removed_operator', 'faculty_profiles', fid::text, jsonb_build_object('operator_id', p_operator_id));
end $$;

-- Context gains a simple linking state for the UI.
create or replace function public.get_my_context()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'profile', (select to_jsonb(p) from public.profiles p where p.id = (select auth.uid())),
    'roles', coalesce((select jsonb_agg(r.role order by r.role) from public.user_roles r where r.user_id = (select auth.uid())), '[]'::jsonb),
    'linked_faculty_id', (select l.faculty_id from public.employee_profile_links l where l.user_id = (select auth.uid())),
    'assigned_faculty_ids', coalesce((select jsonb_agg(a.faculty_id) from public.operator_assignments a where a.operator_id = (select auth.uid())), '[]'::jsonb),
    'can_manage_placements', public.can_manage_placements(),
    'registry_status', (select case when exists (select 1 from public.employee_profile_links l where l.user_id = p.id) then 'verified'
                                    when e.employee_id is null then 'not_registered'
                                    when not e.auto_link then 'pending_verification'
                                    else 'verified' end
                        from public.profiles p left join public.employee_registry e on e.employee_id = p.identifier
                        where p.id = (select auth.uid()) and p.account_type <> 'student')
  )
$$;

revoke execute on function public.claimed_faculty_ids(), public.claim_faculty_profile(uuid), public.release_my_faculty_profile(),
  public.operator_add_official(uuid), public.operator_remove_official(uuid), public.get_my_operators(),
  public.official_remove_operator(uuid) from public, anon;
grant execute on function public.claimed_faculty_ids(), public.claim_faculty_profile(uuid), public.release_my_faculty_profile(),
  public.operator_add_official(uuid), public.operator_remove_official(uuid), public.get_my_operators(),
  public.official_remove_operator(uuid), public.get_my_context() to authenticated;
