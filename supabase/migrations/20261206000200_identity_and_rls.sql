-- Campus Presence — identity resolution, authorization helpers, Row Level Security

-- ---------------------------------------------------------------------------
-- Identifier helpers
-- ---------------------------------------------------------------------------
create or replace function public.normalize_identifier(raw text)
returns text language sql immutable set search_path = '' as $$
  select upper(regexp_replace(coalesce(raw, ''), '[^A-Za-z0-9_-]', '', 'g'))
$$;

-- Synthetic, non-deliverable sign-in address used internally by Supabase Auth.
create or replace function public.identity_email(kind public.account_type, identifier text)
returns text language sql immutable set search_path = '' as $$
  select lower(public.normalize_identifier(identifier))
         || case when kind = 'student' then '@students.campus-presence.app' else '@staff.campus-presence.app' end
$$;

create or replace function public.normalize_person_name(raw text)
returns text language sql immutable set search_path = '' as $$
  select trim(regexp_replace(
           regexp_replace(lower(coalesce(raw, '')), '^\s*(dr|mr|mrs|ms|prof|sri|smt|shri)\.?\s*', '', 'g'),
           '[^a-z0-9]+', ' ', 'g'))
$$;

-- ---------------------------------------------------------------------------
-- Authorization helpers (security definer so they can be used inside RLS
-- without recursive policy evaluation). All pin search_path.
-- ---------------------------------------------------------------------------
create or replace function public.has_role(check_role public.app_role)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_roles where user_id = (select auth.uid()) and role = check_role)
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_role('admin')
$$;

create or replace function public.can_manage_placements()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin()
      or exists (select 1 from public.placement_staff_permissions where user_id = (select auth.uid()))
$$;

create or replace function public.can_access_program(pid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin()
      or exists (select 1 from public.program_staff ps
                 join public.placement_staff_permissions p on p.user_id = ps.user_id
                 where ps.program_id = pid and ps.user_id = (select auth.uid()))
$$;

create or replace function public.can_access_session(sid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.placement_sessions s where s.id = sid and public.can_access_program(s.program_id))
$$;

-- Officials may update only their linked profile; operators only their assigned officials.
create or replace function public.faculty_update_role(fid uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.employee_profile_links l
                 where l.user_id = (select auth.uid()) and l.faculty_id = fid)
         and public.has_role('official') then 'self'
    when exists (select 1 from public.operator_assignments a
                 where a.operator_id = (select auth.uid()) and a.faculty_id = fid)
         and public.has_role('operator') then 'operator'
    when public.is_admin() then 'admin'
    else null
  end
$$;

create or replace function public.can_update_faculty(fid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.faculty_update_role(fid) is not null
$$;

-- ---------------------------------------------------------------------------
-- Registry-based identity linking (no activation codes, no approval queue).
-- ---------------------------------------------------------------------------
create or replace function public.link_account_from_registry(uid uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  prof public.profiles;
  reg public.employee_registry;
  linked_faculty uuid;
  assigned int := 0;
begin
  select * into prof from public.profiles where id = uid;
  if prof.id is null or prof.account_type = 'student' then
    return jsonb_build_object('linked', false, 'reason', 'not_staff');
  end if;

  select * into reg from public.employee_registry where employee_id = prof.identifier;
  if reg.employee_id is null or not reg.auto_link then
    return jsonb_build_object('linked', false, 'reason', 'not_in_trusted_registry');
  end if;
  if reg.eligible_role <> prof.account_type then
    return jsonb_build_object('linked', false, 'reason', 'registry_role_mismatch', 'eligible_role', reg.eligible_role);
  end if;

  if prof.account_type = 'official' and reg.faculty_id is not null then
    insert into public.employee_profile_links (user_id, faculty_id, method)
    values (uid, reg.faculty_id, 'registry')
    on conflict do nothing;
    select faculty_id into linked_faculty from public.employee_profile_links where user_id = uid;
  end if;

  if prof.account_type = 'operator' then
    insert into public.operator_assignments (operator_id, faculty_id)
    select uid, ra.faculty_id from public.registry_operator_assignments ra where ra.employee_id = reg.employee_id
    on conflict do nothing;
    get diagnostics assigned = row_count;
  end if;

  if reg.can_manage_placements then
    insert into public.placement_staff_permissions (user_id) values (uid) on conflict do nothing;
  end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (uid, 'identity.linked', 'employee_registry', reg.employee_id,
          jsonb_build_object('faculty_id', linked_faculty, 'operator_assignments', assigned,
                             'placements', reg.can_manage_placements));

  return jsonb_build_object('linked', true, 'faculty_id', linked_faculty, 'assignments', assigned,
                            'placements', reg.can_manage_placements);
end $$;

-- Creates the profile + role from sign-up metadata. Role claims are limited to the
-- three public categories; admin is never self-assigned.
create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  kind public.account_type;
  ident text;
  fname text;
begin
  begin
    kind := (meta ->> 'account_type')::public.account_type;
  exception when others then
    raise exception 'Invalid account category' using errcode = '22023';
  end;
  if kind is null then
    raise exception 'Account category is required' using errcode = '22023';
  end if;

  ident := public.normalize_identifier(meta ->> 'identifier');
  fname := trim(coalesce(meta ->> 'full_name', ''));

  if ident !~ '^[A-Z0-9][A-Z0-9_-]{1,31}$' then
    raise exception 'Invalid identifier' using errcode = '22023';
  end if;
  if char_length(fname) < 2 or char_length(fname) > 120 then
    raise exception 'Full name must be between 2 and 120 characters' using errcode = '22023';
  end if;
  -- Bind the sign-in address to the identifier so the two can never diverge.
  if lower(new.email) <> public.identity_email(kind, ident) then
    raise exception 'Identifier does not match sign-in identity' using errcode = '22023';
  end if;

  insert into public.profiles (id, account_type, identifier, full_name, department, academic_year, section, contact_email)
  values (new.id, kind, ident, fname,
          nullif(trim(meta ->> 'department'), ''),
          nullif(trim(meta ->> 'academic_year'), ''),
          nullif(trim(meta ->> 'section'), ''),
          nullif(trim(meta ->> 'contact_email'), ''));

  insert into public.user_roles (user_id, role) values (new.id, kind::text::public.app_role);
  insert into public.user_preferences (user_id) values (new.id) on conflict do nothing;

  perform public.link_account_from_registry(new.id);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- Placement programs: creator automatically becomes owner.
create or replace function public.add_program_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.created_by is not null then
    insert into public.program_staff (program_id, user_id, role) values (new.id, new.created_by, 'owner')
    on conflict do nothing;
  end if;
  return new;
end $$;

create trigger placement_programs_owner after insert on public.placement_programs
  for each row execute function public.add_program_owner();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.schools enable row level security;
alter table public.departments enable row level security;
alter table public.faculty_profiles enable row level security;
alter table public.faculty_profile_sources enable row level security;
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.employee_registry enable row level security;
alter table public.registry_operator_assignments enable row level security;
alter table public.employee_profile_links enable row level security;
alter table public.operator_assignments enable row level security;
alter table public.placement_staff_permissions enable row level security;
alter table public.faculty_current_status enable row level security;
alter table public.faculty_status_history enable row level security;
alter table public.faculty_bookmarks enable row level security;
alter table public.availability_subscriptions enable row level security;
alter table public.recently_viewed_faculty enable row level security;
alter table public.placement_programs enable row level security;
alter table public.program_staff enable row level security;
alter table public.program_roster_entries enable row level security;
alter table public.placement_sessions enable row level security;
alter table public.session_roster enable row level security;
alter table public.attendance_change_history enable row level security;
alter table public.roster_import_history enable row level security;
alter table public.notifications enable row level security;
alter table public.user_preferences enable row level security;
alter table public.audit_logs enable row level security;
alter table public.application_settings enable row level security;
alter table public.api_rate_limits enable row level security;

-- Public university structure: readable by any signed-in user; admin-managed.
create policy "schools readable" on public.schools for select to authenticated using (true);
create policy "schools admin" on public.schools for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "departments readable" on public.departments for select to authenticated using (true);
create policy "departments admin" on public.departments for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "faculty readable" on public.faculty_profiles for select to authenticated using (true);
create policy "faculty admin" on public.faculty_profiles for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "faculty sources admin" on public.faculty_profile_sources for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Canonical availability: everyone signed in can read; writes only via publish/clear RPCs.
create policy "status readable" on public.faculty_current_status for select to authenticated using (true);
create policy "status history scoped" on public.faculty_status_history for select to authenticated
  using ((select public.is_admin()) or public.can_update_faculty(faculty_id));

-- Profiles
create policy "profiles self read" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));
create policy "profiles self update" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "profiles admin update" on public.profiles for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke update on public.profiles from authenticated, anon;
grant update (full_name, department, academic_year, section, contact_email, avatar_url) on public.profiles to authenticated;

create policy "roles self read" on public.user_roles for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "registry admin" on public.employee_registry for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "registry assignments admin" on public.registry_operator_assignments for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "links read" on public.employee_profile_links for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "links admin" on public.employee_profile_links for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "assignments read" on public.operator_assignments for select to authenticated
  using (operator_id = (select auth.uid()) or (select public.is_admin())
         or exists (select 1 from public.employee_profile_links l where l.user_id = (select auth.uid()) and l.faculty_id = operator_assignments.faculty_id));
create policy "assignments admin" on public.operator_assignments for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "placement perms read" on public.placement_staff_permissions for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "placement perms admin" on public.placement_staff_permissions for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- Personal data
create policy "bookmarks own" on public.faculty_bookmarks for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "subscriptions own" on public.availability_subscriptions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "recent own" on public.recently_viewed_faculty for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "prefs own" on public.user_preferences for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "notifications read own" on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy "notifications update own" on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "notifications delete own" on public.notifications for delete to authenticated
  using (user_id = (select auth.uid()));

-- Placement module: only program staff with placement permission (or admin).
create policy "programs read" on public.placement_programs for select to authenticated
  using (public.can_access_program(id));
create policy "programs insert" on public.placement_programs for insert to authenticated
  with check ((select public.can_manage_placements()) and created_by = (select auth.uid()));
create policy "programs update" on public.placement_programs for update to authenticated
  using (public.can_access_program(id)) with check (public.can_access_program(id));
create policy "programs delete" on public.placement_programs for delete to authenticated
  using ((select public.is_admin()));

create policy "program staff read" on public.program_staff for select to authenticated
  using (public.can_access_program(program_id));
create or replace function public.is_program_owner(pid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin()
      or exists (select 1 from public.program_staff o where o.program_id = pid and o.user_id = (select auth.uid()) and o.role = 'owner')
$$;

create policy "program staff insert" on public.program_staff for insert to authenticated
  with check (public.is_program_owner(program_id));
create policy "program staff delete" on public.program_staff for delete to authenticated
  using (public.is_program_owner(program_id) and role <> 'owner');

create policy "roster read" on public.program_roster_entries for select to authenticated
  using (public.can_access_program(program_id));
create policy "roster update" on public.program_roster_entries for update to authenticated
  using (public.can_access_program(program_id)) with check (public.can_access_program(program_id));

create policy "sessions read" on public.placement_sessions for select to authenticated
  using (public.can_access_program(program_id));
create policy "sessions update" on public.placement_sessions for update to authenticated
  using (public.can_access_program(program_id)) with check (public.can_access_program(program_id));
create policy "sessions delete" on public.placement_sessions for delete to authenticated
  using (public.can_access_program(program_id));

create policy "session roster read" on public.session_roster for select to authenticated
  using (public.can_access_session(session_id));
create policy "attendance history read" on public.attendance_change_history for select to authenticated
  using (exists (select 1 from public.session_roster sr where sr.id = session_roster_id and public.can_access_session(sr.session_id)));
create policy "import history read" on public.roster_import_history for select to authenticated
  using (public.can_access_program(program_id));

create policy "audit admin" on public.audit_logs for select to authenticated using ((select public.is_admin()));
create policy "settings read" on public.application_settings for select to authenticated using (true);
create policy "settings admin" on public.application_settings for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
-- api_rate_limits: no policies → no direct access; used only by security-definer functions.

-- Helper functions are callable by signed-in users only.
revoke execute on function public.link_account_from_registry(uuid) from public, anon, authenticated;
revoke execute on function public.handle_new_auth_user() from public, anon, authenticated;
revoke execute on function public.add_program_owner() from public, anon, authenticated;
