-- Fit Log / Garmin Connect. Install once in the Fit Log project as postgres.
-- Private aggregate data only. No browser grants, device IDs, locations or raw payloads.
create schema garmin;
revoke all on schema garmin from public, anon, authenticated, service_role;

create table garmin.daily (
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  duration_ms integer check (duration_ms between 1 and 93600000),
  steps integer check (steps >= 0),
  distance_m numeric check (distance_m >= 0),
  moderate_min integer check (moderate_min between 0 and 1500),
  vigorous_min integer check (vigorous_min between 0 and 1500),
  active_kcal numeric check (active_kcal >= 0),
  total_kcal numeric check (total_kcal >= 1),
  resting_hr integer check (resting_hr between 1 and 300),
  max_hr integer check (max_hr between 1 and 300),
  stress_avg numeric check (stress_avg between 0 and 100),
  bb_low integer check (bb_low between 0 and 100),
  bb_high integer check (bb_high between 0 and 100),
  resp_avg numeric check (resp_avg >= 1),
  sleep_s integer check (sleep_s between 1 and 90000),
  deep_s integer check (deep_s between 0 and 90000),
  rem_s integer check (rem_s between 0 and 90000),
  awake_s integer check (awake_s between 0 and 90000),
  sleep_score integer check (sleep_score between 0 and 100),
  hrv_ms numeric check (hrv_ms >= 1),
  hrv_7d_ms numeric check (hrv_7d_ms >= 1),
  -- A span filter for monthly summaries, not a measure of actual wear time.
  day_ok boolean generated always as (coalesce(duration_ms >= 82800000, false)) stored,
  updated_at timestamptz not null default now(),
  primary key (user_id, date),
  check (bb_low <= bb_high),
  check (active_kcal <= total_kcal),
  check (num_nonnulls(duration_ms,sleep_s,hrv_ms) > 0)
);
alter table garmin.daily enable row level security;
revoke all on garmin.daily from public, anon, authenticated, service_role;

-- Numeric fields only. Missing values never erase previous measurements.
-- Treat a shorter wellness summary as stale while still accepting new sleep/HRV.
create function garmin.sync_days(p_user uuid, p_days jsonb)
returns integer language plpgsql security invoker set search_path = pg_catalog as $$
declare
  affected integer;
begin
  if jsonb_typeof(p_days) is distinct from 'array' or jsonb_array_length(p_days) not between 1 and 28
    or not exists (select 1 from public.settings where user_id = p_user) then
    raise exception 'Invalid Fit Log sync batch';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_days) d
    where (d->>'date')::date >= (now() at time zone 'Asia/Taipei')::date
       or (d->>'date')::date < date '2026-12-01'
       or (d->>'date') is null
       or exists (select 1 from jsonb_each(d) e where e.key <> 'date'
            and (e.key <> all(array['duration_ms','steps','distance_m','moderate_min','vigorous_min','active_kcal','total_kcal','resting_hr','max_hr','stress_avg','bb_low','bb_high','resp_avg','sleep_s','deep_s','rem_s','awake_s','sleep_score','hrv_ms','hrv_7d_ms'])
                 or jsonb_typeof(e.value) not in ('number','null')))
  ) then raise exception 'Invalid Garmin date or metric'; end if;

  insert into garmin.daily as old_day (user_id, date,
    duration_ms, steps, distance_m, moderate_min, vigorous_min, active_kcal, total_kcal, resting_hr, max_hr, stress_avg, bb_low, bb_high, resp_avg, sleep_s, deep_s, rem_s, awake_s, sleep_score, hrv_ms, hrv_7d_ms)
  select p_user, x.date,
    x.duration_ms, x.steps, x.distance_m, x.moderate_min, x.vigorous_min, x.active_kcal, x.total_kcal, x.resting_hr, x.max_hr, x.stress_avg, x.bb_low, x.bb_high, x.resp_avg, x.sleep_s, x.deep_s, x.rem_s, x.awake_s, x.sleep_score, x.hrv_ms, x.hrv_7d_ms
  from jsonb_to_recordset(p_days) as x(date date,
    duration_ms integer, steps integer, distance_m numeric, moderate_min integer, vigorous_min integer, active_kcal numeric, total_kcal numeric, resting_hr integer, max_hr integer, stress_avg numeric, bb_low integer, bb_high integer, resp_avg numeric, sleep_s integer, deep_s integer, rem_s integer, awake_s integer, sleep_score integer, hrv_ms numeric, hrv_7d_ms numeric)
  on conflict (user_id, date) do update set
    duration_ms = greatest(old_day.duration_ms, excluded.duration_ms),
    steps = case when excluded.duration_ms >= coalesce(old_day.duration_ms, 0)
      then coalesce(excluded.steps, old_day.steps) else old_day.steps end,
    distance_m = case when excluded.duration_ms >= coalesce(old_day.duration_ms, 0)
      then coalesce(excluded.distance_m, old_day.distance_m) else old_day.distance_m end,
    moderate_min = case when excluded.duration_ms >= coalesce(old_day.duration_ms, 0)
      then coalesce(excluded.moderate_min, old_day.moderate_min) else old_day.moderate_min end,
    vigorous_min = case when excluded.duration_ms >= coalesce(old_day.duration_ms, 0)
      then coalesce(excluded.vigorous_min, old_day.vigorous_min) else old_day.vigorous_min end,
    active_kcal = case when excluded.duration_ms >= coalesce(old_day.duration_ms, 0)
      then coalesce(excluded.active_kcal, old_day.active_kcal) else old_day.active_kcal end,
    total_kcal = case when excluded.duration_ms >= coalesce(old_day.duration_ms, 0)
      then coalesce(excluded.total_kcal, old_day.total_kcal) else old_day.total_kcal end,
    resting_hr = case when excluded.duration_ms >= coalesce(old_day.duration_ms, 0)
      then coalesce(excluded.resting_hr, old_day.resting_hr) else old_day.resting_hr end,
    max_hr = case when excluded.duration_ms >= coalesce(old_day.duration_ms, 0)
      then coalesce(excluded.max_hr, old_day.max_hr) else old_day.max_hr end,
    stress_avg = case when excluded.duration_ms >= coalesce(old_day.duration_ms, 0)
      then coalesce(excluded.stress_avg, old_day.stress_avg) else old_day.stress_avg end,
    bb_low = case when excluded.duration_ms >= coalesce(old_day.duration_ms, 0)
      then coalesce(excluded.bb_low, old_day.bb_low) else old_day.bb_low end,
    bb_high = case when excluded.duration_ms >= coalesce(old_day.duration_ms, 0)
      then coalesce(excluded.bb_high, old_day.bb_high) else old_day.bb_high end,
    resp_avg = case when excluded.duration_ms >= coalesce(old_day.duration_ms, 0)
      then coalesce(excluded.resp_avg, old_day.resp_avg) else old_day.resp_avg end,
    sleep_s = coalesce(excluded.sleep_s, old_day.sleep_s),
    deep_s = coalesce(excluded.deep_s, old_day.deep_s),
    rem_s = coalesce(excluded.rem_s, old_day.rem_s),
    awake_s = coalesce(excluded.awake_s, old_day.awake_s),
    sleep_score = coalesce(excluded.sleep_score, old_day.sleep_score),
    hrv_ms = coalesce(excluded.hrv_ms, old_day.hrv_ms),
    hrv_7d_ms = coalesce(excluded.hrv_7d_ms, old_day.hrv_7d_ms),
    updated_at = now();
  get diagnostics affected = row_count;
  return affected;
end $$;
revoke all on function garmin.sync_days(uuid,jsonb) from public, anon, authenticated, service_role;
