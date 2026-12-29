# InBody+ 分享圖 → Fit Log（Mac 私有站）

**量測後分享一次，不是背景同步。** 不讀 Apple 健康，尤其不把淨體重當作骨骼肌重。主帳號、家人各自配對；辨識不核對姓名，請只傳自己的圖。

## iPhone 第一次設定

1. 連上 Tailscale，在 Safari 登入自己的 Fit Log → 設定（家人版：帳號設定）→ InBody+ 捷徑。產生並複製金鑰，不要傳給他人。每帳號一把；重發會立即作廢舊金鑰。
2. 點「下載 iPhone 捷徑」，開啟下載的 `.shortcut`，依提示貼上金鑰並加入。若沒看到問題，在「捷徑」編輯 Fit Log InBody，填入第一個「文字」動作。捷徑會保存這把金鑰，可能透過 iCloud 同步，請勿轉傳。裝置遺失請點「停用捷徑」。
3. 在 InBody+ 選擇分享完整四圖的**一張圖片**（繁中、公斤，含日期、FitScore、體重、骨骼肌重、體脂肪率）。點「Fit Log InBody」，第一次允許傳到自己的私有站，核對回條。也能從「照片」分享存下來的圖。辨識成功就存入，不必再開網站確認。回條會列出日期與數值。如果有誤，進「身體 → 紀錄」點該列修改或刪除。
4. 不想設定捷徑、分享選單未提供圖片或安裝不成功：前往「身體 → 匯入 InBody+ 分享圖」直接選檔，不需要捷徑金鑰。

手動建捷徑時：勾選「顯示於分享表單」、只收影像；文字（個人金鑰）→ 轉換影像（捷徑輸入、PNG、關閉保留中繼資料）→ 取得 URL 內容（本站 HTTPS origin 加 `/api/nutrition/inbody/share`，POST，標頭 `X-Fit-Key` 選「文字」結果，要求本文選「檔案」並指定轉換後的影像，不是表單或 JSON）→ 顯示結果。切勿將金鑰放入網址。

## 資料規則

- 一次一張 PNG / JPEG，最多 10 MiB、1200 萬像素。全圖送至自己的 Mac；圖片和原始辨識文字不存檔，不送辨識 API、模型或排程。只取日期區間終點與四個標題下箭頭右側的值；不是歷史曲線、最高值或變化量。終點應是這筆量測日，請核對。
- Apple Vision 讀繁中欄位，Tesseract 交叉核對日期及四組首末數字；需符合日期、單位、欄位順序及合理範圍。若第一輪解析失敗，會更換圖片尺寸，最多再讀兩次完整圖片。不拆猜連在一起的數字，不跨次拼接；辨識完整且數值通過檢查就直接寫入，包含過去日期、重讀成功、只有單一引擎可讀或兩者結果不同的量測。後三者以通過檢查的完整結果為準，新增或補分時回條附提醒；兩個引擎都讀得出但不一致時採 Vision，不逐欄挑值。無法判讀、未來日期、超出範圍或單位不符不存入。
- 主站及家人版、捷徑及網站選圖都直接處理，不產生草稿。不同日期或同日不同量測直接新增；日期、體重、骨骼肌重、體脂率與分數均相同不重複新增。日期與三項量測唯一相符時只補空白 FitScore。已填分數不同或多筆相符時不改舊紀錄，回條標示未寫入的辨識值。更正請直接點紀錄，不要重傳不同數字來覆蓋。
- `/api/nutrition/inbody` 用 GoTrue Bearer，POST 另驗同源：GET 只查捷徑設定（舊快取相容欄位 `pending` 固定空陣列），POST 原圖或 JSON `issue/revoke`。`/share` 只收 POST 原圖與個人金鑰、回純文字，不能瀏覽其他資料。每次寫入前在交易內複核金鑰；私有 `inbody.devices` 只存 SHA-256 摘要、帳號及最近使用時間。主機管理員與加密備份仍可存取。`/shortcut` 是未配對的簽名範本。401 檢查金鑰或登入，422 按提示檢查是否收到圖片、尺寸、格式、日期或指定欄位（既有捷徑不需重裝），429 稍後再傳，斷線或 503 先核對再決定是否重送。

## 首次部署、還原

先備份並在還原副本演練。私有庫在 `family.sql` 後由庫主執行 `adapters/local-postgres/inbody.sql`（交易、還原函式版本檢查、限制 `fit_inbody` 為私有 RPC；只允許本機容器內連線）。從舊版升級時先停止匯入，舊草稿若未清空則中止，不可逕行刪除。以相同庫主重套此 SQL，保留配對、量測和舊版空表，僅替換 RPC；同步更新 API 和前端，既有捷徑及金鑰不變。還原本版資料庫不必重裝。PostgREST 只暴露 public；API 沿用 loopback、既有同源反代與 `FIT_ORIGINS`，不要開公網。保留原本飲食服務依賴，另需 macOS Vision、Swift 編譯器、`/opt/homebrew/bin/tesseract`（eng）及 Pillow。從 `automation/fitfood`，用私有暫存目錄 `$OUT`、實際 HTTPS origin `$ORIGIN`（含埠、無尾斜線）產生：

```sh
umask 077
xcrun swiftc -O vision.swift -o "$OUT/vision"
python3 -B build_shortcut.py "$ORIGIN" "$OUT/template.shortcut"
shortcuts sign --mode anyone --input "$OUT/template.shortcut" --output "$OUT/fitlog.shortcut"
python3 -B -m unittest test_inbody
```

只有範本含站址、沒有個人金鑰或圖片；不要把部署產物提交到 Git。選用實圖測試：在隔離目錄把 vision 放在 inbody.py 旁，設定 `FIT_OCR_LOCAL_IMAGE` 為私有樣本路徑。連同 `webapi.py`、`inbody.py`、`vision.swift`、`build_shortcut.py`、vision（700）、fitlog.shortcut（600）更新 `fit-api/`，重啟 API 後發布同源前端。檢查匿名 GET/POST 401、捷徑下載位元組、帳號隔離、補分與重送，在 iPhone 實測。換網址要重簽並重新安裝；換機檢查二進位相容性、依賴與資料庫角色。升級前另存 `pg_get_functiondef('inbody.request(jsonb)'::regprocedure)`，若切回前版，同步回退 RPC、API 與前端，保留已擴充的資料和備份，不刪量測。
