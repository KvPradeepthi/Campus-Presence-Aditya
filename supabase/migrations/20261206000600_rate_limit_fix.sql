-- Disambiguate the "bucket" parameter from the column of the same name.
create or replace function public.check_rate_limit(bucket text, max_hits int, window_seconds int)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  win timestamptz;
  n int;
begin
  if uid is null then return false; end if;
  win := to_timestamp(floor(extract(epoch from now()) / window_seconds) * window_seconds);
  insert into public.api_rate_limits as r (user_id, bucket, window_start, hits) values (uid, check_rate_limit.bucket, win, 1)
  on conflict on constraint api_rate_limits_pkey do update set hits = r.hits + 1
  returning r.hits into n;
  delete from public.api_rate_limits r where r.user_id = uid and r.window_start < now() - interval '1 day';
  return n <= max_hits;
end $$;
