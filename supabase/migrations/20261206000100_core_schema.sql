-- Campus Presence — core schema
-- Real-Time Campus Presence Intelligence System

create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;

-- ---------------------------------------------------------------------------
-- Enumerations
-- ---------------------------------------------------------------------------
create type public.app_role as enum ('student', 'operator', 'official', 'admin');
create type public.account_type as enum ('student', 'operator', 'official');
create type public.availability_status as enum ('available', 'unavailable', 'in_meeting', 'at_lunch', 'on_leave');
create type public.attendance_status as enum ('present', 'absent');

-- ---------------------------------------------------------------------------
-- University structure
-- ---------------------------------------------------------------------------
create table public.schools (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  created_at timestamptz not null default now()
);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  school_id uuid references public.schools (id) on delete set null,
  aliases text[] not null default '{}',
  sort_order int not null default 100,
  created_at timestamptz not null default now()
);
create index departments_school_idx on public.departments (school_id);

create table public.faculty_profiles (
  id uuid primary key default gen_random_uuid(),
  external_key text not null unique,            -- stable import key, e.g. aec:1067 or leadership:dr-g-suresh
  full_name text not null,
  display_name text not null,
  normalized_name text not null,
  designation text not null default 'Faculty',
  secondary_designation text,
  department_id uuid references public.departments (id) on delete set null,
  school text,
  photo_url text,
  qualifications text,
  experience text,
  specialization text,
  cabin text,
  building text,
  profile_url text,
  public_email text,
  public_phone text,
  seniority_rank int not null default 1000,     -- lower = more senior (from verified designations)
  is_senior_official boolean not null default false,
  is_hod boolean not null default false,
  is_dean boolean not null default false,
  is_demo boolean not null default false,       -- fictional academic-demonstration profile
  is_active boolean not null default true,
  search_text text not null default '',
  source_url text,
  retrieved_at timestamptz,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index faculty_profiles_department_idx on public.faculty_profiles (department_id);
create index faculty_profiles_search_trgm_idx on public.faculty_profiles using gin (search_text extensions.gin_trgm_ops);
create index faculty_profiles_rank_idx on public.faculty_profiles (seniority_rank, display_name);

create table public.faculty_profile_sources (
  id uuid primary key default gen_random_uuid(),
  faculty_id uuid not null references public.faculty_profiles (id) on delete cascade,
  source_url text not null,
  source_record jsonb not null default '{}',
  retrieved_at timestamptz not null default now(),
  unique (faculty_id, source_url)
);

-- ---------------------------------------------------------------------------
-- Identity
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  account_type public.account_type not null,
  identifier text not null,                      -- normalized roll number or employee ID
  full_name text not null,
  department text,
  academic_year text,
  section text,
  contact_email text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_identifier_format check (identifier ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'),
  constraint profiles_name_len check (char_length(full_name) between 2 and 120)
);
-- Students and staff live in separate identifier namespaces.
create unique index profiles_identifier_unique
  on public.profiles ((case when account_type = 'student' then 'S' else 'E' end), identifier);

create table public.user_roles (
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.app_role not null,
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

-- Trusted employee registry (provisioned by administrators or the demo provisioner).
create table public.employee_registry (
  employee_id text primary key,
  full_name text not null,
  eligible_role public.account_type not null check (eligible_role in ('operator', 'official')),
  faculty_id uuid references public.faculty_profiles (id) on delete set null,
  can_manage_placements boolean not null default false,
  auto_link boolean not null default false,       -- link automatically on registration (demo or pre-verified)
  is_demo boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Pre-provisioned operator → official assignments, materialised when the operator account is linked.
create table public.registry_operator_assignments (
  employee_id text not null references public.employee_registry (employee_id) on delete cascade,
  faculty_id uuid not null references public.faculty_profiles (id) on delete cascade,
  primary key (employee_id, faculty_id)
);

create table public.employee_profile_links (
  user_id uuid primary key references auth.users (id) on delete cascade,
  faculty_id uuid not null unique references public.faculty_profiles (id) on delete cascade,
  method text not null check (method in ('registry', 'admin')),
  linked_by uuid references auth.users (id) on delete set null,
  linked_at timestamptz not null default now()
);

create table public.operator_assignments (
  operator_id uuid not null references auth.users (id) on delete cascade,
  faculty_id uuid not null references public.faculty_profiles (id) on delete cascade,
  assigned_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (operator_id, faculty_id)
);
create index operator_assignments_faculty_idx on public.operator_assignments (faculty_id);

create table public.placement_staff_permissions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Faculty availability
-- ---------------------------------------------------------------------------
-- One canonical row per faculty profile. status = null means "cleared / unconfirmed".
create table public.faculty_current_status (
  faculty_id uuid primary key references public.faculty_profiles (id) on delete cascade,
  status public.availability_status,
  note text check (note is null or char_length(note) <= 140),
  expected_return text check (expected_return is null or char_length(expected_return) <= 40),
  set_via text check (set_via in ('self', 'operator', 'admin', 'system')),
  confirmed_at timestamptz,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  version bigint not null default 0
);
create index faculty_current_status_expiry_idx on public.faculty_current_status (expires_at) where status is not null;

create table public.faculty_status_history (
  id bigint generated always as identity primary key,
  faculty_id uuid not null references public.faculty_profiles (id) on delete cascade,
  action text not null check (action in ('set', 'clear', 'expire')),
  status public.availability_status,
  previous_status public.availability_status,
  note text,
  expected_return text,
  actor_id uuid references auth.users (id) on delete set null,
  actor_role text,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index faculty_status_history_faculty_idx on public.faculty_status_history (faculty_id, created_at desc);
create index faculty_status_history_actor_idx on public.faculty_status_history (actor_id, created_at desc);

create table public.faculty_bookmarks (
  user_id uuid not null references auth.users (id) on delete cascade,
  faculty_id uuid not null references public.faculty_profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, faculty_id)
);

create table public.availability_subscriptions (
  user_id uuid not null references auth.users (id) on delete cascade,
  faculty_id uuid not null references public.faculty_profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, faculty_id)
);
create index availability_subscriptions_faculty_idx on public.availability_subscriptions (faculty_id);

create table public.recently_viewed_faculty (
  user_id uuid not null references auth.users (id) on delete cascade,
  faculty_id uuid not null references public.faculty_profiles (id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (user_id, faculty_id)
);
create index recently_viewed_user_idx on public.recently_viewed_faculty (user_id, viewed_at desc);

-- ---------------------------------------------------------------------------
-- Placement management
-- ---------------------------------------------------------------------------
create table public.placement_programs (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 3 and 140),
  organization text not null check (char_length(organization) between 1 and 120),
  description text check (description is null or char_length(description) <= 2000),
  start_date date not null,
  end_date date not null,
  target_departments text[] not null default '{}',
  academic_year text,
  location text,
  responsible_faculty text,
  coordinator text,
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint placement_programs_dates check (end_date >= start_date)
);

create table public.program_staff (
  program_id uuid not null references public.placement_programs (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'staff' check (role in ('owner', 'staff')),
  added_at timestamptz not null default now(),
  primary key (program_id, user_id)
);
create index program_staff_user_idx on public.program_staff (user_id);

create table public.program_roster_entries (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.placement_programs (id) on delete cascade,
  roll_no text not null,
  roll_no_norm text not null,
  full_name text not null,
  department text,
  section text,
  academic_year text,
  batch text,
  phone text,
  email text,
  proctor_name text,
  proctor_phone text,
  proctor_email text,
  extra jsonb not null default '{}',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (program_id, roll_no_norm)
);
create index program_roster_entries_program_idx on public.program_roster_entries (program_id, is_active);

create table public.placement_sessions (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.placement_programs (id) on delete cascade,
  session_date date not null,
  label text not null check (char_length(label) between 2 and 80),
  start_time time,
  end_time time,
  venue text,
  responsible_faculty text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index placement_sessions_unique_label on public.placement_sessions (program_id, session_date, lower(label));

-- Historical roster snapshot per session; holds the single current attendance mark.
create table public.session_roster (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.placement_sessions (id) on delete cascade,
  roster_entry_id uuid not null references public.program_roster_entries (id) on delete restrict,
  status public.attendance_status,               -- null = unmarked
  marked_by uuid references auth.users (id) on delete set null,
  marked_at timestamptz,
  unique (session_id, roster_entry_id)
);
create index session_roster_session_idx on public.session_roster (session_id, status);

create table public.attendance_change_history (
  id bigint generated always as identity primary key,
  session_roster_id uuid not null references public.session_roster (id) on delete cascade,
  previous_status public.attendance_status,
  new_status public.attendance_status,
  changed_by uuid references auth.users (id) on delete set null,
  changed_at timestamptz not null default now()
);
create index attendance_change_history_row_idx on public.attendance_change_history (session_roster_id, changed_at desc);

create table public.roster_import_history (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.placement_programs (id) on delete cascade,
  file_name text,
  sheet_name text,
  total_rows int not null default 0,
  added int not null default 0,
  updated int not null default 0,
  skipped int not null default 0,
  imported_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Supporting tables
-- ---------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null default 'availability',
  title text not null,
  body text,
  faculty_id uuid references public.faculty_profiles (id) on delete cascade,
  dedupe_key text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);
create unique index notifications_dedupe_idx on public.notifications (user_id, dedupe_key) where dedupe_key is not null;

create table public.user_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  notify_in_app boolean not null default true,
  notify_browser boolean not null default false,
  reduce_motion boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users (id) on delete set null,
  action text not null,
  entity text not null,
  entity_id text,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_logs_created_idx on public.audit_logs (created_at desc);

create table public.application_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.api_rate_limits (
  user_id uuid not null references auth.users (id) on delete cascade,
  bucket text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (user_id, bucket, window_start)
);

-- updated_at maintenance
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger faculty_profiles_touch before update on public.faculty_profiles for each row execute function public.touch_updated_at();
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
create trigger employee_registry_touch before update on public.employee_registry for each row execute function public.touch_updated_at();
create trigger placement_programs_touch before update on public.placement_programs for each row execute function public.touch_updated_at();
create trigger program_roster_entries_touch before update on public.program_roster_entries for each row execute function public.touch_updated_at();
