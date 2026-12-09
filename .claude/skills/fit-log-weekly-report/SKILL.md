---
name: fit-log-weekly-report
description: 使用者要 Fit Log 的週報、本週或某段期間的訓練／身體組成／飲食摘要時使用：查詢 Supabase 後整理訓練量、達標與加重進度、Cycle、體重與體組成趨勢、飲食平均。
---

# Fit Log 週報

Fit Log（https://jeff082chen.github.io/fit-log/ ，程式碼 jeff082chen/fit-log）是個人的重訓、身體組成與飲食紀錄。這個 skill 只讀資料、不寫入。欄位定義見儲存庫 `docs/DATA_GUIDE.md`，計算規則見 `docs/SPEC.md`；本檔與它們不一致時，以 `supabase/schema.sql` 與規格書為準。

## 連線

- Supabase 專案 id：`pagfhiqhoxschnzwnbak`，用 Supabase 連接器的 `execute_sql` 查詢（工具未載入時先用 ToolSearch 載入；沒有連接器時，請使用者連接 Supabase，或改用 App 匯出的 JSON 檔）。
- 只執行 `select`。管理連線不經過 RLS，每個查詢都要限制 `user_id`：`select id from auth.users;`（目前只有一個帳號；有多個時問使用者是哪一個 Email）。
- 不要索取或使用 service_role／secret key。

## 期間

預設是「上週一到上週日」（台灣時間）；使用者在週間要「這週」時用本週一到今天。另外取前一個同長度期間做比較。用取得目前時間的工具確認今天日期，不要猜。

## 查詢

訓練以 `set_log` view 為主（一列一組，已含類別、動作、計畫、有效負重與判斷欄位）。以下 `:uid`、`:from`、`:to` 代入實際值。

```sql
-- 1. 各類別正式組數與訓練天數（單邊左右算一組）
select category, count(distinct (entry_id, idx)) as sets, count(distinct date) as days
from set_log where user_id = :uid and date between :from and :to and kind = 'working' and measure <> 'cardio'
group by category order by sets desc;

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

-- 7. 設定與目前的 Cycle
select height_cm, nutrition_targets, failure_blocks_increase, bridge_set, routines_from from settings where user_id = :uid;
select c.start_date, r.name, (c.targets->>r.id::text)::int as target
from cycles c join routines r on c.targets ? r.id::text
where c.user_id = :uid and c.start_date = (select max(start_date) from cycles where user_id = :uid);
```

Cycle 的完成次數依 `docs/SPEC.md` 第 5 節計算：`routines_from` 以後的日子，課表每個必做動作（`routine_items.required`）當天都有正式組才算完成；之前的日子只看 `cycle_credits`。同一天同一課表只算一次。

## 判讀規則

- **已達標**：累積期（`plan_next_weight` 為 null）計畫重量下至少 S 組（`n_at_plan` ≥ `plan_sets`，單邊為兩倍）、前 S 組都達上限，且最後一組沒有力竭（`failure_blocks_increase` 開啟時）。動作目前計畫仍等於那次的計畫，代表使用者還沒調整。
- **適應中**：`plan_next_weight` 不為 null；第 1 組為銜接組（`is_bridge`）。
- `failure = true` 是使用者主觀判斷的力竭，不是失敗。熱身組（`kind = 'warmup'`）不計入任何統計。
- 有效負重只用於比較訓練量；進步看同一動作的 kg 與次數，不要算 e1RM。
- 飲食平均只算完整的日子（有紀錄且沒有 `food_gaps`）；`source = '估算'` 的誤差可能達 ±20–30%。蛋白質 g/kg 用當天或之前最近一次的體重。
- 體重每天會因水分與飲食波動 1–2 kg；只有兩三筆量測時不要下趨勢結論，說明資料不足。

## 回覆格式

用繁體中文，先給三到五句總結（這週練了什麼、有什麼進步、需要注意什麼），再依序：

1. **訓練**：訓練天數、各部位正式組數（和前一期比）、本期已達標而還沒調整的動作、加重與適應完成、建議退回或停滯（同計畫三次以上沒有進展）的動作。
2. **Cycle**：本輪各課表進度、各部位距上次訓練天數。
3. **身體組成**：最近一次數值與期間變化。
4. **飲食**：完整天數、平均熱量與三大營養素、蛋白質 g/kg、和目標的差距。
5. **建議**：最多三點，必須有資料支持；資料不足時直說。

結論的確定程度要和資料量相稱，不要把一週的波動說成趨勢。使用者要求時才把週報寫成文件或檔案。
