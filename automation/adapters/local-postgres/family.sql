-- After review.sql. One-time migration; do not expose household or biweekly via REST.
begin;
create schema household;
revoke all on schema household from public,anon,authenticated;
create role fit_web_meals login noinherit nobypassrls;
create role fit_family_report login noinherit nobypassrls;
create role fit_devices login noinherit nobypassrls;
grant usage on schema household,public to fit_web_meals,fit_family_report,fit_devices;
create function household.primary_user(u uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from biweekly.primary_owner where user_id=u)
$$;
create function public.fit_is_family() returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and not household.primary_user(auth.uid())
$$;
revoke all on function household.primary_user(uuid),public.fit_is_family() from public,anon,authenticated;
grant execute on function public.fit_is_family() to authenticated;
grant execute on function household.primary_user(uuid) to fit_family_report,fit_devices;
-- A URL or client-side setting cannot grant workout access.
do $$declare t text;begin
 foreach t in array array['categories','cycles','cycle_credits','routines','routine_items','exercises','sessions','entries','sets','progression_events'] loop
 execute format('create policy primary_only on public.%I as restrictive for all to authenticated using (not (select public.fit_is_family())) with check (not (select public.fit_is_family()))',t);
 end loop;
end$$;
-- Deleting settings would cascade into the immutable archive.
create policy keep_account on public.settings as restrictive for delete to authenticated using(false);
create function household.scope() returns uuid language sql stable set search_path='' as $$
 select nullif(current_setting('fit.account',true),'')::uuid
$$;
revoke all on function household.scope() from public;
grant execute on function household.scope() to fit_web_meals,fit_devices,fit_family_report;
grant select(user_id,nutrition_targets) on public.settings to fit_web_meals;
grant select,insert,update,delete on public.food_logs, public.food_gaps to fit_web_meals;
grant usage on sequence public.food_logs_id_seq,public.food_gaps_id_seq to fit_web_meals;
create policy scoped_meals on public.settings for select to fit_web_meals using(user_id=household.scope());
create policy scoped_meals on public.food_logs to fit_web_meals using(user_id=household.scope()) with check(user_id=household.scope());
create policy scoped_meals on public.food_gaps to fit_web_meals using(user_id=household.scope()) with check(user_id=household.scope());

-- No API keys in SQL. One irrevocable profile binding per local account; disabling does not erase the pin.
create table household.devices(
 owner uuid primary key references auth.users(id) on delete cascade,
 profile text not null unique check(length(profile)=64),enabled boolean not null default false,
 last_ok timestamptz, failed boolean not null default false
);
alter table household.devices enable row level security;
revoke all on household.devices from public,anon,authenticated;
grant select,insert,update(enabled,last_ok,failed) on household.devices to fit_devices;
create policy device on household.devices to fit_devices using(owner=household.scope()) with check(owner=household.scope());
create function household.enabled() returns setof uuid language sql stable security definer set search_path='' as $$
 select owner from household.devices d join public.settings on user_id=d.owner where enabled order by owner
$$;
revoke all on function household.enabled() from public;
grant execute on function household.enabled() to fit_devices;
grant usage on schema garmin to fit_devices,fit_family_report;
grant select(user_id) on public.settings to fit_devices;
create policy device on public.settings for select to fit_devices using(user_id=household.scope());
grant select,insert,update on garmin.daily to fit_devices;
grant execute on function garmin.sync_days(uuid,jsonb) to fit_devices;
create policy device_read on garmin.daily for select to fit_devices using(user_id=household.scope());
create policy device_insert on garmin.daily for insert to fit_devices with check (user_id=household.scope() and exists(select from household.devices where enabled));
create policy device_update on garmin.daily for update to fit_devices using (user_id=household.scope() and exists(select from household.devices where enabled));

-- Separate runner: no workout, main account, identity, notes or database-wide read privileges.
grant select(user_id,height_cm,nutrition_targets) on public.settings to fit_family_report;
grant select(user_id,date,weight,smm,body_fat_pct) on public.body_metrics to fit_family_report;
grant select(user_id,date) on public.food_gaps to fit_family_report;
grant select(user_id,id,date,item,meal,source,kcal,protein_g,carbs_g,fat_g,sat_fat_g,sugar_g,fiber_g,sodium_mg) on public.food_logs to fit_family_report;
grant select on garmin.daily to fit_family_report;
do $$declare t regclass;begin
 foreach t in array array['public.settings','public.body_metrics','public.food_gaps','public.food_logs','garmin.daily']::regclass[] loop
 execute format('create policy family_read on %s for select to fit_family_report using(user_id=household.scope() and not household.primary_user(user_id))',t);
 end loop;
end$$;
create function household.queue() returns setof uuid language sql stable security definer set search_path='' as $$
 select s.user_id from public.settings s where not household.primary_user(s.user_id)
 and (exists(select from biweekly.interview i where i.owner=s.user_id and not exists(select from biweekly.archive a where a.owner=i.owner and a.period=i.period)) or (
 not exists(select from biweekly.archive a where a.owner=s.user_id and a.period=biweekly.slot()) and (
 exists(select from public.body_metrics where user_id=s.user_id and date between biweekly.slot() and biweekly.slot()+13) or
 exists(select from public.food_logs where user_id=s.user_id and date between biweekly.slot() and biweekly.slot()+13) or
 exists(select from garmin.daily where user_id=s.user_id and date between biweekly.slot() and biweekly.slot()+13))))
 order by s.user_id
$$;
create function household.task() returns jsonb language sql stable security definer set search_path='' as $$
 with work as (select u,coalesce((select min(period) from biweekly.interview i where i.owner=u
 and not exists(select from biweekly.archive a where a.period=i.period and a.owner=u)),biweekly.slot()) p
 from household.queue() u where u=household.scope())
 select biweekly.context(u,p)||jsonb_build_object('previousActions',coalesce((select analysis->'actions' from biweekly.archive where owner=u and period=p-14 and snapshot->>'family'='true'),'[]')) from work
$$;
create function household.save(expected jsonb,payload jsonb,note jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=household.scope(); p date:=(expected->>'period')::date; stage text:=expected->>'stage';
begin
 if u is null or household.primary_user(u) or p is null or p>biweekly.slot() then raise exception 'bad scope';end if;
 perform 1 from biweekly.interview where owner=u and period=p for update;
 if household.task() is distinct from expected then raise exception 'stale';end if;
 if stage='ask' and jsonb_typeof(note)='array' and jsonb_array_length(note) between 3 and 5 then
   insert into biweekly.interview(owner,period,questions,habit) values(u,p,note,expected->>'habit') on conflict do nothing;
 elsif stage in ('answered','expired') and payload->>'family'='true' and payload->>'version'='2'
 and payload#>>'{periods,2,start}'=p::text and payload#>>'{periods,2,end}'=(p+13)::text
 and payload->'context'=expected-'previousActions' and not (note->'groups' ? '訓練')
 and jsonb_array_length(note->'findings') between 1 and 6 and octet_length(note::text)<48000 then
   insert into biweekly.archive(owner,period,kind,snapshot,analysis) values(u,p,'ai',payload,note) on conflict do nothing;
 else raise exception 'bad stage'; end if;
 return found;
end$$;
create function household.saved(p date) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('snapshot',snapshot,'analysis',analysis) from biweekly.archive where owner=household.scope() and not household.primary_user(owner) and period=p
$$;
revoke all on function household.task(),household.queue(),household.save(jsonb,jsonb,jsonb),household.saved(date) from public,anon,authenticated;
grant execute on function household.task(),household.queue(),household.save(jsonb,jsonb,jsonb),household.saved(date) to fit_family_report;
notify pgrst,'reload schema';
commit;
