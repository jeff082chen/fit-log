-- Fit Log 資料庫結構（v2）
-- 全新專案：在 Supabase 的 SQL Editor 貼上整份並執行一次即可。
-- 從 v1 升級：見 supabase/migrate_v1_to_v2.sql（會在同一個交易內先執行本檔）。
--
-- 訓練資料的層級：categories（類別）→ exercises（動作定義）
--                 sessions（一次訓練）→ entries（該次訓練的一個動作）→ sets（一組）
-- 主鍵由前端產生 UUID，同一筆寫入重送也不會重複。所有表都有 updated_at。

create extension if not exists pgcrypto;

-- ---------- 共用：updated_at 自動更新 ----------
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------- 個人設定 ----------
create table if not exists public.settings (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  height_cm numeric check (height_cm > 0),
  birth_date date,
  -- 每日飲食目標：{"kcal": 2300, "protein_g": 120, ...}；沒有的鍵＝不設目標
  nutrition_targets jsonb not null default '{}'::jsonb,
  -- 漸進引擎的全域選項
  failure_blocks_increase boolean not null default true, -- 最後一組力竭的那次不算達標
  bridge_set boolean not null default true,              -- 加重後第一組先用原重量（銜接組）
  -- 課表規則的生效日：這天以前的日子不由紀錄推算課表完成，只看 cycle_credits（舊規則的結果）
  routines_from date,
  updated_at timestamptz not null default now()
);

-- ---------- 類別（部位）：新增動作時的分組，以及每週各部位組數的統計單位 ----------
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (length(trim(name)) > 0),
  sort int not null default 0,
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  unique (user_id, name)
);

-- ---------- 動作定義 ----------
-- 有效負重 L = kg + bw_factor × 當天體重；加重判斷只看 kg。
-- 計畫：weight（目前重量 W）、sets（組數 S）、rep_lo..rep_hi（次數或秒數範圍）。
-- next_weight 不為 null＝適應期：銜接開且 S>1 時第 1 組 W（銜接組），其餘用 next_weight（W′）；銜接關閉或 S=1 時全部用 W′。
-- 達到範圍上限時只產生「已達標」，下一步的重量與範圍由使用者決定；調高重量時進入適應期。
create table if not exists public.exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  category_id uuid not null,
  name text not null check (length(trim(name)) > 0),
  measure text not null default 'reps' check (measure in ('reps', 'seconds', 'cardio')),
  unilateral boolean not null default false,
  bw_factor numeric not null default 0 check (bw_factor >= 0 and bw_factor <= 1.5),
  weight numeric,
  next_weight numeric,
  sets int not null default 3 check (sets between 1 and 20),
  rep_lo int check (rep_lo > 0),
  rep_hi int check (rep_hi > 0),
  active boolean not null default true,
  sort int not null default 0,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  unique (user_id, name),
  foreign key (user_id, category_id) references public.categories (user_id, id),
  check (rep_lo is null or rep_hi is null or rep_lo <= rep_hi),
  check (next_weight is null or (weight is not null and next_weight > weight))
);

-- ---------- 課表：固定的動作組合，也是 Cycle 計數的單位 ----------
-- 某天每個必做（required）動作都至少有一組正式組，這天就算完成這個課表；沒有必做動作時做了任一個就算。
-- 完成與否由紀錄推算，訓練時不需要選課表；同一天可以完成多個課表。
create table if not exists public.routines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (length(trim(name)) > 0),
  sort int not null default 0,
  cycle_target int not null default 0 check (cycle_target >= 0), -- 下一輪 Cycle 的目標次數；0＝不列入 Cycle
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  unique (user_id, name)
);

create table if not exists public.routine_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  routine_id uuid not null,
  exercise_id uuid not null,
  position int not null default 0,
  required boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (routine_id, exercise_id),
  foreign key (user_id, routine_id) references public.routines (user_id, id) on delete cascade,
  foreign key (user_id, exercise_id) references public.exercises (user_id, id) on delete cascade
);
create index if not exists routine_items_exercise on public.routine_items (exercise_id);

-- 直接計入 Cycle 的課表完成紀錄：遷移時把舊規則（做了該類別任一動作就算）的結果固定存在這裡，
-- 讓課表規則不溯及既往。也可以用於手動計入某天。
create table if not exists public.cycle_credits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  routine_id uuid not null,
  source text not null default 'manual' check (source in ('v1', 'manual')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, date, routine_id),
  foreign key (user_id, routine_id) references public.routines (user_id, id) on delete cascade
);

-- ---------- 一次訓練 ----------
create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  started_at timestamptz,
  ended_at timestamptz,
  body_weight numeric check (body_weight > 0), -- 當天或之前最近一次的體重快照
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id)
);
create index if not exists sessions_user_date on public.sessions (user_id, date);

-- ---------- 某次訓練中的一個動作 ----------
-- plan：開始這個動作時的計畫快照
--   {"weight": 24, "next_weight": 26 或 null, "sets": 3, "rep_lo": 9, "rep_hi": 12}
--   新紀錄另含 category_id、category_name、bw_factor、unilateral、bridge_set、failure_blocks_increase、
--   selected_routine_id、routines；v1 遷移推定的快照有 "source": "migrated"。完整說明見 docs/DATA_GUIDE.md。
create table if not exists public.entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  session_id uuid not null,
  exercise_id uuid not null,
  position int not null default 0,
  plan jsonb,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  unique (session_id, exercise_id),
  foreign key (user_id, session_id) references public.sessions (user_id, id) on delete cascade,
  foreign key (user_id, exercise_id) references public.exercises (user_id, id)
);
create index if not exists entries_exercise on public.entries (exercise_id);

-- ---------- 一組 ----------
-- 單邊動作在同一組序（idx）下分成 left、right 兩列；雙側動作為 both。
-- failure 只在最後一組有意義：true＝力竭、false＝沒有力竭、null＝沒有記錄。
create table if not exists public.sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  entry_id uuid not null,
  idx int not null check (idx >= 1),
  side text not null default 'both' check (side in ('both', 'left', 'right')),
  kind text not null default 'working' check (kind in ('warmup', 'working')),
  kg numeric,
  reps int check (reps >= 0),
  seconds numeric check (seconds >= 0),          -- 計秒動作的秒數；有氧的總時間
  avg_hr int check (avg_hr between 20 and 250),   -- 有氧：平均心率
  max_hr int check (max_hr between 20 and 250),   -- 有氧：最大心率
  failure boolean,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (entry_id, idx, side),
  foreign key (user_id, entry_id) references public.entries (user_id, id) on delete cascade
);

-- ---------- 加重、退回與計畫調整的紀錄 ----------
create table if not exists public.progression_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  exercise_id uuid not null,
  date date not null,
  kind text not null check (kind in ('increase', 'adjust', 'adapted', 'revert')),
  before jsonb not null, -- 調整前的計畫
  after jsonb not null,  -- 調整後的計畫
  entry_id uuid references public.entries on delete set null, -- 觸發這次調整的動作紀錄
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (user_id, exercise_id) references public.exercises (user_id, id) on delete cascade
);
create index if not exists progression_events_exercise on public.progression_events (exercise_id, date);

-- ---------- Cycle：一列一輪 ----------
-- targets：該輪目標的快照 {"<routine_id>": 次數, ...}
create table if not exists public.cycles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  start_date date not null,
  targets jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, start_date)
);

-- ---------- 身體組成 ----------
create table if not exists public.body_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  weight numeric check (weight > 0),
  body_fat_pct numeric check (body_fat_pct >= 0 and body_fat_pct < 100),
  smm numeric check (smm > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists body_metrics_user_date on public.body_metrics (user_id, date);

-- ---------- 飲食紀錄（由 AI 助理依 fit-log-food skill 寫入，App 可編輯）----------
-- 一列 = 一餐中的一項食物。營養素單位：克（sodium_mg 為毫克）；null = 不知道（不是 0）。
-- source：標示 = 包裝營養標示；官方 = 店家公布的營養資料；估算 = 依照片與描述估計；null = 未指定
-- client_id：App 新增時由前端產生，讓離線補送不會重複寫入（skill 寫入時為 null）
create table if not exists public.food_logs (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  time time,
  meal text,
  item text not null,
  amount text,
  kcal numeric not null check (kcal >= 0),
  protein_g numeric check (protein_g >= 0),
  fat_g numeric check (fat_g >= 0),
  sat_fat_g numeric check (sat_fat_g >= 0),
  carbs_g numeric check (carbs_g >= 0),
  sugar_g numeric check (sugar_g >= 0),
  fiber_g numeric check (fiber_g >= 0),
  sodium_mg numeric check (sodium_mg >= 0),
  extra jsonb not null default '{}'::jsonb,
  source text check (source in ('標示','官方','估算')),
  note text,
  client_id uuid unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists food_logs_user_date on public.food_logs (user_id, date);

-- 未紀錄餐次：某天某餐有吃但沒有記錄。該日的飲食合計不完整，分析時不可當成攝取很少。
-- meal 為 null＝不確定是哪一餐。同一天同一餐只有一筆。
create table if not exists public.food_gaps (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  meal text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists food_gaps_user_date_meal on public.food_gaps (user_id, date, coalesce(meal, ''));

-- 既有 v2 只需執行下列餐別更新。v1 升級會沿用舊表，也要更新兩張表的檢查條件。
alter table public.food_logs
  drop constraint if exists food_logs_meal_check,
  add constraint food_logs_meal_check check (meal in ('早餐','午餐','晚餐','點心','飲料','宵夜'));
alter table public.food_gaps
  drop constraint if exists food_gaps_meal_check,
  add constraint food_gaps_meal_check check (meal in ('早餐','午餐','晚餐','點心','飲料','宵夜'));

-- ---------- updated_at 觸發器與權限 ----------
do $$
declare t text;
begin
  foreach t in array array['settings','categories','exercises','routines','routine_items','cycle_credits','sessions','entries','sets',
                           'progression_events','cycles','body_metrics','food_logs','food_gaps'] loop
    execute format('drop trigger if exists touch_updated_at on public.%I', t);
    execute format('create trigger touch_updated_at before update on public.%I
                    for each row execute function public.touch_updated_at()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    -- (select auth.uid()) 讓每次查詢只計算一次（Supabase 效能建議）
    execute format('create policy "own rows" on public.%I for all to authenticated
                    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- ============================================================
-- 給 AI 助理查詢與雙週報使用的平面資料：一列一組（不在 App 匯出檔內）
-- ============================================================
-- 有效負重 effective_load = kg + bw_factor × 當次體重（無法計算時為 null）。
-- at_plan_weight：這組的 kg 等於計畫重量（累積期為 W；適應期為 W′）。
-- is_bridge：適應期中以原重量 W 完成的正式組（銜接組）。不看銜接開關、組數與組序；判斷銜接組時另以
--   entries.plan.bridge_set（缺時回查 settings.bridge_set）、計畫組數 > 1 且 idx = 1 為準。
-- hit_top：在計畫重量下達到次數（或秒數）範圍上限。
create or replace view public.set_log with (security_invoker = true) as
select
  s.user_id,
  se.date,
  se.id as session_id,
  e.id as entry_id,
  s.id as set_id,
  coalesce(e.plan->>'category_name', c.name) as category,
  x.name as exercise,
  x.measure,
  coalesce((e.plan->>'unilateral')::boolean, x.unilateral) as unilateral,
  coalesce((e.plan->>'bw_factor')::numeric, x.bw_factor) as bw_factor,
  se.body_weight,
  (e.plan->>'weight')::numeric as plan_weight,
  (e.plan->>'next_weight')::numeric as plan_next_weight,
  (e.plan->>'sets')::int as plan_sets,
  (e.plan->>'rep_lo')::int as plan_lo,
  (e.plan->>'rep_hi')::int as plan_hi,
  s.idx,
  s.side,
  s.kind,
  s.kg,
  case when s.kg is not null and se.body_weight is not null then s.kg + coalesce((e.plan->>'bw_factor')::numeric, x.bw_factor) * se.body_weight
       when s.kg is not null and coalesce((e.plan->>'bw_factor')::numeric, x.bw_factor) = 0 then s.kg end as effective_load,
  s.reps,
  s.seconds,
  s.avg_hr,
  s.max_hr,
  s.failure,
  coalesce(s.kind = 'working' and s.kg = coalesce((e.plan->>'next_weight')::numeric, (e.plan->>'weight')::numeric), false)
    as at_plan_weight,
  coalesce(s.kind = 'working' and s.kg = (e.plan->>'weight')::numeric and e.plan->>'next_weight' is not null, false)
    as is_bridge,
  coalesce(s.kind = 'working'
    and s.kg = coalesce((e.plan->>'next_weight')::numeric, (e.plan->>'weight')::numeric)
    and case x.measure when 'seconds' then s.seconds else s.reps end >= (e.plan->>'rep_hi')::numeric, false)
    as hit_top,
  s.done_at,
  e.note as entry_note,
  se.note as session_note
from public.sets s
join public.entries e on e.id = s.entry_id
join public.sessions se on se.id = e.session_id
join public.exercises x on x.id = e.exercise_id
join public.categories c on c.id = x.category_id;

grant select on public.set_log to authenticated;
revoke all on public.set_log from anon;

-- ============================================================
-- 交易式操作：每個函式在單一交易內完成，任何一步失敗就整個復原。
-- 以呼叫者身分執行（security invoker），資料列權限照常生效。
-- ============================================================

-- 更新動作的計畫並寫入事件（加重、調整、適應完成、退回）。
-- p_plan：要更新的計畫欄位（weight、next_weight、sets、rep_lo、rep_hi），沒有的鍵不變。
-- p_event：{id, date, kind, before, after, entry_id?, note?}；id 由前端產生，重送不會重複。
create or replace function public.apply_plan(p_exercise uuid, p_plan jsonb, p_event jsonb default null)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception '尚未登入'; end if;
  perform 1 from exercises where id = p_exercise and user_id = uid for update;
  if not found then raise exception '找不到這個動作'; end if;
  if p_event is not null then
    if exists (select 1 from progression_events where id = (p_event->>'id')::uuid and user_id = uid
               and exercise_id = p_exercise) then return; end if;
    if p_event->>'entry_id' is not null and not exists
      (select 1 from entries where id = (p_event->>'entry_id')::uuid and user_id = uid and exercise_id = p_exercise)
      then raise exception '找不到對應的動作紀錄'; end if;
    if p_event->'before' ?& array['weight','next_weight','sets','rep_lo','rep_hi']
       and not exists (select 1 from exercises x where x.id = p_exercise and x.user_id = uid
                       and to_jsonb(x) @> (p_event->'before'))
      then raise exception '目前計畫已變更，請同步後再調整'; end if;
  end if;
  update exercises set
    weight      = case when p_plan ? 'weight'      then (p_plan->>'weight')::numeric      else weight end,
    next_weight = case when p_plan ? 'next_weight' then (p_plan->>'next_weight')::numeric else next_weight end,
    sets        = case when p_plan ? 'sets'        then (p_plan->>'sets')::int            else sets end,
    rep_lo      = case when p_plan ? 'rep_lo'      then (p_plan->>'rep_lo')::int          else rep_lo end,
    rep_hi      = case when p_plan ? 'rep_hi'      then (p_plan->>'rep_hi')::int          else rep_hi end
  where id = p_exercise and user_id = uid;
  if not found then raise exception '找不到這個動作'; end if;
  if p_event is not null then
    insert into progression_events (id, user_id, exercise_id, date, kind, before, after, entry_id, note)
    values ((p_event->>'id')::uuid, uid, p_exercise, (p_event->>'date')::date, p_event->>'kind',
            p_event->'before', p_event->'after', (p_event->>'entry_id')::uuid, p_event->>'note');
  end if;
end $$;

-- 從 JSON 備份還原：刪除自己的全部資料後寫入備份內容。
-- p_data 的格式與 App 匯出的 JSON 相同：{settings, categories, exercises, sessions, entries, sets,
--   progression_events, routines, routine_items, cycle_credits, cycles, body_metrics, food_logs, food_gaps}；各鍵為該表的列（欄位同名）。
create or replace function public.restore_backup(p_data jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  result jsonb := '{}'::jsonb;
  n int;
  t text;
begin
  if uid is null then raise exception '尚未登入'; end if;
  if jsonb_typeof(p_data->'settings') is distinct from 'object' then
    raise exception '備份缺少有效設定';
  end if;
  foreach t in array array['categories','exercises','routines','routine_items','cycle_credits','sessions','entries',
                           'sets','progression_events','cycles','body_metrics','food_logs','food_gaps'] loop
    if jsonb_typeof(p_data->t) is distinct from 'array' then raise exception '備份缺少有效資料表 %', t; end if;
  end loop;

  delete from progression_events where user_id = uid;
  delete from sessions where user_id = uid;      -- 連帶刪除 entries、sets
  delete from routines where user_id = uid;      -- 連帶刪除 routine_items、cycle_credits
  delete from exercises where user_id = uid;
  delete from categories where user_id = uid;
  delete from cycles where user_id = uid;
  delete from body_metrics where user_id = uid;
  if p_data ? 'food_logs' then delete from food_logs where user_id = uid; end if;
  if p_data ? 'food_gaps' then delete from food_gaps where user_id = uid; end if;

  if p_data ? 'settings' and jsonb_typeof(p_data->'settings') = 'object' then
    insert into settings (user_id, height_cm, birth_date, nutrition_targets, failure_blocks_increase, bridge_set, routines_from)
    select uid, r.height_cm, r.birth_date, coalesce(r.nutrition_targets, '{}'::jsonb),
           coalesce(r.failure_blocks_increase, true), coalesce(r.bridge_set, true), r.routines_from
    from jsonb_populate_record(null::settings, p_data->'settings') r
    on conflict (user_id) do update set
      height_cm = excluded.height_cm, birth_date = excluded.birth_date, nutrition_targets = excluded.nutrition_targets,
      failure_blocks_increase = excluded.failure_blocks_increase, bridge_set = excluded.bridge_set,
      routines_from = excluded.routines_from;
  end if;

  insert into categories (id, user_id, name, sort)
  select r.id, uid, r.name, coalesce(r.sort, 0)
  from jsonb_populate_recordset(null::categories, coalesce(p_data->'categories', '[]')) r;
  get diagnostics n = row_count; result := result || jsonb_build_object('categories', n);

  insert into exercises (id, user_id, category_id, name, measure, unilateral, bw_factor,
                         weight, next_weight, sets, rep_lo, rep_hi,
                         active, sort, note, created_at)
  select r.id, uid, r.category_id, r.name, coalesce(r.measure, 'reps'), coalesce(r.unilateral, false),
         coalesce(r.bw_factor, 0), r.weight, r.next_weight, coalesce(r.sets, 3),
         r.rep_lo, r.rep_hi, coalesce(r.active, true), coalesce(r.sort, 0), r.note,
         coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::exercises, p_data->'exercises') r;
  get diagnostics n = row_count; result := result || jsonb_build_object('exercises', n);

  insert into routines (id, user_id, name, sort, cycle_target, active, note, created_at)
  select r.id, uid, r.name, coalesce(r.sort, 0), coalesce(r.cycle_target, 0), coalesce(r.active, true), r.note,
         coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::routines, coalesce(p_data->'routines', '[]')) r;
  get diagnostics n = row_count; result := result || jsonb_build_object('routines', n);

  insert into routine_items (id, user_id, routine_id, exercise_id, position, required, created_at)
  select r.id, uid, r.routine_id, r.exercise_id, coalesce(r.position, 0), coalesce(r.required, true),
         coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::routine_items, coalesce(p_data->'routine_items', '[]')) r;
  get diagnostics n = row_count; result := result || jsonb_build_object('routine_items', n);

  insert into cycle_credits (id, user_id, date, routine_id, source, note, created_at)
  select r.id, uid, r.date, r.routine_id, coalesce(r.source, 'manual'), r.note, coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::cycle_credits, coalesce(p_data->'cycle_credits', '[]')) r;
  get diagnostics n = row_count; result := result || jsonb_build_object('cycle_credits', n);

  insert into sessions (id, user_id, date, started_at, ended_at, body_weight, note, created_at)
  select r.id, uid, r.date, r.started_at, r.ended_at, r.body_weight, r.note, coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::sessions, p_data->'sessions') r;
  get diagnostics n = row_count; result := result || jsonb_build_object('sessions', n);

  insert into entries (id, user_id, session_id, exercise_id, position, plan, note, created_at)
  select r.id, uid, r.session_id, r.exercise_id, coalesce(r.position, 0), r.plan, r.note, coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::entries, coalesce(p_data->'entries', '[]')) r;
  get diagnostics n = row_count; result := result || jsonb_build_object('entries', n);

  insert into sets (id, user_id, entry_id, idx, side, kind, kg, reps, seconds, avg_hr, max_hr, failure, done_at, created_at)
  select r.id, uid, r.entry_id, r.idx, coalesce(r.side, 'both'), coalesce(r.kind, 'working'), r.kg, r.reps,
         r.seconds, r.avg_hr, r.max_hr, r.failure, r.done_at, coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::sets, coalesce(p_data->'sets', '[]')) r;
  get diagnostics n = row_count; result := result || jsonb_build_object('sets', n);

  if exists (select from jsonb_populate_recordset(null::progression_events, p_data->'progression_events') r
             where r.entry_id is not null and not exists
               (select from entries e where e.user_id = uid and e.id = r.entry_id and e.exercise_id = r.exercise_id))
    then raise exception '備份中的調整事件找不到對應動作紀錄'; end if;
  insert into progression_events (id, user_id, exercise_id, date, kind, before, after, entry_id, note, created_at)
  select r.id, uid, r.exercise_id, r.date, r.kind, r.before, r.after, r.entry_id, r.note, coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::progression_events, coalesce(p_data->'progression_events', '[]')) r;
  get diagnostics n = row_count; result := result || jsonb_build_object('progression_events', n);

  insert into cycles (id, user_id, start_date, targets, created_at)
  select r.id, uid, r.start_date, coalesce(r.targets, '{}'::jsonb), coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::cycles, coalesce(p_data->'cycles', '[]')) r;
  get diagnostics n = row_count; result := result || jsonb_build_object('cycles', n);

  insert into body_metrics (id, user_id, date, weight, body_fat_pct, smm, created_at)
  select coalesce(r.id, gen_random_uuid()), uid, r.date, r.weight, r.body_fat_pct, r.smm, coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::body_metrics, coalesce(p_data->'body_metrics', '[]')) r;
  get diagnostics n = row_count; result := result || jsonb_build_object('body_metrics', n);

  -- 飲食的 id 由資料庫重新編號
  insert into food_logs (user_id, date, time, meal, item, amount, kcal, protein_g, fat_g, sat_fat_g, carbs_g,
                         sugar_g, fiber_g, sodium_mg, extra, source, note, client_id, created_at)
  select uid, r.date, r.time, r.meal, r.item, r.amount, r.kcal, r.protein_g, r.fat_g, r.sat_fat_g, r.carbs_g,
         r.sugar_g, r.fiber_g, r.sodium_mg, coalesce(r.extra, '{}'::jsonb), r.source, r.note, r.client_id,
         coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::food_logs, coalesce(p_data->'food_logs', '[]')) r;
  get diagnostics n = row_count; result := result || jsonb_build_object('food_logs', n);

  insert into food_gaps (user_id, date, meal, note, created_at)
  select uid, r.date, r.meal, r.note, coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::food_gaps, coalesce(p_data->'food_gaps', '[]')) r;
  get diagnostics n = row_count; result := result || jsonb_build_object('food_gaps', n);

  return result;
end $$;

revoke execute on function public.apply_plan(uuid, jsonb, jsonb) from public, anon;
revoke execute on function public.restore_backup(jsonb) from public, anon;
grant execute on function public.apply_plan(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.restore_backup(jsonb) to authenticated;

-- 一次操作中的相關寫入共用交易。僅接受訓練頁產生的固定欄位，不執行客戶端傳入的 SQL。
create or replace function public.commit_workout_ops(p_ops jsonb)
returns void language plpgsql security invoker set search_path = public as $$
declare
  uid uuid := auth.uid();
  o jsonb;
  k text;
  rid uuid;
begin
  if uid is null then raise exception '尚未登入'; end if;
  if jsonb_typeof(p_ops) is distinct from 'array' then raise exception '無效的操作'; end if;
  for o in select value from jsonb_array_elements(p_ops) loop
    k := (o->>'kind') || ':' || coalesce(o->>'table', '');
    rid := (o->>'id')::uuid;
    case k
      when 'upsert:sessions' then
        insert into sessions(id,user_id,date,started_at,ended_at,body_weight,note)
        select id,uid,date,started_at,ended_at,body_weight,note
          from jsonb_populate_recordset(null::sessions,o->'rows') on conflict(id) do nothing;
      when 'upsert:entries' then
        insert into entries(id,user_id,session_id,exercise_id,position,plan,note)
        select id,uid,session_id,exercise_id,position,plan,note
          from jsonb_populate_recordset(null::entries,o->'rows') on conflict(id) do nothing;
      when 'upsert:sets' then
        insert into sets(id,user_id,entry_id,idx,side,kind,kg,reps,seconds,avg_hr,max_hr,failure,done_at)
        select id,uid,entry_id,idx,side,kind,kg,reps,seconds,avg_hr,max_hr,failure,done_at
          from jsonb_populate_recordset(null::sets,o->'rows') on conflict(id) do nothing;
      when 'apply_plan:' then
        if exists (select from progression_events where user_id=uid and id=(o#>>'{event,id}')::uuid) then
          continue;
        end if;
        perform public.apply_plan((o->>'exercise_id')::uuid, o->'plan', o->'event');
      when 'update:sessions' then
        update sessions set ended_at=(o#>>'{patch,ended_at}')::timestamptz where user_id=uid and id=rid;
        if not found then raise exception '訓練已不存在'; end if;
      when 'update:entries' then
        if (o->'patch') ? 'position' then
          update entries set position=(o#>>'{patch,position}')::int where user_id=uid and id=rid;
        elsif (o->'patch') ? 'plan' then
          update entries e set plan=o#>'{patch,plan}' where e.user_id=uid and e.id=rid
            and not exists (select from sets where user_id=uid and entry_id=rid)
            and exists (select from exercises x where x.id=e.exercise_id and x.user_id=uid
               and to_jsonb(x) @> jsonb_build_object('weight',o#>'{patch,plan,weight}','next_weight',o#>'{patch,plan,next_weight}',
                 'sets',o#>'{patch,plan,sets}','rep_lo',o#>'{patch,plan,rep_lo}','rep_hi',o#>'{patch,plan,rep_hi}'));
        else raise exception '未知的動作修改';
        end if;
      when 'delete:entries' then
        delete from entries e where e.user_id=uid and e.id in (select value::uuid from jsonb_array_elements_text(o->'ids'))
          and not exists (select from sets where user_id=uid and entry_id=e.id);
      when 'update:routine_items' then update routine_items set position=(o#>>'{patch,position}')::int where user_id=uid and id=rid;
      when 'update:routines' then update routines set sort=(o#>>'{patch,sort}')::int where user_id=uid and id=rid;
      when 'update:exercises' then update exercises set sort=(o#>>'{patch,sort}')::int where user_id=uid and id=rid;
      when 'update:categories' then update categories set sort=(o#>>'{patch,sort}')::int where user_id=uid and id=rid;
      else raise exception '未知的操作 %', k;
    end case;
  end loop;
end $$;
revoke execute on function public.commit_workout_ops(jsonb) from public, anon;
grant execute on function public.commit_workout_ops(jsonb) to authenticated;
