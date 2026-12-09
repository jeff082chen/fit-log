# 排程：Fit Log 週報

這是 claude.ai 帳號裡「Fit Log」專案的排程任務的備份。排程本身存在 claude.ai，不在這個儲存庫；這裡記錄它的完整定義，排程遺失或要重建時照這份設定建立。修改排程時同步更新這份檔案。

| 項目 | 設定 |
|---|---|
| 名稱 | Fit Log 週報 |
| 時間 | 每週一 07:53（Asia/Taipei）；cron `CRON_TZ=Asia/Taipei 53 7 * * 1` |
| 執行方式 | 每次觸發在 Fit Log 專案開一個新的對話串，沿用專案的連接器（需要 Supabase） |
| 通知 | 手機推播（不寄 Email） |
| 使用的 skill | [fit-log-weekly-report](../skills/fit-log-weekly-report/SKILL.md) |
| 輸出 | 對話串裡的週報全文；另存 `/mnt/project-files/fit-log-weekly/<上週一日期>.md`（專案檔案，含個人資料，不進儲存庫） |
| 建立日期 | 2026-12-09（排程 id `trig_013hV7DrmYxuZ7mNTbgf5sFw`） |

## 提示內容（原文）

```text
產生 Fit Log 上週的週報（每週一早上的例行排程）。

1. 使用 fit-log-weekly-report skill，依它的查詢、判讀規則與回覆格式產出週報。期間是上週一到上週日（Asia/Taipei），比較期是再前一週；先用工具確認今天的台灣日期，不要猜。
2. 只讀取資料，不寫入任何資料表。Supabase 專案 id 是 pagfhiqhoxschnzwnbak。
3. 把週報全文以繁體中文回覆給使用者；同時存一份 Markdown 到 /mnt/project-files/fit-log-weekly/<上週一日期>.md（資料夾不存在就建立；/mnt/project-files 是網路掛載，路徑要加結尾斜線，寫入後約十秒再讀回確認）。這份檔案含個人健康資料，不要放進 GitHub 儲存庫。
4. 如果 Supabase 連接器無法使用、或上週完全沒有任何紀錄，直接說明原因，不要編造內容。
```

時間選 07:53 而不是整點，是為了避開整點的排程尖峰；改成其他時間不影響週報內容。
