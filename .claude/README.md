# Fit Log 的 AI 助理設定與排程

| 路徑 | 內容 |
|---|---|
| [fit-log-instructions.txt](fit-log-instructions.txt) | 指示入口；另依環境選擇轉接層。 |
| [skills/fit-log-food/SKILL.md](skills/fit-log-food/SKILL.md) | 飲食紀錄：依照片與文字估算熱量與營養素，寫入 `food_logs`／`food_gaps` |
| [skills/fit-log-biweekly-report/SKILL.md](skills/fit-log-biweekly-report/SKILL.md) | 雙週報：唯讀查詢，整理訓練、Cycle、身體組成與飲食 |
| [schedules/fit-log-garmin.md](schedules/fit-log-garmin.md) | 將每日 Garmin 健康摘要存入 Fit Log 私有資料表，補查近日缺漏 |
| [schedules/fit-log-biweekly-report.md](schedules/fit-log-biweekly-report.md) | 每兩週自動產生報告的排程定義 |

資料夾沿用 `.claude/` 是因為 Claude Code 會自動載入這裡的 skill；內容本身不限定平台，任何 AI 助理都可以依這些檔案執行。

## 目前執行方式
觸發時間、模型、推理強度、交付方式與資料環境只記在 [jobs.json](../automation/jobs.json)，本檔與其他文件不重複具體值。Garmin 同步是不經模型的腳本，雙週報與 Garmin 同步各自獨立執行；飲食助理的設定在 jobs.json 的 `nutrition`。網站與雲端副本不會自動更新。

## 正本與同步
先修改共用規則，再依 [操作說明](../automation/README.md) 手動產生所需環境的指示。禁止把兩個環境的轉接層同時載入；連線資訊及本人識別碼只存在私人環境。舊 ChatGPT、Claude 副本不代表現行排程，不應同時寫入。

## 飲食紀錄


對話和網站「AI 辨識」採用相同順序。先查重、直接寫入、回讀驗證。只為新增失敗且確定未入帳的品項產生 JSON。結果不明先回查，成功或待確認的品項都不得回貼。網站複製的指示見 `src/domain/foodDraft.ts`，只包含選取日期和通用操作規則，不帶入私人帳號。

GitHub 不執行排程，也不儲存個人報告。
