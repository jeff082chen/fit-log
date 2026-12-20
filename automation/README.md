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

- `garmin` 是 script-only，不貼 prompt；本機私有執行目錄 `~/.local/share/webmaster/garmin-runtime/` 放 `garmin/{garmin,garmin_local}.py`，使用 uv offline 與鑰匙圈。測試 `cd automation/garmin && uv run --offline --script garmin_local.py --dry-run`。`garmin-daily.sh` 與 `garmin-renew-2027.py` 手動複製至 `~/.hermes/profiles/webmaster/scripts/`。`renew` 是私人金鑰提醒，無 Supabase 版；換金鑰另改一次性日期、檔名和指示。提醒發出後請移除或換新日期；比對器會提示舊排程失效。
- `report` 使用 `supabase/schema.sql` 的 security_invoker view 定義展開本人限定查詢。`python3 automation/check_report.py` 用本機 fit_report 唯讀 EXPLAIN，不寫資料。
- `python3 automation/render.py nutrition local` 產生完整飲食 Skill；比對後手動貼到 `~/.hermes/profiles/nutrition/skills/fit-log-food/SKILL.md`，開新對話；雲端用 `nutrition supabase`。修改共用規則後 `python3 automation/meal_prompt.py --write` 重建網站的 `src/domain/meal-prompt.txt`，不要手改產物。再跑 `npm test`、`npm run typecheck` 並個別建置網站。GitHub Pages 原有部署工作流獨立，push 前先確認。
- `fitfood/` 下 Python 檔手動複製至 `~/.local/share/webmaster/food/`，以同層 `foodenv` 安裝 requirements，stdio 入口 `food.py`，只給 nutrition 使用 `meals`、`composition`。更改工具後在該 Profile 重載 MCP 並開新對話。測試 `foodenv/bin/python food/test_food.py` 使用測試日期與回滾，序號可能遞增；`foodenv/bin/python food/test_tfda.py` 只讀公開資料。
- 食藥署[食品營養成分資料集](https://data.gov.tw/dataset/8543)，政府資料開放授權條款。手動下載 https://data.fda.gov.tw/data/opendata/export/20/csv 的 ZIP，再 `python3 automation/fitfood/tfda.py /path/to/zip` 更新本機 `~/.local/share/webmaster/tfda20.json`。索引日期不是樣品調查日期，不把樣品當成特定品牌。無外部查詢或自動下載。
