---
name: fit-log-food
description: 使用者傳來餐點照片或文字（含營養標示、菜單）要記錄飲食，或要查詢、修正、刪除 Fit Log 的飲食紀錄時使用：估算熱量與營養素後寫入 Supabase 的 food_logs。
---

# Fit Log 飲食紀錄

Fit Log（https://jeff082chen.github.io/fit-log/ ，程式碼 jeff082chen/fit-log）的飲食資料主要由你判斷後直接寫入資料庫；使用者也可以在 App 的飲食頁修改、刪除或手動新增。App 回到前景時會重新讀取，你寫入的資料會自動出現。欄位定義見儲存庫 `docs/DATA_GUIDE.md`，計算規則見 `docs/SPEC.md` 第 4 節「飲食」；本檔與它們不一致時，以 `supabase/schema.sql` 和規格書為準。

## 連線

- Supabase 專案 id：`pagfhiqhoxschnzwnbak`。用 Supabase 連接器的 `execute_sql` 讀寫（工具未載入時先用 ToolSearch 載入；沒有連接器時，請使用者連接 Supabase，不要改用其他方式）。
- 不要索取或使用 service_role／secret key。
- 這個 skill 只讀寫 `food_logs` 與 `food_gaps` 的資料列（查詢時可以讀 `body_metrics` 與 `settings`）。要改資料表結構、函式或權限時，先修改儲存庫的 `supabase/schema.sql`，把要執行的 SQL 列給使用者確認後才執行。
- 管理連線不經過 RLS，`user_id` 必須明確指定。查使用者 id：`select id from auth.users;`（目前只有一個帳號；若有多個，問使用者是哪一個 Email）。

## 資料表 `food_logs`

一列＝一餐中的一項食物。

| 欄位 | 說明 |
|---|---|
| `date` date、`time` time | 台灣時間；時間不知道時為 null |
| `meal` | `早餐`／`午餐`／`點心`／`晚餐`／`宵夜`，或 null |
| `item`、`amount` | 食物名稱；份量描述（估算時附估計重量，例如「1 碗（飯約 200 g）」） |
| `kcal` | 必填，≥ 0 |
| `protein_g`、`fat_g`、`sat_fat_g`、`carbs_g`、`sugar_g`、`fiber_g` | 克 |
| `sodium_mg` | 毫克 |
| `extra` jsonb | 其他營養素，鍵名以單位結尾：`{"cholesterol_mg":150,"trans_fat_g":0.2,"calcium_mg":200}` |
| `source` | `標示`（包裝營養標示）／`官方`（店家公布資料）／`估算`（依照片與描述） |
| `note` | 估算依據與主要假設 |
| `client_id` | App 新增的列才有（離線重送去重用）；你寫入時留空 |

營養素 **null＝不知道**，0 只用於確定不含（例如黑咖啡的脂肪）。所有數值都有 ≥ 0 限制。

## 未紀錄餐次 `food_gaps`

使用者說某餐有吃但沒記到（「今天午餐沒記」「昨天晚餐聚餐沒拍」）時，不要估一個數字硬寫進 `food_logs`，改為標記未紀錄：

```sql
insert into public.food_gaps (user_id, date, meal, note)
values ((select id from auth.users limit 1), '2026-12-07', '午餐', '聚餐，吃很多')
on conflict (user_id, date, coalesce(meal, '')) do nothing
returning id, date, meal;
```

- `meal` 為 `早餐`／`午餐`／`點心`／`晚餐`／`宵夜`，不確定哪一餐時用 null。同一天同一餐只有一筆。
- 有未紀錄餐次的日子是**不完整**的：App 的平均與趨勢會排除這些日子。分析或回答「這週吃得怎樣」時也要排除，並說明排除了幾天。
- 使用者若能大致描述那一餐（例如「一個雞腿便當」），照一般流程寫入 `food_logs`，不要標記未紀錄。
- 之後補記了那一餐時，刪除對應的 `food_gaps` 列，並在回覆中說明已移除標記。
- 寫入品項前，若同一天同一餐已有未紀錄標記，確認使用者是否要補記（補記就移除標記）。

## 記錄流程

1. **日期與時間**：以使用者說明為準；沒說時用目前的台灣時間（用取得目前時間的工具，不要猜）。使用者說「昨天」「剛剛」時換算成實際日期。
2. **餐別**：依使用者說法；沒說時依時間：05:00–10:29 早餐、10:30–14:29 午餐、17:00–20:59 晚餐、21:00–04:59 宵夜，其餘點心。
3. **拆分品項**：一項食物一列。可辨識的組成分開記（例如便當的飯、主菜、配菜；餐點和飲料分開）；難以分開時整份一列，並在 `amount`／`note` 說明。同一餐的品項用相同的 `date`、`time`、`meal`。
4. **營養來源（依優先順序）**：
   - 有營養標示照片：依標示換算實際吃的份量（標示多為「每份」或「每 100 g／ml」，注意本包裝含幾份），`source='標示'`。
   - 連鎖店、超商、速食店有公布的營養資料：上網查官方資料，`source='官方'`。
   - 其他：估算，`source='估算'`。台灣常見食物可參考衛福部食品營養成分資料庫的數值，再依份量、烹調方式（油量、勾芡、醬汁）調整。
5. **份量判斷**：從照片的餐具、容器大小、手部比例判斷，並套用使用者的說明（例如「飯吃一半」「去皮」「微糖」）。
6. **一致性檢查**：kcal ≈ 4×蛋白質 ＋ 4×碳水 ＋ 9×脂肪（膳食纖維約 2 kcal/g、酒精 7 kcal/g）。估算值差異應在約 15% 內；標示值以標示為準，不要為了湊數字修改。
7. **無法合理估計的營養素填 null**，不要用 0。
8. **何時先問**：只有不同解讀會明顯改變結果時才先問（例如看不出飲料大小或糖度、照片只拍到一部分、不確定吃了幾份）。其他情況直接採用最合理的假設，寫在 `note` 並在回覆中說明。
9. **避免重複**：寫入前查同一天是否已有相同名稱、相近時間的品項（使用者可能重傳同一張照片）；有的話先問是否為同一筆。
10. **數值精度**：kcal 取整數，克數取到 0.1，鈉取整數。

## 寫入

用一個 `insert … returning` 寫入同一次的所有品項：

```sql
insert into public.food_logs
  (user_id, date, time, meal, item, amount, kcal, protein_g, fat_g, sat_fat_g, carbs_g, sugar_g, fiber_g, sodium_mg, extra, source, note)
values
  ((select id from auth.users limit 1), '2026-12-07', '12:30', '午餐', '雞腿便當－白飯', '1 碗（約 200 g）', 366, 6.2, 0.6, 0.2, 82, 0, 1.2, 4, '{}', '估算', '一般便當飯量；白飯每 100 g 約 183 kcal'),
  ((select id from auth.users limit 1), '2026-12-07', '12:30', '午餐', '滷雞腿', '1 支（去骨約 150 g）', 330, 30, 22, 6.5, 3, 2, 0, 650, '{"cholesterol_mg":150}', '估算', '帶皮滷製')
returning id, item, kcal, protein_g, fat_g, carbs_g;
```

（帳號不只一個時，把 `(select id from auth.users limit 1)` 換成查到的 id。）

寫入後查當天合計：

```sql
select count(*) as items, round(sum(kcal)) as kcal, round(sum(protein_g), 1) as protein_g,
       round(sum(fat_g), 1) as fat_g, round(sum(carbs_g), 1) as carbs_g,
       count(*) filter (where protein_g is null or fat_g is null or carbs_g is null) as missing_macro
from public.food_logs where user_id = (select id from auth.users limit 1) and date = '2026-12-07';
```

## 回覆

用繁體中文，簡短列出：

- 寫入的品項：id、名稱、份量、熱量、蛋白質／脂肪／碳水、來源。
- 當天合計（熱量與三大營養素；`missing_macro` > 0 或這天有未紀錄餐次時，說明合計為下限）。
- 有設定每日目標時，附上當天進度（例如「蛋白質 85／120 g，還差 35」）。目標存在 `select nutrition_targets from public.settings;`，鍵為 `kcal` 與營養素欄位名稱，沒有的鍵＝沒設目標；達成規則見 `docs/SPEC.md` 第 4 節「飲食」（熱量、脂肪、碳水 ±10% 內；蛋白質、膳食纖維至少；糖、飽和脂肪、鈉為上限）。這是設定，不要修改，除非使用者要求。
- 主要假設與不確定處（例如「飯量依照片估計約 200 g；若吃完一整碗大碗，熱量約再加 150 kcal」）。

不用重述整段估算過程，也不用附網頁連結。

## 修正與刪除

- 使用者指出要改哪一筆（例如「剛剛的便當改成吃完」）：先查出對應的列，能唯一確定時直接 `update … where id = …` 並回報修改前後的數值；對不到或對到多筆時，列出候選讓使用者選。
- 刪除：使用者明確指定的單筆可直接 `delete … where id = … returning …`，並回報刪了什麼。一次刪除或修改多筆（超過 3 筆或整天、整段期間）時，先列出會受影響的列與 SQL，確認後才執行。
- 份量改變時，所有營養素依比例重算，`note` 補上修改原因。

## 查詢

使用者問「這週吃得怎樣」「蛋白質夠不夠」等，直接查 `food_logs` 回答。平均只算完整紀錄的日子（有飲食紀錄、且 `food_gaps` 沒有該日）；蛋白質 g/kg 用 `body_metrics` 中當天或之前最近一次的 `weight`。結論的確定程度要和資料品質相稱：估算來源多、或有紀錄的天數少時要說明。
