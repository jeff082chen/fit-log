# Fit Log 的 AI 助理設定與排程

| 路徑 | 內容 |
|---|---|
| [skills/fit-log-food/SKILL.md](skills/fit-log-food/SKILL.md) | 飲食紀錄：依照片與文字估算熱量與營養素，寫入 `food_logs`／`food_gaps` |
| [skills/fit-log-monthly-report/SKILL.md](skills/fit-log-monthly-report/SKILL.md) | 月報：唯讀查詢，整理訓練、Cycle、身體組成與飲食 |
| [schedules/fit-log-monthly-report.md](schedules/fit-log-monthly-report.md) | 每月 1 日台北時間 07:53 自動產生月報的排程定義 |

資料夾沿用 `.claude/` 是因為 Claude Code 會自動載入這裡的 skill；內容本身不限定平台，任何 AI 助理都可以依這些檔案執行。

## 目前的執行平台

排程與 skill 可能在不同 AI 平台之間切換。這一節是「目前由哪個平台執行」的唯一紀錄，其他文件只寫「排程月報」並指向這裡；換平台時只改這一節。

| 項目 | 目前平台 | 其他平台的狀態 |
|---|---|---|
| 月報排程 | ChatGPT 排程任務 | Claude：有一個停用中的排程，內容是否已同步見下方同步表；啟用前須填入本人帳號 UUID |
| 飲食紀錄（對話直接寫入） | 任一已連接 Supabase 的 AI 助理 | — |
| 網站「AI 辨識」草稿 | 任一 AI 助理（使用者貼上指示） | — |

## 正本與同步

本 repo 是所有平台的唯一正本。任何平台上的副本（帳號裡的 skill、排程任務內文）都必須從這裡同步，差異只允許：frontmatter 的引號寫法、排程內文在私人副本填回的本人帳號 UUID（repo 以 `<FIT_LOG_USER_ID>` 占位），以及排程指示中標明為「平台差異」的段落。skill 不含 UUID，範例中的 `<user_id>`、`:uid` 只在執行時代入，不寫進副本。修改流程：先改 repo 並合併，再更新各平台的副本，最後在下表記錄同步日期。修改 repo 不會自動更新任何平台。

| 副本 | 對應檔案 | 最後同步 |
|---|---|---|
| ChatGPT 月報排程 | schedules/fit-log-monthly-report.md | 2026-12-17（之後 repo 的排程指示已改為中立寫法，並調整 e1RM、舊計畫推定、停滯與銜接組規則，尚未重新貼上） |
| Claude 月報排程（停用） | schedules/fit-log-monthly-report.md | 待同步 |
| Claude 帳號 skill：fit-log-food | skills/fit-log-food/SKILL.md | 2026-12-18 |
| Claude 帳號 skill：fit-log-monthly-report | skills/fit-log-monthly-report/SKILL.md | 2026-12-18（帳號內舊的 fit-log-weekly-report 應刪除） |

## 飲食的兩種記錄方式

直接記錄餐點的操作說明與唯讀月報查詢範例保留在 skills 目錄。網站「AI 辨識」使用 `src/domain/foodDraft.ts` 中的獨立草稿指示。直接寫入和回貼草稿二選一，避免重複。

GitHub 不執行排程，也不儲存個人報告。
