-- Campus Presence — server-side operations, views, realtime, scheduled reset

insert into public.application_settings (key, value) values
  ('availability_reset', '{"timezone":"Asia/Kolkata","reset_hour":17,"reset_days":"Mon-Sat","after_hours_minutes":120}'),
  ('demo_mode', '{"enabled":true}')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Rate limiting (fixed window, per user + bucket)
-- ---------------------------------------------------------------------------
create or replace function public.check_rate_limit(bucket text, max_hits int, window_seconds int)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  win timestamptz;
  n int;
begin
  if uid is null then return false; end if;
  win := to_timestamp(floor(extract(epoch from now()) / window_seconds) * window_seconds);
  insert into public.api_rate_limits (user_id, bucket, window_start, hits) values (uid, bucket, win, 1)
  on conflict (user_id, bucket, window_start) do update set hits = public.api_rate_limits.hits + 1
  returning hits into n;
  delete from public.api_rate_limits where user_id = uid and window_start < now() - interval '1 day';
  return n <= max_hits;
end $$;

-- ---------------------------------------------------------------------------
-- Availability expiry rule
--   Mon–Sat before 17:00 IST  → expires today at 17:00 IST (daily reset)
--   after 17:00 IST or Sunday → bounded after-hours confirmation (default 120 min)
-- ---------------------------------------------------------------------------
create or replace function public.next_status_expiry(at_time timestamptz default now())
returns timestamptz language plpgsql stable set search_path = '' as $$
declare
  cfg jsonb;
  tz text;
  reset_hour int;
  after_minutes int;
  local_ts timestamp;
  reset_local timestamp;
begin
  select value into cfg from public.application_settings where key = 'availability_reset';
  tz := coalesce(cfg ->> 'timezone', 'Asia/Kolkata');
  reset_hour := coalesce((cfg ->> 'reset_hour')::int, 17);
  after_minutes := coalesce((cfg ->> 'after_hours_minutes')::int, 120);

  local_ts := at_time at time zone tz;
  reset_local := date_trunc('day', local_ts) + make_interval(hours => reset_hour);
  if extract(isodow from local_ts) between 1 and 6 and local_ts < reset_local then
    return reset_local at time zone tz;
  end if;
  return at_time + make_interval(mins => after_minutes);
end $$;

create or replace function public.effective_status(s public.availability_status, expires timestamptz)
returns text language sql stable set search_path = '' as $$
  select case when s is null or expires is null or expires <= now() then 'unconfirmed' else s::text end
$$;

-- ---------------------------------------------------------------------------
-- Directory view (security invoker → RLS of base tables applies)
-- ---------------------------------------------------------------------------
create or replace view public.faculty_directory with (security_invoker = true) as
select
  f.id, f.full_name, f.display_name, f.designation, f.secondary_designation,
  f.department_id, d.code as department_code, d.name as department_name,
  f.school, f.photo_url, f.qualifications, f.experience, f.specialization,
  f.cabin, f.building, f.profile_url, f.public_email, f.public_phone,
  f.seniority_rank, f.is_senior_official, f.is_hod, f.is_dean, f.is_demo,
  f.search_text, f.source_url, f.last_synced_at,
  public.effective_status(s.status, s.expires_at) as effective_status,
  case when s.expires_at > now() then s.note end as status_note,
  case when s.expires_at > now() then s.expected_return end as expected_return,
  s.confirmed_at, s.expires_at, s.updated_at as status_updated_at, s.set_via,
  coalesce(s.version, 0) as status_version
from public.faculty_profiles f
left join public.departments d on d.id = f.department_id
left join public.faculty_current_status s on s.faculty_id = f.id
where f.is_active;

grant select on public.faculty_directory to authenticated;
revoke select on public.faculty_directory from anon;

-- ---------------------------------------------------------------------------
-- Publish / clear canonical availability
-- ---------------------------------------------------------------------------
create or replace function public.publish_faculty_status(
  p_faculty_id uuid,
  p_status public.availability_status,
  p_note text default null,
  p_expected_return text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  via text;
  cur public.faculty_current_status;
  prev_effective text;
  new_expiry timestamptz;
  fac_name text;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_status is null then raise exception 'Status is required' using errcode = '22023'; end if;
  via := public.faculty_update_role(p_faculty_id);
  if via is null then
    raise exception 'You are not authorised to update this faculty member''s availability' using errcode = '42501';
  end if;
  if not public.check_rate_limit('status_publish', 30, 60) then
    raise exception 'Too many status updates. Please wait a moment.' using errcode = '54000';
  end if;

  p_note := nullif(left(trim(coalesce(p_note, '')), 140), '');
  p_expected_return := nullif(left(trim(coalesce(p_expected_return, '')), 40), '');

  insert into public.faculty_current_status (faculty_id) values (p_faculty_id) on conflict do nothing;
  select * into cur from public.faculty_current_status where faculty_id = p_faculty_id for update;
  prev_effective := public.effective_status(cur.status, cur.expires_at);
  new_expiry := public.next_status_expiry(now());

  update public.faculty_current_status set
    status = p_status, note = p_note, expected_return = p_expected_return, set_via = via,
    confirmed_at = now(), expires_at = new_expiry, updated_at = now(), version = cur.version + 1
  where faculty_id = p_faculty_id
  returning * into cur;

  insert into public.faculty_status_history (faculty_id, action, status, previous_status, note, expected_return, actor_id, actor_role, expires_at)
  values (p_faculty_id, 'set', p_status,
          case when prev_effective = 'unconfirmed' then null else prev_effective::public.availability_status end,
          p_note, p_expected_return, uid, via, new_expiry);

  if p_status = 'available' and prev_effective <> 'available' then
    select display_name into fac_name from public.faculty_profiles where id = p_faculty_id;
    insert into public.notifications (user_id, kind, title, body, faculty_id, dedupe_key)
    select s.user_id, 'availability', fac_name || ' is now available',
           coalesce('Note: ' || p_note, 'Confirmed at ' || to_char(now() at time zone 'Asia/Kolkata', 'HH12:MI AM') || ' IST'),
           p_faculty_id, 'avail:' || p_faculty_id || ':' || cur.version
    from public.availability_subscriptions s
    join public.user_preferences up on up.user_id = s.user_id and up.notify_in_app
    where s.faculty_id = p_faculty_id and s.user_id <> uid
    on conflict do nothing;
  end if;

  return jsonb_build_object(
    'faculty_id', cur.faculty_id, 'status', cur.status, 'effective_status', public.effective_status(cur.status, cur.expires_at),
    'note', cur.note, 'expected_return', cur.expected_return, 'confirmed_at', cur.confirmed_at,
    'expires_at', cur.expires_at, 'set_via', cur.set_via, 'version', cur.version);
end $$;

create or replace function public.clear_faculty_status(p_faculty_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  via text;
  cur public.faculty_current_status;
  prev_effective text;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  via := public.faculty_update_role(p_faculty_id);
  if via is null then
    raise exception 'You are not authorised to update this faculty member''s availability' using errcode = '42501';
  end if;

  insert into public.faculty_current_status (faculty_id) values (p_faculty_id) on conflict do nothing;
  select * into cur from public.faculty_current_status where faculty_id = p_faculty_id for update;
  prev_effective := public.effective_status(cur.status, cur.expires_at);

  update public.faculty_current_status set
    status = null, note = null, expected_return = null, set_via = via, expires_at = null,
    updated_at = now(), version = cur.version + 1
  where faculty_id = p_faculty_id returning * into cur;

  insert into public.faculty_status_history (faculty_id, action, status, previous_status, actor_id, actor_role)
  values (p_faculty_id, 'clear', null,
          case when prev_effective = 'unconfirmed' then null else prev_effective::public.availability_status end,
          uid, via);

  return jsonb_build_object('faculty_id', cur.faculty_id, 'status', null, 'effective_status', 'unconfirmed',
                            'confirmed_at', cur.confirmed_at, 'version', cur.version);
end $$;

-- Server-side expiry: runs from pg_cron even when no browser is open.
create or replace function public.reset_expired_faculty_statuses()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  with expired as (
    update public.faculty_current_status s set
      status = null, note = null, expected_return = null, set_via = 'system',
      updated_at = now(), version = s.version + 1
    where s.status is not null and s.expires_at is not null and s.expires_at <= now()
    returning s.faculty_id, (select h.status from public.faculty_status_history h
                             where h.faculty_id = s.faculty_id and h.action = 'set'
                             order by h.created_at desc limit 1) as prev_status
  )
  insert into public.faculty_status_history (faculty_id, action, status, previous_status, actor_role)
  select faculty_id, 'expire', null, prev_status, 'system' from expired;
  get diagnostics n = row_count;
  return n;
end $$;

-- Availability history with actor names (authorised viewers only).
create or replace function public.get_faculty_status_history(p_faculty_id uuid, p_limit int default 50)
returns table (id bigint, action text, status public.availability_status, previous_status public.availability_status,
               note text, expected_return text, actor_name text, actor_role text, expires_at timestamptz, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.is_admin() or public.can_update_faculty(p_faculty_id)) then
    raise exception 'Not authorised to view this history' using errcode = '42501';
  end if;
  return query
    select h.id, h.action, h.status, h.previous_status, h.note, h.expected_return,
           coalesce(p.full_name, case when h.actor_role = 'system' then 'Daily reset' end),
           h.actor_role, h.expires_at, h.created_at
    from public.faculty_status_history h
    left join public.profiles p on p.id = h.actor_id
    where h.faculty_id = p_faculty_id
    order by h.created_at desc
    limit least(greatest(p_limit, 1), 200);
end $$;

-- Operator's own update history across assigned officials.
create or replace function public.get_my_status_updates(p_limit int default 30)
returns table (id bigint, faculty_id uuid, faculty_name text, action text, status public.availability_status, note text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select h.id, h.faculty_id, f.display_name, h.action, h.status, h.note, h.created_at
  from public.faculty_status_history h join public.faculty_profiles f on f.id = h.faculty_id
  where h.actor_id = (select auth.uid())
  order by h.created_at desc limit least(greatest(p_limit, 1), 200)
$$;

-- Everything the client needs to route and render role-aware UI.
create or replace function public.get_my_context()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'profile', (select to_jsonb(p) from public.profiles p where p.id = (select auth.uid())),
    'roles', coalesce((select jsonb_agg(r.role order by r.role) from public.user_roles r where r.user_id = (select auth.uid())), '[]'::jsonb),
    'linked_faculty_id', (select l.faculty_id from public.employee_profile_links l where l.user_id = (select auth.uid())),
    'assigned_faculty_ids', coalesce((select jsonb_agg(a.faculty_id) from public.operator_assignments a where a.operator_id = (select auth.uid())), '[]'::jsonb),
    'can_manage_placements', public.can_manage_placements(),
    'registry_status', (select case when e.employee_id is null then 'not_registered'
                                    when not e.auto_link then 'pending_verification'
                                    else 'verified' end
                        from public.profiles p left join public.employee_registry e on e.employee_id = p.identifier
                        where p.id = (select auth.uid()) and p.account_type <> 'student')
  )
$$;

create or replace function public.record_faculty_view(p_faculty_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then return; end if;
  insert into public.recently_viewed_faculty (user_id, faculty_id, viewed_at) values (uid, p_faculty_id, now())
  on conflict (user_id, faculty_id) do update set viewed_at = excluded.viewed_at;
  delete from public.recently_viewed_faculty r
  where r.user_id = uid and r.faculty_id not in (
    select x.faculty_id from public.recently_viewed_faculty x where x.user_id = uid order by x.viewed_at desc limit 12);
end $$;

-- ---------------------------------------------------------------------------
-- Placement: roster import (atomic upsert, validated server-side)
-- ---------------------------------------------------------------------------
create or replace function public.import_program_roster(
  p_program_id uuid, p_rows jsonb, p_file_name text default null, p_sheet_name text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  total int;
  n_added int := 0;
  n_updated int := 0;
  bad record;
  dup text;
begin
  if uid is null or not public.can_access_program(p_program_id) then
    raise exception 'Not authorised for this program' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Rows must be an array' using errcode = '22023'; end if;
  total := jsonb_array_length(p_rows);
  if total = 0 then raise exception 'No student rows to import' using errcode = '22023'; end if;
  if total > 5000 then raise exception 'A single import is limited to 5000 rows' using errcode = '22023'; end if;
  if not public.check_rate_limit('roster_import', 20, 3600) then
    raise exception 'Import limit reached. Try again later.' using errcode = '54000';
  end if;

  create temporary table _rows on commit drop as
  select ord::int as row_no,
         left(trim(r ->> 'roll_no'), 32) as roll_no,
         upper(regexp_replace(coalesce(r ->> 'roll_no', ''), '\s', '', 'g')) as roll_no_norm,
         left(trim(r ->> 'full_name'), 120) as full_name,
         nullif(left(trim(r ->> 'department'), 80), '') as department,
         nullif(left(trim(r ->> 'section'), 20), '') as section,
         nullif(left(trim(r ->> 'academic_year'), 20), '') as academic_year,
         nullif(left(trim(r ->> 'batch'), 20), '') as batch,
         nullif(left(trim(r ->> 'phone'), 20), '') as phone,
         nullif(left(lower(trim(r ->> 'email')), 160), '') as email,
         nullif(left(trim(r ->> 'proctor_name'), 120), '') as proctor_name,
         nullif(left(trim(r ->> 'proctor_phone'), 20), '') as proctor_phone,
         nullif(left(lower(trim(r ->> 'proctor_email')), 160), '') as proctor_email
  from jsonb_array_elements(p_rows) with ordinality as t(r, ord);

  select * into bad from _rows
  where roll_no_norm !~ '^[A-Z0-9/_-]{2,32}$' or coalesce(full_name, '') = ''
     or (email is not null and email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
     or (proctor_email is not null and proctor_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
     or (phone is not null and phone !~ '^\+?[0-9 ()-]{7,20}$')
     or (proctor_phone is not null and proctor_phone !~ '^\+?[0-9 ()-]{7,20}$')
  limit 1;
  if found then
    raise exception 'Row % is invalid (roll number "%"). Check required fields, phone numbers and emails.', bad.row_no, bad.roll_no
      using errcode = '22023';
  end if;

  select roll_no_norm into dup from _rows group by roll_no_norm having count(*) > 1 limit 1;
  if dup is not null then
    raise exception 'Duplicate roll number % appears more than once in this file', dup using errcode = '22023';
  end if;

  with up as (
    insert into public.program_roster_entries as e
      (program_id, roll_no, roll_no_norm, full_name, department, section, academic_year, batch, phone, email, proctor_name, proctor_phone, proctor_email, is_active)
    select p_program_id, roll_no, roll_no_norm, full_name, department, section, academic_year, batch, phone, email, proctor_name, proctor_phone, proctor_email, true
    from _rows
    on conflict (program_id, roll_no_norm) do update set
      roll_no = excluded.roll_no, full_name = excluded.full_name,
      department = coalesce(excluded.department, e.department), section = coalesce(excluded.section, e.section),
      academic_year = coalesce(excluded.academic_year, e.academic_year), batch = coalesce(excluded.batch, e.batch),
      phone = coalesce(excluded.phone, e.phone), email = coalesce(excluded.email, e.email),
      proctor_name = coalesce(excluded.proctor_name, e.proctor_name), proctor_phone = coalesce(excluded.proctor_phone, e.proctor_phone),
      proctor_email = coalesce(excluded.proctor_email, e.proctor_email), is_active = true
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted) into n_added, n_updated from up;

  insert into public.roster_import_history (program_id, file_name, sheet_name, total_rows, added, updated, skipped, imported_by)
  values (p_program_id, left(p_file_name, 200), left(p_sheet_name, 100), total, n_added, n_updated, 0, uid);

  return jsonb_build_object('total', total, 'added', n_added, 'updated', n_updated);
end $$;

-- ---------------------------------------------------------------------------
-- Placement: sessions with historical roster snapshot
-- ---------------------------------------------------------------------------
create or replace function public.create_placement_session(
  p_program_id uuid, p_session_date date, p_label text,
  p_start_time time default null, p_end_time time default null,
  p_venue text default null, p_responsible_faculty text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  sid uuid;
  n int;
begin
  if uid is null or not public.can_access_program(p_program_id) then
    raise exception 'Not authorised for this program' using errcode = '42501';
  end if;
  if exists (select 1 from public.placement_programs where id = p_program_id and archived_at is not null) then
    raise exception 'This program is archived' using errcode = '22023';
  end if;
  if p_start_time is not null and p_end_time is not null and p_end_time <= p_start_time then
    raise exception 'End time must be after start time' using errcode = '22023';
  end if;

  begin
    insert into public.placement_sessions (program_id, session_date, label, start_time, end_time, venue, responsible_faculty, created_by)
    values (p_program_id, p_session_date, trim(p_label), p_start_time, p_end_time,
            nullif(trim(p_venue), ''), nullif(trim(p_responsible_faculty), ''), uid)
    returning id into sid;
  exception when unique_violation then
    raise exception 'A session named "%" already exists on %', trim(p_label), p_session_date using errcode = '23505';
  end;

  insert into public.session_roster (session_id, roster_entry_id)
  select sid, e.id from public.program_roster_entries e where e.program_id = p_program_id and e.is_active;
  get diagnostics n = row_count;

  return jsonb_build_object('session_id', sid, 'expected', n);
end $$;

-- ---------------------------------------------------------------------------
-- Placement: attendance marking (individual + bulk), with change history
-- ---------------------------------------------------------------------------
create or replace function public.mark_attendance(
  p_session_id uuid, p_row_ids uuid[], p_status public.attendance_status
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  n int;
begin
  if uid is null or not public.can_access_session(p_session_id) then
    raise exception 'Not authorised for this session' using errcode = '42501';
  end if;
  if p_row_ids is null or cardinality(p_row_ids) = 0 then
    raise exception 'Select at least one student' using errcode = '22023';
  end if;
  if cardinality(p_row_ids) > 5000 then
    raise exception 'Too many rows in one request' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_row_ids) x(id)
             where not exists (select 1 from public.session_roster r where r.id = x.id and r.session_id = p_session_id)) then
    raise exception 'One or more students do not belong to this session' using errcode = '22023';
  end if;

  with changed as (
    update public.session_roster r set status = p_status, marked_by = uid, marked_at = now()
    from (select r2.id, r2.status as old_status from public.session_roster r2
          where r2.session_id = p_session_id and r2.id = any (p_row_ids) for update) old
    where r.id = old.id and r.status is distinct from p_status
    returning r.id, old.old_status
  )
  insert into public.attendance_change_history (session_roster_id, previous_status, new_status, changed_by)
  select id, old_status, p_status, uid from changed;
  get diagnostics n = row_count;

  return jsonb_build_object('changed', n) || (
    select jsonb_build_object(
      'expected', count(*), 'present', count(*) filter (where status = 'present'),
      'absent', count(*) filter (where status = 'absent'), 'unmarked', count(*) filter (where status is null))
    from public.session_roster where session_id = p_session_id);
end $$;

-- Attendance summaries (security invoker → only visible to authorised staff)
create or replace view public.session_attendance_summary with (security_invoker = true) as
select s.id as session_id, s.program_id, s.session_date, s.label, s.start_time, s.venue,
       count(r.id)::int as expected,
       count(r.id) filter (where r.status = 'present')::int as present,
       count(r.id) filter (where r.status = 'absent')::int as absent,
       count(r.id) filter (where r.status is null)::int as unmarked,
       max(r.marked_at) as last_marked_at
from public.placement_sessions s
left join public.session_roster r on r.session_id = s.id
group by s.id;

create or replace view public.session_department_summary with (security_invoker = true) as
select r.session_id, coalesce(e.department, 'Not provided') as department,
       count(*)::int as expected,
       count(*) filter (where r.status = 'present')::int as present,
       count(*) filter (where r.status = 'absent')::int as absent,
       count(*) filter (where r.status is null)::int as unmarked
from public.session_roster r join public.program_roster_entries e on e.id = r.roster_entry_id
group by r.session_id, coalesce(e.department, 'Not provided');

create or replace view public.program_overview with (security_invoker = true) as
select p.id, p.title, p.organization, p.description, p.start_date, p.end_date, p.target_departments,
       p.academic_year, p.location, p.responsible_faculty, p.coordinator, p.archived_at, p.is_demo,
       p.created_at, p.updated_at,
       case when p.archived_at is not null then 'archived'
            when current_date < p.start_date then 'upcoming'
            when current_date > p.end_date then 'completed'
            else 'active' end as status,
       (select count(*) from public.program_roster_entries e where e.program_id = p.id and e.is_active)::int as student_count,
       (select count(*) from public.placement_sessions s where s.program_id = p.id)::int as session_count,
       (select round(100.0 * sa.present / nullif(sa.expected, 0), 1)
          from public.session_attendance_summary sa where sa.program_id = p.id
          order by sa.session_date desc, sa.start_time desc nulls last limit 1) as latest_attendance_pct
from public.placement_programs p;

grant select on public.session_attendance_summary, public.session_department_summary, public.program_overview to authenticated;
revoke select on public.session_attendance_summary, public.session_department_summary, public.program_overview from anon;

-- ---------------------------------------------------------------------------
-- Admin operations
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_role(p_user_id uuid, p_role public.app_role, p_grant boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_grant then
    insert into public.user_roles (user_id, role, granted_by) values (p_user_id, p_role, auth.uid()) on conflict do nothing;
  else
    if p_user_id = auth.uid() and p_role = 'admin' then raise exception 'You cannot remove your own admin role'; end if;
    delete from public.user_roles where user_id = p_user_id and role = p_role;
  end if;
  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (auth.uid(), case when p_grant then 'role.granted' else 'role.revoked' end, 'user', p_user_id::text, jsonb_build_object('role', p_role));
end $$;

create or replace function public.admin_list_users(p_search text default null, p_limit int default 100)
returns table (id uuid, account_type public.account_type, identifier text, full_name text, roles public.app_role[],
               linked_faculty_id uuid, linked_faculty_name text, assignment_count int, can_manage_placements boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return query
    select p.id, p.account_type, p.identifier, p.full_name,
           array(select r.role from public.user_roles r where r.user_id = p.id order by r.role),
           l.faculty_id, f.display_name,
           (select count(*)::int from public.operator_assignments a where a.operator_id = p.id),
           exists (select 1 from public.placement_staff_permissions x where x.user_id = p.id),
           p.created_at
    from public.profiles p
    left join public.employee_profile_links l on l.user_id = p.id
    left join public.faculty_profiles f on f.id = l.faculty_id
    where p_search is null or p.full_name ilike '%' || p_search || '%' or p.identifier ilike '%' || p_search || '%'
    order by p.created_at desc
    limit least(greatest(p_limit, 1), 500);
end $$;

-- Audit trigger for admin-sensitive tables
create or replace function public.audit_row_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (auth.uid(), lower(tg_op), tg_table_name,
          coalesce((case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'user_id',
                   (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'operator_id',
                   (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'employee_id'),
          case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end);
  return null;
end $$;

create trigger audit_employee_profile_links after insert or update or delete on public.employee_profile_links for each row execute function public.audit_row_change();
create trigger audit_operator_assignments after insert or update or delete on public.operator_assignments for each row execute function public.audit_row_change();
create trigger audit_placement_staff after insert or update or delete on public.placement_staff_permissions for each row execute function public.audit_row_change();
create trigger audit_employee_registry after insert or update or delete on public.employee_registry for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.normalize_identifier(text), public.identity_email(public.account_type, text), public.normalize_person_name(text),
  public.has_role(public.app_role), public.is_admin(), public.can_manage_placements(), public.can_access_program(uuid),
  public.can_access_session(uuid), public.faculty_update_role(uuid), public.can_update_faculty(uuid), public.is_program_owner(uuid),
  public.check_rate_limit(text, int, int), public.next_status_expiry(timestamptz), public.effective_status(public.availability_status, timestamptz),
  public.publish_faculty_status(uuid, public.availability_status, text, text), public.clear_faculty_status(uuid),
  public.get_faculty_status_history(uuid, int), public.get_my_status_updates(int), public.get_my_context(),
  public.record_faculty_view(uuid), public.import_program_roster(uuid, jsonb, text, text),
  public.create_placement_session(uuid, date, text, time, time, text, text),
  public.mark_attendance(uuid, uuid[], public.attendance_status),
  public.admin_set_role(uuid, public.app_role, boolean), public.admin_list_users(text, int)
to authenticated;
revoke execute on function public.reset_expired_faculty_statuses() from authenticated;
-- Needed so the auth trigger can run as supabase_auth_admin.
grant execute on function public.handle_new_auth_user() to supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- Realtime: canonical status, personal notifications, attendance marks
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table public.faculty_current_status;
alter publication supabase_realtime add table public.notifications;
alter publication supabase_realtime add table public.session_roster;

-- ---------------------------------------------------------------------------
-- Scheduled reset (pg_cron, UTC). 17:00 IST = 11:30 UTC, Monday–Saturday.
-- A 5-minute sweep also expires bounded after-hours confirmations.
-- ---------------------------------------------------------------------------
create extension if not exists pg_cron;
select cron.schedule('campus-presence-daily-reset', '30 11 * * 1-6', $$select public.reset_expired_faculty_statuses()$$);
select cron.schedule('campus-presence-expiry-sweep', '*/5 * * * *', $$select public.reset_expired_faculty_statuses()$$);
