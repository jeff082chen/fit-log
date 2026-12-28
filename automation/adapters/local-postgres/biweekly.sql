-- Local single-owner deployment, after fit_jobs.sql. Run as database owner.
begin;
create schema if not exists biweekly;
revoke all on schema biweekly from public, anon, authenticated;
do $$ begin
  if (select count(*) from public.settings) <> 1 then raise exception 'expected one owner'; end if;
  if not exists (select from pg_roles where rolname='fit_biweekly_writer') then
    create role fit_biweekly_writer login noinherit;
  end if;
end $$;
create table if not exists biweekly.archive (
  owner uuid not null references public.settings(user_id) on delete cascade,
  period date not null check ((period-date '2026-12-21') % 14=0),
  generated_at timestamptz not null default now(),
  kind text not null check (kind in ('ai','retro')),
  snapshot jsonb not null,
  analysis jsonb,
  primary key (owner,period),
  check ((kind='ai')=(analysis is not null))
);
alter table biweekly.archive enable row level security;
revoke all on biweekly.archive from public, anon, authenticated, fit_report, fit_biweekly_writer;

create or replace function public.fit_periods() returns jsonb language sql stable
security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_char(period,'YYYY-MM-DD') order by period desc),'[]')
  from biweekly.archive where owner=auth.uid()
$$;
create or replace function public.fit_period(p_period date) returns jsonb language sql stable
security definer set search_path='' as $$
  select to_jsonb(a)-'owner' from biweekly.archive a where owner=auth.uid() and period=p_period
$$;
revoke all on function public.fit_periods(), public.fit_period(date) from public, anon, fit_biweekly_writer, fit_report;
grant execute on function public.fit_periods(), public.fit_period(date) to authenticated;

-- No arbitrary owner parameter. The source identity must still match the snapshot reader.
create or replace function biweekly.readback(u uuid, p date) returns jsonb language sql stable
security definer set search_path='' as $$
  select to_jsonb(a)-'owner' from biweekly.archive a where a.owner=u and a.period=p
    and u=(select user_id from public.settings)
$$;
create or replace function biweekly.publish(u uuid, p date, payload jsonb, details jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  cutoff date := date_bin('14 days', now() at time zone 'Asia/Taipei', timestamp '2026-12-21')::date;
  k text;
begin
  if u is distinct from (select user_id from public.settings) or p>=cutoff or
     (session_user<>'postgres' and (details is null or p<>(cutoff-14))) then
    raise exception 'not eligible';
  end if;
  if (payload->>'version') is distinct from '1' or jsonb_array_length(payload->'periods') is distinct from 3
    or (payload#>>'{periods,2,start}') is distinct from to_char(p,'YYYY-MM-DD')
    or (payload#>>'{periods,2,end}') is distinct from to_char(p+13,'YYYY-MM-DD')
    or octet_length(payload::text)>250000 then raise exception 'invalid report'; end if;
  if details is not null then
    if jsonb_typeof(details)<>'object' or octet_length(details::text)>48000 then raise exception 'invalid analysis'; end if;
    foreach k in array array['summary','training','cycle','food','body','watch','links','review','limits'] loop
      if jsonb_typeof(details->k) is distinct from 'string' or btrim(details->>k)='' then raise exception 'missing section'; end if;
    end loop;
    if coalesce(jsonb_array_length(details->'actions'),0) not between 1 and 3 or
      exists(select from jsonb_array_elements(details->'actions') v where jsonb_typeof(v)<>'string' or btrim(v#>>'{}')='') then
      raise exception 'invalid actions';
    end if;
  end if;
  insert into biweekly.archive(owner,period,kind,snapshot,analysis)
    values(u,p,case when details is null then 'retro' else 'ai' end,payload,details)
    on conflict (owner,period) do nothing;
  return found;
end $$;
revoke all on function biweekly.publish(uuid,date,jsonb,jsonb), biweekly.readback(uuid,date) from public,anon,authenticated;
grant usage on schema biweekly to fit_biweekly_writer,fit_report;
grant execute on function biweekly.publish(uuid,date,jsonb,jsonb) to fit_biweekly_writer;
grant execute on function biweekly.readback(uuid,date) to fit_report;
notify pgrst,'reload schema';
commit;
