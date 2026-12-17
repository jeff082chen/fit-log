# Fit Log 的對話記錄和排程

| 路徑 | 內容 |
|---|---|
| [skills/fit-log-food/SKILL.md](skills/fit-log-food/SKILL.md) | 飲食紀錄：依照片與文字估算熱量與營養素，寫入 `food_logs`／`food_gaps` |
| [skills/fit-log-monthly-report/SKILL.md](skills/fit-log-monthly-report/SKILL.md) | 月報：唯讀查詢，整理訓練、Cycle、身體組成與飲食 |
| [schedules/fit-log-monthly-report.md](schedules/fit-log-monthly-report.md) | 每月 1 日台北時間 07:53 自動產生月報的排程定義 |

## 執行位置

正式月報由 ChatGPT 既有排程執行。GitHub 不排程，也不儲存個人報告。修改後請核對排程內文與 schedules 備份，只允許以占位符取代個人 UUID。

直接記錄餐點的操作說明與唯讀月報查詢範例保留在 skills 目錄。網站「AI 辨識」使用 src/domain/foodDraft.ts 中的獨立草稿指示。直接寫入和回貼草稿二選一，避免重複。修改 repo 不會自動更新外部帳號或其他對話的設定。
