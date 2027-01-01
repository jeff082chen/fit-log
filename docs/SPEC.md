# Fit Log 系統規格書（v2）

> 對象：維護或擴充本專案的開發人員，以及讀寫資料的 AI 助理與 skill。
> 需求與決策理由見 [REQUIREMENTS.md](REQUIREMENTS.md)；資料欄位的逐一說明見 [DATA_GUIDE.md](DATA_GUIDE.md)。
> 本文件描述 `main` 分支的程式碼。程式碼、`supabase/schema.sql` 與本文件不一致時，以程式碼與 schema 為準，並修正本文件。

## 家人版（同源私有部署）

主站 `/fit-log/` 與家人站 `/family/` 分開建置，登入狀態、PWA 範圍與登出互不切換。兩者同源，入口不是授權邊界。身份與入口不符時不載入帳號資料。GoTrue 驗證後 `fit_is_family()` 依 `biweekly.primary_owner` 固定的主帳號判別，家人使用原有 Body、Nutrition、Health 與簡化 Settings；不啟動 Cycle 或角色。訓練表加限制型 RLS，快取分帳號。兩版共用站內飲食 API 與 Garmin 設定，金鑰不寫入前端儲存或 Postgres。家人雙週報使用 `household` 佇列、專用資料庫角色、同一份 v2 指標與問答元件，僅取本人有值的項目；以下完整訓練與七組分析為主版規格。詳見[部署契約](../automation/FAMILY.md)。

## 1. 架構

| 項目 | 內容 |
|---|---|
| 網址 | 目前正式：本機部署 `http://127.0.0.1:8082/fit-log/`，行動裝置經 Tailscale 私人 HTTPS；舊 GitHub Pages 已停用（見 README「部署」） |
| 前端 | Vite＋React 18＋TypeScript 單頁應用。資料直接走 PostgREST；本機版另有飲食 API（`automation/fitfood/webapi.py`） |
| 資料庫／登入 | 目前正式：本機 Docker 自架 PostgreSQL 17＋GoTrue＋PostgREST（Supabase 相容，含 Row Level Security）；遷移前：Supabase 雲端專案 id `pagfhiqhoxschnzwnbak` |
| 前端偏好 | 角色開關與單組／列表存在 localStorage，與登入無關。飲食插畫由所選日期的最後一筆品項決定，依伺服器編號及其後的本機新增順序顯示。 |
| 插畫 | src/ui/Scenes.tsx 管理場景與對照，public/coast 的 WebP 圖片包含單張、上下兩格和四格圖集，只有明確對應的圖格會顯示。 |
| 離線 | Service worker（vite-plugin-pwa）快取 App 本身；資料與待送操作存在 IndexedDB |
| 部署 | 正式環境是本機 Caddy，同源建置、驗證後切換，可回滾；`automation/recovery/` 提供工具。CI 僅驗證，不部署 Pages |
| 測試 | Vitest（計算邏輯與資料層）；SQL 在本機 Postgres 測試（見第 8 節） |

```
src/
├─ domain/        純函式，不碰網路與畫面（全部有單元測試）
│  ├─ types.ts      資料型別
│  ├─ engine.ts     漸進判斷、預填、達成度、計畫調整
│  ├─ estimate.ts   調整重量時的次數估計
│  ├─ cycle.ts      課表完成判斷與 Cycle 進度
│  ├─ metrics.ts    有效負重、訓練量、個人紀錄、每週組數、距上次訓練
│  ├─ frequency.ts  訓練頻率窗口、前期比較、平均輪長
│  ├─ presets.ts    新動作的預設值
│  ├─ body.ts       年齡、除脂體重、FFMI
│  ├─ health.ts     Garmin 日期、有效日統計、熱量配對、補匯差異
│  ├─ garminImport.ts  ZIP、JSON、FIT 本機解析與欄位篩選
│  ├─ nutrition.ts  飲食合計、目標進度、平均與趨勢
│  └─ foodDraft.ts  AI 記錄指示、失敗草稿解析、份量換算與核對提示
├─ data/          資料層
│  ├─ store.ts      本機優先的 Store：記憶體狀態＋操作佇列
│  ├─ persist.ts    IndexedDB 保存
│  └─ supabase.ts   Supabase 讀取與送出、還原備份
├─ app/
│  ├─ data.tsx      把 Store 整理成有索引的 DB 物件，React hooks
│  ├─ actions.ts    本機資料修改動作。Garmin 走獨立的線上 RPC
│  └─ backup.ts     匯出檔與還原檢查
├─ pages/         各頁：Today、Workout、PlanEditor、Progress、Frequency、ExerciseDetail、Body、Nutrition、MealTools、Health、HealthImport、Settings、Login
├─ ui/            共用元件（kit.tsx）、折線圖、圖示（Icon.tsx）、插畫場景（Scenes.tsx）
├─ styles.css     全站樣式；coast.css 為場景插畫樣式
├─ App.tsx        登入、Store 建立、分頁與全螢幕畫面
└─ main.tsx       掛載與 service worker 註冊
supabase/
├─ schema.sql             v2 資料表、view、函式、RLS（可重複執行）
├─ migrate_v1_to_v2.sql   v1 → v2 一次性遷移
└─ test/                  本機遷移測試（個人資料副本放在被 gitignore 的 fixtures/）
docs/             需求、規格、使用說明、資料說明
.claude/skills/     AI 助理的 skill：fit-log-food、fit-log-biweekly-report（各平台副本的唯一正本，見 .claude/README.md）
.claude/schedules/  排程任務的定義備份：Fit Log 雙週報
```

## 2. 名詞與資料模型

訓練資料是「動作定義 → 訓練（session）→ 動作紀錄（entry）→ 組（set）」四層，任何訓練型態都用同一套結構。完整欄位見 DATA_GUIDE.md 與 schema.sql，這裡只列定義。

- **類別（category）**：使用者自訂的部位分組（腿、推、拉…）。只用於分組顯示、每週各部位組數、距上次訓練天數；不影響任何計算規則。
- **動作（exercise）**：由三個屬性決定所有行為：
  - `measure`：`reps` 計次、`seconds` 計秒、`cardio` 有氧（只記時間與心率，不做漸進判斷）。
  - `bw_factor`（f）：動作中含多少體重。預設選項：不含 0、部分 0.65（伏地挺身類）、全身 1（引體、雙槓）；可在動作詳細頁改成任意 0–1.5。
  - `unilateral`：單邊。每組分左右兩列，判斷時兩側都要符合。
  - 計畫：`weight`（W）、`next_weight`（W′，適應期才有）、`sets`（S）、`rep_lo`–`rep_hi`（次數或秒數範圍）。
  - `active`：false＝停用。停用的動作不出現在加動作清單與課表帶入，歷史與計畫保留。
- **kg**：使用者實際操作的數字。外部重量記總重（兩顆啞鈴記加總）；含體重的動作記額外負重，0＝徒手，負數＝輔助。
- **有效負重** L＝kg＋f×當天體重。只用於訓練量與換算估計；加重判斷只看 kg。
- **正式組／熱身組**：熱身組不計入任何指標與判斷。單邊動作左右兩列算一組。
- **計畫快照**：每筆動作紀錄存下開始時的計畫（`entries.plan`），讓「計畫做什麼、實際做了什麼」可以對照。
- **課表（routine）**：一組固定動作（routine_items），每個動作標記必做或選做；`cycle_target` 是每輪要完成幾次（0＝不列入 Cycle；App 新建的課表預設 1）。已有 Cycle 紀錄的課表不能刪除，只能停用。
- **Cycle**：一輪是 `cycles` 的一列（開始日＋各課表目標快照）。
- **事件（progression_event）**：每次計畫變更的紀錄：`increase`、`adjust`、`adapted`、`revert`。
- **主鍵**：除了飲食兩張表，主鍵都由前端產生 UUID，重送不會重複寫入。飲食表用資料庫編號，App 新增時另帶 `client_id`（UUID）供重送去重。

## 3. 漸進判斷（engine.ts）

引擎只決定「什麼時候」，「調多少」由使用者決定。每個動作處於兩個階段之一：

- **累積期**（`next_weight = null`）：所有正式組用 W。
- **適應期**（`next_weight = W′`）：第 1 組用 W（銜接組），其餘 S−1 組用 W′。關閉「銜接組」設定或 S＝1 時所有組都用 W′。

每次完成動作後，只看「計畫重量下的前 S 組正式組」（適應期看 W′ 的組），之後多做的組只計入訓練量與每週組數。依序判斷：

1. **已達標**（累積期）：S 組都在 W、每組都達到上限，且最後一組沒有勾力竭（「最後一組力竭時不算達標」開啟時）。單邊動作兩側都要符合且組序相同。少於 S 組一律維持。動作會持續標示「已達標」，直到使用者調整計畫，或下一次同計畫的紀錄沒有達標。
2. **嚴格適應**。銜接開且 S>1 時，預定 W′ 組數 N=S−1，其餘 N=S。優先用當次銜接快照。每側前 N 組 W′ 正式組必須做滿、數值完整、左右組序相同且每組達下限。結束時自動執行 W＝W′ 並清除 next_weight，寫入 adapted。額外組不影響判斷。
3. **建議退回**。同計畫連續兩次完整嘗試各有任一計入組低於下限才建議退回，需使用者確認。不完整嘗試不累積也不中斷失敗。完整成功或不同計畫切斷舊失敗紀錄。歷史實際變更以 progression_events 為準。
4. **維持**：其他情況。

判斷只在最後一筆紀錄的計畫快照等於動作目前的計畫時進行，所以同一筆紀錄不會被重複套用。

**調整計畫（adjustPlan）**：使用者填目標重量、組數與範圍。目標重量高於目前的 W → 進入適應期（W 保留作銜接組，W′＝目標重量）；否則直接以目標重量為 W。目標重量比原本的目標高時事件為 `increase`，其餘為 `adjust`。計畫更新與事件寫入由資料庫函式 `apply_plan` 在單一交易內完成。調整時，同一次訓練中還沒記任何組的動作紀錄，計畫快照會一併更新。

**預填（prefill）**：組數與每組重量來自計畫；次數或秒數取上次在同一重量、同一側、同一組序的數值，沒有就取同一重量下任一組，再沒有就取範圍下限。最後一組的「力竭」預設沿用上次（上次未記錄時為不力竭）；這個動作從沒做過時預設為力竭。

**實做總數**：訓練卡與摘要均累加所有正式組的次數或秒數，不限重量、不封頂；單邊兩側合計，缺值標示紀錄不全。

**達成度**：計畫重量下前 S 組（適應期為 W′ 的組）的 min(值, 上限) 總和 ÷（組數 × 上限 × 側數）。

**次數估計（estimate.ts）**：只在調整重量時顯示，不儲存。

1. 自己的紀錄優先：這個動作在目標重量下最近一次正式組的最小值。
2. 沒有紀錄時才換算（只限計次動作），以有效負重做 Epley：r′＝L(30＋r)／L′−30，r 取最近一次目前重量下正式組的最小值。L′／L 超過 1.25 倍或低於 1／1.25 時不估計；基準負重使用當時的體重與係數，目標使用最近已知體重。基準組沒有勾力竭時提示可能偏低，換算值不保證是下限。
3. 依據與限制：同一 %1RM 下不同動作能做的次數差異很大（Nuzzo 等，2023，https://pmc.ncbi.nlm.nih.gov/articles/PMC10933212 ），超過 10 下時誤差明顯變大（Reynolds 等，2006，https://www.unm.edu/~rrobergs/478RMStrengthPrediction.pdf ），所以只作為起點。

**新動作預設（presets.ts）**：計次且全身體重 3×5–8；其他計次 3×9–12；計秒 3×45–60 秒；有氧 1 組、沒有範圍。

## 4. 指標（metrics.ts、frequency.ts、body.ts、nutrition.ts）

- **訓練頻率**。7、14、28 日窗口含截止日，前期與現期等長且不重疊。App 預設截至今天。選「上月」時以裝置當地日期取上個完整曆月和再前一個月，分別按當月日數換算週均。雙週報另以固定 14 日為區間，與「上月」及滑動 14 日不同。同日各場重訓、有氧分別按日期去重，總日數取聯集。每週平均為該窗口合計 × 7 ÷ 窗口天數。已完成輪長為完成日減開始日加一，排除中斷及尚未完成的輪次。
- **每週正式組數**。依 ISO 週與類別統計，單邊相同組序的左右正式組合計一組，有氧不計。僅有出席紀錄且無次數、秒數的舊資料計入訓練日，不納入重訓組數。
- **個人紀錄**：各重量的最佳次數（計秒為秒數）；最重完成重量＝曾在下限以上完成的最大 kg（輔助越少越重）；有氧為最長時間。不計算 e1RM。
- **訓練量**：Σ L×次數，只算正式組。
- **距上次訓練**：各類別最近一次有任何正式組的日期，含有氧與只做單側的組（不看課表是否完成）。
- **私有站 InBody+**：主帳號與家人共用同一匯入流程，分帳號直接入帳，回條顯示結果，錯誤由紀錄列更正。`body_metrics.fit_score` 可空；量測頁顯示分數、歷史與至少兩筆的趨勢，沿用原三項量測分析，不將分數作為另一項生理量測。匯入規則與驗證見 [InBody+](../automation/INBODY.md)。
- **身體組成**：除脂體重＝體重×（1−體脂率）；FFMI＝除脂體重÷身高²；校正 FFMI＝FFMI＋6.1×（1.8−身高 m）。
- **飲食（nutrition.ts）**：
  - 營養素 null＝不知道。當天有任何品項缺某營養素時，該項合計是下限（畫面標「≥」）。
  - 有 `food_gaps` 的日子、無紀錄日和今天排除於平均、7 日移動平均與趨勢。每種營養素若該日任一品項值未知，該日不進該營養素的平均或達標分母。蛋白質 g/kg 取有可用體重與蛋白質資料的日比值平均。來源占比以合格日估算品項的熱量總和除以全部合格日熱量。
  - 每日目標（`settings.nutrition_targets`）的達成規則：熱量、脂肪、碳水在目標 ±10% 內為達成；蛋白質、膳食纖維為下限；糖、飽和脂肪、鈉為上限。合計只是下限時，只顯示確定的結論（已達下限或已超過上限）。
  - 蛋白質 g/kg 以當天或之前最近一次的體重計算。

## 5. 課表與 Cycle（cycle.ts）

- 新紀錄的 `entries.plan` 保存該次屬性與課表規則，格式見 DATA_GUIDE。訓練時用快照的銜接設定，現在的達標判斷跟隨目前力竭偏好。沒有規則快照的舊資料才回查現行課表。只做單側也記入最近訓練日，計入完成組數和課表則須同一組序的左右正式組。
- **課表完成**：某天該課表每個必做動作都至少有一組正式組；沒有必做動作時，做了任一個就算。同一天同一課表只算一次，但可以同時完成多個課表。完成由紀錄自動推算，訓練時選哪個課表只影響帶入的動作。
- **不溯及既往**：`settings.routines_from`（遷移當天）之前的日子不由紀錄推算，只看 `cycle_credits`（遷移時依舊規則固定下來的結果）。兩者在同一輪中直接加總。
- **換輪**：本輪所有目標都達成的那天為完成日；完成日之後第一個有正式組或完成紀錄的日子（含未完成整份課表）自動開新一輪，目標取當時各課表的 `cycle_target`（啟用且大於 0）。自動補輪在每次與伺服器同步完成後執行。也可以在設定頁「從今天重新開始一輪」。
- 修改課表的目標次數只影響之後開始的輪次。

## 6. 資料層與同步

- **本機優先**：Store 在記憶體中保存「伺服器狀態＋待送操作佇列」，畫面顯示兩者套用後的結果。每次修改立即反映在畫面上並寫入 IndexedDB，再依序送出。
- **操作**：`upsert`、`update`、`delete`、`settings`、`apply_plan`。刪除在本機會連帶刪除子資料（與資料庫的 cascade 一致）。
- **失敗處理**：網路錯誤、逾時、401、429、5xx 視為暫時性，指數退避重試（2 秒起，最長 60 秒）；其他錯誤視為伺服器拒絕，丟棄該操作、以伺服器資料為準，並在設定頁顯示原因。
- **重新讀取**：App 啟動、回到前景、恢復連線時，送完佇列後重新讀取全部資料，所以 AI 助理或其他裝置寫入的資料會自動出現。
- **衝突**：一般資料以最後寫入為準。計畫採用事件識別碼去重，已知完整調整前計畫時先比對現值。讀取期間若有寫入獲確認會重讀，本機儲存失敗會顯示警告。
- **登出**：清除這台裝置上的資料與佇列；有未送出的修改時先確認。
- **帳號**：App 只有登入，沒有註冊；Supabase 也關閉了新帳號註冊。

## 7. 資料庫（supabase/schema.sql）

- 所有表都有 `user_id`（預設 `auth.uid()`）、`updated_at` 觸發器與 RLS「只能讀寫自己的資料」。表與表之間的業務外鍵包含 `user_id`，避免跨帳號參照；例外是 `progression_events.entry_id` 只參照 `entries(id)`（`apply_plan` 與 `restore_backup` 另外檢查同帳號）。`body_metrics`、`cycles`、`food_logs`、`food_gaps` 只參照 `auth.users`，沒有業務表外鍵。
- **`set_log` view**：一列一組的平面表格，含日期、類別、動作、屬性、當時計畫、kg、有效負重、次數、秒數、力竭、`at_plan_weight`（在計畫重量下的正式組）、`is_bridge`（銜接組；只看 kg＝W 且有 next_weight，可能誤標（只有銜接開、S>1 時的第 1 組是銜接組；判斷時以當次 `entries.plan.bridge_set`（缺時回查 `settings.bridge_set`）、計畫組數與 `idx = 1` 為準））、`hit_top`（達到上限）。給 AI 助理查詢與雙週報使用。
- **函式**（security invoker，在單一交易內完成）：
  - `apply_plan(p_exercise, p_plan, p_event)`：更新動作計畫並寫入事件。
  - `commit_workout_ops(p_ops)` 將開始、結束與計畫連動等多筆操作各自包成交易。
  - `restore_backup(p_data)` 先檢查設定與全部 13 份陣列，再刪除使用者全部訓練、身體與飲食資料，換成備份內容。
- **網站勾選範圍與入帳收據**。多選只傳 `record_ids`（同日 1–40 個不同的正整數），由 API 依登入者的帳本重讀。模型只能取得指定原列，提案必須是勾選集合的子集。換日期或餐別清空勾選。新增成功訊息依資料庫回讀結果產生，不使用模型在寫入前撰寫的狀態。連線失敗不等於寫入失敗。
- **網站多筆更正**。`adjust` 禁止新增或刪除。`batch_edit` 僅供支援多筆預覽的 `log` 或 `adjust` 使用，限所選日期、指定餐別、2–40 筆已查到且不重複的原列，不能從鎖定單列的入口擴大範圍。等比例改量以原值乘 `ratio`，只剩部分配料則按成分估算。預覽與確認共用同一份差異。確認時在單一交易內鎖定並比對全部原列，任何不符都不更新，成功後獨立回讀並同步。詳見 [網站飲食助理](../automation/README.md)。
- **飲食紀錄**。分享實際餐點預設由助理查重、直接寫入 food_logs 並回讀，單純詢問或只估算不入帳。連線助理僅可為確認未入帳的新增失敗品項提供備援草稿。手動匯入不必先呼叫 API，指示只帶所選日期及估算規則，不帶帳號，外部模型只輸出單餐 JSON 陣列（1–40 項，最多 50,000 字元；空陣列只提示、不新增）。逾時未確認、已入帳或更正失敗均不可當成新餐。App 在本機解析回貼的白名單欄位，人工核對後以多列請求寫入。只有 App 新增的品項帶獨立 client_id，離線重送沿用。漏記標記使用 food_gaps。

### Garmin 延伸功能

安裝主結構後依序執行一次 `supabase/garmin.sql` 和 `supabase/garmin_web.sql`。不要把 garmin schema 加入 Data API 公開清單。私人表啟用 RLS，瀏覽器不能直接查表或執行排程寫入函式。登入者經 public.garmin_days、public.garmin_import 兩個 invoker RPC 呼叫私有函式，私有函式固定 search_path，僅依 auth.uid() 取用本人資料。拒絕外部指定帳號、非法日期或未知鍵。預覽在本機完成，送出後另讀一次核對。

ZIP 在瀏覽器使用 @zip.js/zip.js 逐一讀取指定條目，最多掃描 50,000 筆目錄、解開 500 個目標檔案，每個最多 16 MiB、合計 96 MiB。FIT 額外限制 8 MiB，以 fit-file-parser/raw 驗證 CRC，取訊息 211、370 以及有歸屬日期的 346。只用 275 的時間協助定位睡眠分數，單次活動不列入。未找到涵蓋時長者保留部分數值，排除全天統計。網頁不保存原檔或原始感測訊號，不將讀取結果加入 IndexedDB 或一般備份。

## 8. 匯出、還原與遷移

- **匯出**：設定頁產生 `fit-log-YYYY-MM-DD.json`，格式 `fit-log-v2`，內含所有資料表、設定與 `_guide`（DATA_GUIDE.md 全文）。飲食列不含 id，還原時重新編號。
- **還原**：只接受 `fit-log-v2` 格式，需要先同步完成；確認後呼叫 `restore_backup`，以檔案內容取代全部資料，無法復原。
- **v1 → v2 遷移**（`migrate_v1_to_v2.sql`，單一交易）：
  - 同一天的 v1 訓練成為一次 session，結束時間設為當天 23:59（台灣時間），開始時間留空。
  - 每組展開為實際 kg；單邊的左右兩列合併為一筆動作紀錄。
  - 每個類別建立同名課表，包含該類別所有啟用中的動作且全部必做，Cycle 目標沿用。
  - v1 每日紀錄依舊規則存成 `cycle_credits`（source＝`v1`），`routines_from` 設為遷移當天。
  - v1 只記了類別或有氧、沒有組細節的日子，建立一筆 `plan` 為 null、只有一組且各值為 null 的正式組，保留計數。
  - 執行後自動檢查：各動作組數與次數總和不變、每日紀錄都有對應、有目標的課表都有動作、沒有未結束的訓練、身體組成筆數不變；任何一項不符就整個復原。
- **本機測試**：`supabase/test/run_migration.sh <v1 資料副本>` 在本機 Postgres 建立 v1 結構、匯入資料、執行遷移；再跑 `supabase/test/v2_checks.sql`（RLS、`apply_plan`、`restore_backup` 來回）。

### v1 → v2 上線紀錄（歷史，勿在現行資料庫重跑）

目前發布流程見 [本機發布與回復](../automation/recovery/README.md#手動發布與回復)。推送到 `main` 不會部署網站；回滾前端也不會還原資料庫。

1. 在 v1 App 匯出 JSON，並以 SQL dump 備份所有資料表，存在專案檔案區（不放進 repo）。
2. 經使用者確認後，在 Supabase 依序執行 `schema.sql`、`migrate_v1_to_v2.sql`。
3. 當時合併 PR 後由 GitHub Actions 發布至 Pages，此流程已停用。
4. 以 SQL 核對筆數與 Cycle 計數，使用者在手機上確認。
5. 遷移到部署完成之間舊版 App 讀不到資料，選在不會訓練的時段。

### 資料庫變更紀錄

既有資料庫的結構變更先更新 `schema.sql`，在本機 Postgres 驗證後，於部署依賴它的前端之前套用到正式資料庫。

| 日期 | 變更 | 正式資料庫 |
|---|---|---|
| 2026-12-09 | v1 → v2 遷移（`schema.sql`＋`migrate_v1_to_v2.sql`）；v1 備份 schema `backup_v1_20261209` | 已套用 |
| 2026-12-17 | 新增 `commit_workout_ops` 與執行權限；`set_log` 改用 `entries.plan` 快照的類別、單邊與體重係數；`apply_plan` 加入事件去重與調整前計畫比對；`restore_backup` 先檢查設定與 13 份陣列；`touch_updated_at` 固定 search_path | 2026-12-18 查核已套用 |
| 2026-12-18 | `food_logs`、`food_gaps` 的餐別檢查加入「飲料」 | 2026-12-18 查核已套用 |

## 9. 開發

```bash
npm install
npm run dev        # 本機開發
npm run typecheck
npm test           # Vitest
npm run build
```

Supabase URL 與 publishable key 寫在 `src/data/supabase.ts`，是設計給前端公開使用的；資料由登入與 RLS 保護。修改資料表時同時更新 `schema.sql`、`DATA_GUIDE.md`、本文件，必要時更新 skill。

### 本機雙週報

`automation/biweekly.py` 與 `automation/adapters/local-postgres/biweekly.sql` 共用台北 2026-12-21 週一錨點，以已結束的三個連續 14 日區間計算快照。藉由 `fit_report` 本人限定唯讀查詢，不能存原始附註或帳號於快照。運動日、正式組、輪次、各營養素有效日與現行目標、體組成 FFMI、Garmin 有效日及睡眠獨立計算。配對訓練隔夜只算同一期次日，平日／週末比較各需四筆；攝取減估計消耗不代表真實能量平衡。查不到 Garmin 時標明限制。

`biweekly.archive` 以 owner、period 唯一識別，不公開 schema。`review.sql` 在 v1 之後套用，撤銷舊發布入口；`biweekly.interview` 存問題、回答、固定習慣及時點。最新已送出的習慣於下次出題帶入，不繼承單期文字。到期或送出前不得發布。`fit_report` 讀取受限來源；`fit_biweekly_writer` 只透過 offer/finish 建立本期問題與報告。函式固定 search_path，寫入時再比對階段、期別和問答；已發布不覆蓋。限管理者把純統計升級為回溯分析，舊列保留在 `biweekly.original`。私人資料庫備份需包含此 schema、角色及 RPC；不進一般同步、App 匯出或公開版本庫。

- 本人 RPC：`fit_questions()`、`fit_answer(p_period,p_answers,p_habit)`，答案陣列與題目等長，單題 600 字，習慣 500 字。`fit_periods()`、`fit_period(p_period)` 依 `auth.uid()` 讀取，後者附截至當期最多六份存檔的數值。未登入不可用。v1 維持原讀取頁。
- v2 的 `series` 每期 14 格；`catalog` 由固定欄位規格產生，55 項不隨模型取捨。先按日彙總，同日體態平均後等權；餐次以有該餐且蛋白質完整為分母，營養素逐項判完整；標記缺餐整日排除。已填鈉列前三個來源，估算占比按熱量加權。未填不是零。逐組明細不含附註及識別碼。
- 分析保留短結論、7 類判讀、1–6 條發現（穩定鍵、短句、詳情、圖型、指標鍵）、1–3 項安排與追蹤限制。圖表取快照，不解析模型文字。送出表單時更新本人該期習慣；清空可停止沿用，過去快照不改。排程見 `automation/README.md`。
