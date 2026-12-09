-- v2 結構的本機檢查：RLS、view、交易函式。以 psql -v ON_ERROR_STOP=1 執行，任何失敗都會中止。
\set uid '10f08581-b430-4082-bfc1-e84f37d1b82d'
\set other '00000000-0000-0000-0000-000000000002'
insert into auth.users (id) values (:'other') on conflict do nothing;

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', :'uid', true);

-- 自己看得到資料
do $$ begin
  if (select count(*) from set_log) = 0 then raise exception 'set_log 應該有資料'; end if;
end $$;

-- apply_plan：更新計畫並寫入事件；重送同一個事件不會重複
select id as ex from exercises where name = '臥推' \gset
select apply_plan(:'ex', '{"next_weight": 26}', '{"id":"11111111-1111-1111-1111-111111111111","date":"2026-12-09","kind":"increase","before":{"weight":24},"after":{"weight":24,"next_weight":26}}');
select apply_plan(:'ex', '{"next_weight": 26}', '{"id":"11111111-1111-1111-1111-111111111111","date":"2026-12-09","kind":"increase","before":{"weight":24},"after":{"weight":24,"next_weight":26}}');
do $$ begin
  if (select count(*) from progression_events) <> 1 then raise exception '事件應該只有一筆'; end if;
  if (select next_weight from exercises where name = '臥推') <> 26 then raise exception 'next_weight 沒有更新'; end if;
  if (select weight from exercises where name = '臥推') <> 24 then raise exception 'weight 不應改變'; end if;
end $$;

-- 不能把資料寫到別人名下
do $$ begin
  begin
    insert into sessions (user_id, date) values ('00000000-0000-0000-0000-000000000002', '2026-12-09');
    raise exception '應該被 RLS 擋下';
  exception when insufficient_privilege then null;
  end;
end $$;
commit;

-- 另一位使用者什麼都看不到，也不能改別人的動作
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', :'other', true);
do $$ begin
  if (select count(*) from set_log) <> 0 or (select count(*) from exercises) <> 0 then
    raise exception '另一位使用者不應看到資料';
  end if;
  begin
    perform apply_plan((select id from public.exercises limit 1), '{"weight": 1}');
    raise exception '應該找不到動作';
  exception when raise_exception then
    if sqlerrm <> '找不到這個動作' then raise; end if;
  end;
end $$;
commit;

-- anon 不能讀
begin;
set local role anon;
do $$ begin
  begin
    perform 1 from set_log;
    raise exception 'anon 不應能讀取';
  exception when insufficient_privilege then null;
  end;
end $$;
commit;

-- restore_backup：匯出全部再還原，筆數與內容一致
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', :'uid', true);
create temp table before_counts as
select (select count(*) from sets) s, (select count(*) from entries) e, (select sum(reps) from sets) r,
       (select count(*) from body_metrics) b, (select count(*) from food_logs) f,
       (select count(*) from routine_items where required) ri, (select count(*) from cycle_credits) cc;
select restore_backup(jsonb_build_object(
  'settings', (select to_jsonb(x) from settings x),
  'categories', (select jsonb_agg(to_jsonb(x)) from categories x),
  'exercises', (select jsonb_agg(to_jsonb(x)) from exercises x),
  'sessions', (select jsonb_agg(to_jsonb(x)) from sessions x),
  'entries', (select jsonb_agg(to_jsonb(x)) from entries x),
  'sets', (select jsonb_agg(to_jsonb(x)) from sets x),
  'progression_events', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from progression_events x),
  'routines', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from routines x),
  'routine_items', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from routine_items x),
  'cycle_credits', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from cycle_credits x),
  'cycles', (select jsonb_agg(to_jsonb(x)) from cycles x),
  'body_metrics', (select jsonb_agg(to_jsonb(x)) from body_metrics x),
  'food_logs', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from food_logs x),
  'food_gaps', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from food_gaps x)
)) as restored;
do $$ begin
  if (select row((select count(*) from sets), (select count(*) from entries), (select sum(reps) from sets),
                 (select count(*) from body_metrics), (select count(*) from food_logs),
                 (select count(*) from routine_items where required), (select count(*) from cycle_credits))::text) <>
     (select row(s, e, r, b, f, ri, cc)::text from before_counts) then
    raise exception '還原後的資料與還原前不一致';
  end if;
end $$;
commit;
\echo 'v2 檢查全部通過'
