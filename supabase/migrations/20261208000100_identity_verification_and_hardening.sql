-- Campus Presence — institutional identity verification, security hardening & operational tables
-- Incremental migration: preserves existing deployed migration history.

-- ---------------------------------------------------------------------------
-- 1. Profile, preferences, and employee registry enhancements
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists verified_institutional_email text,
  add column if not exists email_verified_at timestamptz;

alter table public.user_preferences
  add column if not exists notify_email boolean not null default false;

alter table public.employee_registry
  add column if not exists email text,
  add column if not exists department text,
  add column if not exists is_active boolean not null default true;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'employee_registry_email_format'
  ) then
    alter table public.employee_registry
      add constraint employee_registry_email_format
      check (email is null or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');
  end if;
end $$;

create unique index if not exists employee_registry_email_unique
  on public.employee_registry (lower(email)) where email is not null;

-- ---------------------------------------------------------------------------
-- 2. Authoritative student registry (admin-managed, never readable by anon/students)
-- ---------------------------------------------------------------------------
create table if not exists public.student_registry (
  roll_no text primary key,
  full_name text not null,
  email text not null,
  department text,
  academic_year text,
  section text,
  is_active boolean not null default true,
  is_demo boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint student_registry_roll_format check (roll_no ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'),
  constraint student_registry_name_len check (char_length(trim(full_name)) between 2 and 120),
  constraint student_registry_email_format check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);

create unique index if not exists student_registry_email_unique
  on public.student_registry (lower(email));

drop trigger if exists student_registry_touch on public.student_registry;
create trigger student_registry_touch
  before update on public.student_registry
  for each row execute function public.touch_updated_at();

alter table public.student_registry enable row level security;

create policy "student registry admin"
  on public.student_registry for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- 3. Identity verification challenges (server/service_role only — zero client access)
-- ---------------------------------------------------------------------------
create table if not exists public.identity_verification_challenges (
  id uuid primary key default gen_random_uuid(),
  purpose text not null check (purpose in ('register', 'recovery')),
  account_type public.account_type not null,
  identifier text not null,
  institutional_email text not null,
  email_masked text not null,
  otp_hash text not null,
  otp_salt text not null,
  attempts int not null default 0,
  max_attempts int not null default 5,
  resend_available_at timestamptz not null,
  expires_at timestamptz not null,
  verified_at timestamptz,
  completion_token_hash text,
  completion_expires_at timestamptz,
  consumed_at timestamptz,
  requested_ip text,
  created_at timestamptz not null default now()
);

create index if not exists identity_challenges_lookup_idx
  on public.identity_verification_challenges (account_type, identifier, purpose, created_at desc);

alter table public.identity_verification_challenges enable row level security;

-- ---------------------------------------------------------------------------
-- 4. Administrator-assisted account recovery requests
-- ---------------------------------------------------------------------------
create table if not exists public.account_recovery_requests (
  id uuid primary key default gen_random_uuid(),
  account_type public.account_type not null,
  identifier text not null,
  claimed_name text not null check (char_length(trim(claimed_name)) between 2 and 120),
  contact_email text check (contact_email is null or contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  reason text not null check (char_length(trim(reason)) between 5 and 1000),
  status text not null default 'pending' check (status in ('pending', 'resolved', 'rejected')),
  admin_notes text,
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists account_recovery_requests_touch on public.account_recovery_requests;
create trigger account_recovery_requests_touch
  before update on public.account_recovery_requests
  for each row execute function public.touch_updated_at();

alter table public.account_recovery_requests enable row level security;

create policy "recovery requests admin"
  on public.account_recovery_requests for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- 5. Problem reports (authenticated self-service + admin review)
-- ---------------------------------------------------------------------------
create table if not exists public.problem_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references auth.users (id) on delete set null,
  reporter_identifier text,
  reporter_email text,
  category text not null default 'bug' check (category in ('bug', 'availability', 'placement', 'account', 'other')),
  subject text not null check (char_length(trim(subject)) between 3 and 140),
  description text not null check (char_length(trim(description)) between 10 and 2000),
  page_path text,
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved')),
  admin_notes text,
  resolved_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists problem_reports_touch on public.problem_reports;
create trigger problem_reports_touch
  before update on public.problem_reports
  for each row execute function public.touch_updated_at();

alter table public.problem_reports enable row level security;

create policy "problem reports read own or admin"
  on public.problem_reports for select to authenticated
  using (reporter_id = (select auth.uid()) or (select public.is_admin()));

create policy "problem reports insert own"
  on public.problem_reports for insert to authenticated
  with check (reporter_id = (select auth.uid()));

create policy "problem reports admin update"
  on public.problem_reports for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- 6. Harden auth trigger, registry linking, and revoke public unverified signup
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
  if reg.employee_id is null or not reg.is_active or not reg.auto_link then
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

create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  app_meta jsonb := coalesce(new.raw_app_meta_data, '{}'::jsonb);
  kind public.account_type;
  ident text;
  fname text;
  v_inst_email text;
begin
  -- Defense-in-depth: block unverified direct /auth/v1/signup calls.
  if coalesce((app_meta ->> 'identity_verified')::boolean, false) is not true then
    raise exception 'Registration requires institutional identity verification' using errcode = '42501';
  end if;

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
  v_inst_email := nullif(lower(trim(coalesce(meta ->> 'verified_institutional_email', ''))), '');

  if ident !~ '^[A-Z0-9][A-Z0-9_-]{1,31}$' then
    raise exception 'Invalid identifier' using errcode = '22023';
  end if;
  if char_length(fname) < 2 or char_length(fname) > 120 then
    raise exception 'Full name must be between 2 and 120 characters' using errcode = '22023';
  end if;
  if lower(new.email) <> public.identity_email(kind, ident) then
    raise exception 'Identifier does not match sign-in identity' using errcode = '22023';
  end if;

  insert into public.profiles (
    id, account_type, identifier, full_name, department, academic_year, section,
    contact_email, verified_institutional_email, email_verified_at
  )
  values (
    new.id, kind, ident, fname,
    nullif(trim(meta ->> 'department'), ''),
    nullif(trim(meta ->> 'academic_year'), ''),
    nullif(trim(meta ->> 'section'), ''),
    coalesce(nullif(trim(meta ->> 'contact_email'), ''), v_inst_email),
    v_inst_email,
    case when v_inst_email is not null then now() else null end
  );

  insert into public.user_roles (user_id, role) values (new.id, kind::text::public.app_role);
  insert into public.user_preferences (user_id) values (new.id) on conflict do nothing;

  perform public.link_account_from_registry(new.id);
  return new;
end $$;

-- Lock down legacy unverified registration RPC to service_role only.
revoke execute on function public.register_account(public.account_type, text, text, text, text, text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Service-role functions for OTP-verified registration and password recovery
-- ---------------------------------------------------------------------------
create or replace function public.service_check_rate_limit(
  p_bucket text,
  p_subject text,
  p_max_hits int,
  p_window_seconds int
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  k text := p_bucket || ':' || coalesce(nullif(trim(p_subject), ''), 'unknown');
  win timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  n int;
begin
  insert into public.anon_rate_limits (key, window_start, hits) values (k, win, 1)
  on conflict (key, window_start) do update set hits = public.anon_rate_limits.hits + 1
  returning hits into n;
  delete from public.anon_rate_limits where window_start < now() - interval '2 days';
  return n <= p_max_hits;
end $$;

create or replace function public.service_create_verified_account(
  p_account_type public.account_type,
  p_identifier text,
  p_full_name text,
  p_password text,
  p_institutional_email text,
  p_department text default null,
  p_academic_year text default null,
  p_section text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ident text := public.normalize_identifier(p_identifier);
  v_email text;
  v_inst text := lower(trim(coalesce(p_institutional_email, '')));
  uid uuid := gen_random_uuid();
  s_reg public.student_registry;
  e_reg public.employee_registry;
  ctx jsonb;
begin
  if p_account_type is null then
    raise exception 'Choose Student, Operator or Official' using errcode = '22023';
  end if;
  if ident !~ '^[A-Z0-9][A-Z0-9_-]{1,31}$' then
    raise exception 'Invalid identifier format' using errcode = '22023';
  end if;
  if v_inst !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Verified institutional email is required' using errcode = '22023';
  end if;
  if p_password is null or char_length(p_password) < 8 or char_length(p_password) > 72
     or p_password !~ '[A-Za-z]' or p_password !~ '[0-9]' then
    raise exception 'Password must be 8–72 characters and include letters and numbers' using errcode = '22023';
  end if;

  if p_account_type = 'student' then
    select * into s_reg from public.student_registry where roll_no = ident and is_active;
    if s_reg.roll_no is null or lower(s_reg.email) <> v_inst then
      raise exception 'Student roll number is not eligible for registration' using errcode = '42501';
    end if;
  else
    select * into e_reg from public.employee_registry where employee_id = ident and is_active;
    if e_reg.employee_id is null or e_reg.eligible_role <> p_account_type or lower(coalesce(e_reg.email, '')) <> v_inst then
      raise exception 'Employee ID is not authorised for this role' using errcode = '42501';
    end if;
  end if;

  v_email := public.identity_email(p_account_type, ident);
  if exists (select 1 from auth.users u where lower(u.email) = v_email)
     or exists (select 1 from public.profiles p
                where p.identifier = ident and ((p.account_type = 'student') = (p_account_type = 'student'))) then
    raise exception 'Account already exists' using errcode = '23505';
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
  )
  values (
    '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(),
    jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'identity_verified', true),
    jsonb_build_object(
      'account_type', p_account_type,
      'identifier', ident,
      'full_name', coalesce(nullif(trim(p_full_name), ''), case when p_account_type = 'student' then s_reg.full_name else e_reg.full_name end),
      'department', coalesce(nullif(trim(p_department), ''), case when p_account_type = 'student' then s_reg.department else e_reg.department end),
      'academic_year', coalesce(nullif(trim(p_academic_year), ''), s_reg.academic_year),
      'section', coalesce(nullif(trim(p_section), ''), s_reg.section),
      'verified_institutional_email', v_inst
    ),
    now(), now(), '', '', '', ''
  );

  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (uid::text, uid, jsonb_build_object('sub', uid::text, 'email', v_email, 'email_verified', true),
          'email', now(), now(), now());

  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (uid, 'auth.account_registered', 'profiles', uid::text,
          jsonb_build_object('account_type', p_account_type, 'identifier', ident));

  select jsonb_build_object(
    'linked_faculty_id', (select l.faculty_id from public.employee_profile_links l where l.user_id = uid),
    'assignments', (select count(*) from public.operator_assignments a where a.operator_id = uid),
    'placements', exists (select 1 from public.placement_staff_permissions x where x.user_id = uid)
  ) into ctx;

  return jsonb_build_object('ok', true, 'user_id', uid, 'identifier', ident, 'login_email', v_email) || ctx;
end $$;

create or replace function public.service_reset_verified_password(
  p_account_type public.account_type,
  p_identifier text,
  p_new_password text,
  p_institutional_email text,
  p_purpose text default 'recovery'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ident text := public.normalize_identifier(p_identifier);
  v_inst text := lower(trim(coalesce(p_institutional_email, '')));
  prof public.profiles;
  v_login_email text;
begin
  if p_new_password is null or char_length(p_new_password) < 8 or char_length(p_new_password) > 72
     or p_new_password !~ '[A-Za-z]' or p_new_password !~ '[0-9]' then
    raise exception 'Password must be 8–72 characters and include letters and numbers' using errcode = '22023';
  end if;

  select * into prof
  from public.profiles p
  where p.identifier = ident
    and ((p.account_type = 'student') = (p_account_type = 'student'));

  if prof.id is null then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;

  if p_account_type <> 'student' and prof.account_type <> p_account_type then
    raise exception 'Account category does not match this Employee ID' using errcode = '42501';
  end if;

  update auth.users
  set encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf', 10)),
      updated_at = now()
  where id = prof.id
  returning email into v_login_email;

  update public.profiles
  set verified_institutional_email = coalesce(verified_institutional_email, v_inst),
      email_verified_at = coalesce(email_verified_at, now())
  where id = prof.id;

  -- Revoke existing sessions so old tokens cannot continue after password recovery.
  delete from auth.sessions where user_id = prof.id;

  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (prof.id,
          case when p_purpose = 'register' then 'auth.account_recovered' else 'auth.password_reset' end,
          'user', prof.id::text,
          jsonb_build_object('account_type', prof.account_type, 'identifier', ident));

  return jsonb_build_object('ok', true, 'user_id', prof.id, 'login_email', v_login_email, 'account_type', prof.account_type);
end $$;

-- ---------------------------------------------------------------------------
-- 8. Harden profile claiming, operator assignments & admin password reset
-- ---------------------------------------------------------------------------
create or replace function public.claim_faculty_profile(p_faculty_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  prof public.profiles;
  reg public.employee_registry;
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

  select * into reg from public.employee_registry
  where employee_id = prof.identifier and is_active and eligible_role = 'official';
  if reg.employee_id is null then
    raise exception 'Your Employee ID is not verified in the official employee registry.' using errcode = '42501';
  end if;

  select * into fac from public.faculty_profiles where id = p_faculty_id and is_active;
  if fac.id is null then raise exception 'Faculty profile not found' using errcode = 'P0002'; end if;

  -- Enforce strict binding: employee may only claim their registry-mapped faculty profile
  -- (or, if faculty_id is not yet mapped, a profile whose verified public_email matches their registry email).
  if not (
    (reg.faculty_id is not null and reg.faculty_id = p_faculty_id)
    or (reg.faculty_id is null and reg.email is not null and fac.public_email is not null
        and lower(fac.public_email) = lower(reg.email))
  ) then
    raise exception 'You can only claim the faculty profile associated with your verified Employee ID. Contact an administrator to map your profile.'
      using errcode = '42501';
  end if;

  select user_id into taken from public.employee_profile_links where faculty_id = p_faculty_id;
  if taken is not null and taken <> uid then
    raise exception 'This profile is already linked to another account. Contact the Campus Presence administrator.' using errcode = '23505';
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

-- Prevent operators from self-assigning arbitrary faculty members.
create or replace function public.operator_add_official(p_faculty_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Operator assignments require administrator approval. Ask an administrator to assign officials to your account.' using errcode = '42501';
  end if;
  raise exception 'Use the Admin Console operator assignment controls to assign an operator.' using errcode = '22023';
end $$;

create or replace function public.admin_reset_password(p_user_id uuid, p_new_password text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_new_password is null or char_length(p_new_password) < 8 or char_length(p_new_password) > 72
     or p_new_password !~ '[A-Za-z]' or p_new_password !~ '[0-9]' then
    raise exception 'Password must be 8–72 characters with letters and numbers' using errcode = '22023';
  end if;
  update auth.users
  set encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf', 10)),
      updated_at = now()
  where id = p_user_id;
  delete from auth.sessions where user_id = p_user_id;
  insert into public.audit_logs (actor_id, action, entity, entity_id)
  values (auth.uid(), 'password.reset_by_admin', 'user', p_user_id::text);
end $$;

-- ---------------------------------------------------------------------------
-- 9. Admin registry CSV/Excel bulk import RPCs & program helpers
-- ---------------------------------------------------------------------------
create or replace function public.admin_import_student_registry(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  total int;
  n_added int := 0;
  n_updated int := 0;
  bad record;
  dup text;
  dup_email text;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Rows must be an array' using errcode = '22023'; end if;
  total := jsonb_array_length(p_rows);
  if total = 0 then raise exception 'No student rows to import' using errcode = '22023'; end if;
  if total > 5000 then raise exception 'A single import is limited to 5000 rows' using errcode = '22023'; end if;

  create temporary table _stu_reg on commit drop as
  select ord::int as row_no,
         public.normalize_identifier(r ->> 'roll_no') as roll_no,
         trim(coalesce(r ->> 'full_name', '')) as full_name,
         lower(trim(coalesce(r ->> 'email', ''))) as email,
         nullif(left(trim(coalesce(r ->> 'department', '')), 80), '') as department,
         nullif(left(trim(coalesce(r ->> 'academic_year', '')), 20), '') as academic_year,
         nullif(left(trim(coalesce(r ->> 'section', '')), 20), '') as section,
         coalesce((r ->> 'is_active')::boolean, true) as is_active,
         nullif(left(trim(coalesce(r ->> 'notes', '')), 300), '') as notes
  from jsonb_array_elements(p_rows) with ordinality as t(r, ord);

  select * into bad from _stu_reg
  where roll_no !~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'
     or char_length(full_name) < 2 or char_length(full_name) > 120
     or email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  limit 1;
  if found then
    raise exception 'Row % is invalid (roll number "%"). Verify roll number, name, and institutional email.', bad.row_no, bad.roll_no
      using errcode = '22023';
  end if;

  select roll_no into dup from _stu_reg group by roll_no having count(*) > 1 limit 1;
  if dup is not null then
    raise exception 'Duplicate roll number % appears more than once in this file', dup using errcode = '22023';
  end if;

  select email into dup_email from _stu_reg group by email having count(*) > 1 limit 1;
  if dup_email is not null then
    raise exception 'Duplicate institutional email % appears more than once in this file', dup_email using errcode = '22023';
  end if;

  with up as (
    insert into public.student_registry as sr
      (roll_no, full_name, email, department, academic_year, section, is_active, notes)
    select roll_no, full_name, email, department, academic_year, section, is_active, notes
    from _stu_reg
    on conflict (roll_no) do update set
      full_name = excluded.full_name,
      email = excluded.email,
      department = coalesce(excluded.department, sr.department),
      academic_year = coalesce(excluded.academic_year, sr.academic_year),
      section = coalesce(excluded.section, sr.section),
      is_active = excluded.is_active,
      notes = coalesce(excluded.notes, sr.notes)
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted) into n_added, n_updated from up;

  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'registry.students_imported', 'student_registry', null,
          jsonb_build_object('total', total, 'added', n_added, 'updated', n_updated));

  return jsonb_build_object('total', total, 'added', n_added, 'updated', n_updated);
end $$;

create or replace function public.admin_import_employee_registry(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  total int;
  n_added int := 0;
  n_updated int := 0;
  bad record;
  dup text;
  dup_email text;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Rows must be an array' using errcode = '22023'; end if;
  total := jsonb_array_length(p_rows);
  if total = 0 then raise exception 'No employee rows to import' using errcode = '22023'; end if;
  if total > 5000 then raise exception 'A single import is limited to 5000 rows' using errcode = '22023'; end if;

  create temporary table _emp_reg on commit drop as
  select ord::int as row_no,
         public.normalize_identifier(r ->> 'employee_id') as employee_id,
         trim(coalesce(r ->> 'full_name', '')) as full_name,
         lower(trim(coalesce(r ->> 'email', ''))) as email,
         lower(trim(coalesce(r ->> 'eligible_role', 'official'))) as eligible_role,
         nullif(left(trim(coalesce(r ->> 'department', '')), 80), '') as department,
         nullif(trim(coalesce(r ->> 'faculty_external_key', '')), '') as faculty_external_key,
         coalesce((r ->> 'can_manage_placements')::boolean, false) as can_manage_placements,
         coalesce((r ->> 'auto_link')::boolean, true) as auto_link,
         coalesce((r ->> 'is_active')::boolean, true) as is_active,
         nullif(left(trim(coalesce(r ->> 'notes', '')), 300), '') as notes
  from jsonb_array_elements(p_rows) with ordinality as t(r, ord);

  select * into bad from _emp_reg
  where employee_id !~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'
     or char_length(full_name) < 2 or char_length(full_name) > 120
     or email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or eligible_role not in ('official', 'operator')
  limit 1;
  if found then
    raise exception 'Row % is invalid (Employee ID "%"). Verify ID, name, institutional email, and role (official/operator).', bad.row_no, bad.employee_id
      using errcode = '22023';
  end if;

  select employee_id into dup from _emp_reg group by employee_id having count(*) > 1 limit 1;
  if dup is not null then
    raise exception 'Duplicate employee ID % appears more than once in this file', dup using errcode = '22023';
  end if;

  select email into dup_email from _emp_reg group by email having count(*) > 1 limit 1;
  if dup_email is not null then
    raise exception 'Duplicate institutional email % appears more than once in this file', dup_email using errcode = '22023';
  end if;

  with up as (
    insert into public.employee_registry as er
      (employee_id, full_name, email, eligible_role, faculty_id, department, can_manage_placements, auto_link, is_active, notes)
    select r.employee_id, r.full_name, r.email, r.eligible_role::public.account_type,
           (select fp.id from public.faculty_profiles fp where fp.external_key = r.faculty_external_key limit 1),
           r.department, r.can_manage_placements, r.auto_link, r.is_active, r.notes
    from _emp_reg r
    on conflict (employee_id) do update set
      full_name = excluded.full_name,
      email = excluded.email,
      eligible_role = excluded.eligible_role,
      faculty_id = coalesce(excluded.faculty_id, er.faculty_id),
      department = coalesce(excluded.department, er.department),
      can_manage_placements = excluded.can_manage_placements,
      auto_link = excluded.auto_link,
      is_active = excluded.is_active,
      notes = coalesce(excluded.notes, er.notes)
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted) into n_added, n_updated from up;

  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'registry.employees_imported', 'employee_registry', null,
          jsonb_build_object('total', total, 'added', n_added, 'updated', n_updated));

  return jsonb_build_object('total', total, 'added', n_added, 'updated', n_updated);
end $$;

-- Safe program deletion for owners/admins (handles session_roster RESTRICT FK cleanly)
create or replace function public.delete_placement_program(p_program_id uuid, p_force boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  marked_count int;
  prog_title text;
begin
  if not public.is_program_owner(p_program_id) then
    raise exception 'Only the program owner or an administrator can delete this program' using errcode = '42501';
  end if;
  select title into prog_title from public.placement_programs where id = p_program_id;
  if prog_title is null then
    raise exception 'Program not found' using errcode = 'P0002';
  end if;

  select count(*)::int into marked_count
  from public.session_roster sr
  join public.placement_sessions ps on ps.id = sr.session_id
  where ps.program_id = p_program_id and sr.status is not null;

  if marked_count > 0 and not p_force then
    raise exception 'This program has % marked attendance record(s). Archive it instead, or confirm permanent deletion.', marked_count
      using errcode = '22023';
  end if;

  delete from public.session_roster sr
  using public.placement_sessions ps
  where sr.session_id = ps.id and ps.program_id = p_program_id;

  delete from public.placement_sessions where program_id = p_program_id;
  delete from public.program_roster_entries where program_id = p_program_id;
  delete from public.roster_import_history where program_id = p_program_id;
  delete from public.program_staff where program_id = p_program_id;
  delete from public.placement_programs where id = p_program_id;

  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'placement.program_deleted', 'placement_programs', p_program_id::text,
          jsonb_build_object('title', prog_title, 'forced', p_force, 'marked_records_removed', marked_count));
end $$;

-- ---------------------------------------------------------------------------
-- 10. Updated get_my_context() and admin_list_users()
-- ---------------------------------------------------------------------------
create or replace function public.get_my_context()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'profile', (select to_jsonb(p) from public.profiles p where p.id = (select auth.uid())),
    'roles', coalesce((select jsonb_agg(r.role order by r.role) from public.user_roles r where r.user_id = (select auth.uid())), '[]'::jsonb),
    'linked_faculty_id', (select l.faculty_id from public.employee_profile_links l where l.user_id = (select auth.uid())),
    'eligible_faculty_id', (
      select coalesce(
        e.faculty_id,
        (select fp.id from public.faculty_profiles fp
         where fp.is_active and e.email is not null and fp.public_email is not null
           and lower(fp.public_email) = lower(e.email)
         limit 1)
      )
      from public.profiles p
      join public.employee_registry e on e.employee_id = p.identifier and e.is_active and e.eligible_role = 'official'
      where p.id = (select auth.uid()) and p.account_type = 'official'
    ),
    'assigned_faculty_ids', coalesce((select jsonb_agg(a.faculty_id) from public.operator_assignments a where a.operator_id = (select auth.uid())), '[]'::jsonb),
    'can_manage_placements', public.can_manage_placements(),
    'registry_status', (select case when exists (select 1 from public.employee_profile_links l where l.user_id = p.id) then 'verified'
                                    when e.employee_id is null then 'not_registered'
                                    when not e.is_active then 'inactive'
                                    when not e.auto_link then 'pending_verification'
                                    else 'verified' end
                        from public.profiles p left join public.employee_registry e on e.employee_id = p.identifier
                        where p.id = (select auth.uid()) and p.account_type <> 'student')
  )
$$;

drop function if exists public.admin_list_users(text, int);
create or replace function public.admin_list_users(p_search text default null, p_limit int default 100)
returns table (
  id uuid, account_type public.account_type, identifier text, full_name text, roles public.app_role[],
  linked_faculty_id uuid, linked_faculty_name text, assignment_count int, can_manage_placements boolean,
  verified_institutional_email text, email_verified_at timestamptz, created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return query
    select p.id, p.account_type, p.identifier, p.full_name,
           array(select r.role from public.user_roles r where r.user_id = p.id order by r.role),
           l.faculty_id, f.display_name,
           (select count(*)::int from public.operator_assignments a where a.operator_id = p.id),
           exists (select 1 from public.placement_staff_permissions x where x.user_id = p.id),
           p.verified_institutional_email,
           p.email_verified_at,
           p.created_at
    from public.profiles p
    left join public.employee_profile_links l on l.user_id = p.id
    left join public.faculty_profiles f on f.id = l.faculty_id
    where p_search is null or p.full_name ilike '%' || p_search || '%' or p.identifier ilike '%' || p_search || '%'
    order by p.created_at desc
    limit least(greatest(p_limit, 1), 500);
end $$;

-- ---------------------------------------------------------------------------
-- 11. Audit triggers and function grants
-- ---------------------------------------------------------------------------
drop trigger if exists audit_student_registry on public.student_registry;
create trigger audit_student_registry
  after insert or update or delete on public.student_registry
  for each row execute function public.audit_row_change();

drop trigger if exists audit_recovery_requests on public.account_recovery_requests;
create trigger audit_recovery_requests
  after insert or update or delete on public.account_recovery_requests
  for each row execute function public.audit_row_change();

revoke execute on function
  public.service_check_rate_limit(text, text, int, int),
  public.service_create_verified_account(public.account_type, text, text, text, text, text, text, text),
  public.service_reset_verified_password(public.account_type, text, text, text, text)
from public, anon, authenticated;

grant execute on function
  public.service_check_rate_limit(text, text, int, int),
  public.service_create_verified_account(public.account_type, text, text, text, text, text, text, text),
  public.service_reset_verified_password(public.account_type, text, text, text, text)
to service_role;

revoke execute on function
  public.admin_import_student_registry(jsonb),
  public.admin_import_employee_registry(jsonb),
  public.delete_placement_program(uuid, boolean),
  public.admin_list_users(text, int),
  public.get_my_context()
from public, anon;

grant execute on function
  public.admin_import_student_registry(jsonb),
  public.admin_import_employee_registry(jsonb),
  public.delete_placement_program(uuid, boolean),
  public.admin_list_users(text, int),
  public.get_my_context()
to authenticated;
