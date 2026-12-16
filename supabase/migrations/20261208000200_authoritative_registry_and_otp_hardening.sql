-- Campus Presence — security follow-up migration
--   1. Support non-enumerating decoy OTP challenges (is_decoy)
--   2. Enforce authoritative registry values during registration & trigger execution
--   3. Restrict self-service profile updates to contact_email & avatar_url only
--   4. Provide audited administrator-controlled identity/academic correction RPC

alter table public.identity_verification_challenges
  add column if not exists is_decoy boolean not null default false;

-- Restrict non-admin users from altering their authoritative name or academic classification.
revoke update on public.profiles from authenticated, anon;
grant update (contact_email, avatar_url) on public.profiles to authenticated;

create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  app_meta jsonb := coalesce(new.raw_app_meta_data, '{}'::jsonb);
  kind public.account_type;
  ident text;
  fname text;
  dept text;
  acad_year text;
  sec text;
  v_inst_email text;
  s_reg public.student_registry;
  e_reg public.employee_registry;
begin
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
  v_inst_email := nullif(lower(trim(coalesce(meta ->> 'verified_institutional_email', ''))), '');

  if ident !~ '^[A-Z0-9][A-Z0-9_-]{1,31}$' then
    raise exception 'Invalid identifier' using errcode = '22023';
  end if;
  if lower(new.email) <> public.identity_email(kind, ident) then
    raise exception 'Identifier does not match sign-in identity' using errcode = '22023';
  end if;

  -- Enforce authoritative institutional registry fields when present.
  if kind = 'student' then
    select * into s_reg from public.student_registry where roll_no = ident and is_active;
    if s_reg.roll_no is null then
      raise exception 'Student roll number is not active in student_registry' using errcode = '42501';
    end if;
    fname := trim(s_reg.full_name);
    dept := nullif(trim(coalesce(s_reg.department, '')), '');
    acad_year := nullif(trim(coalesce(s_reg.academic_year, '')), '');
    sec := nullif(trim(coalesce(s_reg.section, '')), '');
    v_inst_email := lower(trim(s_reg.email));
  else
    select * into e_reg from public.employee_registry where employee_id = ident and is_active;
    if e_reg.employee_id is null or e_reg.eligible_role <> kind then
      raise exception 'Employee ID is not authorised for this role in employee_registry' using errcode = '42501';
    end if;
    fname := trim(e_reg.full_name);
    dept := nullif(trim(coalesce(e_reg.department, '')), '');
    acad_year := null;
    sec := null;
    v_inst_email := coalesce(nullif(lower(trim(coalesce(e_reg.email, ''))), ''), v_inst_email);
  end if;

  if char_length(fname) < 2 or char_length(fname) > 120 then
    raise exception 'Full name must be between 2 and 120 characters' using errcode = '22023';
  end if;

  insert into public.profiles (
    id, account_type, identifier, full_name, department, academic_year, section,
    contact_email, verified_institutional_email, email_verified_at
  )
  values (
    new.id, kind, ident, fname, dept, acad_year, sec,
    coalesce(nullif(trim(meta ->> 'contact_email'), ''), v_inst_email),
    v_inst_email,
    case when v_inst_email is not null then now() else null end
  );

  insert into public.user_roles (user_id, role) values (new.id, kind::text::public.app_role);
  insert into public.user_preferences (user_id) values (new.id) on conflict do nothing;

  perform public.link_account_from_registry(new.id);
  return new;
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
  auth_name text;
  auth_dept text;
  auth_year text;
  auth_section text;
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
    auth_name := trim(s_reg.full_name);
    auth_dept := nullif(trim(coalesce(s_reg.department, '')), '');
    auth_year := nullif(trim(coalesce(s_reg.academic_year, '')), '');
    auth_section := nullif(trim(coalesce(s_reg.section, '')), '');
  else
    select * into e_reg from public.employee_registry where employee_id = ident and is_active;
    if e_reg.employee_id is null or e_reg.eligible_role <> p_account_type or lower(coalesce(e_reg.email, '')) <> v_inst then
      raise exception 'Employee ID is not authorised for this role' using errcode = '42501';
    end if;
    auth_name := trim(e_reg.full_name);
    auth_dept := nullif(trim(coalesce(e_reg.department, '')), '');
    auth_year := null;
    auth_section := null;
  end if;

  v_email := public.identity_email(p_account_type, ident);
  if exists (select 1 from auth.users u where lower(u.email) = v_email)
     or exists (select 1 from public.profiles p
                where p.identifier = ident and ((p.account_type = 'student') = (p_account_type = 'student'))) then
    raise exception 'Account already exists' using errcode = '23505';
  end if;

  -- Authoritative registry fields always take precedence; client parameters are ignored.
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
      'full_name', auth_name,
      'department', auth_dept,
      'academic_year', auth_year,
      'section', auth_section,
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

-- Administrator-controlled correction of authoritative name / academic classification.
create or replace function public.admin_update_profile_identity(
  p_user_id uuid,
  p_full_name text,
  p_department text default null,
  p_academic_year text default null,
  p_section text default null,
  p_sync_registry boolean default true
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  prev public.profiles;
  v_name text := trim(coalesce(p_full_name, ''));
  v_dept text := nullif(left(trim(coalesce(p_department, '')), 80), '');
  v_year text := nullif(left(trim(coalesce(p_academic_year, '')), 20), '');
  v_sec text := nullif(left(trim(coalesce(p_section, '')), 20), '');
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'Full name must be between 2 and 120 characters' using errcode = '22023';
  end if;

  select * into prev from public.profiles where id = p_user_id;
  if prev.id is null then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;

  if prev.account_type <> 'student' then
    v_year := null;
    v_sec := null;
  end if;

  update public.profiles
  set full_name = v_name,
      department = v_dept,
      academic_year = v_year,
      section = v_sec
  where id = p_user_id;

  if p_sync_registry then
    if prev.account_type = 'student' then
      update public.student_registry
      set full_name = v_name,
          department = v_dept,
          academic_year = v_year,
          section = v_sec
      where roll_no = prev.identifier;
    else
      update public.employee_registry
      set full_name = v_name,
          department = v_dept
      where employee_id = prev.identifier;
    end if;
  end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (
    auth.uid(),
    'identity.corrected_by_admin',
    'profiles',
    p_user_id::text,
    jsonb_build_object(
      'identifier', prev.identifier,
      'previous', jsonb_build_object('full_name', prev.full_name, 'department', prev.department, 'academic_year', prev.academic_year, 'section', prev.section),
      'updated', jsonb_build_object('full_name', v_name, 'department', v_dept, 'academic_year', v_year, 'section', v_sec),
      'synced_registry', p_sync_registry
    )
  );

  return jsonb_build_object('ok', true, 'user_id', p_user_id);
end $$;

drop function if exists public.admin_list_users(text, int);
create or replace function public.admin_list_users(p_search text default null, p_limit int default 100)
returns table (
  id uuid, account_type public.account_type, identifier text, full_name text,
  department text, academic_year text, section text, roles public.app_role[],
  linked_faculty_id uuid, linked_faculty_name text, assignment_count int, can_manage_placements boolean,
  verified_institutional_email text, email_verified_at timestamptz, created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return query
    select p.id, p.account_type, p.identifier, p.full_name,
           p.department, p.academic_year, p.section,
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

revoke execute on function
  public.service_create_verified_account(public.account_type, text, text, text, text, text, text, text)
from public, anon, authenticated;
grant execute on function
  public.service_create_verified_account(public.account_type, text, text, text, text, text, text, text)
to service_role;

revoke execute on function
  public.admin_update_profile_identity(uuid, text, text, text, text, boolean),
  public.admin_list_users(text, int)
from public, anon;
grant execute on function
  public.admin_update_profile_identity(uuid, text, text, text, text, boolean),
  public.admin_list_users(text, int)
to authenticated;
