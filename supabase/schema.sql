-- fit-log 資料庫結構
-- 在 Supabase 的 SQL Editor 貼上整份並執行一次即可（重複執行也安全）。

-- 個人設定：身高、出生日期、Cycle 目標、各類別動作清單
create table if not exists public.settings (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  height_cm numeric not null default 172,
  birth_date date not null default '2002-08-02',
  cycle_targets jsonb not null default '[
    {"item":"腿","target":2},{"item":"推","target":1},{"item":"拉","target":1},
    {"item":"背","target":2},{"item":"核心","target":2},{"item":"HIIT","target":1},
    {"item":"輔助引體","target":3},{"item":"爬山","target":1}]'::jsonb,
  exercises jsonb not null default '{
    "腿":["高腳杯深蹲","保加利亞分腿蹲","槓鈴硬舉","槓鈴臀橋","小腿提踵"],
    "推":["臥推","上斜臥推","仰臥臂屈伸","肩推","側平舉","啞鈴夾胸","伏地挺身"],
    "拉":["槓鈴划船","仰臥拉舉","俯身飛鳥","二頭彎舉","反握彎舉","腕彎舉","反握腕彎舉"],
    "引體":["輔助反握引體","輔助肩胛骨引體"],
    "核心":["捲腹","抬腿","俄羅斯轉體"]}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 訓練紀錄：一列 = 某天一個動作（單邊動作則是一側）
-- sets: [{"kg": 數字或 null, "reps": 數字}]，kg 為 null 代表沿用前一組
create table if not exists public.workouts (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  category text not null check (category in ('腿','推','拉','引體','核心')),
  exercise text not null,
  side text not null default '雙' check (side in ('雙','左','右')),
  body_weight numeric,
  sets jsonb not null default '[]'::jsonb,
  note text,
  created_at timestamptz not null default now()
);

-- 每日紀錄：一列 = 某天完成的一個項目；「開始新 Cycle」為換輪標記
create table if not exists public.daily_logs (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  item text not null,
  note text,
  created_at timestamptz not null default now()
);

-- 身體組成
create table if not exists public.body_metrics (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  weight numeric,
  body_fat_pct numeric,
  smm numeric,
  created_at timestamptz not null default now()
);

-- 飲食紀錄：一列 = 一餐中的一項食物。由 AI 依照片與描述判斷後直接寫入（app 只讀取）。
-- 營養素單位：克（sodium_mg 為毫克）；null = 不知道（不是 0）。
-- source：標示 = 包裝營養標示；官方 = 店家公布的營養資料；估算 = 依照片與描述估計
create table if not exists public.food_logs (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  time time,
  meal text check (meal in ('早餐','午餐','晚餐','點心','宵夜')),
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
  created_at timestamptz not null default now()
);
create index if not exists food_logs_user_date on public.food_logs (user_id, date);

-- 未紀錄餐次：某天某餐有吃但沒有記錄。該日的飲食合計不完整，分析時不可當成攝取很少。
-- meal 為 null＝不確定是哪一餐。同一天同一餐只有一筆。
create table if not exists public.food_gaps (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  meal text check (meal in ('早餐','午餐','晚餐','點心','宵夜')),
  note text,
  import_batch uuid,
  created_at timestamptz not null default now()
);
create unique index if not exists food_gaps_user_date_meal on public.food_gaps (user_id, date, coalesce(meal, ''));

-- 匯入批次：每次匯入一個批次，紀錄帶上批次 id，可用來復原某次匯入
alter table public.workouts add column if not exists import_batch uuid;
alter table public.daily_logs add column if not exists import_batch uuid;
alter table public.body_metrics add column if not exists import_batch uuid;
alter table public.food_logs add column if not exists import_batch uuid;

create table if not exists public.import_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  mode text not null check (mode in ('append', 'replace')),
  file_name text,
  counts jsonb not null default '{}'::jsonb,
  undone_at timestamptz
);

create index if not exists workouts_user_date on public.workouts (user_id, date);
create index if not exists import_batches_user on public.import_batches (user_id, created_at desc);
create index if not exists daily_logs_user_date on public.daily_logs (user_id, date);
create index if not exists body_metrics_user_date on public.body_metrics (user_id, date);

-- 權限：每個人只能讀寫自己的資料
alter table public.settings enable row level security;
alter table public.workouts enable row level security;
alter table public.daily_logs enable row level security;
alter table public.body_metrics enable row level security;
alter table public.import_batches enable row level security;
alter table public.food_logs enable row level security;
alter table public.food_gaps enable row level security;

do $$
declare t text;
begin
  foreach t in array array['settings','workouts','daily_logs','body_metrics','import_batches','food_logs','food_gaps'] loop
    execute format('drop policy if exists "own rows" on public.%I', t);
    -- (select auth.uid()) 讓每次查詢只計算一次（Supabase 效能建議）
    execute format('create policy "own rows" on public.%I for all to authenticated
                    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- ============================================================
-- 交易式操作：每個函式在單一交易內完成，任何一步失敗就整個復原。
-- 以呼叫者身分執行（security invoker），資料列權限照常生效。
-- ============================================================

-- 匯入（追加或取代）。p_data: { workouts: [...], daily_logs: [...], body_metrics: [...], food_logs?: [...] }
-- p_data 也可含 food_gaps: [...]（未紀錄餐次）。
-- 取代模式：workouts／daily_logs／body_metrics 一律先清空；food_logs、food_gaps 只在 p_data 含有該鍵時才清空
-- （檔案沒有飲食資料時保留現有飲食紀錄，避免用舊備份還原時誤刪）。
-- 追加模式且 p_skip_duplicates 時，略過與現有資料完全相同的紀錄（以「多重集合」比對：
-- 現有 N 筆相同內容時，檔案中的前 N 筆相同內容會被略過，其餘照常匯入）。
create or replace function public.import_dataset(
  p_data jsonb,
  p_mode text default 'append',
  p_skip_duplicates boolean default true,
  p_settings jsonb default null,
  p_file_name text default null
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  batch uuid := gen_random_uuid();
  dedupe boolean := coalesce(p_skip_duplicates, true) and p_mode = 'append';
  t_w int := coalesce(jsonb_array_length(p_data->'workouts'), 0);
  t_l int := coalesce(jsonb_array_length(p_data->'daily_logs'), 0);
  t_b int := coalesce(jsonb_array_length(p_data->'body_metrics'), 0);
  t_f int := coalesce(jsonb_array_length(p_data->'food_logs'), 0);
  t_g int := coalesce(jsonb_array_length(p_data->'food_gaps'), 0);
  n_g int := 0; d_g int := 0;
  n_w int := 0; n_l int := 0; n_b int := 0; n_f int := 0;
  d_w int := 0; d_l int := 0; d_b int := 0; d_f int := 0;
  result jsonb;
begin
  if uid is null then raise exception '尚未登入'; end if;
  if p_mode not in ('append', 'replace') then raise exception '匯入模式必須是 append 或 replace'; end if;

  insert into import_batches (id, user_id, mode, file_name) values (batch, uid, p_mode, p_file_name);

  if p_mode = 'replace' then
    delete from workouts where user_id = uid;     get diagnostics d_w = row_count;
    delete from daily_logs where user_id = uid;   get diagnostics d_l = row_count;
    delete from body_metrics where user_id = uid; get diagnostics d_b = row_count;
    if p_data ? 'food_logs' then
      delete from food_logs where user_id = uid; get diagnostics d_f = row_count;
    end if;
    if p_data ? 'food_gaps' then
      delete from food_gaps where user_id = uid; get diagnostics d_g = row_count;
    end if;
  end if;

  with src as (
    select ord, (e->>'date')::date as d, e->>'category' as category, e->>'exercise' as exercise,
           coalesce(nullif(e->>'side', ''), '雙') as side, (e->>'body_weight')::numeric as body_weight,
           coalesce(e->'sets', '[]'::jsonb) as sets, e->>'note' as note
    from jsonb_array_elements(coalesce(p_data->'workouts', '[]'::jsonb)) with ordinality as t(e, ord)
  ), numbered as (
    select s.*, row_number() over (partition by d, exercise, side, sets order by ord) as rn from src s
  ), existing as (
    select w.date as d, w.exercise, w.side, w.sets, count(*) as c
    from workouts w where dedupe and w.user_id = uid group by 1, 2, 3, 4
  )
  insert into workouts (user_id, date, category, exercise, side, body_weight, sets, note, import_batch)
  select uid, n.d, n.category, n.exercise, n.side, n.body_weight, n.sets, n.note, batch
  from numbered n
  left join existing x on x.d = n.d and x.exercise = n.exercise and x.side = n.side and x.sets = n.sets
  where n.rn > coalesce(x.c, 0)
  order by n.ord;
  get diagnostics n_w = row_count;

  with src as (
    select ord, (e->>'date')::date as d, e->>'item' as item, e->>'note' as note
    from jsonb_array_elements(coalesce(p_data->'daily_logs', '[]'::jsonb)) with ordinality as t(e, ord)
  ), numbered as (
    select s.*, row_number() over (partition by d, item order by ord) as rn from src s
  ), existing as (
    select l.date as d, l.item, count(*) as c from daily_logs l where dedupe and l.user_id = uid group by 1, 2
  )
  insert into daily_logs (user_id, date, item, note, import_batch)
  select uid, n.d, n.item, n.note, batch
  from numbered n left join existing x on x.d = n.d and x.item = n.item
  where n.rn > coalesce(x.c, 0)
  order by n.ord;
  get diagnostics n_l = row_count;

  with src as (
    select ord, (e->>'date')::date as d, (e->>'weight')::numeric as weight,
           (e->>'body_fat_pct')::numeric as body_fat_pct, (e->>'smm')::numeric as smm
    from jsonb_array_elements(coalesce(p_data->'body_metrics', '[]'::jsonb)) with ordinality as t(e, ord)
  ), numbered as (
    select s.*, row_number() over (partition by d, weight, body_fat_pct, smm order by ord) as rn from src s
  ), existing as (
    select b.date as d, b.weight, b.body_fat_pct, b.smm, count(*) as c
    from body_metrics b where dedupe and b.user_id = uid group by 1, 2, 3, 4
  )
  insert into body_metrics (user_id, date, weight, body_fat_pct, smm, import_batch)
  select uid, n.d, n.weight, n.body_fat_pct, n.smm, batch
  from numbered n
  left join existing x on x.d = n.d and x.weight is not distinct from n.weight
    and x.body_fat_pct is not distinct from n.body_fat_pct and x.smm is not distinct from n.smm
  where n.rn > coalesce(x.c, 0)
  order by n.ord;
  get diagnostics n_b = row_count;

  -- 飲食：以所有內容欄位比對重複（數值 20 與 20.0 視為相同）
  with src as (
    select ord, (e->>'date')::date as d, nullif(e->>'time', '')::time as tm, nullif(e->>'meal', '') as meal,
           e->>'item' as item, nullif(e->>'amount', '') as amount, (e->>'kcal')::numeric as kcal,
           (e->>'protein_g')::numeric as protein_g, (e->>'fat_g')::numeric as fat_g, (e->>'sat_fat_g')::numeric as sat_fat_g,
           (e->>'carbs_g')::numeric as carbs_g, (e->>'sugar_g')::numeric as sugar_g, (e->>'fiber_g')::numeric as fiber_g,
           (e->>'sodium_mg')::numeric as sodium_mg,
           case when jsonb_typeof(e->'extra') = 'object' then e->'extra' else '{}'::jsonb end as extra,
           nullif(e->>'source', '') as source, nullif(e->>'note', '') as note
    from jsonb_array_elements(coalesce(p_data->'food_logs', '[]'::jsonb)) with ordinality as t(e, ord)
  ), keyed as (
    select s.*, jsonb_build_array(d, tm, meal, item, amount, kcal, protein_g, fat_g, sat_fat_g, carbs_g,
                                  sugar_g, fiber_g, sodium_mg, extra, source, note) as k
    from src s
  ), numbered as (
    select k.*, row_number() over (partition by k order by ord) as rn from keyed k
  ), existing as (
    select jsonb_build_array(f.date, f.time, f.meal, f.item, f.amount, f.kcal, f.protein_g, f.fat_g, f.sat_fat_g, f.carbs_g,
                             f.sugar_g, f.fiber_g, f.sodium_mg, f.extra, f.source, f.note) as k, count(*) as c
    from food_logs f where dedupe and f.user_id = uid group by 1
  )
  insert into food_logs (user_id, date, time, meal, item, amount, kcal, protein_g, fat_g, sat_fat_g, carbs_g,
                         sugar_g, fiber_g, sodium_mg, extra, source, note, import_batch)
  select uid, n.d, n.tm, n.meal, n.item, n.amount, n.kcal, n.protein_g, n.fat_g, n.sat_fat_g, n.carbs_g,
         n.sugar_g, n.fiber_g, n.sodium_mg, n.extra, n.source, n.note, batch
  from numbered n left join existing x on x.k = n.k
  where n.rn > coalesce(x.c, 0)
  order by n.ord;
  get diagnostics n_f = row_count;

  -- 未紀錄餐次：同一天同一餐只有一筆，已存在（或檔案內重複）就略過
  insert into food_gaps (user_id, date, meal, note, import_batch)
  select uid, (e->>'date')::date, nullif(e->>'meal', ''), nullif(e->>'note', ''), batch
  from jsonb_array_elements(coalesce(p_data->'food_gaps', '[]'::jsonb)) with ordinality as t(e, ord)
  order by ord
  on conflict (user_id, date, coalesce(meal, '')) do nothing;
  get diagnostics n_g = row_count;

  if p_settings is not null then
    insert into settings (user_id, height_cm, birth_date, cycle_targets, exercises, updated_at)
    values (uid, (p_settings->>'height_cm')::numeric, (p_settings->>'birth_date')::date,
            p_settings->'cycle_targets', p_settings->'exercises', now())
    on conflict (user_id) do update set
      height_cm = excluded.height_cm, birth_date = excluded.birth_date,
      cycle_targets = excluded.cycle_targets, exercises = excluded.exercises, updated_at = now();
  end if;

  result := jsonb_build_object(
    'batch', batch,
    'inserted', jsonb_build_object('workouts', n_w, 'daily_logs', n_l, 'body_metrics', n_b, 'food_logs', n_f, 'food_gaps', n_g),
    'skipped', jsonb_build_object('workouts', t_w - n_w, 'daily_logs', t_l - n_l, 'body_metrics', t_b - n_b, 'food_logs', t_f - n_f, 'food_gaps', t_g - n_g),
    'deleted', jsonb_build_object('workouts', d_w, 'daily_logs', d_l, 'body_metrics', d_b, 'food_logs', d_f, 'food_gaps', d_g)
  );
  update import_batches set counts = result where id = batch;
  return result;
end;
$$;

-- 復原某次「追加」匯入：刪除該批次匯入的紀錄（取代匯入無法復原）
create or replace function public.undo_import(p_batch uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  b import_batches;
  n_w int; n_l int; n_b int; n_f int; n_g int;
begin
  if uid is null then raise exception '尚未登入'; end if;
  select * into b from import_batches where id = p_batch and user_id = uid;
  if not found then raise exception '找不到這次匯入'; end if;
  if b.undone_at is not null then raise exception '這次匯入已經復原過了'; end if;
  if b.mode = 'replace' then raise exception '取代匯入無法復原'; end if;
  delete from workouts where user_id = uid and import_batch = p_batch;     get diagnostics n_w = row_count;
  delete from daily_logs where user_id = uid and import_batch = p_batch;   get diagnostics n_l = row_count;
  delete from body_metrics where user_id = uid and import_batch = p_batch; get diagnostics n_b = row_count;
  delete from food_logs where user_id = uid and import_batch = p_batch;    get diagnostics n_f = row_count;
  delete from food_gaps where user_id = uid and import_batch = p_batch;    get diagnostics n_g = row_count;
  update import_batches set undone_at = now() where id = p_batch;
  return jsonb_build_object('workouts', n_w, 'daily_logs', n_l, 'body_metrics', n_b, 'food_logs', n_f, 'food_gaps', n_g);
end;
$$;

-- 改名（或合併）：更新所有紀錄中的名稱，並寫入新的設定。p_kind = 'exercise' 或 'item'
create or replace function public.rename_entity(p_kind text, p_from text, p_to text, p_settings jsonb)
returns int
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  n int;
begin
  if uid is null then raise exception '尚未登入'; end if;
  if coalesce(trim(p_to), '') = '' then raise exception '新名稱不能是空白'; end if;
  if p_kind = 'exercise' then
    update workouts set exercise = p_to where user_id = uid and exercise = p_from;
  elsif p_kind = 'item' then
    update daily_logs set item = p_to where user_id = uid and item = p_from;
  else
    raise exception 'p_kind 必須是 exercise 或 item';
  end if;
  get diagnostics n = row_count;
  insert into settings (user_id, height_cm, birth_date, cycle_targets, exercises, updated_at)
  values (uid, (p_settings->>'height_cm')::numeric, (p_settings->>'birth_date')::date,
          p_settings->'cycle_targets', p_settings->'exercises', now())
  on conflict (user_id) do update set
    height_cm = excluded.height_cm, birth_date = excluded.birth_date,
    cycle_targets = excluded.cycle_targets, exercises = excluded.exercises, updated_at = now();
  return n;
end;
$$;

revoke execute on function public.import_dataset(jsonb, text, boolean, jsonb, text) from public, anon;
revoke execute on function public.undo_import(uuid) from public, anon;
revoke execute on function public.rename_entity(text, text, text, jsonb) from public, anon;
grant execute on function public.import_dataset(jsonb, text, boolean, jsonb, text) to authenticated;
grant execute on function public.undo_import(uuid) to authenticated;
grant execute on function public.rename_entity(text, text, text, jsonb) to authenticated;
