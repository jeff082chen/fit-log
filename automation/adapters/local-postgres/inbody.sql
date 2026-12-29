-- Private Fit Log installation only. Run once as the schema owner after family.sql.
begin;
set local lock_timeout = '4s';
set local statement_timeout = '20s';
alter table public.body_metrics add column if not exists fit_score smallint
  check (fit_score between 0 and 1000);
-- Preserve the installation's existing restore rules, including account restrictions.
do $$
declare src text := pg_get_functiondef('public.restore_backup(jsonb)'::regprocedure);
begin
  if strpos(src,'r.fit_score') = 0 then
    src := replace(replace(src,'body_fat_pct, smm, created_at)', 'body_fat_pct, smm, fit_score, created_at)'),
      'r.smm, coalesce(r.created_at','r.smm, r.fit_score, coalesce(r.created_at');
    if strpos(src,'r.fit_score')=0 or strpos(src,'smm, fit_score, created_at)')=0 then
      raise exception 'unexpected restore_backup definition';
    end if;
    execute src;
  end if;
end $$;
create role fit_inbody login noinherit;
create schema inbody;
revoke all on schema inbody from public, anon, authenticated;
create table inbody.devices (
  uid uuid primary key references auth.users(id) on delete cascade,
  digest text unique not null check(digest ~ '^[0-9a-f]{64}$'),
  last_used timestamptz
);
create table inbody.pending (
  id uuid primary key default gen_random_uuid(),
  uid uuid not null references auth.users(id) on delete cascade,
  item jsonb not null, reason text not null,
  created timestamptz not null default now(), unique(uid,item)
);
revoke all on all tables in schema inbody from public, anon, authenticated, fit_inbody;
-- The trusted loopback service supplies either a verified GoTrue UID or a key digest.
create function inbody.request(p jsonb) returns jsonb language plpgsql security definer
set search_path=pg_catalog,pg_temp as $$
<<vars>>
declare
  op text:=p->>'action'; u uuid:=(p->>'uid')::uuid; k text:=p->>'digest';
  job uuid:=(p->>'job')::uuid; item jsonb:=p->'data'; reason text;
  today date:=(now() at time zone 'Asia/Taipei')::date; d date;
  w numeric; m numeric; fat numeric; score int; n int; found_id uuid;
  result text; matches int; prev smallint;
begin
  if u is null then
    if op not in ('check','submit') then raise exception 'not permitted'; end if;
    select uid into u from inbody.devices where digest=k for update;
    if op='check' then return jsonb_build_object('enabled',u is not null); end if;
    if u is null then return '{"status":"unauthorized"}'; end if;
    update inbody.devices set last_used=now() where uid=u;
  elsif not exists(select from public.settings where user_id=u) then
    raise exception 'unknown account';
  end if;
  if op='issue' then
    insert into inbody.devices(uid,digest) values(u,k)
      on conflict(uid) do update set digest=excluded.digest,last_used=null;
    return '{"status":"issued"}';
  elsif op='revoke' then
    delete from inbody.devices where uid=u;
    return '{"status":"revoked"}';
  elsif op='status' then
    return jsonb_build_object('enabled',exists(select from inbody.devices where uid=u),
      'last_used',(select last_used from inbody.devices where uid=u),
      'pending',coalesce((select jsonb_agg(jsonb_build_object('id',id,'item',q.item,'reason',q.reason) order by created)
            from inbody.pending q where uid=u),'[]'::jsonb));
  elsif op in ('discard','accept') then
    delete from inbody.pending where uid=u and id=job;
    if not found then return '{"status":"stale"}'; end if;
    if op='discard' then return '{"status":"discarded"}'; end if;
  elsif op is distinct from 'submit' then raise exception 'bad action';
  end if;
  d:=(item->>'date')::date; w:=(item->>'weight')::numeric; m:=(item->>'smm')::numeric;
  fat:=(item->>'body_fat_pct')::numeric; score:=(item->>'fit_score')::int;
  if (d between date '2000-01-01' and today and w between 1 and 500 and m>0 and
      fat between 0 and 99.9 and m <= w*(1-fat/100) and score between 0 and 1000) is not true then
    raise exception 'invalid measurement';
  end if;
  -- Serialize the short check/insert against ordinary manual writers as well as retries.
  lock table public.body_metrics in share row exclusive mode;
  select count(*) into n from public.body_metrics where user_id=u and date=d;
  select count(*) into matches from public.body_metrics where user_id=u and date=d
    and weight=w and smm=m and body_fat_pct=fat;
  if op='submit' and coalesce((item->>'review')::boolean,true) then reason:='ocr';
  elsif matches>0 then
    if exists(select from public.body_metrics where user_id=u and date=d and weight=w
        and smm=m and body_fat_pct=fat and fit_score=score) then result:='duplicate';
    elsif matches=1 then
      select id,fit_score into found_id,prev from public.body_metrics where user_id=u and date=d
        and weight=w and smm=m and body_fat_pct=fat;
      if prev is null then
        update public.body_metrics set fit_score=score where user_id=u and id=found_id and fit_score is null;
        result:='supplemented';
      else reason:='score'; end if;
    else reason:='score'; end if;
  elsif op='submit' and n>0 then reason:='same_day';
  elsif op='submit' and d<>today then reason:='date';
  else
    insert into public.body_metrics(user_id,date,weight,smm,body_fat_pct,fit_score)
      values(u,d,w,m,fat,score) returning id into found_id;
    result:='saved';
  end if;
  if reason is not null then
    if op='accept' then raise exception 'edit existing score instead'; end if;
    delete from inbody.pending where uid=u and created < now()-interval '30 days';
    if (select count(*) from inbody.pending where uid=u)>=20 then return '{"status":"full"}'; end if;
    insert into inbody.pending as q(uid,item,reason) values(u,item,reason) on conflict do nothing;
    return '{"status":"review"}';
  end if;
  if not exists(select from public.body_metrics where user_id=u and date=d and weight=w
    and smm=m and body_fat_pct=fat and fit_score=score) then raise exception 'write verification failed'; end if;
  delete from inbody.pending q where uid=u and (q.item-'review')=(vars.item-'review');
  return jsonb_build_object('status',result);
end $$;
revoke all on function inbody.request(jsonb) from public, anon, authenticated;
grant usage on schema inbody to fit_inbody;
grant execute on function inbody.request(jsonb) to fit_inbody;
notify pgrst,'reload schema';
commit;
