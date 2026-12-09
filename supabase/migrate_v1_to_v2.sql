-- Fit Log v1 → v2 資料遷移
--
-- 執行方式：整份在「同一個交易」內執行，順序為
--   1. 本檔的〈第一段：讓出名稱〉
--   2. supabase/schema.sql（建立 v2 的資料表、view 與函式）
--   3. 本檔的〈第二段：轉換資料〉與〈第三段：檢查與清除〉
-- 本機測試用 supabase/test/run_migration.sh 會依序串接；正式環境由 Claude 串接後一次送出。
-- 任何一步失敗（包括第三段的一致性檢查）都會讓整個交易回滾，舊資料不受影響。

-- ==================== 第一段：讓出名稱 ====================
-- @@PART1
alter table public.settings rename to v1_settings;
alter table public.body_metrics rename to v1_body_metrics;

-- 飲食兩張表保留原表與 id（fit-log-food skill 依 id 修改與刪除），只調整欄位
alter table public.food_logs drop column if exists import_batch;
alter table public.food_logs add column if not exists client_id uuid unique;
alter table public.food_logs add column if not exists updated_at timestamptz not null default now();
alter table public.food_gaps drop column if exists import_batch;
alter table public.food_gaps add column if not exists updated_at timestamptz not null default now();

-- ==================== 第二段：轉換資料 ====================
-- @@PART2

-- 設定
-- routines_from：課表規則從遷移當天開始生效，之前的日子沿用舊規則的結果（見下方 cycle_credits）
insert into public.settings (user_id, height_cm, birth_date, nutrition_targets, routines_from)
select user_id, height_cm, birth_date,
       case when jsonb_typeof(exercises->'_nutrition_targets') = 'object' then exercises->'_nutrition_targets' else '{}'::jsonb end,
       current_date
from public.v1_settings;

-- 身體組成
insert into public.body_metrics (user_id, date, weight, body_fat_pct, smm, created_at)
select user_id, date, weight, body_fat_pct, smm, created_at from public.v1_body_metrics;

-- 類別：v1 的五個訓練類別（固定順序），再加上沒有對應類別的 Cycle 項目（例如 HIIT、爬山）
create temp table m_cat on commit drop as
with s as (select * from public.v1_settings),
strength as (
  select s.user_id, c.name, c.ord,
         coalesce(nullif(s.exercises->'_category_items'->>c.name, ''), c.name) as item
  from s cross join unnest(array['腿','推','拉','引體','核心']) with ordinality as c(name, ord)
),
items as (
  select s.user_id, t->>'item' as item, (t->>'target')::int as target, ord
  from s cross join jsonb_array_elements(s.cycle_targets) with ordinality as x(t, ord)
)
select gen_random_uuid() as id, st.user_id, st.name, st.ord::int as sort, st.item,
       coalesce(i.target, 0) as cycle_target, false as activity
from strength st left join items i on i.user_id = st.user_id and i.item = st.item
union all
select gen_random_uuid(), i.user_id, i.item, 5 + (row_number() over (partition by i.user_id order by i.ord))::int, i.item, i.target, true
from items i
where i.item <> '開始新 Cycle'
  and not exists (select 1 from strength st where st.user_id = i.user_id and st.item = i.item);

insert into public.categories (id, user_id, name, sort)
select id, user_id, name, sort from m_cat;

-- 動作
create temp table m_ex on commit drop as
with s as (select * from public.v1_settings),
listed as (
  select s.user_id, c.name as category, e.name, e.ord::int as sort, true as active
  from s cross join unnest(array['腿','推','拉','引體','核心']) as c(name)
  cross join jsonb_array_elements_text(coalesce(s.exercises->c.name, '[]')) with ordinality as e(name, ord)
),
unlisted as (  -- 有紀錄但已從清單移除的動作：保留為停用
  select distinct on (w.user_id, w.exercise) w.user_id, w.category, w.exercise as name, 1000 as sort, false as active
  from public.workouts w
  where not exists (select 1 from listed l where l.user_id = w.user_id and l.name = w.exercise)
),
allx as (select * from listed union all select * from unlisted),
last_row as (  -- 每個動作最近一次的紀錄（決定沒有目標時的預設組數與次數）
  select distinct on (w.user_id, w.exercise) w.user_id, w.exercise, w.sets
  from public.workouts w order by w.user_id, w.exercise, w.date desc, w.id desc
)
select gen_random_uuid() as id, a.user_id, a.name, a.category, a.sort, a.active,
       mc.id as category_id,
       a.name = any(array(select jsonb_array_elements_text(coalesce(s.exercises->'_unilateral', '[]')))) as unilateral,
       case when a.category = '引體' or a.name = any(array(select jsonb_array_elements_text(coalesce(s.exercises->'_bodyweight', '[]')))) then 1.0
            when a.name like '%伏地挺身%' then 0.65 else 0 end as bw_factor,
       (a.category = '核心' or a.name like '%伏地挺身%') as reps_first,  -- 徒手動作：起始重量 0
       t as target,
       lr.sets as last_sets
from allx a
join s on s.user_id = a.user_id
join m_cat mc on mc.user_id = a.user_id and mc.name = a.category
left join lateral (select s.exercises->'_targets'->a.name as t) tt on true
left join last_row lr on lr.user_id = a.user_id and lr.exercise = a.name;

insert into public.exercises (id, user_id, category_id, name, measure, unilateral, bw_factor,
                              weight, sets, rep_lo, rep_hi, active, sort)
select id, user_id, category_id, name, 'reps', unilateral, bw_factor,
       w, s, greatest(1, hi - 3), hi,
       active, sort
from (
  select x.*,
         coalesce((target->>'weight')::numeric,
                  case when reps_first then 0 end,
                  (select max((e->>'kg')::numeric) from jsonb_array_elements(coalesce(last_sets, '[]')) e)) as w,
         coalesce((target->>'sets')::int, jsonb_array_length(last_sets), 3) as s,
         coalesce((target->>'reps')::int,
                  (select max((e->>'reps')::int) from jsonb_array_elements(coalesce(last_sets, '[]')) e), 12) as hi
  from m_ex x
) q;

-- 活動類別（HIIT、爬山等）各建立一個同名、不啟用漸進的有氧動作
insert into public.exercises (user_id, category_id, name, measure, sets, sort)
select user_id, id, name, 'cardio', 1, 0 from m_cat where activity;

-- 場次：有訓練紀錄或活動紀錄的每一天各一個；體重取當天或之前最近一次
create temp table m_day on commit drop as
select user_id, date from public.workouts
union
select l.user_id, l.date from public.daily_logs l where l.item <> '開始新 Cycle';

create temp table m_session on commit drop as
select gen_random_uuid() as id, d.user_id, d.date,
       (select b.weight from public.v1_body_metrics b
        where b.user_id = d.user_id and b.date <= d.date and b.weight is not null
        order by b.date desc, b.id desc limit 1) as body_weight
from m_day d;

-- v1 沒有開始、結束時間；結束時間設為當天 23:59（台灣時間），讓這些訓練不會被當成「進行中」
insert into public.sessions (id, user_id, date, body_weight, ended_at)
select id, user_id, date, body_weight, (date::timestamp + interval '23 hours 59 minutes') at time zone 'Asia/Taipei'
from m_session;

-- 動作紀錄：同一天同一個動作（單邊的左右兩列）合併為一筆；計畫快照取遷移時的設定，並標記來源
create temp table m_entry on commit drop as
select gen_random_uuid() as id, w.user_id, ms.id as session_id, x.id as exercise_id, w.date, w.exercise,
       min(w.id) as first_id,
       row_number() over (partition by w.user_id, w.date order by min(w.id))::int - 1 as position,
       string_agg(w.note, '；' order by w.id) filter (where w.note is not null) as note
from public.workouts w
join m_session ms on ms.user_id = w.user_id and ms.date = w.date
join public.exercises x on x.user_id = w.user_id and x.name = w.exercise
group by w.user_id, ms.id, x.id, w.date, w.exercise;

insert into public.entries (id, user_id, session_id, exercise_id, position, plan, note)
select me.id, me.user_id, me.session_id, me.exercise_id, me.position,
       jsonb_build_object('weight', x.weight, 'next_weight', null, 'sets', x.sets, 'rep_lo', x.rep_lo,
                          'rep_hi', x.rep_hi, 'source', 'migrated'),
       me.note
from m_entry me join public.exercises x on x.id = me.exercise_id;

-- 組：kg 為 null 代表沿用前一組（第一組為 null 時視為 0）；力竭只記在最後一組
insert into public.sets (user_id, entry_id, idx, side, kind, kg, reps, failure)
select q.user_id, q.entry_id, q.ord, q.side, 'working',
       coalesce(first_value(q.kg) over (partition by q.wid, q.grp order by q.ord), 0),
       q.reps,
       case when q.ord = q.n then
         case when q.failure then true when q.category = '核心' then null else false end
       end
from (
  select w.id as wid, w.user_id, me.id as entry_id, w.category,
         case w.side when '左' then 'left' when '右' then 'right' else 'both' end as side,
         e.ord::int as ord, (e.e->>'kg')::numeric as kg, (e.e->>'reps')::int as reps,
         coalesce((e.e->>'failure')::boolean, false) as failure,
         count(e.e->>'kg') over (partition by w.id order by e.ord) as grp,
         jsonb_array_length(w.sets) as n
  from public.workouts w
  join m_entry me on me.user_id = w.user_id and me.date = w.date and me.exercise = w.exercise
  cross join jsonb_array_elements(w.sets) with ordinality as e(e, ord)
) q;

-- 每日紀錄中沒有對應訓練細節的項目：活動（HIIT、爬山）與只記了類別的訓練日，
-- 建立一筆只有一組、數值留空的紀錄，讓 Cycle 計數不變
create temp table m_extra on commit drop as
select distinct on (l.user_id, l.date, mc.id)
       gen_random_uuid() as entry_id, l.user_id, l.date, mc.id as category_id, mc.activity, l.item,
       ms.id as session_id
from public.daily_logs l
join m_cat mc on mc.user_id = l.user_id and mc.item = l.item
join m_session ms on ms.user_id = l.user_id and ms.date = l.date
where l.item <> '開始新 Cycle'
  and not exists (
    select 1 from public.workouts w
    where w.user_id = l.user_id and w.date = l.date and w.category = mc.name and not mc.activity)
order by l.user_id, l.date, mc.id, l.id;

insert into public.entries (id, user_id, session_id, exercise_id, position, note)
select me.entry_id, me.user_id, me.session_id,
       (select x.id from public.exercises x where x.category_id = me.category_id
        order by (x.measure = 'cardio') desc, x.active desc, x.sort limit 1),
       100,
       case when me.activity then null
            else '由舊的每日紀錄轉換：當天只記了「' || me.item || '」，沒有動作與組數細節' end
from m_extra me;

insert into public.sets (user_id, entry_id, idx, side, kind)
select user_id, entry_id, 1, 'both', 'working' from m_extra;

-- 課表：每個類別一個同名課表，包含該類別所有啟用中的動作（全部必做），Cycle 目標沿用類別的設定
insert into public.routines (id, user_id, name, sort, cycle_target)
select id, user_id, name, sort, cycle_target from m_cat;

insert into public.routine_items (user_id, routine_id, exercise_id, position, required)
select x.user_id, x.category_id, x.id, row_number() over (partition by x.category_id order by x.sort, x.name), true
from public.exercises x
where x.active;

-- 舊規則的 Cycle 計數固定下來：v1 每日紀錄的每個項目＝當天完成同名課表 1 次（不溯及既往）
insert into public.cycle_credits (user_id, date, routine_id, source)
select distinct l.user_id, l.date, mc.id, 'v1'
from public.daily_logs l
join m_cat mc on mc.user_id = l.user_id and mc.item = l.item
where l.item <> '開始新 Cycle';

-- Cycle：每個「開始新 Cycle」標記一輪，目標取目前設定；沒有標記時從第一筆紀錄開始
insert into public.cycles (user_id, start_date, targets)
select starts.user_id, starts.date,
       coalesce((select jsonb_object_agg(mc.id::text, mc.cycle_target) from m_cat mc
                 where mc.user_id = starts.user_id and mc.cycle_target > 0), '{}'::jsonb)
from (
  select distinct user_id, date from public.daily_logs where item = '開始新 Cycle'
  union
  select user_id, min(date) from m_day d
  where not exists (select 1 from public.daily_logs l where l.user_id = d.user_id and l.item = '開始新 Cycle')
  group by user_id
) starts;

-- ==================== 第三段：檢查與清除 ====================
-- @@PART3
do $$
declare bad text;
begin
  -- 1. 每個動作的組數與次數總和不變
  select string_agg(exercise, '、') into bad from (
    select coalesce(a.exercise, b.exercise) as exercise
    from (select w.user_id, w.exercise, count(*) as n, sum((e->>'reps')::int) as reps
          from public.workouts w cross join jsonb_array_elements(w.sets) e group by 1, 2) a
    full join (select s.user_id, x.name as exercise, count(*) as n, sum(s.reps) as reps
               from public.sets s join public.entries en on en.id = s.entry_id
               join public.exercises x on x.id = en.exercise_id
               where x.measure <> 'cardio' and s.reps is not null group by 1, 2) b
      on a.user_id = b.user_id and a.exercise = b.exercise
    where a.n is distinct from b.n or a.reps is distinct from b.reps
  ) d;
  if bad is not null then raise exception '遷移檢查失敗：組數或次數不一致（%）', bad; end if;

  -- 2. 每一筆每日紀錄（項目＋日期）在 v2 都有對應類別的正式組
  select string_agg(l.date || ' ' || l.item, '、') into bad
  from public.daily_logs l
  where l.item <> '開始新 Cycle'
    and not exists (
      select 1 from public.sets s
      join public.entries en on en.id = s.entry_id
      join public.sessions se on se.id = en.session_id
      join public.exercises x on x.id = en.exercise_id
      join m_cat mc on mc.id = x.category_id
      where se.user_id = l.user_id and se.date = l.date and mc.item = l.item and s.kind = 'working');
  if bad is not null then raise exception '遷移檢查失敗：每日紀錄沒有對應（%）', bad; end if;

  -- 3. 有 Cycle 目標的課表都有動作
  select string_agg(r.name, '、') into bad from public.routines r
  where r.cycle_target > 0 and not exists (select 1 from public.routine_items i where i.routine_id = r.id);
  if bad is not null then raise exception '遷移檢查失敗：課表沒有動作（%）', bad; end if;

  -- 4. 遷移來的訓練都已結束（沒有「進行中」的訓練）
  if exists (select 1 from public.sessions where ended_at is null) then
    raise exception '遷移檢查失敗：有未結束的訓練';
  end if;

  -- 5. 身體組成筆數不變
  if (select count(*) from public.body_metrics) <> (select count(*) from public.v1_body_metrics) then
    raise exception '遷移檢查失敗：身體組成筆數不一致';
  end if;
end $$;

drop function if exists public.import_dataset(jsonb, text, boolean, jsonb, text);
drop function if exists public.undo_import(uuid);
drop function if exists public.rename_entity(text, text, text, jsonb);
drop table public.workouts;
drop table public.daily_logs;
drop table public.import_batches;
drop table public.v1_settings;
drop table public.v1_body_metrics;
