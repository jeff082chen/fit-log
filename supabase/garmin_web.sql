-- Run after garmin.sql. Keep garmin outside the Data API exposed schema list.
-- Some Garmin exports contain readings without a time span. Keep these partial.
alter table garmin.daily add constraint daily_has_readings check (
  num_nonnulls(duration_ms, steps, distance_m, moderate_min, vigorous_min, active_kcal, total_kcal, resting_hr, max_hr, stress_avg, bb_low, bb_high, resp_avg, sleep_s, deep_s, rem_s, awake_s, sleep_score, hrv_ms, hrv_7d_ms) > 0
);
alter table garmin.daily drop constraint daily_check2;

-- Invoker wrappers are the only public RPCs. No browser grants on the table or sync_days.
grant usage on schema garmin to authenticated;
create function garmin.my_days()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(d) - 'user_id') order by d.date), '[]'::jsonb)
  from garmin.daily d
  where d.user_id = (select auth.uid())
    and d.date >= (now() at time zone 'Asia/Taipei')::date - 366
    and d.date < (now() at time zone 'Asia/Taipei')::date
$$;

-- Never accept a user id. Lock the target row before deciding which metrics are missing.
-- A longer daily observation replaces the shorter block, not its sleep/HRV.
create function garmin.fill_gaps(p_days jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  account uuid := auth.uid();
  today date := (now() at time zone 'Asia/Taipei')::date;
  item jsonb;
  prior garmin.daily;
  next_day garmin.daily;
  merged jsonb;
  prior_values jsonb;
  last_date date;
begin
  if account is null or not exists (select 1 from public.settings where user_id = account)
    or jsonb_typeof(p_days) is distinct from 'array'
    or jsonb_array_length(p_days) not between 1 and 366
    or pg_column_size(p_days) > 524288 then
    raise exception 'Invalid Garmin import';
  end if;
  for item in select value from jsonb_array_elements(p_days) order by value->>'date' loop
    if jsonb_typeof(item) <> 'object' or not (item ? 'date')
      or (item->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or item - 'date' - 'duration_ms' = '{}'::jsonb
      or exists (select 1 from jsonb_each(item) e where e.key <> 'date' and
       (e.key <> all(array['duration_ms', 'steps', 'distance_m', 'moderate_min', 'vigorous_min', 'active_kcal', 'total_kcal', 'resting_hr', 'max_hr', 'stress_avg', 'bb_low', 'bb_high', 'resp_avg', 'sleep_s', 'deep_s', 'rem_s', 'awake_s', 'sleep_score', 'hrv_ms', 'hrv_7d_ms'])
         or jsonb_typeof(e.value) <> 'number' or (e.value::text)::numeric not between 0 and 100000000))
    then raise exception 'Invalid Garmin metrics'; end if;
    next_day := jsonb_populate_record(null::garmin.daily, item);
    if next_day.date is null or next_day.date = last_date
       or next_day.date < greatest(date '2026-12-01',today - 366) or next_day.date >= today
    then raise exception 'Invalid Garmin date'; end if;
    last_date := next_day.date;
    -- Concurrent inserts wait here. Re-read the winner instead of overwriting it.
    insert into garmin.daily (user_id, date,
      duration_ms, steps, distance_m, moderate_min, vigorous_min, active_kcal, total_kcal, resting_hr, max_hr, stress_avg, bb_low, bb_high, resp_avg, sleep_s, deep_s, rem_s, awake_s, sleep_score, hrv_ms, hrv_7d_ms)
    values (account, next_day.date,
      next_day.duration_ms, next_day.steps, next_day.distance_m, next_day.moderate_min, next_day.vigorous_min, next_day.active_kcal, next_day.total_kcal, next_day.resting_hr, next_day.max_hr, next_day.stress_avg, next_day.bb_low, next_day.bb_high, next_day.resp_avg, next_day.sleep_s, next_day.deep_s, next_day.rem_s, next_day.awake_s, next_day.sleep_score, next_day.hrv_ms, next_day.hrv_7d_ms)
    on conflict (user_id, date) do nothing;
    if found then continue; end if;
    select * into strict prior from garmin.daily
      where user_id = account and date = next_day.date for update;
    prior_values := jsonb_strip_nulls(to_jsonb(prior));
    if prior.day_ok = false and next_day.duration_ms > coalesce(prior.duration_ms,0) then
      prior_values := prior_values - array['duration_ms', 'steps', 'distance_m', 'moderate_min', 'vigorous_min', 'active_kcal', 'total_kcal', 'resting_hr', 'max_hr', 'stress_avg', 'bb_low', 'bb_high', 'resp_avg'];
    elsif prior.duration_ms is not null and coalesce(next_day.duration_ms,0) < prior.duration_ms then
      item := item - array['duration_ms', 'steps', 'distance_m', 'moderate_min', 'vigorous_min', 'active_kcal', 'total_kcal', 'resting_hr', 'max_hr', 'stress_avg', 'bb_low', 'bb_high', 'resp_avg'];
    end if;
    merged := item || prior_values;
    if merged = jsonb_strip_nulls(to_jsonb(prior)) then continue; end if;
    next_day := jsonb_populate_record(null::garmin.daily, merged);
    update garmin.daily set
      duration_ms = next_day.duration_ms,
      steps = next_day.steps,
      distance_m = next_day.distance_m,
      moderate_min = next_day.moderate_min,
      vigorous_min = next_day.vigorous_min,
      active_kcal = next_day.active_kcal,
      total_kcal = next_day.total_kcal,
      resting_hr = next_day.resting_hr,
      max_hr = next_day.max_hr,
      stress_avg = next_day.stress_avg,
      bb_low = next_day.bb_low,
      bb_high = next_day.bb_high,
      resp_avg = next_day.resp_avg,
      sleep_s = next_day.sleep_s,
      deep_s = next_day.deep_s,
      rem_s = next_day.rem_s,
      awake_s = next_day.awake_s,
      sleep_score = next_day.sleep_score,
      hrv_ms = next_day.hrv_ms,
      hrv_7d_ms = next_day.hrv_7d_ms,
      updated_at = now()
    where user_id = account and date = last_date;
  end loop;
  return garmin.my_days();
end $$;

create function public.garmin_days()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select garmin.my_days()
$$;
create function public.garmin_import(p_days jsonb)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select garmin.fill_gaps(p_days)
$$;

revoke all on function garmin.my_days(), garmin.fill_gaps(jsonb),
  public.garmin_days(), public.garmin_import(jsonb) from public, anon, service_role;
grant execute on function garmin.my_days(), garmin.fill_gaps(jsonb),
  public.garmin_days(), public.garmin_import(jsonb) to authenticated;
