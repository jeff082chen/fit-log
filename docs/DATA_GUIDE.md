# Fit Log 資料說明（給 LLM 與分析工具）

這份說明會附在 App 匯出的 JSON 檔裡（`_guide` 欄位），也是 `fit-log-biweekly-report` skill 讀資料的依據。資料庫的正式定義在 `supabase/schema.sql`，名詞定義在 `docs/SPEC.md`；三者不一致時以 schema.sql 為準，並應修正文件。

## Garmin 健康資料

這份備份不含 Garmin 紀錄。若已獲授權查詢 Fit Log 本人帳號，可從 garmin.daily 按 user_id、date 讀取。日間指標限 day_ok 為真，睡眠和夜間 HRV 各自排除空值。睡眠以秒、HRV 以毫秒、距離以公尺、消耗以 kcal 計。定義見 supabase/garmin.sql、supabase/garmin_web.sql 與 .claude/schedules/fit-log-garmin.md。

## 檔案結構

匯出檔是一個 JSON 物件：

- `format`：`"fit-log-v2"`。還原時只接受這個格式。
- `exported_at`：匯出時間（ISO 8601，UTC）。
- `_guide`：本說明全文。
- `settings`：一個物件；其餘欄位都是陣列，一個元素是一列。
- 日期欄位（`date`、`start_date`、`birth_date`、`routines_from`）是記錄裝置當地時區的日曆日 `YYYY-MM-DD`（使用者在台灣時即台灣日期；雙週報以台北日期劃分期間）；`*_at` 欄位是 UTC 時間戳。
- 數值為 `null` 代表「沒有記錄或不知道」，不是 0。

## 表與欄位

**settings**：`height_cm` 身高；`birth_date` 生日；`nutrition_targets` 每日飲食目標（鍵為 `kcal`、`protein_g`、`fat_g`、`sat_fat_g`、`carbs_g`、`fiber_g`、`sugar_g`、`sodium_mg`，沒有的鍵＝沒設目標）；`failure_blocks_increase` 最後一組力竭時不算達標；`bridge_set` 加重後第一組先用原重量（銜接組）；`routines_from` 課表規則的生效日（之前的日子只看 `cycle_credits`）。

**categories**（類別／部位）：`id`、`name`、`sort`。只用於分組、每週各部位組數、「距上次訓練幾天」。

**exercises**（動作）：
- `category_id`、`name`、`active`（false＝停用，歷史紀錄保留）、`note`。
- `measure`：`reps` 計次、`seconds` 計秒、`cardio` 有氧（只記時間與心率，不做漸進判斷）。
- `unilateral`：單邊動作，每組分左右兩列記錄。
- `bw_factor`：動作中含多少體重，0＝不含（器械、啞鈴）、0.65＝部分體重（伏地挺身類）、1＝全身體重（引體、雙槓）。
- 計畫：`weight`（目前重量 W，kg）、`next_weight`（適應期的新重量 W′，null＝累積期）、`sets`（組數 S）、`rep_lo`–`rep_hi`（每組次數或秒數範圍）。
- `kg` 是實際操作的數字：外部重量記總重（兩顆啞鈴記加總、槓鈴含槓）；含體重的動作記額外負重，0＝徒手，負數＝輔助（例如輔助引體 −20 kg）。

**routines**（課表）：`name`、`sort`、`cycle_target`（每輪 Cycle 的目標次數，0＝不列入）、`active`、`note`。

**routine_items**：課表裡的動作。`routine_id`、`exercise_id`、`position`、`required`（必做）。某天「完成某課表」＝當天該課表每個必做動作都至少有一組正式組；課表沒有必做動作時，做了任一個就算。

**cycle_credits**：直接計入 Cycle 的課表完成紀錄。`source = 'v1'` 是改版時依舊規則（做了該類別任一動作就算）固定下來的結果，`'manual'` 是手動計入（目前 App 沒有介面，只能用 SQL 新增）。`routines_from` 之前的日子只看這張表。

**cycles**：一列一輪。`start_date`、`targets`（`{routine_id: 次數}`，開始時的目標快照）。一輪在所有目標都達成的那天結束，下一輪從之後第一個有紀錄的日子開始。

**sessions**（一次訓練）：`date`、`started_at`、`ended_at`（null＝還在進行中）、`body_weight`（當天或之前最近一次的體重）、`note`。

**entries**（某次訓練中的一個動作）：`session_id`、`exercise_id`、`position`、`plan`（計畫快照，包含 exercises 的計畫欄位）、`note`。

新紀錄的 `plan` 同時保存類別 ID 與名稱（`category_id`、`category_name`）、體重係數 `bw_factor`、單邊 `unilateral`、銜接 `bridge_set` 與力竭設定 `failure_blocks_increase`。`source = 'migrated'` 表示這份快照是 v1 遷移時依當時設定推定的，可能和實際使用的重量不同（App 標示「舊計畫推定」），判斷以 `sets` 的實際數值為準。每個 `routines[]` 有課表 id、當時啟用的必做動作 ID 陣列 required、此動作是否選做 optional。selected_routine_id 只代表帶入來源。優先用當時規則判斷當日完成狀態，缺快照的舊資料才回查現行設定。保留 `routines_from` 和 `cycle_credits` 的舊制邊界。

**sets**（一組）：`entry_id`、`idx`（組序，從 1 開始）、`side`（`both`／`left`／`right`）、`kind`（`working` 正式組／`warmup` 熱身組）、`kg`、`reps`、`seconds`（計秒動作的秒數；有氧的總時間）、`avg_hr`、`max_hr`（有氧心率）、`failure`（是否力竭：true／false／null 未記錄；判斷只看計畫中最後一組）、`done_at`。

**progression_events**（計畫變更紀錄）：`exercise_id`、`date`、`kind`、`before`、`after`（變更前後的計畫）、`entry_id`、`note`。`kind`：
- `increase`：使用者把目標重量調高（進入適應期）。
- `adjust`：其他手動調整（改組數、範圍，或不加重）。
- `adapted`：適應期完成，所有組改用新重量（App 自動套用）。
- `revert`：連續兩次新重量做不到下限，使用者確認退回原重量。

**body_metrics**：`date`、`weight`（kg）、`body_fat_pct`（%）、`smm`（骨骼肌量 kg）。私有站另有選填 `fit_score`（InBody+ FitScore，整數 0–1000；空白是未記錄，不是 0）。主站及家人版匯入即寫入量測表，匯出不含捷徑金鑰。

**food_logs**：一列＝一餐中的一項食物。`date`、`time`、`meal`（早餐／午餐／晚餐／點心／飲料／宵夜）、`item`、`amount`、`kcal`、`protein_g`、`fat_g`、`sat_fat_g`、`carbs_g`、`sugar_g`、`fiber_g`、`sodium_mg`（毫克）、`extra`（其他營養素，以及下段的 `origin`、`portion_confidence`）、`source`（標示／官方／估算，null＝未指定）、`note`、`client_id`（App 新增的列才有，用於離線重送去重）。

AI 草稿可能以 extra.origin 記錄輸入方式，以 extra.portion_confidence 標註份量把握度（高、中、低或未評），不代表營養值準確率。每項營養素只以當日所有品項均有該數值的合格日計算平均、達標率。未設目標不評分。

**food_gaps**：某天某餐沒有記錄（`meal` 為 null＝不確定是哪一餐）。有 gap 的日子合計偏低，計算平均時應排除。

## 直接查資料庫時

Supabase 另有 `set_log` view：一列一組，已經合併日期、類別、動作屬性、當時計畫、有效負重（`effective_load`），以及 `at_plan_weight`（計畫重量下的正式組）、`is_bridge`（銜接組；只看 kg＝W 且有 next_weight，可能誤標（只有銜接開、S>1 時的第 1 組是銜接組；判斷時以當次 `entries.plan.bridge_set`（缺時回查 `settings.bridge_set`）、計畫組數與 `idx = 1` 為準））、`hit_top`（達到範圍上限）。查詢訓練時優先用它，不必自己 join。

## 計算方式

- **有效負重** L＝`kg` ＋ `bw_factor` × 當天體重（`sessions.body_weight`）。
- **正式組數**：只算 `kind = 'working'`；單邊動作同一 entry_id、idx 左右兩列都是正式組才算一組。單側仍列入實際負重與上次訓練日期。有氧與重訓組數分開。
- **訓練量**：Σ L × 次數（只算正式組）。
- **漸進判斷**（只看計畫重量下的前 S 組正式組，適應期看 W′ 的組）：
  - 累積期：S 組都達到 `rep_hi`，且最後一組沒有力竭（`failure_blocks_increase` 開啟時）→「已達標」，由使用者決定下一步（加重、加組或改範圍）。
  - 嚴格適應需完成全部預定 W′ 組。銜接開且 S>1 時取前 S−1 組，其餘取前 S 組，各側皆須做滿、組序吻合、各組達到 rep_lo。少組或缺值不算成功、不累積也不中斷失敗。
  - 同計畫兩次連續的完整嘗試各有計入組未達下限，才建議退回。歷史事件維持當時紀錄。
  - 其他 → 維持。
- **身體組成**：除脂體重＝體重 ×（1 − 體脂率）；FFMI＝除脂體重 ÷ 身高²（m）；校正 FFMI＝FFMI ＋ 6.1 ×（1.8 − 身高 m）。

## 解讀注意事項

- 計畫在 2026-12 改版前的紀錄（`plan` 快照來自 v1 遷移）可能落後實際使用的重量；判斷進步請看 `sets` 的實際數值，不要只看計畫。
- `failure = true` 是使用者主觀判斷「做到力竭」，不代表動作失敗。
- 熱身組不計入任何統計。
- 改版前有些日子只記了「做了哪個類別」或有氧而沒有細節，遷移後是一筆 `plan` 為 null、只有一組且各值為 null 的正式組。它們計入出席與舊制 Cycle，不計重訓組數，但沒有重量與次數可分析。
- 有氧每筆紀錄算一組正式組。
- 飲食 `source = '估算'` 的數值誤差可能達 ±20–30%。
