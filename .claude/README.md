# Fit Log 的 AI 助理設定與排程

| 路徑 | 內容 |
|---|---|
| [fit-log-instructions.txt](fit-log-instructions.txt) | 合併版操作指示，包含直接入帳、失敗時的 JSON 格式、分析與月報。公開版以 `<FIT_LOG_USER_ID>` 代替本人帳號。 |
| [skills/fit-log-food/SKILL.md](skills/fit-log-food/SKILL.md) | 飲食紀錄：依照片與文字估算熱量與營養素，寫入 `food_logs`／`food_gaps` |
| [skills/fit-log-monthly-report/SKILL.md](skills/fit-log-monthly-report/SKILL.md) | 月報：唯讀查詢，整理訓練、Cycle、身體組成與飲食 |
| [schedules/fit-log-garmin.md](schedules/fit-log-garmin.md) | 將每日 Garmin 健康摘要存入 Fit Log 私有資料表，補查近日缺漏 |
| [schedules/fit-log-monthly-report.md](schedules/fit-log-monthly-report.md) | 每月 1 日台北時間 07:53 自動產生月報的排程定義 |

資料夾沿用 `.claude/` 是因為 Claude Code 會自動載入這裡的 skill；內容本身不限定平台，任何 AI 助理都可以依這些檔案執行。

## 目前的執行平台

排程與 skill 可能在不同 AI 平台之間切換。這一節是「目前由哪個平台執行」的唯一紀錄，其他文件只寫「排程月報」並指向這裡；換平台時只改這一節。

| 項目 | 目前平台 | 其他平台的狀態 |
|---|---|---|
| Garmin 每日同步 | ChatGPT 與月報共用每日 07:53 任務 | Garmin by Geekist 唯讀，Supabase 限定匯入函式 |
| 月報排程 | ChatGPT 每月 1 日同步後執行 | Claude：有一個停用中的排程，內容是否已同步見下方同步表；啟用前須填入本人帳號 UUID |
| 飲食紀錄（對話直接寫入） | 任一已連接 Supabase 的 AI 助理 | — |
| 網站「AI 辨識」 | 使用者複製指示交給 AI 助理 | 直接入帳，只有確認新增失敗的品項可回貼草稿 |

## 正本與同步

本 repo 是各平台的正本。合併版操作指示與排程的私人副本才可將 `<FIT_LOG_USER_ID>` 換成已核對的本人帳號。Garmin 來源識別碼同樣只在私人排程填入，公開版使用 `<GARMIN_PROFILE_ID>`。除此之外，副本只允許 frontmatter 引號寫法與排程「平台差異」段落不同。skill 不含 UUID，範例中的 `<user_id>`、`:uid` 只在執行時代入，不寫進副本。先改 repo 並合併，再更新各平台副本，最後記錄同步日期。修改 repo 不會自動更新各平台帳號裡的副本。

| 副本 | 對應檔案 | 最後同步 |
|---|---|---|
| ChatGPT 私人操作指示 | fit-log-instructions.txt | 2026-12-18（已核對公開版，私人帳號以占位符代替） |
| ChatGPT Garmin 每日同步 | schedules/fit-log-garmin.md | 2026-12-19（已核對共用任務與去識別化備份） |
| ChatGPT 月報排程 | schedules/fit-log-monthly-report.md | 2026-12-19（已核對共用任務與去識別化備份） |
| Claude 月報排程（停用） | schedules/fit-log-monthly-report.md | 待同步 |
| Claude 帳號 skill：fit-log-food | skills/fit-log-food/SKILL.md | 2026-12-18（舊版，直接入帳與失敗草稿規則待同步） |
| Claude 帳號 skill：fit-log-monthly-report | skills/fit-log-monthly-report/SKILL.md | 2026-12-18（帳號內舊的 fit-log-weekly-report 應刪除） |

## 飲食紀錄

對話和網站「AI 辨識」採用相同順序。先查重、直接寫入、回讀驗證。只為新增失敗且確定未入帳的品項產生 JSON。結果不明先回查，成功或待確認的品項都不得回貼。網站複製的指示見 `src/domain/foodDraft.ts`，只包含選取日期和通用操作規則，不帶入私人帳號。

GitHub 不執行排程，也不儲存個人報告。
