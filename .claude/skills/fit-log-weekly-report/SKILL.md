---
name: fit-log-weekly-report
description: 使用者要 Fit Log 的週報、本週或某段期間的訓練／身體組成／飲食摘要時使用：查詢 Supabase 後整理訓練量、達標與加重進度、Cycle、體重與體組成趨勢、飲食平均。
---

# Fit Log 週報

Fit Log（https://jeff082chen.github.io/fit-log/ ，程式碼 jeff082chen/fit-log）是個人的重訓、身體組成與飲食紀錄。這個 skill 只讀資料、不寫入。欄位定義見儲存庫 `docs/DATA_GUIDE.md`，計算規則見 `docs/SPEC.md`；本檔與它們不一致時，以 `supabase/schema.sql` 與規格書為準。

## 連線

- Supabase 專案 id：`pagfhiqhoxschnzwnbak`，用 Supabase 連接器的 `execute_sql` 查詢（工具未載入時先用 ToolSearch 載入；沒有連接器時，請使用者連接 Supabase，或改用 App 匯出的 JSON 檔）。
- 只執行 `select`。管理連線不經過 RLS，每個查詢都要限制 `user_id`：先查 `select id, email from auth.users;`，只有一個帳號時用它的 id，有多個時問使用者是哪一個 Email。
- 不要索取或使用 service_role／secret key。

## 期間

預設是「上週一到上週日」（台灣時間）；使用者在週間要「這週」時用本週一到今天。另外取前一個同長度期間做比較。用取得目前時間的工具確認今天日期，不要猜。

## 查詢

訓練以 `set_log` view 為主（一列一組，已含類別、動作、計畫、有效負重與判斷欄位）。以下 `:uid`、`:from`、`:to` 代入實際值。

```sql
-- 1. 每週重訓組數與訓練日，單側有訓練但沒有完整組時保留日期
with slots as (
  select category, date, entry_id, idx, bool_or(side='both') or (bool_or(side='left') and bool_or(side='right')) as complete
  from set_log where user_id = :uid and date between :from and :to and kind='working' and measure<>'cardio'
  group by category,date,entry_id,idx
)
select category, count(*) filter(where complete) as sets, count(distinct date) as days
from slots group by category order by sets desc;

-- 2. 各動作本期表現：計畫、在計畫重量下的組、是否每組達上限
select date, exercise, plan_weight, plan_next_weight, plan_sets, plan_lo, plan_hi,
       string_agg(coalesce(kg::text, '') || '×' || coalesce(reps, seconds)::text
                  || case when failure then '!' else '' end || case when side <> 'both' then side else '' end, ' ' order by idx, side) as sets,
       count(*) filter (where at_plan_weight) as n_at_plan, -- 計畫重量下的正式組列數（單邊為兩倍）
       bool_and(hit_top) filter (where at_plan_weight) as all_top
from set_log where user_id = :uid and date between :from and :to and kind = 'working' and measure <> 'cardio'
group by date, entry_id, exercise, plan_weight, plan_next_weight, plan_sets, plan_lo, plan_hi order by exercise, date;

-- 3. 計畫變更（加重、調整、適應完成、退回）
select e.date, x.name, e.kind, e.before, e.after
from progression_events e join exercises x on x.id = e.exercise_id
where e.user_id = :uid and e.date between :from and :to order by e.date;

-- 4. 有氧
select date, exercise, round(seconds / 60.0) as minutes, avg_hr, max_hr
from set_log where user_id = :uid and date between :from and :to and measure = 'cardio' order by date;

-- 5. 身體組成（期間內與前一筆）
select date, weight, body_fat_pct, smm from body_metrics
where user_id = :uid and date <= :to order by date desc limit 12;

-- 6. 飲食：每日合計與是否完整
select f.date, round(sum(kcal)) as kcal, round(sum(protein_g), 1) as protein_g, round(sum(fat_g), 1) as fat_g,
       round(sum(carbs_g), 1) as carbs_g, count(*) filter (where protein_g is null) as protein_unknown,
       exists (select 1 from food_gaps g where g.user_id = f.user_id and g.date = f.date) as incomplete
from food_logs f where f.user_id = :uid and f.date between :from and :to group by f.user_id, f.date order by f.date;

-- 7. 設定
select height_cm, nutrition_targets, failure_blocks_increase, bridge_set, routines_from from settings where user_id = :uid;

-- 8. 本輪 Cycle 各課表的完成次數／目標
with cur as (
  select start_date, targets from cycles where user_id = :uid order by start_date desc limit 1
), st as (select routines_from as since from settings where user_id = :uid),
complete as (
  select sl.date, sl.entry_id, sl.idx
  from set_log sl where sl.user_id=:uid and sl.kind='working'
    and sl.date>=coalesce((select since from st),'-infinity'::date)
  group by sl.date,sl.entry_id,sl.idx
  having bool_or(sl.side='both') or (bool_or(sl.side='left') and bool_or(sl.side='right'))
), done as (
  select distinct on (c.date,e.exercise_id) c.date, e.exercise_id, e.plan->'routines' as rules
  from complete c join entries e on e.id=c.entry_id join sessions s on s.id=e.session_id
  where e.user_id=:uid and s.user_id=:uid
  order by c.date,e.exercise_id,(e.plan->'routines' is null),s.started_at nulls first
), active_items as (
  select i.* from routine_items i join exercises x on x.id=i.exercise_id
  where i.user_id=:uid and x.user_id=:uid and x.active
), days as (
  select d.date, (r->>'id')::uuid as routine_id
  from done d cross join lateral jsonb_array_elements(d.rules) r
  where not exists(select from jsonb_array_elements_text(r->'required') q
    where not exists(select from done x where x.date=d.date and x.exercise_id=q.value::uuid))
  union
  select d.date, i.routine_id from done d join active_items i on i.exercise_id=d.exercise_id
  where d.rules is null and not exists(select from active_items j
    where j.routine_id=i.routine_id and j.required
    and not exists(select from done x where x.date=d.date and x.exercise_id=j.exercise_id))
  union
  select date, routine_id from cycle_credits where user_id=:uid
)
select r.name, (cur.targets->>r.id::text)::int as target,
       (select count(*) from days where days.routine_id = r.id and days.date >= cur.start_date) as done
from cur join routines r on cur.targets ? r.id::text where r.user_id=:uid order by r.sort;

-- 9. 各部位距上次訓練的天數（任何正式組都算）
select category, max(date) as last_date, current_date - max(date) as days_ago
from set_log where user_id = :uid and kind = 'working' and measure <> 'cardio'
group by category order by last_date;
```

第 9 個查詢的 `current_date` 是資料庫的 UTC 日期，台灣凌晨時要自己換算成台灣的今天。

第 8 個查詢依 `docs/SPEC.md` 第 5 節計算：`routines_from` 以後的日子，依當次 `entries.plan.routines` 判定，缺快照時才回查啟用動作。每個必做動作當天都有完整正式組才算完成，單邊要同組左右配對；之前的日子只看 `cycle_credits`。同一天同一課表只算一次。下一輪由 App 在完成後的下一個有紀錄日子自動建立，所以本輪可能已經全部完成、只是還沒開新的一輪。

## 判讀規則

- **已達標**：累積期（`plan_next_weight` 為 null）計畫重量下至少 S 組（`n_at_plan` ≥ `plan_sets`，單邊為兩倍且左右組序相符）、前 S 組都達上限，且最後一組沒有力竭（`failure_blocks_increase` 開啟時）。動作目前計畫仍等於那次的計畫，代表使用者還沒調整。額外組不得影響這個判斷，核對逐組值和末組力竭，不能只看 all_top。
- **適應中**：`plan_next_weight` 不為 null。用原重量 W 做的正式組標為 `is_bridge`（計畫上只有第 1 組；`bridge_set` 關閉時沒有銜接組）。
- `failure = true` 是使用者主觀判斷的力竭，不是失敗。熱身組（`kind = 'warmup'`）不計入任何統計。
- 改版前的資料裡，有些日子只記了「做了哪個類別」或有氧而沒有細節，遷移後是一筆 `plan` 為 null、各值為 null 的正式組；它們計入組數與 Cycle，但沒有重量與次數可分析。
- 有效負重只用於比較訓練量；進步看同一動作的 kg 與次數，不要算 e1RM。
- 飲食平均只算完整的日子（有紀錄且沒有 `food_gaps`；第 6 個查詢不會列出只有未紀錄標記、沒有任何品項的日子）；`source = '估算'` 的誤差可能達 ±20–30%。蛋白質 g/kg 用當天或之前最近一次的體重。
- 體重每天會因水分與飲食波動 1–2 kg；只有兩三筆量測時不要下趨勢結論，說明資料不足。

## 回覆格式

用繁體中文，先給三到五句總結（這週練了什麼、有什麼進步、需要注意什麼），再依序：

1. **訓練**：訓練天數、各部位正式組數（和前一期比）、本期已達標而還沒調整的動作、加重與適應完成、建議退回或停滯（同計畫三次以上沒有進展）的動作。
2. **Cycle**：本輪各課表進度、各部位距上次訓練天數。
3. **身體組成**：最近一次數值與期間變化。
4. **飲食**：完整天數、平均熱量與三大營養素、蛋白質 g/kg、和目標的差距。
5. **建議**：最多三點，必須有資料支持；資料不足時直說。

結論的確定程度要和資料量相稱，不要把一週的波動說成趨勢。使用者要求時才把週報寫成文件或檔案。
