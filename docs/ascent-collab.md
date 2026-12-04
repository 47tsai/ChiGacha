# Ascent 協作抓連結（Android）

> 結論：**不要把 Ascent 的程式碼併進 ChiGacha**。Ascent 是 AGPLv3，併入會讓整個
> App 被迫改 AGPL 授權釋出。正確做法是兩個 App 協作：Ascent 負責抓連結，
> ChiGacha 負責讀連結、抓取、合併、匯出。

## 為什麼不用嵌程式碼

- Ascent（`~/workspace/zzz-gacha-app/ascent/`，v2.5.0）：Flutter + Rust，
  授權 GNU AGPLv3。直接引用其 Rust/Dart 程式碼會觸發 copyleft。
- Ascent 抓到連結後，本來就會把連結**複製到剪貼簿**
  （`lib/main.dart`、`lib/foreground/connect.dart` 皆用 `Clipboard.setData`），
  不需要額外寫分享 Intent。
- ChiGacha 網頁版已有「從剪貼簿貼上」按鈕（`web/index.html`，用
  `navigator.clipboard.readText()`），一鍵貼上 Ascent 複製的連結。

## 操作流程（POCO F9 Ultra 已實測成功）

1. Ascent：開無線偵錯 → 配對（6 位配對碼）→ 連線。
   連不上時：logbuffer 調到 1M、關省電／靜音、配對憑證失效就重置配對。
2. 開絕區零 → 進調頻紀錄頁 → Ascent 通知跳出連結 → 點複製。
   抓到的就是 `https://gs.hoyoverse.com/nap/event/e20230424gacha-v3/index.html?...authkey=...`
   的頁面連結（本身不含抽卡記錄，重點是裡面的 authkey）。
3. 開 ChiGacha 網頁版 → 按「從剪貼簿貼上」→「解析連結」→「開始抓取全部」。
   ChiGacha 解析 authkey 後打官方 `getGachaLog`，四池分頁抓完 180 天，
   再跟舊檔合併（id 去重，舊紀錄優先保留）。
4. 匯出 UIGF v4 存檔。下次有新抽再重複 1–3 步，用「只抓新增（增量）」即可。

## authkey 注意事項

- authkey 約一天過期，抓連結與抓取要連續做；過期報 retcode -101 時，
  提示重抓連結，不要重試。
- authkey 只留在使用者自己的裝置記憶體，不寫入檔案、不送第三方。
  網頁版打官方 API 若被 CORS 擋下，走自己部署的 Cloudflare Worker 轉發
  （`web/worker-proxy.js`），絕不用公開第三方 proxy。

## 桌面版同一條路

- 上游 HoYo.Gacha 桌面版本來就有手貼連結模式：前端
  `app/pages/Gacha/components/ManuallyUrl/Dialog.tsx` → 後端
  `business_from_dirty_gacha_url`（`GachaUrl::from_dirty`，會先打一頁驗證
  UID 一致）。Ascent 複製的連結直接貼進這個對話框即可，不需要讀 PC 快取。
- 因此桌面版不需要新寫 Rust：把「手貼連結」做成 Ascent 用戶的主要入口，
  並在 UI 寫明 Ascent 操作步驟即可。Rust 建置須在有 cargo 的機器上做，
  本機環境無 cargo，未在此編譯驗證。
