# Fit Log｜Garmin 已結束日同步
每日三次，時間以 automation/jobs.json 為準。與雙週報分開；本機依各帳號網頁設定逐一處理（未設金鑰跳過），只輸入各自已結束日的活動、睡眠、HRV 數字，不讀取整份帳戶或上傳原始健康資料。台北今日 D，重查 D−3 至昨天，過去 14 天若有缺列或摘要不完整則往前延伸，最早 2026-12-01。每批最多七日，以 calendarDate 合併。來源身分或日期衝突立即停止。缺值及較短摘要不得覆蓋完整紀錄。驗證後才提交，提交後獨立回讀。排程只輸出成功與失敗數，個人狀態由本人在設定頁查看。
## 資料定義

`garmin.daily` 按本人帳號及 Garmin 日曆日保存。網站健康頁限本人查詢及補匯，不開放前端直接存取資料表，原有匯出 JSON 不含 Garmin。重跑同日更新同一列，updated_at 是最後合併時間，來源未提供的欄位沿用先前值，來源刪除不會自動刪除歷史紀錄。超過 14 天的缺漏需另行補查。

duration_ms 為摘要起訖跨度，毫秒。day_ok 採至少 23 小時的篩選門檻，僅供日統計。steps 為步數，distance_m 為公尺，moderate_min、vigorous_min 為分鐘，active_kcal、total_kcal 為活動與總消耗估值。resting_hr、max_hr 為每分鐘心跳，resp_avg 為每分鐘呼吸，stress_avg 為壓力平均值，bb_low、bb_high 為 Body Battery 當日最低與最高值。sleep_s、deep_s、rem_s、awake_s 為主睡眠、深睡、快速動眼與清醒秒數，sleep_score 為睡眠分數，hrv_ms、hrv_7d_ms 為當晚與七日平均 HRV（毫秒）。
