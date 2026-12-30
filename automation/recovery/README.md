# 私人 Mac 重建｜v2

**公開 GitHub 放程式，不放私人狀態。** 重建需要一組 v2 加密備份、另存的 age 身分檔，以及新機重新取得的登入憑證。僅有 GitHub 不能找回個人資料。只還原自己信任的備份；校驗碼防意外損毀，不是來源簽章。請勿將解密目錄建在 Git、雲端同步或公開網站下。

## 換機復原（不可直接在運行中的家目錄解壓）

前置：登入已解鎖的 Mac 使用者，安裝 Apple Command Line Tools、Docker Desktop、Homebrew `age`、Tailscale、uv、Node 22/24、Hermes Desktop。測試基準為 Apple Silicon、PostgreSQL 17.12、Hermes 1.0.7；備份腳本按 Apple Silicon 及 Hermes App 的預設路徑執行。先不要啟動第二套 Gateway、排程或對外服務。備份裡有路徑及舊主機設定，換帳號、網域或版本時需人工核對。

在本目錄操作。`SNAP` 是含 `CHECKSUMS` 的時間戳目錄，`KEY` 是離線另存的私鑰檔路徑，兩者使用絕對路徑。工具只接受六個指定加密檔，舊版五檔請用原版演練腳本。

```bash
umask 077
: "${SNAP:?請設定備份目錄}" "${KEY:?請設定私鑰路徑}"
R="$HOME/recovered-webmaster"   # 必須尚不存在
python3 vault.py verify "$SNAP" && python3 vault.py extract "$SNAP" "$R" "$KEY"
W="$R/.local/share/webmaster"
(cd "$W/stage" && docker compose config -q)
```

`extract` 解密網站與 runtime，檢查啟動檔、SQLite、排程、原始碼封存；不載入設定、不啟動排程、不匯入正式庫。還原的 `Desktop/webmaster/local/LOCAL-DEPLOYMENT.md` 為私人拓撲與維運說明；`ops/sources/versions.json` 記錄對應的兩個 Git commit。若有 GitHub，將兩個 repo 分別 clone 到**另一個**空的共同目錄，目錄名稱為 `fit-log` 和 `daily-vocab`，分別 checkout 清單中的 commit。也可使用 `$R/Desktop/webmaster` 內隨附的兩個原始碼快照（不含 `.git`）。

從共同目錄重建，不覆蓋已還原的發布產物：

```bash
(cd fit-log && npm ci && npm run typecheck && npm test)
(cd daily-vocab && npm ci && npm test)
bash fit-log/automation/recovery/rebuild.sh "$R/rebuilt" "$W/stage/web/daily-vocab/supabase.js"
```

上述為本機同源版本，與直接使用雲端設定的 `npm run build` 不同。先核對產物再切換；不要把還原的 `.env` 放進 web 根目錄。`dashboard/` 是去識別版本，預設只服務本機；遠端需設 `USAGE_HTTPS_HOST`（完整 host:port）、正確 Tailscale socket 及本人登入，`USAGE_JOB_LABELS` 可用 JSON 指定工作 ID 與簡稱。完整私人版隨加密備份還原。

### 還原 PostgreSQL

從共同目錄執行下列命令。先確認 Docker context 是預定的新機；僅對**不存在的**專案和全新資料卷執行。會建立兩個內網 DB，不啟動網站或排程。演練時把 `webmaster` 改成唯一的 `drtest` 加數字；絕不可對演練專案啟動其餘會綁正式埠的服務。失敗保留現場供查核，不自動刪卷。

```bash
bash fit-log/automation/recovery/restore-db.sh "$SNAP" "$KEY" "$W/stage" webmaster --new-volumes
```

先檢查 Auth 帳數、業務表、角色與 RLS。切換時停用舊機寫入，使用最新一致的快照。**新機空目錄**才把 `$W` 移至 `~/.local/share/webmaster`、將程式碼置於 `~/Desktop/webmaster`；已有檔案請逐項比對，不整包覆蓋。設定檔、金鑰、暫存和資料庫均僅本人可讀。另將私鑰安全安裝為 `ops/backup.key`（0600）；保留離線副本。

1. 先執行 `bash ops/setup-envs.sh`（見末節），重新建立 `foodenv`：在正式維運根目錄執行 `uv venv --python 3.12 foodenv`、`uv pip sync --python foodenv/bin/python ops/sources/food.lock`。保留既有 Garmin 綁定與 household 私表，主帳號及家人各自於前端重新填入金鑰（見 [家人版部署](../FAMILY.md)），啟動兩個資料庫後才在 `garmin-runtime` 執行 `../envs/garmin/bin/python -B garmin_local.py --dry-run`。核對 Hermes Python、飲食 API 和 LaunchAgent 的絕對路徑。
2. 在 Gateway 停止時，檢查 `$R/.hermes` 中三個 profile 的設定、Skills、記憶、SQLite、腳本、排程與用量。先備份新機既有狀態，勿將舊 WAL/SHM 混入還原的 SQLite。校正路徑、帳號、模型。重新設定 Anthropic、Codex、Portal、Mobile 及其他授權。已還原的狀態和 plist 可能含私人資料，不要公開。已過期的一次性工作、補跑與私人提醒先逐一核對。
3. 重新授權兩個 Tailscale 節點。核對 Caddy Host、允許來源、登入回呼及三個網站端口。檢查 `$R/Library/LaunchAgents` 設定，先 `plutil -lint`；Hermes 自身服務以新機安裝版本為準。確認原卷存在後在正式 `stage` 目錄 `docker compose up -d --wait`。再逐項安裝、載入已審核的 LaunchAgent，勿載入重複標籤。先驗證回環、私網 TLS、匿名拒絕、登入、唯讀查詢及備份，再開啟排程。不要讓新舊兩機同時寫入。

## 備份操作

`backup.sh`、`vault.py`、`restore-check.sh` 安裝在 `~/.local/share/webmaster/ops`。沿用登入服務 `backup.sh --due`，台北時間 03:00，每日成功才輪替，保留 30 組。需舊機既有的服務結構及 age 私鑰。備份期間避免發布與重大寫入；SQLite 使用 online backup，兩庫及各檔是各自快照，不是跨服務同一交易。暫存解密檔只應位於私有、磁碟加密的目錄。當機後檢查殘留的 `.incomplete.*`。

- `fit`、`vocab` 各自的 dump 與 roles；`sites.tar.age` 含部署環境及靜態產物；`runtime.tar.age` 含服務程式、請求狀態、用量、資料索引、維運腳本、啟動設定、Hermes 選定設定、排程、記憶、技能、外掛與資料庫、上次手動匯出的原始碼。
- 不備份 age 私鑰、Hermes `.env` / `auth.json`、Tailscale 身分、Mac 鑰匙圈、應用程式、虛擬環境、快取或完整原始附件。請分開保管私鑰與登入復原資料。這不是整機映像。
- 每次正式發布後手動執行 `python3 ops/vault.py export ops/sources.new`，核對版本後將原 `ops/sources` 改名保留，再把 `ops/sources.new` 改名為 `ops/sources`。匯出的是兩個 repo 的 **HEAD**，不是未提交內容；本機服務檔及狀態則每天直接備份。沒有自動 pull、push 或部署。

```bash
cd ~/.local/share/webmaster
bash ops/backup.sh
# 將 STAMP 換成實際時間戳，從指定備份還原到斷網、暫時性的 PostgreSQL
bash ops/restore-check.sh "$STAMP"
# 另存到不同掛載磁碟；只複製加密檔和校驗表，不複製解密金鑰
python3 ops/vault.py copy "backups/$STAMP" "/Volumes/外接硬碟名稱"
```

請另備份解密私鑰，定期從第二顆磁碟實做還原。外接副本不跟著主機自動輪替。下載公開程式時，先核對可信任的 commit，避免用不明復原腳本處理私鑰。

## 執行環境與發布

專用環境位於 `~/.local/share/webmaster/envs/`，基底為 pyenv CPython 3.12.9，不可移除基底。Garmin：psycopg 與 psycopg-binary 3.3.10、typing-extensions 4.16.0；FSRS：fsrs-rs-python 0.9.3；ai-usage：只用標準函式庫。執行時不透過 uv，環境不隨備份搬機。先安裝 pyenv 3.12.9、uv，再執行 `bash ~/.local/share/webmaster/ops/setup-envs.sh`，新環境要能下載 wheel。可指定 `UV_BIN`；檢查失敗時先停止相關服務並將有問題的環境另存，再重建，不要直接覆蓋。

用量儀表板的 LaunchAgent 應直接以 `~/.local/share/webmaster/envs/ai-usage/bin/python` 執行。更換設定後，比對 `launchctl print "gui/$(id -u)/local.webmaster.ai-usage"` 的 program 與 PID，並以 `lsof -nP -iTCP:18765 -sTCP:LISTEN` 確認同一程序提供服務。另測本機及私人 HTTPS 頁面可正常讀取資料、無身分的代理請求回應 403；只看 plist 不足以確認已切換。

### 手動發布與回復

工作目錄 `cd ~/.local/share/webmaster`；兩個 repo 在 `~/Desktop/webmaster/` 下並列，先各自 `npm ci`。部署工具來自 Fit Log `automation/recovery/`：`build.sh` 放到 `stage/`，`release.py`、`setup-envs.sh`、`backup.sh`、`vault.py` 放到 `ops/`。兩個 Caddy 共用唯讀掛載 `./web:/srv:ro`，各自 root 限 `/srv/daily-vocab` 及 `/srv/fit-log`、`/srv/family`，不得掛載整個 stage。舊版單站掛載需同步調整 Compose、Caddy，驗證後只重建兩個 web 容器。

**首次拆分家人網址**：先保留現行前端、`fit.Caddyfile`、開帳與發布腳本和可還原備份。在服務目錄外用 `rebuild.sh` 產生三個目錄，先 `validate` 及隔離測試；將 `family.caddy` 內容放在 `fit.Caddyfile` 的 `/fit-log/*` 規則前，`caddy validate` 後再套用。鎖定發布，安裝 `web/family/` 及新版 `web/fit-log/`（保留舊雜湊資產），只重建 `fitweb` 使單檔掛載生效；同步 `ops/release.py` 和 `ops/family_account.py`，核對兩入口、API、PWA 與舊書籤。若失敗，復原先前檔案、路由與腳本並重建 `fitweb`。首次轉換不能用已要求三個目錄的 `publish` 直接升級；缺少 `family/` 的舊槽不適用新版 `rollback`。

- `bash stage/build.sh check`：先檢查現行服務，再跑測試、Fit Log 型別檢查、獨立建置，驗證檔案、同源設定與雲端引用，不切換。
- `bash stage/build.sh publish`：重做檢查，保留舊版 Fit Log 雜湊資產，更新 Daily Vocab 快取版號，每站各自以 macOS 目錄交換切換，並非三個目錄的單一交易。驗證 HTTP 內容及 Auth，檢查拋錯會交換回去。斷電或強制中止需人工核對三個 `release.txt`，初版可能沒有這個檔案。
- `bash stage/build.sh status`：列出 `stage/rollback/` 交換槽；`bash stage/build.sh rollback "$ID"` 使用輸出的完整槽號，交換 Daily Vocab、Fit Log 與家人版三個目錄，重複同一指令可再切回。需現行檔案與服務仍可通過檢查；若已損毀，先依還原流程隔離修復。不回滾資料庫、API 或排程。網站資料卷與回滾目錄必須在同一檔案系統，槽不自動清除，注意空間。
- 發布與備份共用鎖，勿同時跑來源匯出。正式發布後核對私網 HTTPS、匿名存取拒絕、登入和主要功能，再手動更新來源快照及備份。

## InBody+（私有站）

主帳號和家人各自設定捷徑金鑰，亦可在身體頁直接選圖。兩個入口辨識成功即入帳、顯示回條；若有誤直接點量測紀錄修改。不使用 Garmin 金鑰或飲食模型。新建站在 family.sql 後安裝 inbody.sql；舊版先處理遺留草稿，再重套 inbody.sql 並同步更新 API 與前端。還原既有備份確認 fit_inbody 角色、私有 schema、Vision 執行檔、Tesseract 與捷徑的 HTTPS 站址。見[設定與部署](../INBODY.md)。
