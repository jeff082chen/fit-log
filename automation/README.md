# 版本化指示與手動部署

本目錄沒有 watcher、定時同步、git hook 或自動套用。`jobs.json` 是 Asia/Taipei 觸發時間、模型、交付、腳本與檔案組合的正本。Job key：renew, garmin, report。在 repo 根目錄執行：

```sh
python3 automation/check.py                        # 不連線，檢查規格與組合
python3 automation/render.py report local             # 只輸出本機完整指示
python3 automation/render.py report supabase          # 替代環境，只預覽，不執行
python3 automation/verify_live.py                  # 此 Mac 唯讀比對部署與排程，列出 ID
```

- `rules` 描述目的、資料契約、驗收；`adapters/postgres` 共用 PostgreSQL 操作；`local-postgres` 選本機角色，`supabase` 選雲端連接器。只選一個，失敗不切換。除非已停掉原寫入器並核對目標帳戶，不要啟用另一環境。
- `runner.md` 是本機 AI 排程共同限制。個人識別碼、密鑰、備份、營運輸出不得入庫。角色 SQL 只供新環境安裝參考；更新指示不要重新套用角色。
- 修改後先看 Git 差異、執行測試及渲染預覽。手動備份對應 Job 的原 prompt 與腳本到 repo 外的私人目錄。關閉中的任務不應自行重新啟用。
- 只改 AI 指示時，從 `verify_live.py` 找到對應 ID，於 Hermes 編輯原任務，將 prompt **整段替換**為 render 輸出。也可手動執行以下命令（已核對 ID 後再填入，不建立新任務）：

```sh
id='填入對應任務ID'
text=$(python3 automation/render.py report local) && test -n "$text" && hermes -p webmaster cron edit "$id" --prompt "$text"
python3 automation/verify_live.py
```

時間、模型及投遞變更要另外在 Hermes 同一任務手動修改；不要直接改 jobs.json 執行庫。`MATCH` 表示部署與正本相同，不等於業務任務已跑成功。若失敗，從先前版本重新 render、回填 prompt，並還原有變動的腳本。不要覆蓋整份排程狀態或資料庫。

## Fit Log 特例

- `garmin` 是 script-only，不貼 prompt；本機私有執行目錄 `~/.local/share/webmaster/garmin-runtime/` 放 `garmin/{garmin,garmin_local}.py`，使用 `automation/recovery/setup-envs.sh` 建立的專用環境與鑰匙圈。測試 `cd automation/garmin && ~/.local/share/webmaster/envs/garmin/bin/python -B garmin_local.py --dry-run`。`garmin-daily.sh` 與 `garmin-renew-2027.py` 手動複製至 `~/.hermes/profiles/webmaster/scripts/`。`renew` 是私人金鑰提醒，無 Supabase 版；換金鑰另改一次性日期、檔名和指示。提醒發出後請移除或換新日期；比對器會提示舊排程失效。
- `report` 使用 `supabase/schema.sql` 的 security_invoker view 定義展開本人限定查詢。`python3 automation/check_report.py` 用本機 fit_report 唯讀 EXPLAIN，不寫資料。
- `python3 automation/render.py nutrition local` 產生完整飲食 Skill；比對後手動貼到 `~/.hermes/profiles/nutrition/skills/fit-log-food/SKILL.md`，開新對話；雲端用 `nutrition supabase`。修改共用規則後 `python3 automation/meal_prompt.py --write` 重建網站的 `src/domain/meal-prompt.txt`，不要手改產物。再跑 `npm test`、`npm run typecheck` 並個別建置網站。工作流只測試、建置，不部署 Pages。
- `fitfood/` 的 `food.py`、`tfda.py`、`test_food.py`、`test_tfda.py` 手動複製至 `~/.local/share/webmaster/food/`，以同層 `foodenv` 安裝 requirements，stdio 入口 `food.py`，只給 nutrition 使用 `meals`、`composition`。更改工具後在該 Profile 重載 MCP 並開新對話。測試 `foodenv/bin/python food/test_food.py` 使用測試日期與回滾，序號可能遞增；`foodenv/bin/python food/test_tfda.py` 只讀公開資料。
- 食藥署[食品營養成分資料集](https://data.gov.tw/dataset/8543)，政府資料開放授權條款。手動下載 https://data.fda.gov.tw/data/opendata/export/20/csv 的 ZIP，再 `python3 automation/fitfood/tfda.py /path/to/zip` 更新本機 `~/.local/share/webmaster/tfda20.json`。索引日期不是樣品調查日期，不把樣品當成特定品牌。索引本身無外部查詢或自動下載。

## Fit Log 網站飲食助理（僅本機，手動發布）

- `src/pages/MealAssistant.tsx` 只在同源 Supabase 登入、`GET /api/nutrition/capabilities` 回應已支援的 JSON 後顯示入口。不往 GitHub Pages 或第三方送出登入權杖。離線時保留原本的手動操作。
- `fitfood/webapi.py` 是單程序 API，監聽 `127.0.0.1:18762`，由本機 `8082` 的 GoTrue `/auth/v1/user` 驗證 Bearer，帳號須等於 `nutrition_agent` RLS 下唯一的設定擁有者。限定 `FIT_ORIGINS`（逗號分隔完整來源，沒有尾端斜線），不開跨域。僅限單一使用者部署。`nutrition.caddy` 放入既有 Fit Log site block，保留 Host 限制。反向代理須能從 Docker Desktop 經 `host.docker.internal` 連到 loopback，不能直接公開 API。
- `POST /api/nutrition/ask` 每次建立全新 Hermes AIAgent 子程序，使用 nutrition profile 模型、固定偏好與已部署 Skill，僅提供受限讀帳、食材資料與公開商品搜尋工具；網頁契約 `web-rules.md` 不另訂營養估算準則。照片重新編碼後透過 stdin 傳入，送至模型，不另存相簿。模型無寫入工具，伺服器共用 `food.py` 驗證並寫入。query 禁止寫入，log 可直接新增。修改、刪除需 `/confirm` 的一次性確認碼（記憶體有效 10 分鐘，重啟失效），資料變動時拒絕套用。請求 ID 本機保留 30 天防重送；結果不明先同步查帳。
- `capabilities.selection` 表示支援勾選。`record_ids` 限 `adjust`／`query`，與 `record_id` 互斥，限同日 1–40 筆；API 由原帳本產生 `targets`，worker 在此模式只回傳已選資料。預覽重新核對選取範圍與原值。`add` 一次最多 40 筆且序列化資料上限 50,000 bytes；成功收據不沿用模型的 `message`。逾時、回讀失敗或同步異常先核帳。模型未獲寫入權。
- 「剩食或更正」使用 `adjust`，不能新增、刪除。多筆提案 `batch_edit`（亦可由支援 `batch_preview` 的 `log` 發起）限所選日與指定餐別，須逐一比對 worker 實際讀到的原列。`edits` 含 2–40 個不同的 `record_id`、`changes` 與選填 `ratio`；若提供比例，API 按原值縮放已知營養素。只能確認伺服器保留的提案，不能在確認時改寫欄位。`food.edit_many` 使用單一 PostgreSQL 交易鎖定並核對所有快照；衝突或資料庫拒絕時不會部分更新。單筆刪除、唯讀查詢與 MCP 原有契約不變。
- 用 Hermes App 內建 Python（需 Hermes runtime、Starlette、uvicorn、httpx、Pillow）執行 `automation/fitfood/test_web.py`，會自建並清掉斷網的臨時 PostgreSQL 容器，與正式資料庫分開。另跑 `npm test`、`npm run typecheck` 和本機版建置；確認 PWA 產物未帶入雲端專案 ID。
- 手動備份再將 `food.py`、`tfda.py`、`webapi.py`、`webworker.py`、`web-rules.md` 同步到 `~/.local/share/webmaster/fit-api/`，不要同步測試檔或密鑰。用同一個 Hermes Python 執行 `webapi.py`；Mac 服務 `local.webmaster.fit-api`。修改後只重啟此服務。Caddy 配置先從 stdin 驗證，若掛載的單檔仍為舊長度，只重建 fitweb。先發布帶雜湊的 assets，再換 index 及 sw.js，保留前版 assets。驗收未登入 401、跨來源 403、登入後唯讀圖片估算，以及本機和私人 HTTPS 的靜態檔。Hermes 更新後重測 worker。

`report`、`nutrition` 的模型與推理強度以 jobs.json 為準，本檔不另寫具體值。手動同步時以 `hermes -p nutrition config set agent.reasoning_overrides.<模型> <推理強度>` 將 jobs.json `nutrition` 的值套用到兩個飲食入口，需搭配新版 `webworker.py`。排程另依 jobs.json 設定 `--reasoning-effort`。

## 本機災難復原

[加密備份、外接複製與新機重建](recovery/README.md)。公開程式不含個人資料，復原須另備加密快照及解密金鑰。

## 健康雙週報（本機）

- 新裝：先完成單一 owner、Garmin、`fit_jobs.sql`，再由管理者一次套用 `adapters/local-postgres/biweekly.sql`。不要把 `biweekly` 加入 PostgREST 公開 schema；備份要涵蓋私有表與角色。從完整備份恢復不用重建。雲端 adapter 僅可做唯讀分析。
- 先跑 `python3 automation/test_biweekly.py`、`python3 automation/check_report.py`。`python3 automation/biweekly.py preview --period YYYY-MM-DD` 用已結束的期首做唯讀驗證，含私人資料，不貼公開紀錄。期首為 2026-12-21 加減 14 天的整數倍。歷史回算由管理者比對來源後按期存入同版 snapshot，analysis 為 SQL NULL，禁止偽造 AI 解讀、覆蓋或寫未結束期間。
- 按 jobs.json 將 `fit-biweekly-due.sh` 放到執行 profile 的 scripts 下，設定原 job 名稱、排程、script、prompt 並保留 agent、模型、時區與 Inbox。每週一檢查上一個已結束的雙週，已存時 `wakeAgent:false` 不喚醒模型；漏跑可在下一次檢查補最近完整一期。跨多期的缺口需人工核對，不平移錨點。不得另留月報排程。
- `prepare` 輸出三期數據、摘要指紋與上期行動；`save` 只接收 stdin JSON，重算指紋、拒絕資料漂移，用專用角色新增，再另連線回讀全份內容。驗收以 `verified` 和本人 RPC 查到同一期間為準，不能只看 cron 成功。驗證 `python3 automation/verify_live.py` 後再部署前端。
