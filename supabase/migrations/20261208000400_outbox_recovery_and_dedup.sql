-- Campus Presence — email_outbox stale-lock recovery, deduplication, and force-fail on expired challenges
--   1. Enforce at most one outbox row per verification challenge (partial unique index)
--   2. Ensure stale 'processing' rows that already reached max_attempts transition cleanly to 'failed'
--   3. Prevent stale worker callbacks from overwriting 'sent' rows and allow permanent failure marking when expired

create unique index if not exists email_outbox_unique_challenge_idx
  on public.email_outbox (challenge_id)
  where challenge_id is not null;

create or replace function public.service_claim_email_outbox(p_limit int default 10)
returns setof public.email_outbox language plpgsql security definer set search_path = '' as $$
begin
  -- Never send emails for expired or consumed OTP challenges.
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

  -- Mark stale processing rows that have already exhausted max_attempts as failed.
  update public.email_outbox e
  set status = 'failed',
      last_error = coalesce(e.last_error, 'Delivery processing timed out after maximum attempts.')
  where e.status = 'processing'
    and e.locked_at < now() - interval '2 minutes'
    and e.attempts >= e.max_attempts;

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

drop function if exists public.service_complete_email_outbox(uuid, boolean, text);

create or replace function public.service_complete_email_outbox(
  p_outbox_id uuid,
  p_sent boolean,
  p_error text default null,
  p_force_fail boolean default false
) returns void language plpgsql security definer set search_path = '' as $$
declare
  row_rec public.email_outbox;
  v_err text := nullif(left(trim(coalesce(p_error, '')), 300), '');
  v_failed_permanently boolean;
begin
  select * into row_rec from public.email_outbox where id = p_outbox_id for update;
  if row_rec.id is null or row_rec.status <> 'processing' then
    return;
  end if;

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
    v_failed_permanently := coalesce(p_force_fail, false) or (row_rec.attempts >= row_rec.max_attempts);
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
  public.service_claim_email_outbox(int),
  public.service_complete_email_outbox(uuid, boolean, text, boolean)
from public, anon, authenticated;

grant execute on function
  public.service_claim_email_outbox(int),
  public.service_complete_email_outbox(uuid, boolean, text, boolean)
to service_role;
