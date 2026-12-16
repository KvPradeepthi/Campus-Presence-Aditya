-- Campus Presence — frictionless registration (no activation codes, no approval queue, no email needed)
--
-- Supabase Auth rejects non-deliverable sign-in addresses at /signup, and the product requirement is
-- that users register with a roll number / employee ID only. Accounts are therefore created here,
-- server-side, with a bcrypt hash produced by pgcrypto. The plaintext password is never stored.
-- The client then signs in normally with supabase.auth.signInWithPassword, so sessions, refresh
-- tokens and password changes are all handled by Supabase Auth.

create table if not exists public.anon_rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (key, window_start)
);
alter table public.anon_rate_limits enable row level security;  -- no policies: functions only

create or replace function public.request_ip()
returns text language sql stable set search_path = '' as $$
  select coalesce(
    split_part(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ',', 1),
    nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip',
    'unknown')
$$;

create or replace function public.check_anon_rate_limit(bucket text, max_hits int, window_seconds int)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  k text := bucket || ':' || public.request_ip();
  win timestamptz := to_timestamp(floor(extract(epoch from now()) / window_seconds) * window_seconds);
  n int;
begin
  insert into public.anon_rate_limits (key, window_start, hits) values (k, win, 1)
  on conflict (key, window_start) do update set hits = public.anon_rate_limits.hits + 1
  returning hits into n;
  delete from public.anon_rate_limits where window_start < now() - interval '1 day';
  return n <= max_hits;
end $$;

create or replace function public.register_account(
  p_account_type public.account_type,
  p_identifier text,
  p_full_name text,
  p_password text,
  p_department text default null,
  p_academic_year text default null,
  p_section text default null,
  p_contact_email text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ident text := public.normalize_identifier(p_identifier);
  v_email text;
  uid uuid := gen_random_uuid();
  ctx jsonb;
begin
  if not public.check_anon_rate_limit('register', 12, 3600) then
    raise exception 'Too many registrations from this network. Please try again later.' using errcode = '54000';
  end if;
  if p_account_type is null then
    raise exception 'Choose Student, Operator or Official' using errcode = '22023';
  end if;
  if ident !~ '^[A-Z0-9][A-Z0-9_-]{1,31}$' then
    raise exception 'Enter a valid % (letters and numbers only)',
      case when p_account_type = 'student' then 'roll number' else 'employee ID' end using errcode = '22023';
  end if;
  if char_length(trim(coalesce(p_full_name, ''))) < 2 then
    raise exception 'Enter your full name' using errcode = '22023';
  end if;
  if p_password is null or char_length(p_password) < 8 or char_length(p_password) > 72
     or p_password !~ '[A-Za-z]' or p_password !~ '[0-9]' then
    raise exception 'Password must be 8–72 characters and include letters and numbers' using errcode = '22023';
  end if;
  if p_contact_email is not null and trim(p_contact_email) <> '' and trim(p_contact_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid email address or leave it blank' using errcode = '22023';
  end if;

  v_email := public.identity_email(p_account_type, ident);
  if exists (select 1 from auth.users u where lower(u.email) = v_email)
     or exists (select 1 from public.profiles p
                where p.identifier = ident and ((p.account_type = 'student') = (p_account_type = 'student'))) then
    raise exception 'An account with this % already exists. Please sign in instead.',
      case when p_account_type = 'student' then 'roll number' else 'employee ID' end using errcode = '23505';
  end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', v_email,
          extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(),
          jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
          jsonb_build_object('account_type', p_account_type, 'identifier', ident, 'full_name', trim(p_full_name),
                             'department', p_department, 'academic_year', p_academic_year, 'section', p_section,
                             'contact_email', nullif(trim(coalesce(p_contact_email, '')), '')),
          now(), now(), '', '', '', '');

  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (uid::text, uid, jsonb_build_object('sub', uid::text, 'email', v_email, 'email_verified', true),
          'email', now(), now(), now());

  select jsonb_build_object(
    'linked_faculty_id', (select l.faculty_id from public.employee_profile_links l where l.user_id = uid),
    'assignments', (select count(*) from public.operator_assignments a where a.operator_id = uid),
    'placements', exists (select 1 from public.placement_staff_permissions x where x.user_id = uid)
  ) into ctx;

  return jsonb_build_object('ok', true, 'identifier', ident, 'login_email', v_email) || ctx;
end $$;

-- Admin-assisted password reset (no email channel exists for roll-number accounts).
create or replace function public.admin_reset_password(p_user_id uuid, p_new_password text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_new_password is null or char_length(p_new_password) < 8 or p_new_password !~ '[A-Za-z]' or p_new_password !~ '[0-9]' then
    raise exception 'Password must be at least 8 characters with letters and numbers' using errcode = '22023';
  end if;
  update auth.users set encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf', 10)), updated_at = now()
  where id = p_user_id;
  insert into public.audit_logs (actor_id, action, entity, entity_id) values (auth.uid(), 'password.reset_by_admin', 'user', p_user_id::text);
end $$;

-- Admin-assisted linking for real university staff (after institutional identity verification).
create or replace function public.admin_link_official(p_user_id uuid, p_faculty_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  delete from public.employee_profile_links where user_id = p_user_id or faculty_id = p_faculty_id;
  insert into public.employee_profile_links (user_id, faculty_id, method, linked_by) values (p_user_id, p_faculty_id, 'admin', auth.uid());
  insert into public.user_roles (user_id, role, granted_by) values (p_user_id, 'official', auth.uid()) on conflict do nothing;
end $$;

revoke execute on function public.register_account(public.account_type, text, text, text, text, text, text, text) from public;
grant execute on function public.register_account(public.account_type, text, text, text, text, text, text, text) to anon, authenticated;
revoke execute on function public.check_anon_rate_limit(text, int, int), public.request_ip() from public, anon, authenticated;
revoke execute on function public.admin_reset_password(uuid, text), public.admin_link_official(uuid, uuid) from public, anon;
grant execute on function public.admin_reset_password(uuid, text), public.admin_link_official(uuid, uuid) to authenticated;
