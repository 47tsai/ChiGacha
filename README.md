# ChiGacha

以 [HoYo.Gacha](https://github.com/lgou2w/HoYo.Gacha) 為底，改成同時兼容電腦、網頁、手機版的抽卡紀錄工具。支援原神、崩壞：星穹鐵道、絕區零。

網頁版是**抽卡紀錄查看器**：三個遊戲同一套版面（UID＋歐氣稱號＋總抽數／平均出金／S 總數、標籤、統計列、限定／常駐頭像牆、池子分頁＋S 清單舊到新附墊數條）。內建三份已補好的紀錄，也能匯入 UIGF／SRGF／CSV，或貼 Ascent 抓到的抽卡連結直接讀（經自己部署的 Cloudflare Worker 轉發）。

## 現在有什麼

- `web/`：網頁版查看器（`index.html`，單頁，三遊戲共用版面；記錄列表在上面、統計在上面）。
  - `core.mjs`：三端共用核心（純 JS，無依賴），解析、抓取、轉 UIGF、合併、匯入、匯出、統計、卡池 UP／歪判定。
  - `core.test.mjs`：`node --test`，32 項全過（含三份真實檔案的總數／各池 S 數／現墊／關鍵墊數錨點）。
  - `data-genshin.json`／`data-hsr.json`／`data-zzz.json`：預設紀錄（原神 1788 抽、崩鐵 2685 抽、絕區零 3482 抽）。
  - `metadata-hk4e.json`／`metadata-hkrpg.json`／`metadata-nap.json`：名稱＋頭像種子表（由上游 HoYo.Gacha `GachaMetadata.json`＋HoYoLAB 官方圖源產生，見 `web/tools/generate-metadata.mjs`；蜃炎夢火、夢遊布的官方圖檔尚未公布，暫以首字顯示）。
  - `banners.json`：限定卡池表（上游 metadata＋手動補充，`manual: true`）。
  - `worker-proxy.js`：Cloudflare Worker 轉發範本（官方 API allowlist，不記 log、不存資料），瀏覽器直打被 CORS 擋時用。
- `ARCHITECTURE.md`：架構評估與實作計畫（部分檔案清單已舊，以本 README 為準）。
- `docs/ascent-collab.md`：Android 用 Ascent 協作抓連結的流程。

## 顯示規則

- 時間皆為台北時間：檔案原始時間為 UTC-8，顯示時 ＋16 小時換算（已用卡池開服時間驗證）。
- 墊數按池分別算；S 清單舊到新；墊數條在軟保底（保底−16）以上變紅斜紋。
- 限定池 UP／歪以「開始時間最晚、且開始時間 ≤ 抽卡時間」的卡池判定，不用 EndTime（上游 EndTime 有缺口／錯值）。
- 歐氣稱號（純顯示）：平均出金 ≤60「小歐皇」、≤70「歐氣平平」、≤80「小非酋」、>80「大非酋」。
- 原神「其他」池是 HoyoBuddy 非標準匯出（63 抽、無 S）。

## 匯入

支援 UIGF v2.0–v4.2、SRGF v1.0（崩鐵專用）、CSV。匯入前驗 UID 一致，按 id 去重，舊紀錄優先保留，絕不被新抓的蓋掉。180 天外的舊抽只能靠匯入補回來。UIGF v4 認得 HoyoBuddy 匯出的多遊戲格式（`hk4e`／`hkrpg`／`nap` 陣列，帳號層 uid 補進每筆），匯入時用種子表補名稱／類型，補不到的列入提醒、不整批失敗。

## Android 抓連結

不要把 Ascent 的程式碼併進來（Ascent 是 AGPLv3，會污染授權）。正確做法是兩個 App 協作：Ascent 抓連結（複製到剪貼簿）→ ChiGacha 貼上解析抓取。詳見 `docs/ascent-collab.md`。

## 授權與來源

本專案核心邏輯參考 HoYo.Gacha（MIT OR Apache-2.0），請保留原授權聲明。僅供個人學習交流使用，資料只存使用者本地，不收集帳密。

## 本機試跑

```bash
cd web && python3 -m http.server 8000
# 開 http://localhost:8000/（勿用 file://，ES module 讀不到 core.mjs）
```
