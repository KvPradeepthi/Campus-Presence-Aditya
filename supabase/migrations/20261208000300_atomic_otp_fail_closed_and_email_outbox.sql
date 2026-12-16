-- Campus Presence — atomic OTP attempt concurrency, outbox delivery, and audit hardening
--   1. Constant-time hex digest helper + atomic row-locked service_verify_otp_challenge RPC
--   2. Persistent email_outbox table + atomic SKIP LOCKED claim/completion RPCs
--   3. Strict service_role-only permissions on internal verification & outbox tables/RPCs

create or replace function public._const_time_hex_eq(a text, b text)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  len int;
  diff int := 0;
  i int;
begin
  if a is null or b is null or char_length(a) <> char_length(b) or char_length(a) = 0 then
    return false;
  end if;
  len := char_length(a);
  for i in 1..len loop
    diff := diff | (ascii(substr(a, i, 1)) # ascii(substr(b, i, 1)));
  end loop;
  return diff = 0;
end $$;

create or replace function public.service_verify_otp_challenge(
  p_challenge_id uuid,
  p_candidate_hash text,
  p_completion_token_hash text,
  p_completion_ttl_minutes int default 10
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ch public.identity_verification_challenges;
  v_next_attempts int;
  v_matches boolean;
  v_locked boolean;
  v_is_student boolean;
  v_account_exists boolean := false;
  v_prefill jsonb := null;
  v_stu public.student_registry;
  v_emp public.employee_registry;
begin
  if p_challenge_id is null or nullif(trim(coalesce(p_candidate_hash, '')), '') is null
     or nullif(trim(coalesce(p_completion_token_hash, '')), '') is null then
    return jsonb_build_object('verified', false, 'reason', 'invalid_input');
  end if;

  -- Row lock guarantees concurrent requests for the same challenge are serialized strictly.
  select * into ch
  from public.identity_verification_challenges
  where id = p_challenge_id
  for update;

  if ch.id is null then
    return jsonb_build_object('verified', false, 'reason', 'not_found');
  end if;

  if ch.consumed_at is not null then
    return jsonb_build_object('verified', false, 'reason', 'consumed');
  end if;

  if ch.verified_at is not null then
    return jsonb_build_object('verified', false, 'reason', 'already_verified');
  end if;

  if ch.expires_at <= now() then
    return jsonb_build_object('verified', false, 'reason', 'expired');
  end if;

  if ch.attempts >= ch.max_attempts then
    update public.identity_verification_challenges
    set consumed_at = now()
    where id = ch.id and consumed_at is null;
    return jsonb_build_object('verified', false, 'reason', 'locked');
  end if;

  v_next_attempts := ch.attempts + 1;
  v_matches := (not ch.is_decoy)
    and nullif(trim(coalesce(ch.institutional_email, '')), '') is not null
    and public._const_time_hex_eq(ch.otp_hash, p_candidate_hash);

  if not v_matches then
    v_locked := v_next_attempts >= ch.max_attempts;
    update public.identity_verification_challenges
    set attempts = v_next_attempts,
        consumed_at = case when v_locked then now() else consumed_at end
    where id = ch.id;

    insert into public.audit_logs (actor_id, action, entity, entity_id, details)
    values (
      null,
      case when v_locked then 'auth.otp_locked' else 'auth.otp_failed' end,
      'identity_verification_challenges',
      ch.id::text,
      jsonb_build_object(
        'purpose', ch.purpose,
        'account_type', ch.account_type,
        'identifier', ch.identifier,
        'attempts', v_next_attempts,
        'decoy', ch.is_decoy
      )
    );

    return jsonb_build_object('verified', false, 'reason', case when v_locked then 'locked' else 'mismatch' end);
  end if;

  update public.identity_verification_challenges
  set attempts = v_next_attempts,
      verified_at = now(),
      completion_token_hash = p_completion_token_hash,
      completion_expires_at = now() + make_interval(mins => greatest(1, least(coalesce(p_completion_ttl_minutes, 10), 60)))
  where id = ch.id
    and verified_at is null
    and consumed_at is null;

  if not found then
    return jsonb_build_object('verified', false, 'reason', 'already_verified');
  end if;

  v_is_student := (ch.account_type = 'student');
  select exists (
    select 1 from public.profiles p
    where p.identifier = ch.identifier
      and ((p.account_type = 'student') = v_is_student)
  ) into v_account_exists;

  if v_is_student then
    select * into v_stu from public.student_registry where roll_no = ch.identifier;
    if v_stu.roll_no is not null then
      v_prefill := jsonb_build_object(
        'fullName', v_stu.full_name,
        'department', v_stu.department,
        'academicYear', v_stu.academic_year,
        'section', v_stu.section
      );
    end if;
  else
    select * into v_emp from public.employee_registry where employee_id = ch.identifier;
    if v_emp.employee_id is not null then
      v_prefill := jsonb_build_object(
        'fullName', v_emp.full_name,
        'department', v_emp.department,
        'academicYear', null,
        'section', null
      );
    end if;
  end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, details)
  values (
    null,
    'auth.otp_verified',
    'identity_verification_challenges',
    ch.id::text,
    jsonb_build_object(
      'purpose', ch.purpose,
      'account_type', ch.account_type,
      'identifier', ch.identifier,
      'account_exists', v_account_exists
    )
  );

  return jsonb_build_object(
    'verified', true,
    'purpose', ch.purpose,
    'account_type', ch.account_type,
    'identifier', ch.identifier,
    'account_exists', v_account_exists,
    'masked_email', ch.email_masked,
    'prefill', v_prefill
  );
end $$;

-- ---------------------------------------------------------------------------
-- Persistent transactional email outbox for non-blocking OTP delivery
-- ---------------------------------------------------------------------------
create table if not exists public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid references public.identity_verification_challenges(id) on delete cascade,
  purpose text not null check (purpose in ('register', 'recovery')),
  account_type public.account_type not null,
  identifier text not null,
  recipient_email text not null,
  subject text not null,
  text_body text not null,
  html_body text not null,
  status text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'failed')),
  attempts int not null default 0,
  max_attempts int not null default 5,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists email_outbox_pending_idx
  on public.email_outbox (status, next_attempt_at, created_at)
  where status in ('pending', 'processing');

drop trigger if exists email_outbox_touch on public.email_outbox;
create trigger email_outbox_touch
  before update on public.email_outbox
  for each row execute function public.touch_updated_at();

alter table public.email_outbox enable row level security;

create or replace function public.service_claim_email_outbox(p_limit int default 10)
returns setof public.email_outbox language plpgsql security definer set search_path = '' as $$
begin
  -- Expire pending emails whose challenge is already consumed or expired.
  update public.email_outbox e
  set status = 'failed',
      last_error = 'Verification challenge expired or was consumed before delivery.'
  where e.status in ('pending', 'processing')
    and e.challenge_id is not null
    and not exists (
      select 1 from public.identity_verification_challenges c
      where c.id = e.challenge_id
        and c.consumed_at is null
        and c.expires_at > now()
    );

  return query
  with picked as (
    select e.id
    from public.email_outbox e
    where (
      (e.status = 'pending' and e.next_attempt_at <= now())
      or (e.status = 'processing' and e.locked_at < now() - interval '2 minutes')
    )
      and e.attempts < e.max_attempts
    order by e.created_at asc
    limit greatest(1, least(coalesce(p_limit, 10), 25))
    for update skip locked
  )
  update public.email_outbox e
  set status = 'processing',
      locked_at = now(),
      attempts = e.attempts + 1
  from picked
  where e.id = picked.id
  returning e.*;
end $$;

create or replace function public.service_complete_email_outbox(
  p_outbox_id uuid,
  p_sent boolean,
  p_error text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare
  row_rec public.email_outbox;
  v_err text := nullif(left(trim(coalesce(p_error, '')), 300), '');
  v_failed_permanently boolean;
begin
  select * into row_rec from public.email_outbox where id = p_outbox_id for update;
  if row_rec.id is null then return; end if;

  if p_sent then
    update public.email_outbox
    set status = 'sent',
        sent_at = now(),
        last_error = null
    where id = row_rec.id;

    insert into public.audit_logs (actor_id, action, entity, entity_id, details)
    values (
      null,
      'auth.otp_sent',
      'identity_verification_challenges',
      row_rec.challenge_id::text,
      jsonb_build_object(
        'purpose', row_rec.purpose,
        'account_type', row_rec.account_type,
        'identifier', row_rec.identifier,
        'outbox_id', row_rec.id,
        'attempts', row_rec.attempts
      )
    );
  else
    v_failed_permanently := row_rec.attempts >= row_rec.max_attempts;
    update public.email_outbox
    set status = case when v_failed_permanently then 'failed' else 'pending' end,
        next_attempt_at = now() + make_interval(secs => least(600, 15 * (2 ^ greatest(0, row_rec.attempts - 1)))::int),
        last_error = coalesce(v_err, 'Delivery attempt failed')
    where id = row_rec.id;

    insert into public.audit_logs (actor_id, action, entity, entity_id, details)
    values (
      null,
      'auth.otp_delivery_failed',
      'identity_verification_challenges',
      row_rec.challenge_id::text,
      jsonb_build_object(
        'purpose', row_rec.purpose,
        'account_type', row_rec.account_type,
        'identifier', row_rec.identifier,
        'outbox_id', row_rec.id,
        'attempts', row_rec.attempts,
        'permanent', v_failed_permanently,
        'error', coalesce(v_err, 'Delivery attempt failed')
      )
    );
  end if;

  delete from public.email_outbox where created_at < now() - interval '7 days';
end $$;

revoke execute on function
  public._const_time_hex_eq(text, text),
  public.service_verify_otp_challenge(uuid, text, text, int),
  public.service_claim_email_outbox(int),
  public.service_complete_email_outbox(uuid, boolean, text)
from public, anon, authenticated;

grant execute on function
  public.service_verify_otp_challenge(uuid, text, text, int),
  public.service_claim_email_outbox(int),
  public.service_complete_email_outbox(uuid, boolean, text)
to service_role;
