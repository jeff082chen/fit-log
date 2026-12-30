# Fit Log 家人版｜本機部署契約

以下是版本化部署規格，實際部署版號與驗收時間以私人維運文件為準。主站與家人版共用同一個私有站、GoTrue、資料庫和 API 帳單。除了主帳號，其餘由管理者建立的帳號一律為家人；不開公開註冊。使用者各看自己的資料；管理主機、資料庫、備份或鑰匙圈的人仍有管理權限。先取得家人同意，說明照片、健康統計與問答的處理方式。共用裝置要登出，勿共用已登入的瀏覽器或 Tailscale 管理權限。

## 安裝順序（停寫、確認備份可還原後才操作）

1. 確認站台、`auth.users` 和 `public.settings` 的原帳號，以及 `fit_report`、`garmin_sync`、`nutrition_agent` 所見 UUID 相同；若有其他既有使用者先停止、人工確認身分。確認 GoTrue `disable_signup=true`、PostgREST 只公開 `public`、所有入口限私人 HTTPS／本機 loopback。邀請家人時只授權 Fit Log 所在的服務埠，不要共用其他內網站台或個人 Hermes。
2. 暫停相關寫入服務與排程。已有 v2 雙週報的站，先以資料庫管理者重套 `adapters/local-postgres/review.sql`（第一次固定原帳號），再**一次**套用 `adapters/local-postgres/family.sql`。新機先完成原 schema、Garmin 兩個 SQL、單一主帳號和設定，依序裝 `fit_jobs.sql`、`nutrition_role.sql`、`garmin_role.sql`、`biweekly.sql`，再接上述兩步。切勿在多帳號狀態重建單人角色。保留 `biweekly` 與 `household` 私表、函式、RLS、角色與授權於資料庫備份。
3. 一併部署同版私有前端（same-origin 轉換）、`fit-api`、`food`、`garmin-runtime`，檔案清單見 `verify_live.py`。重新啟動飲食 API。`/api/nutrition/garmin` 沿用本站反向代理；不要記錄 Authorization、body、個人回答或照片。先測登入、讀寫隔離、主站與家人版，再啟排程。僅部署網頁而未移轉 SQL 會使登入後無法確認身分。
4. 僅由持有此 Mac 部署設定及 Docker Desktop 管理權的站台管理者執行下方「本機開帳」。新成員以 `/family/` 登入，首次連線建立自己的設定。不需另建 Hermes profile、填 AI 金鑰或指定 UUID。
5. `webmaster` 以 `jobs.json` 為準：保留原 `report` 及 `garmin`，另把 `adapters/local-postgres/fit-family-due.sh` 複製到該 profile 的 `scripts` 並賦予執行權，建立同名 `family` 規格的 script-only 排程（空 prompt、本地交付、Asia/Taipei 每小時第 10 分、catch-up）。腳本只讀 `~/.local/share/webmaster/family-runtime/automation/` 內的 `family_report.py`、`biweekly.py`、`render.py`、`jobs.json`、`family-report.md`。從同版 repo 複製，目錄限管理者讀寫；不能直接執行桌面工作樹。備份時連同 `family-state/` 保存。更新舊到期提醒腳本，僅適用本人原先設定的日期，換金鑰後須核對日期。完成後以 `verify_live.py` 比對，不用手動重跑正式產報來驗收。
6. 主帳號及家人各自在網頁「設定 → Garmin 自動同步」填自己的金鑰。**不自動沿用既有 Mac 金鑰**；若尚未填入就不會同步。保留原主帳號 `garmin.binding` 供核對，禁止再以舊 `--bind` 或 setup-garmin.command 進行設定。macOS 登入鑰匙圈需允許相同的 Garmin Python 執行檔讀寫。還原時不搬移金鑰，各自重新填入。換機保留資料庫內的身分綁定。不要刪除舊設定或撤銷舊金鑰，直到本人確認切換成功。

## 獨立入口

- 主站 `/fit-log/`、家人站 `/family/` 是兩份獨立建置的 PWA（各自的 HTML、資產、manifest、Service Worker 和登入儲存鍵），共用相同私人來源、GoTrue、後端及按帳號隔離的資料。不是獨立網域，網址也不是授權邊界。`fit_is_family()` 核對不符就不開啟資料層。舊主站登入頁不再需要切換連結，舊 `#family` 書籤只做一次相容轉址。
- 升級前先同步舊裝置；不搬移登入憑證，家人請在新網址重新登入、更新書籤及主畫面。IndexedDB 沿用原帳號 UUID，避免遺失同個瀏覽器的待送資料。既有帳號、Garmin、InBody+ 捷徑、API 和雙週報排程不用重設。
- 首次切換按 [復原與發布](recovery/README.md#手動發布與回復) 同步路由、兩份前端、開帳提示及發布工具，不重跑 SQL。直接開 `/family`、重新整理、離線重開和登出後應留在 `/family/`。主帳號不得進入家人站功能，反之亦然。

## 本機開帳

將 `automation/family_account.py` 和 `automation/family-account.sh` 安裝到 `~/.local/share/webmaster/ops/`（目錄及啟動器 700、Python 檔 600）。啟動器用 Hermes Agent 內附 Python 隔離執行，需 PyJWT、httpx、python-dotenv、Docker Desktop 本機 socket 與 `/usr/local/bin/docker`。不使用系統 Python。僅供管理者在本機手動執行，不掛網站、排程或模型工具。

```sh
~/.local/share/webmaster/ops/family-account.sh --check
~/.local/share/webmaster/ops/family-account.sh
```

- `--check` 只讀檢查本機連接埠、主帳號、家人版限制、禁止公開註冊及管理 API 是否可用，不列印帳號或權杖。正式開帳也會自動先檢查。
- 先確認家人同意及信箱歸屬。輸入 **Email、新密碼、再輸入一次密碼**。密碼至少 12 字、UTF-8 最多 72 bytes，輸入不回顯。不要在命令列或聊天提供帳密。直接確認信箱，不寄驗證信。
- 由本機部署擁有者的 `stage/.env` 取得 Fit Log 專用設定（僅本人可讀寫、拒絕符號連結）。僅在記憶體內產生有效 45 秒的 GoTrue 管理權杖，具管理權限，限工具向本站 loopback 發送；不輸出、不存檔、不使用代理或轉址。不得分享設定檔、權杖或管理主機權限。
- 僅新增一般 `authenticated` 帳號，回讀 UUID、信箱、確認狀態、登入身分及 `fit_is_family()`。重複信箱不改密碼、不覆寫；送出後網路或核對失敗先查正式帳號，不自動重試。未授權時先查本站部署設定及服務狀態，不要開放註冊或輪替密鑰來排錯。
- 測試：在 `automation/` 使用具上述依賴的 Python 執行 `-B -m unittest test_family_account`。完整開帳、重複信箱及登入只用隔離 GoTrue 與測試資料庫驗收。復原後比對腳本並執行 `--check`，不要重跑家人版 SQL。

## 邊界與驗收

- 身分由 `/auth/v1/user` 驗證，不接受前端指定使用者。僅信任後端以該 UUID 設定單次資料庫連線的 `fit.account`。`fit_web_meals`、`fit_devices`、`fit_family_report` 是伺服器內部角色，不得交給瀏覽器或透過 REST 切換。後端可以設定帳號範圍，因此主機與程式屬信任邊界。未設範圍查不到個人資料。`nutrition_agent` MCP 和 `fit_report` 僅主帳號。網頁飲食助理共用 nutrition 模型與 Skill，不帶主帳號 USER.md；暫存結果、請求去重與修改確認均按帳號隔離。共用同一個辨識處理佇列，繁忙時稍後再試。
- Garmin 只把每人的金鑰存於 macOS 登入鑰匙圈 `fit-log.garmin.v2`；用 UUID 區隔。資料庫僅記不可重複的 Garmin 身分摘要、啟用及執行狀態；移除金鑰保留身分與日資料。需有最近 14 個完整日範圍內的可驗證紀錄；首次綁定若已有匯入歷史，需至少兩天各兩個正值指標吻合。同步逐人檢查，無金鑰不發請求，某人失敗不影響其他人。
- 家人報告與主站同一期界，問答、回答或略過、48 小時到期、歷史查閱沿用原 RPC。每位成員、每階段各自呼叫 Anthropic，使用 webmaster 既有直連 API 金鑰與主報告模型設定，不開工具。傳入本期有值的統計和日數列、過去兩期可比較數值、個人問答與上期行動。不傳帳號、原始餐點名稱、備註、訓練或金鑰。無有效資料與等待回覆時不呼叫。只在本人頁面顯示，不把家人報告送往主帳號 Inbox。`~/.local/share/webmaster/family-state/` 保存鎖、去重時間戳及匿名 token 用量；同帳號同一期同階段失敗後 24 小時內不重複付費重試。API 用量會計入管理者的帳單。
- 測試：`cd automation && python3 -B -m unittest test_family test_review test_biweekly`（需 Docker、postgres:17.12-alpine）；另在 `automation/fitfood` 跑 `python3 -B -m unittest test_accounts test_web`；在 `automation/garmin` 用 Garmin 環境跑 `python -B -m unittest test_devices test_sync.Token`。`npm test`、`npm run typecheck`、`python3 automation/check.py`。務必以三個不同測試帳號驗證跨帳號拒絕、只讀本人歷史、家人不能存課表、移除金鑰停止同步。正式切換另需本人確認真實鑰匙圈授權、供應商 API 與下次排程回讀。
- 回退時先停寫、停用新增排程並備份新增資料；保留帳號與歸檔，勿刪家人資料或把多帳號庫直接交給舊單人腳本。應使用驗證過的整組舊站與相符資料庫副本，在隔離環境核對後再決定切換。

## InBody+（私有站）

主帳號和家人各自設定捷徑金鑰，亦可在身體頁直接選圖。兩個入口辨識成功即入帳、顯示回條；若有誤直接點量測紀錄修改。不使用 Garmin 金鑰或飲食模型。新建站在 family.sql 後安裝 inbody.sql；舊版先處理遺留草稿，再重套 inbody.sql 並同步更新 API 與前端。還原既有備份確認 fit_inbody 角色、私有 schema、Vision 執行檔、Tesseract 與捷徑的 HTTPS 站址。見[設定與部署](INBODY.md)。
