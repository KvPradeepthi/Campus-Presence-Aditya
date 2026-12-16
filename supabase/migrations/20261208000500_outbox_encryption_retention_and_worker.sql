-- Campus Presence — encrypted outbox payloads, verified-challenge rejection, bounded attempts, and scheduled retention
--   1. Add encrypted_payload & stale_recoveries columns; make plaintext columns nullable and scrub on completion/failure
--   2. Require verified_at is null (in addition to consumed_at is null and expires_at > now()) before claiming outbox rows
--   3. Avoid burning retry attempts on unattempted releases or single crash/timeout stale recoveries
--   4. Independent service_cleanup_email_outbox RPC + pg_cron daily retention job

alter table public.email_outbox
  add column if not exists encrypted_payload text,
  add column if not exists stale_recoveries int not null default 0;

alter table public.email_outbox
  alter column recipient_email drop not null,
  alter column subject drop not null,
  alter column text_body drop not null,
  alter column html_body drop not null;

-- Scrub any legacy plaintext payloads on already-completed or failed rows.
update public.email_outbox
set encrypted_payload = null,
    recipient_email = null,
    subject = null,
    text_body = null,
    html_body = null
where status in ('sent', 'failed');

create or replace function public.service_claim_email_outbox(p_limit int default 6)
returns setof public.email_outbox language plpgsql security definer set search_path = '' as $$
begin
  -- Never send emails for already verified, consumed, or expired OTP challenges; scrub sensitive payload immediately.
  update public.email_outbox e
  set status = 'failed',
      locked_at = null,
      last_error = 'Verification challenge already verified, consumed, or expired before delivery.',
      encrypted_payload = null,
      recipient_email = null,
      subject = null,
      text_body = null,
      html_body = null
  where e.status in ('pending', 'processing')
    and e.challenge_id is not null
    and not exists (
      select 1 from public.identity_verification_challenges c
      where c.id = e.challenge_id
        and c.verified_at is null
        and c.consumed_at is null
        and c.expires_at > now()
    );

  -- Permanently fail stale processing rows that have already exhausted delivery attempts or crash recoveries.
  update public.email_outbox e
  set status = 'failed',
      locked_at = null,
      last_error = coalesce(e.last_error, 'Delivery processing timed out after maximum retries.'),
      encrypted_payload = null,
      recipient_email = null,
      subject = null,
      text_body = null,
      html_body = null
  where e.status = 'processing'
    and e.locked_at < now() - interval '2 minutes'
    and (e.attempts >= e.max_attempts or e.stale_recoveries >= 5);

  -- Recover eligible stale processing rows back to pending without burning provider attempt allowance.
  update public.email_outbox e
  set status = 'pending',
      locked_at = null,
      next_attempt_at = now(),
      stale_recoveries = e.stale_recoveries + 1
  where e.status = 'processing'
    and e.locked_at < now() - interval '2 minutes'
    and e.attempts < e.max_attempts
    and e.stale_recoveries < 5;

  return query
  with picked as (
    select e.id
    from public.email_outbox e
    where e.status = 'pending'
      and e.next_attempt_at <= now()
      and e.attempts < e.max_attempts
    order by e.created_at asc
    limit greatest(1, least(coalesce(p_limit, 6), 10))
    for update skip locked
  )
  update public.email_outbox e
  set status = 'processing',
      locked_at = now()
  from picked
  where e.id = picked.id
  returning e.*;
end $$;

drop function if exists public.service_complete_email_outbox(uuid, boolean, text, boolean);

create or replace function public.service_complete_email_outbox(
  p_outbox_id uuid,
  p_sent boolean,
  p_error text default null,
  p_force_fail boolean default false,
  p_consume_attempt boolean default true
) returns void language plpgsql security definer set search_path = '' as $$
declare
  row_rec public.email_outbox;
  v_err text := nullif(left(trim(coalesce(p_error, '')), 300), '');
  v_next_attempts int;
  v_failed_permanently boolean;
begin
  select * into row_rec from public.email_outbox where id = p_outbox_id for update;
  if row_rec.id is null or row_rec.status <> 'processing' then
    return;
  end if;

  if p_sent then
    v_next_attempts := row_rec.attempts + 1;
    update public.email_outbox
    set status = 'sent',
        attempts = v_next_attempts,
        locked_at = null,
        sent_at = now(),
        last_error = null,
        encrypted_payload = null,
        recipient_email = null,
        subject = null,
        text_body = null,
        html_body = null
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
        'attempts', v_next_attempts
      )
    );
    return;
  end if;

  -- Clean budget release before provider send was attempted: preserve attempt allowance.
  if not coalesce(p_consume_attempt, true) and not coalesce(p_force_fail, false) then
    update public.email_outbox
    set status = 'pending',
        locked_at = null,
        next_attempt_at = now()
    where id = row_rec.id;
    return;
  end if;

  v_next_attempts := case
    when coalesce(p_consume_attempt, true) then row_rec.attempts + 1
    else row_rec.attempts
  end;
  v_failed_permanently := coalesce(p_force_fail, false) or (v_next_attempts >= row_rec.max_attempts);

  update public.email_outbox
  set status = case when v_failed_permanently then 'failed' else 'pending' end,
      attempts = v_next_attempts,
      locked_at = null,
      next_attempt_at = case
        when v_failed_permanently then next_attempt_at
        else now() + make_interval(secs => least(600, 15 * (2 ^ greatest(0, v_next_attempts - 1)))::int)
      end,
      last_error = coalesce(v_err, 'Delivery attempt failed'),
      encrypted_payload = case when v_failed_permanently then null else encrypted_payload end,
      recipient_email = case when v_failed_permanently then null else recipient_email end,
      subject = case when v_failed_permanently then null else subject end,
      text_body = case when v_failed_permanently then null else text_body end,
      html_body = case when v_failed_permanently then null else html_body end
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
      'attempts', v_next_attempts,
      'permanent', v_failed_permanently,
      'error', coalesce(v_err, 'Delivery attempt failed')
    )
  );
end $$;

-- Independent scheduled retention cleanup (does not depend on email completion).
create or replace function public.service_cleanup_email_outbox(p_retention_days int default 7)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_days int := greatest(1, least(coalesce(p_retention_days, 7), 90));
  v_scrubbed int := 0;
  v_deleted_outbox int := 0;
  v_deleted_challenges int := 0;
begin
  update public.email_outbox
  set encrypted_payload = null,
      recipient_email = null,
      subject = null,
      text_body = null,
      html_body = null
  where status in ('sent', 'failed')
    and (
      encrypted_payload is not null
      or recipient_email is not null
      or subject is not null
      or text_body is not null
      or html_body is not null
    );
  get diagnostics v_scrubbed = row_count;

  delete from public.email_outbox
  where created_at < now() - make_interval(days => v_days);
  get diagnostics v_deleted_outbox = row_count;

  delete from public.identity_verification_challenges
  where created_at < now() - make_interval(days => v_days);
  get diagnostics v_deleted_challenges = row_count;

  return jsonb_build_object(
    'scrubbed', v_scrubbed,
    'deleted_outbox', v_deleted_outbox,
    'deleted_challenges', v_deleted_challenges
  );
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'campus-presence-outbox-cleanup';

    perform cron.schedule(
      'campus-presence-outbox-cleanup',
      '15 2 * * *',
      $cron$select public.service_cleanup_email_outbox(7)$cron$
    );
  end if;
end $$;

revoke execute on function
  public.service_claim_email_outbox(int),
  public.service_complete_email_outbox(uuid, boolean, text, boolean, boolean),
  public.service_cleanup_email_outbox(int)
from public, anon, authenticated;

grant execute on function
  public.service_claim_email_outbox(int),
  public.service_complete_email_outbox(uuid, boolean, text, boolean, boolean),
  public.service_cleanup_email_outbox(int)
to service_role;
