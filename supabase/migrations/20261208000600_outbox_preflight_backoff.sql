-- Campus Presence — non-attempt-consuming exponential backoff for preflight DB lookup failures
--   1. Add preflight_failures counter on email_outbox so temporary DB lookup errors back off
--      cleanly without consuming delivery attempts or prematurely failing valid challenges
--   2. Update service_complete_email_outbox with p_schedule_backoff parameter

alter table public.email_outbox
  add column if not exists preflight_failures int not null default 0;

drop function if exists public.service_complete_email_outbox(uuid, boolean, text, boolean, boolean);

create or replace function public.service_complete_email_outbox(
  p_outbox_id uuid,
  p_sent boolean,
  p_error text default null,
  p_force_fail boolean default false,
  p_consume_attempt boolean default true,
  p_schedule_backoff boolean default false
) returns void language plpgsql security definer set search_path = '' as $$
declare
  row_rec public.email_outbox;
  v_err text := nullif(left(trim(coalesce(p_error, '')), 300), '');
  v_next_attempts int;
  v_next_preflight int;
  v_backoff_secs int;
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
        preflight_failures = 0,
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

  -- Clean execution-budget release before attempting dispatch (no error, no attempt consumed, immediate eligibility).
  if not coalesce(p_consume_attempt, true)
     and not coalesce(p_force_fail, false)
     and not coalesce(p_schedule_backoff, false) then
    update public.email_outbox
    set status = 'pending',
        locked_at = null,
        next_attempt_at = now()
    where id = row_rec.id;
    return;
  end if;

  -- Preflight failure (e.g. challenge lookup DB error before provider send):
  -- preserve delivery attempts count and schedule exponential backoff retry without permanently failing valid challenges.
  if not coalesce(p_consume_attempt, true)
     and not coalesce(p_force_fail, false)
     and coalesce(p_schedule_backoff, false) then
    v_next_preflight := row_rec.preflight_failures + 1;
    v_backoff_secs := least(600, 15 * (2 ^ greatest(0, (row_rec.attempts + v_next_preflight) - 1)))::int;

    update public.email_outbox
    set status = 'pending',
        preflight_failures = v_next_preflight,
        locked_at = null,
        next_attempt_at = now() + make_interval(secs => v_backoff_secs),
        last_error = coalesce(v_err, 'Preflight verification lookup failed')
    where id = row_rec.id;

    insert into public.audit_logs (actor_id, action, entity, entity_id, details)
    values (
      null,
      'auth.otp_delivery_deferred',
      'identity_verification_challenges',
      row_rec.challenge_id::text,
      jsonb_build_object(
        'purpose', row_rec.purpose,
        'account_type', row_rec.account_type,
        'identifier', row_rec.identifier,
        'outbox_id', row_rec.id,
        'attempts', row_rec.attempts,
        'preflight_failures', v_next_preflight,
        'backoff_seconds', v_backoff_secs,
        'error', coalesce(v_err, 'Preflight verification lookup failed')
      )
    );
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

revoke execute on function
  public.service_complete_email_outbox(uuid, boolean, text, boolean, boolean, boolean)
from public, anon, authenticated;

grant execute on function
  public.service_complete_email_outbox(uuid, boolean, text, boolean, boolean, boolean)
to service_role;
