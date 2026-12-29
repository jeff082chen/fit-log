-- Private Fit Log installation only. Install or upgrade as the schema owner after family.sql.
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
-- Keep existing pairings on an upgrade. Never discard an outstanding draft.
do $$
begin
  if to_regnamespace('inbody') is null then
    create role fit_inbody login noinherit;
    create schema inbody;
    create table inbody.devices (
      uid uuid primary key references auth.users(id) on delete cascade,
      digest text unique not null check(digest ~ '^[0-9a-f]{64}$'),
      last_used timestamptz
    );
  elsif not exists (select 1 from pg_proc where oid=to_regprocedure('inbody.request(jsonb)')
          and proowner=current_user::regrole and prosecdef)
      or to_regclass('inbody.devices') is null then
    raise exception 'unexpected inbody installation';
  end if;
  if to_regclass('inbody.pending') is not null then
    lock table inbody.pending in access exclusive mode;
    if exists(select from inbody.pending) then
      raise exception 'finish outstanding InBody drafts before upgrading';
    end if;
    -- Leave the empty legacy table in place for an API/RPC rollback.
  end if;
end $$;
revoke all on schema inbody from public, anon, authenticated;
revoke all on all tables in schema inbody from public, anon, authenticated, fit_inbody;
-- The trusted loopback service supplies either a verified GoTrue UID or a key digest.
create or replace function inbody.request(p jsonb) returns jsonb language plpgsql security definer
set search_path=pg_catalog,pg_temp as $$
declare
  op text:=p->>'action'; u uuid:=(p->>'uid')::uuid; k text:=p->>'digest';
  item jsonb:=p->'data';
  today date:=(now() at time zone 'Asia/Taipei')::date; d date;
  w numeric; m numeric; fat numeric; score int; found_id uuid;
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
      'last_used',(select last_used from inbody.devices where uid=u));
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
  select count(*) into matches from public.body_metrics where user_id=u and date=d
    and weight=w and smm=m and body_fat_pct=fat;
  if matches>0 then
    if exists(select from public.body_metrics where user_id=u and date=d and weight=w
        and smm=m and body_fat_pct=fat and fit_score=score) then result:='duplicate';
    elsif matches=1 then
      select id,fit_score into found_id,prev from public.body_metrics where user_id=u and date=d
        and weight=w and smm=m and body_fat_pct=fat;
      if prev is null then
        update public.body_metrics set fit_score=score where user_id=u and id=found_id and fit_score is null;
        result:='supplemented';
      else return '{"status":"score_conflict"}'; end if;
    else return '{"status":"score_conflict"}'; end if;
  else
    insert into public.body_metrics(user_id,date,weight,smm,body_fat_pct,fit_score)
      values(u,d,w,m,fat,score) returning id into found_id;
    result:='saved';
  end if;
  if not exists(select from public.body_metrics where user_id=u and date=d and weight=w
    and smm=m and body_fat_pct=fat and fit_score=score) then raise exception 'write verification failed'; end if;
  return jsonb_build_object('status',result);
end $$;
revoke all on function inbody.request(jsonb) from public, anon, authenticated;
grant usage on schema inbody to fit_inbody;
grant execute on function inbody.request(jsonb) to fit_inbody;
notify pgrst,'reload schema';
commit;
