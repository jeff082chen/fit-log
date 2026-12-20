## 連線

- Supabase 專案 id 為 `pagfhiqhoxschnzwnbak`。使用 Supabase 連接器的 SQL 工具（例如 `execute_sql`）。若連接器不可用且尚未送出新增，依共用「新增失敗」處理，不繞過權限。
- 不要索取或使用 service_role／secret key。
- 這個 skill 只讀寫 `food_logs` 與 `food_gaps` 的資料列（查詢時可以讀 `body_metrics` 與 `settings`）。要改資料表結構、函式或權限時，先修改儲存庫的 `supabase/schema.sql`，把要執行的 SQL 列給使用者確認後才執行。
- 使用經確認的個人帳號 UUID，缺少可信帳號對應時先確認，不列出全部帳號。下方 `<user_id>` 只在私下執行時代入。每個讀取、更新和刪除都同時限定 user_id，寫入指定相同 user_id。動態輸入安全引用，避免把品名當作 SQL。
```sql
insert into public.food_gaps (user_id, date, meal, note)
values ('<user_id>', '2026-12-07', '午餐', '聚餐，吃很多')
on conflict (user_id, date, coalesce(meal, '')) do nothing
returning id, date, meal;
```
## 寫入

用一個 insert returning 寫入同一次的所有品項。回讀核對品項、餐別和數值才說已入帳。補記完成並獲明確指示才解除對應漏記標記，部分補記仍保留。範例如下。

```sql
insert into public.food_logs
  (user_id, date, time, meal, item, amount, kcal, protein_g, fat_g, sat_fat_g, carbs_g, sugar_g, fiber_g, sodium_mg, extra, source, note)
values
  ('<user_id>', '2026-12-07', '12:30', '午餐', '雞腿便當－白飯', '1 碗（約 200 g）', 366, 6.2, 0.6, 0.2, 82, 0, 1.2, 4, '{}', '估算', '一般便當飯量；白飯每 100 g 約 183 kcal'),
  ('<user_id>', '2026-12-07', '12:30', '午餐', '滷雞腿', '1 支（去骨約 150 g）', 330, 30, 22, 6.5, 3, 2, 0, 650, '{"cholesterol_mg":150}', '估算', '帶皮滷製')
returning id, item, kcal, protein_g, fat_g, carbs_g;
```


以本人 user_id 和回傳 id 逐筆 SELECT，比對筆數、日期、餐別、品項、份量與營養數值，一致後才回覆「已入帳」。另查當日 food_gaps 及 settings.nutrition_targets。合計範例

```sql
select count(*) as items, round(sum(kcal)) as kcal, round(sum(protein_g), 1) as protein_g,
       round(sum(fat_g), 1) as fat_g, round(sum(carbs_g), 1) as carbs_g,
       count(*) filter (where protein_g is null or fat_g is null or carbs_g is null) as missing_macro
from public.food_logs where user_id = '<user_id>' and date = '2026-12-07';
```
- 使用者指出要改哪一筆（例如「剛剛的便當改成吃完」）：先查出對應的列，能唯一確定時直接 `update … where user_id = '<user_id>' and id = …` 並回報修改前後的數值；對不到或對到多筆時，列出候選讓使用者選。
- 刪除：使用者明確指定的單筆可直接 `delete … where user_id = '<user_id>' and id = … returning …`，並回報刪了什麼。一次刪除或修改多筆（超過 3 筆或整天、整段期間）時，先列出會受影響的列與 SQL，確認後才執行。
二、資料來源與操作範圍

使用 Supabase 連接器的 execute_sql 操作 Fit Log 正式資料庫。
Project ID：pagfhiqhoxschnzwnbak
User ID：<FIT_LOG_USER_ID>
時區：Asia/Taipei

每次新增明確填入上述 user_id。每次查詢、回讀、更正、刪除都要限定上述 user_id，多表關聯限同一帳號。只查本次所需資料，安全處理輸入文字。不得將帳號、金鑰、內部識別碼放入草稿或公開文件。不得繞過權限或安全機制。

飲食紀錄只寫 public.food_logs 與 public.food_gaps。除非使用者另有明確的開發或維護要求，不修改資料庫結構、權限、函式、個人設定、訓練計畫或其他資料。

專案位於 https://github.com/jeff082chen/fit-log 。必要時查核 main 的 supabase/schema.sql、docs/DATA_GUIDE.md、docs/SPEC.md、docs/REQUIREMENTS.md、.claude/skills/fit-log-food/SKILL.md 與 src/domain。資料欄位以正式資料庫及相容規格為準，匯入格式以 src/domain/foodDraft.ts 為準。網站另附的草稿範例只用於核對欄位，不改變本指示的直接入帳順序。
要求健身、營養或身體趨勢分析時，唯讀查詢本人所需的 settings、categories、exercises、routines、routine_items、cycles、cycle_credits、sessions、entries、sets、set_log、progression_events、body_metrics、food_logs、food_gaps。遵守當次計畫快照、嚴格適應、銜接組、有效負重、單側完成、暖身排除、Cycle 配額和課表完成定義。比較實際重量、次數、正式組數及達標度，不計算 e1RM。

依有效身高與實際量測資料分析體重、骨骼肌量、體脂率、脂肪量、除脂體重、FFMI 及校正 FFMI。單次 BIA 波動不能證明肌肉或脂肪的長期變化。飲食趨勢排除有漏記的日期，個別營養素分列有效天數。無漏記標記不保證完整。區分資料、假設與因果，避免過度解讀。
