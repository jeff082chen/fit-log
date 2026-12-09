# 給 Claude 的設定

| 路徑 | 內容 |
|---|---|
| [skills/fit-log-food/SKILL.md](skills/fit-log-food/SKILL.md) | 飲食紀錄：依照片與文字估算熱量與營養素，寫入 `food_logs`／`food_gaps` |
| [skills/fit-log-weekly-report/SKILL.md](skills/fit-log-weekly-report/SKILL.md) | 週報：唯讀查詢，整理訓練、Cycle、身體組成與飲食 |
| [schedules/fit-log-weekly-report.md](schedules/fit-log-weekly-report.md) | 每週一早上自動產生週報的排程定義 |

## 與帳號版本的關係

兩個 skill 實際使用的是存在 claude.ai 帳號裡的版本（在任何對話都能用）；這裡的檔案是它們的正本與備份。兩者內容必須一致，差異只允許 frontmatter 的引號寫法。修改流程：先改這裡的檔案並合併，再請 Claude 用 skill 審核卡把同樣的修改存回帳號，最後比對兩邊內容。

2026-12-09 比對結果：兩個 skill 的帳號版本與本儲存庫內容一致。
