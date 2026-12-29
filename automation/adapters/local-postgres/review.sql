-- Apply after biweekly.sql, as owner. No public tables or direct report writes.
begin;
-- Install with the original account only, before enrolling family members.
create table if not exists biweekly.primary_owner (
 singleton boolean primary key default true check(singleton),
 user_id uuid not null unique references auth.users(id)
);
alter table biweekly.primary_owner enable row level security;
revoke all on biweekly.primary_owner from public,anon,authenticated,fit_report,fit_biweekly_writer;
do $$declare original uuid;begin
 if not exists(select from biweekly.primary_owner) then
   select user_id into strict original from public.settings;
   insert into biweekly.primary_owner(user_id) values(original);
 end if;
end$$;
create or replace function biweekly.readback(u uuid,p date) returns jsonb language sql stable security definer set search_path='' as $$
 select to_jsonb(a)-'owner' from biweekly.archive a join biweekly.primary_owner m on m.user_id=a.owner
 where a.owner=u and a.period=p
$$;
create table if not exists biweekly.interview (
 owner uuid not null references public.settings(user_id) on delete cascade,
 period date not null check ((period-date '2026-12-21')%14=0),
 questions jsonb not null, answers jsonb, habit text not null default '',
 offered timestamptz not null default now(), answered timestamptz,
 primary key(owner,period)
);
create table if not exists biweekly.original (like biweekly.archive including all);
alter table biweekly.interview enable row level security;
alter table biweekly.original enable row level security;
revoke all on biweekly.interview,biweekly.original from public,anon,authenticated,fit_report,fit_biweekly_writer;
revoke execute on function biweekly.publish(uuid,date,jsonb,jsonb) from fit_biweekly_writer;

create or replace function biweekly.slot() returns date language sql stable set search_path='' as $$
 select date_bin('14 days',(now() at time zone 'Asia/Taipei')-interval '8 hours 10 minutes',timestamp '2026-12-21')::date-14
$$;
create or replace function biweekly.context(u uuid,p date) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('period',p,'questions',coalesce(i.questions,'[]'), 'answers',i.answers,
   'habit',coalesce(i.habit,(select habit from biweekly.interview where owner=u and period<p and answered is not null order by period desc limit 1),''),
   'deadline',to_char((i.offered+interval '48 hours') at time zone 'Asia/Taipei','YYYY-MM-DD HH24:MI'),
   'stage',case when i.period is null then 'ask' when i.answered is not null then 'answered'
                when now()>=i.offered+interval '48 hours' then 'expired' else 'waiting' end)
 from (values(1)) s(x) left join biweekly.interview i on i.owner=u and i.period=p
 where exists(select from public.settings s where s.user_id=u)
$$;
create or replace function biweekly.task() returns jsonb language sql stable security definer set search_path='' as $$
 with target as (select user_id u,coalesce((select min(period) from biweekly.interview i where i.owner=s.user_id
   and not exists(select from biweekly.archive a where a.owner=i.owner and a.period=i.period)),biweekly.slot()) p from biweekly.primary_owner s),
 work as (select biweekly.context(u,p) info from target where not exists(select from biweekly.archive where owner=u and period=p))
 select coalesce((select info from work),'{}'::jsonb)
$$;
create or replace function public.fit_questions() returns jsonb language sql stable security definer set search_path='' as $$
 select biweekly.context(i.owner,i.period) from biweekly.interview i where owner=auth.uid()
 and not exists(select from biweekly.archive a where a.period=i.period and a.owner=i.owner) order by period limit 1
$$;
create or replace function public.fit_answer(p_period date,p_answers jsonb,p_habit text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if jsonb_typeof(p_answers) is distinct from 'array' or p_habit is null or length(p_habit)>500
 or exists(select from jsonb_array_elements(p_answers) v where jsonb_typeof(v)<>'string' or length(v#>>'{}')>600) then raise exception 'invalid answers'; end if;
 update biweekly.interview i set answered=now(),answers=p_answers,habit=btrim(p_habit)
 where i.owner=auth.uid() and i.period=p_period and i.answered is null and now()<i.offered+interval '48 hours'
 and jsonb_array_length(p_answers)=jsonb_array_length(i.questions)
 and not exists(select from biweekly.archive a where a.period=i.period and a.owner=i.owner);
 return found;
end $$;
create or replace function biweekly.offer(p date,qs jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare t jsonb:=biweekly.task();
begin
 if (t->>'stage') is distinct from 'ask' or p is distinct from (t->>'period')::date
 or jsonb_typeof(qs) is distinct from 'array' or jsonb_array_length(qs) not between 3 and 5
 or exists(select from jsonb_array_elements(qs) v where jsonb_typeof(v)<>'string' or length(btrim(v#>>'{}')) not between 1 and 160)
 then raise exception 'invalid offer'; end if;
 insert into biweekly.interview(owner,period,questions,habit) values((select user_id from biweekly.primary_owner),p,qs,t->>'habit') on conflict do nothing;
 return found;
end $$;

-- Archive a closed interview exactly once. The owner alone may upgrade a stats-only record.
create or replace function biweekly.finish(u uuid,p date,payload jsonb,note jsonb,retro boolean)
 returns boolean language plpgsql security definer set search_path='' as $$
declare ctx jsonb;
begin
 if u is distinct from (select user_id from biweekly.primary_owner) or p is null or p>biweekly.slot() or retro is null
 or payload->>'version' is distinct from '2' or jsonb_array_length(payload->'periods') is distinct from 3
 or payload#>>'{periods,2,start}' is distinct from p::text or payload#>>'{periods,2,end}' is distinct from (p+13)::text
 or jsonb_array_length(payload#>'{periods,2,series}') is distinct from 14 or octet_length(payload::text)>750000
 or jsonb_typeof(note) is distinct from 'object' or octet_length(note::text)>48000
 or coalesce(jsonb_array_length(note->'findings'),0) not between 1 and 6
 or coalesce(jsonb_array_length(note->'actions'),0) not between 1 and 3
 or not (note ?& array['title','summary','groups','limits','review']) then raise exception 'invalid report';end if;
 if retro then
   if session_user<>'postgres' then raise exception 'admin only';end if;
   insert into biweekly.original select * from biweekly.archive where owner=u and period=p and kind='retro' on conflict do nothing;
   delete from biweekly.archive where owner=u and period=p and kind='retro';
 else
   perform 1 from biweekly.interview where owner=u and period=p for update;
   ctx:=biweekly.task();
   if coalesce(ctx->>'stage','') not in ('answered','expired') or ctx is distinct from payload->'context'
      or (ctx->>'period')::date is distinct from p then raise exception 'interview changed';end if;
 end if;
 insert into biweekly.archive(owner,period,kind,snapshot,analysis) values(u,p,'ai',payload||jsonb_build_object('retrospective',retro),note) on conflict do nothing;
 return found;
end $$;
revoke all on function biweekly.slot(),biweekly.context(uuid,date),biweekly.task(),biweekly.offer(date,jsonb),biweekly.finish(uuid,date,jsonb,jsonb,boolean),public.fit_questions(),public.fit_answer(date,jsonb,text) from public,anon,authenticated,fit_report,fit_biweekly_writer;
grant execute on function biweekly.task() to fit_report;
grant execute on function biweekly.offer(date,jsonb),biweekly.finish(uuid,date,jsonb,jsonb,boolean) to fit_biweekly_writer;
grant execute on function public.fit_questions(),public.fit_answer(date,jsonb,text) to authenticated;
-- Only the selected owner and periods no later than the selected edition.
create or replace function public.fit_period(p_period date) returns jsonb language sql stable
security definer set search_path='' as $$
 select (to_jsonb(a)-'owner')||jsonb_build_object('history',(
  select jsonb_agg(h order by h.period desc) from (
    select period,snapshot#>'{periods,2,catalog}' as catalog from biweekly.archive
    where owner=auth.uid() and period<=p_period order by period desc limit 6
  ) h)) from biweekly.archive a where a.owner=auth.uid() and a.period=p_period
$$;
notify pgrst,'reload schema';
commit;
