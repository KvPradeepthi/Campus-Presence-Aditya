-- Campus Presence — official calendar + Teams-style presence controls
--   * publish_faculty_status gains an optional p_until (status duration)
--   * set_faculty_status_note: change the status message without touching the status
--   * official_events: personal calendar for officials; an event can switch the
--     official's live status for its duration and restore the previous one after
--   * one-minute pg_cron tick applies/restores calendar statuses and expires old ones

-- ---------------------------------------------------------------------------
-- Status with duration
-- ---------------------------------------------------------------------------
drop function if exists public.publish_faculty_status(uuid, public.availability_status, text, text);

create or replace function public.publish_faculty_status(
  p_faculty_id uuid,
  p_status public.availability_status,
  p_note text default null,
  p_expected_return text default null,
  p_until timestamptz default null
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
  if p_until is not null and (p_until <= now() + interval '1 minute' or p_until > now() + interval '14 days') then
    raise exception 'Duration must end between 1 minute and 14 days from now' using errcode = '22023';
  end if;

  p_note := nullif(left(trim(coalesce(p_note, '')), 140), '');
  p_expected_return := nullif(left(trim(coalesce(p_expected_return, '')), 40), '');

  insert into public.faculty_current_status (faculty_id) values (p_faculty_id) on conflict do nothing;
  select * into cur from public.faculty_current_status where faculty_id = p_faculty_id for update;
  prev_effective := public.effective_status(cur.status, cur.expires_at);
  new_expiry := coalesce(p_until, public.next_status_expiry(now()));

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

-- Status message only (Teams "Set status message"). Shown while a status is active.
create or replace function public.set_faculty_status_note(p_faculty_id uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  via text;
  cur public.faculty_current_status;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  via := public.faculty_update_role(p_faculty_id);
  if via is null then
    raise exception 'You are not authorised to update this faculty member''s availability' using errcode = '42501';
  end if;
  if not public.check_rate_limit('status_publish', 30, 60) then
    raise exception 'Too many status updates. Please wait a moment.' using errcode = '54000';
  end if;
  p_note := nullif(left(trim(coalesce(p_note, '')), 140), '');

  select * into cur from public.faculty_current_status where faculty_id = p_faculty_id for update;
  if not found or public.effective_status(cur.status, cur.expires_at) = 'unconfirmed' then
    raise exception 'Set a status first — the message is shown alongside it' using errcode = '22023';
  end if;

  update public.faculty_current_status set note = p_note, updated_at = now(), version = cur.version + 1
  where faculty_id = p_faculty_id returning * into cur;

  return jsonb_build_object(
    'faculty_id', cur.faculty_id, 'status', cur.status, 'effective_status', public.effective_status(cur.status, cur.expires_at),
    'note', cur.note, 'expected_return', cur.expected_return, 'confirmed_at', cur.confirmed_at,
    'expires_at', cur.expires_at, 'set_via', cur.set_via, 'version', cur.version);
end $$;

-- ---------------------------------------------------------------------------
-- Official calendar
-- ---------------------------------------------------------------------------
create table public.official_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  faculty_id uuid references public.faculty_profiles (id) on delete set null,
  title text not null check (char_length(trim(title)) between 1 and 120),
  description text check (description is null or char_length(description) <= 1000),
  location text check (location is null or char_length(location) <= 120),
  category text not null default 'meeting' check (category in ('meeting', 'class', 'event', 'deadline', 'leave', 'personal')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  all_day boolean not null default false,
  visibility text not null default 'private' check (visibility in ('private', 'public')),
  auto_status public.availability_status,
  -- internal bookkeeping for the calendar → presence tick (not writable by clients)
  status_applied boolean not null default false,
  applied_version bigint,
  prev_status public.availability_status,
  prev_note text,
  prev_expected_return text,
  prev_expires_at timestamptz,
  status_restored boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint official_events_time_order check (ends_at > starts_at),
  constraint official_events_max_span check (ends_at - starts_at <= interval '31 days')
);
create index official_events_owner_idx on public.official_events (owner_id, starts_at);
create index official_events_faculty_idx on public.official_events (faculty_id, starts_at) where visibility = 'public';
create index official_events_pending_idx on public.official_events (starts_at) where auto_status is not null and not status_restored;

-- Clients can only set the descriptive fields; ownership and bookkeeping are server-controlled.
create or replace function public.official_events_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then  -- pg_cron / service context
    new.updated_at := now();
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.owner_id := auth.uid();
    new.created_at := now();
    new.status_applied := false; new.status_restored := false; new.applied_version := null;
    new.prev_status := null; new.prev_note := null; new.prev_expected_return := null; new.prev_expires_at := null;
  else
    new.owner_id := old.owner_id;
    new.created_at := old.created_at;
    new.status_applied := old.status_applied; new.status_restored := old.status_restored; new.applied_version := old.applied_version;
    new.prev_status := old.prev_status; new.prev_note := old.prev_note;
    new.prev_expected_return := old.prev_expected_return; new.prev_expires_at := old.prev_expires_at;
    -- Rescheduling an event that has not started yet re-arms it.
    if (new.starts_at, new.ends_at, new.auto_status) is distinct from (old.starts_at, old.ends_at, old.auto_status)
       and new.starts_at > now() then
      new.status_applied := false; new.status_restored := false; new.applied_version := null;
    end if;
  end if;
  new.faculty_id := (select l.faculty_id from public.employee_profile_links l where l.user_id = new.owner_id);
  new.title := trim(new.title);
  new.location := nullif(trim(coalesce(new.location, '')), '');
  new.description := nullif(trim(coalesce(new.description, '')), '');
  new.updated_at := now();
  return new;
end $$;

create trigger official_events_guard before insert or update on public.official_events
for each row execute function public.official_events_guard();

alter table public.official_events enable row level security;

create policy "events: owner and public read" on public.official_events for select to authenticated
  using (owner_id = (select auth.uid()) or visibility = 'public' or (select public.is_admin()));
create policy "events: officials create their own" on public.official_events for insert to authenticated
  with check (owner_id = (select auth.uid()) and (select public.has_role('official')));
create policy "events: owner updates" on public.official_events for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "events: owner deletes" on public.official_events for delete to authenticated
  using (owner_id = (select auth.uid()));

grant select, insert, update, delete on public.official_events to authenticated;

-- Public events are readable by everyone signed in, but only the descriptive parts matter;
-- this view hides bookkeeping and is what the directory uses.
create or replace view public.faculty_public_events with (security_invoker = true) as
select e.id, e.faculty_id, e.title, e.location, e.category, e.starts_at, e.ends_at, e.all_day
from public.official_events e
where e.visibility = 'public' and e.faculty_id is not null;
grant select on public.faculty_public_events to authenticated;

-- ---------------------------------------------------------------------------
-- Calendar → presence: apply at start, restore the previous status at the end
-- ---------------------------------------------------------------------------
create or replace function public.apply_calendar_statuses()
returns int language plpgsql security definer set search_path = '' as $$
declare
  ev public.official_events;
  cur public.faculty_current_status;
  prev public.faculty_current_status;
  n int := 0;
  prev_eff text;
begin
  -- 1. Restore: event finished, its status is still the one we applied, and the old status is still valid.
  for ev in
    select * from public.official_events
    where status_applied and not status_restored and ends_at <= now() and faculty_id is not null
    for update skip locked
  loop
    select * into cur from public.faculty_current_status where faculty_id = ev.faculty_id for update;
    if found and cur.version = ev.applied_version and ev.prev_status is not null and ev.prev_expires_at > now() then
      update public.faculty_current_status set
        status = ev.prev_status, note = ev.prev_note, expected_return = ev.prev_expected_return,
        expires_at = ev.prev_expires_at, set_via = 'system', updated_at = now(), version = cur.version + 1
      where faculty_id = ev.faculty_id;
      insert into public.faculty_status_history (faculty_id, action, status, previous_status, note, actor_role, expires_at)
      values (ev.faculty_id, 'set', ev.prev_status, cur.status, 'Restored after calendar event', 'system', ev.prev_expires_at);
      n := n + 1;
    end if;
    update public.official_events set status_restored = true where id = ev.id;
  end loop;

  -- 2. Apply: event in progress with an automatic status that has not been applied yet.
  for ev in
    select * from public.official_events
    where auto_status is not null and not status_applied and faculty_id is not null
      and starts_at <= now() and ends_at > now()
    order by starts_at
    for update skip locked
  loop
    insert into public.faculty_current_status (faculty_id) values (ev.faculty_id) on conflict do nothing;
    select * into prev from public.faculty_current_status where faculty_id = ev.faculty_id for update;
    prev_eff := public.effective_status(prev.status, prev.expires_at);

    update public.faculty_current_status set
      status = ev.auto_status,
      note = case when ev.visibility = 'public' then left(ev.title, 140) else null end,
      expected_return = case when ev.all_day then null
                             else ltrim(to_char(ev.ends_at at time zone 'Asia/Kolkata', 'HH12:MI AM'), '0') end,
      set_via = 'system', confirmed_at = now(), expires_at = ev.ends_at, updated_at = now(), version = prev.version + 1
    where faculty_id = ev.faculty_id
    returning * into cur;

    insert into public.faculty_status_history (faculty_id, action, status, previous_status, note, actor_role, expires_at)
    values (ev.faculty_id, 'set', ev.auto_status,
            case when prev_eff = 'unconfirmed' then null else prev_eff::public.availability_status end,
            'From calendar: ' || case when ev.visibility = 'public' then left(ev.title, 100) else 'private event' end,
            'system', ev.ends_at);

    update public.official_events set
      status_applied = true, applied_version = cur.version,
      prev_status = case when prev_eff = 'unconfirmed' then null else prev.status end,
      prev_note = case when prev_eff = 'unconfirmed' then null else prev.note end,
      prev_expected_return = case when prev_eff = 'unconfirmed' then null else prev.expected_return end,
      prev_expires_at = case when prev_eff = 'unconfirmed' then null else prev.expires_at end
    where id = ev.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- One tick: restore/apply calendar statuses, then expire anything past its time.
create or replace function public.presence_tick()
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.apply_calendar_statuses();
  perform public.reset_expired_faculty_statuses();
end $$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke execute on function public.publish_faculty_status(uuid, public.availability_status, text, text, timestamptz) from public, anon;
revoke execute on function public.set_faculty_status_note(uuid, text) from public, anon;
revoke execute on function public.official_events_guard() from public, anon, authenticated;
revoke execute on function public.apply_calendar_statuses() from public, anon, authenticated;
revoke execute on function public.presence_tick() from public, anon, authenticated;
grant execute on function public.publish_faculty_status(uuid, public.availability_status, text, text, timestamptz) to authenticated;
grant execute on function public.set_faculty_status_note(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Schedule: the 5-minute sweep becomes a 1-minute presence tick
-- (the 17:00 IST daily reset job stays as it is).
-- ---------------------------------------------------------------------------
select cron.unschedule('campus-presence-expiry-sweep');
select cron.schedule('campus-presence-tick', '* * * * *', $$select public.presence_tick()$$);
