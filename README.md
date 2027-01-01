# Fit Log

個人重訓、身體組成與飲食紀錄。手機優先，可加到主畫面當 App 使用，沒有網路也能記錄。

- 前端：Vite＋React＋TypeScript
- 資料庫：Supabase 架構（Postgres＋登入＋資料列權限，每個帳號只能讀寫自己的資料）

## InBody+（私有站）

從 iPhone 捷徑或「身體」上傳 InBody+ 分享圖，直接儲存最新一筆量測與 FitScore，回條顯示結果，有誤點紀錄更正。主帳號和家人帳號分開，Mac 本機辨識，不讀 Apple 健康。見[設定與部署](automation/INBODY.md)。

## 家人版（私有站）

獨立入口 `/family/`，與 `/fit-log/` 分開登入、登出及安裝。管理者用[本機開帳工具](automation/FAMILY.md#本機開帳)建立獨立帳號，不需手動輸入管理權杖。沿用身體、飲食與健康三頁，沒有訓練或角色互動。雙週報只分析該帳號有紀錄的項目。主帳號與家人都在設定頁管理各自的 Garmin 金鑰，未設定就不會同步。需整組更新 SQL、前端、API 與排程，見[家人版部署說明](automation/FAMILY.md)。

## 部署

| 部署 | 狀態 | 內容 |
|---|---|---|
| 本機（Mac） | **目前正式使用**，2026-12-19 起 | Docker Compose 執行 Caddy、GoTrue、PostgREST、PostgreSQL 17，網站只綁 `127.0.0.1:8082`；手機與平板經 Tailscale 私人 HTTPS 連線。另有本機飲食 API（`127.0.0.1:18762`）、Garmin 同步與雙週報排程（Hermes webmaster） |
| GitHub Pages | **已停用**（2026-12-21 確認） | `deploy.yml` 保留檔名，只做型別檢查、測試與建置；不發布網站。停用 Pages 不會刪除舊 Supabase 資料庫 |

- 兩套資料庫是各自獨立的副本，不會同步。不要兩邊同時寫入；排程只能連本機。
- **推送 `main` 不會更新本機網站。** 本機版要另外建置發布（連線位址改成同源）：日常發布用 Mac 私有目錄裡的 `build.sh`，換機重建用 [`automation/recovery/rebuild.sh`](automation/recovery/rebuild.sh)。先在獨立目錄建置與驗證，保留舊雜湊資產，再逐站交換目錄。若切換後檢查失敗，程式會嘗試切回舊版。
- 排程、飲食 API 與 MCP 的手動部署：[`automation/README.md`](automation/README.md)。
- 加密備份、換機重建與資料庫還原（Daily Vocab 共用）：[`automation/recovery/README.md`](automation/recovery/README.md)。
- Docker Compose、Caddy 設定、`.env`、LaunchAgent 等私人設定**不在 repo 裡**，只存在 Mac 的私有目錄與每日加密備份中；只有 GitHub 無法重建本機部署。

## 文件

| 文件 | 對象 | 內容 |
|---|---|---|
| [需求](docs/REQUIREMENTS.md) | 所有人 | 使用情境、已確認的規則決定、功能範圍、限制 |
| [使用說明](docs/USER_GUIDE.md) | 使用者 | 各頁面怎麼操作 |
| [系統規格書](docs/SPEC.md) | 開發者、AI 助理 | 架構、名詞定義、判斷規則、同步、資料庫、遷移與上線程序 |
| [資料說明](docs/DATA_GUIDE.md) | LLM、分析工具 | 每張表與欄位的意義、單位、計算方式；附在匯出檔裡 |
| [飲食紀錄 skill](.claude/skills/fit-log-food/SKILL.md) | AI 助理 | 依照片與文字估算飲食並寫入 |
| [雙週報 skill](.claude/skills/fit-log-biweekly-report/SKILL.md) | AI 助理 | 查詢資料庫產生雙週摘要 |
| [Garmin 每日三次同步](.claude/schedules/fit-log-garmin.md) | Python | 每日活動、睡眠與 HRV 匯入[私有資料表](supabase/garmin.sql)，供健康頁與雙週報分析 |
| [雙週報排程](.claude/schedules/fit-log-biweekly-report.md) | AI 助理 | 每兩週先在網站提問，送出或逾時後綜合分析並存入本機資料庫，於「健康 → 雙週報」查看（時間見 [jobs.json](automation/jobs.json)），備份遮蔽個人識別碼 |

[操作指示](.claude/fit-log-instructions.txt)、skill 與排程以本 repo 為正本，環境選擇與手動套用方式見 [.claude/README.md](.claude/README.md)。網站飲食助理可拍攝剩食、預覽同日多筆差異並一次確認更正，見[飲食操作說明](docs/USER_GUIDE.md#6-飲食)。連線飲食助理照常查重、入帳並回讀。主站與家人版的「手動匯入」是獨立備援：將指示和單餐資料交給其他模型，只取 JSON 陣列，不授權存取帳本；貼回預覽並確認後才新增。若先前送出結果不明，先同步查重。

## 功能

訓練採海濱田徑場與室內重訓室，飲食、量測採生活日誌風格。角色插畫可以在登入頁或設定關閉。飲食插畫依所選日期最後新增的餐別自動切換。

| 頁面 | 內容 |
|---|---|
| 今天 | 距上次訓練天數、Cycle 剩餘配額與課表捷徑、開始或繼續訓練（可帶入課表）、有氧一鍵記錄 |
| 訓練中 | 單組／列表模式、組間倒數、動作快跳、上次實績、逐組預填、打勾即存；± 調整；力竭與熱身標記；調整計畫附次數估計；結束時顯示摘要與已達標動作 |
| 進度 | 上月及 7／14／28 天訓練頻率與前期比較、平均 Cycle 長度、近四週重訓組數、待決定與嚴格適應狀態 |
| 身體 | 體重、體脂率、骨骼肌量的新增與修改；FFMI；趨勢圖 |
| 飲食 | 最近吃過、AI 草稿與份量調整、漏記標記、各營養素有效天數和目標達標率 |
| 健康 | Garmin 總覽、睡眠、活動、恢復、飲食熱量配對與匯出檔補匯。需連線 |
| 設定 | 角色互動開關、課表（必做／選做、每輪目標）、Cycle、類別、個人資料、飲食目標、進步規則、匯出與還原、同步與帳號 |

## 開發

```bash
npm install
npm run dev        # 本機開發
npm run typecheck
npm test           # 計算邏輯與資料層測試
npm run build
```

健康頁需依序安裝一次 [garmin.sql](supabase/garmin.sql) 與 [garmin_web.sql](supabase/garmin_web.sql)。Garmin 資料不包含在原本的 JSON 備份。匯出與補匯方式見[使用說明](docs/USER_GUIDE.md#7-健康)。

資料庫結構在 `supabase/schema.sql`；v1 → v2 遷移、資料庫變更紀錄與本機測試方式見規格書第 8 節。
`src/data/supabase.ts` 裡的 Supabase URL 與 publishable key 是設計給前端公開使用的，資料由登入與 RLS 保護。

### 私人網站手動發布

在 Mac 執行 `cd ~/.local/share/webmaster`；`bash stage/build.sh check` 僅建置與驗證，`bash stage/build.sh publish` 驗證後切換，`bash stage/build.sh status` 查看回滾槽。失敗處理及還原見 Fit Log `automation/recovery/README.md`。不隨 Git 推送自動發布。
