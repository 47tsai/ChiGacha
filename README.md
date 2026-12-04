# ChiGacha

以 [HoYo.Gacha](https://github.com/lgou2w/HoYo.Gacha) 為底，改成同時兼容電腦、網頁、手機版的抽卡紀錄工具。支援原神、崩壞：星穹鐵道、絕區零。

重點是**抓包取得連結**，不是只做紀錄顯示。抓到 `gs.hoyoverse.com` 連結後解析 authkey，打官方 `getGachaLog` API，四池分頁抓完 180 天，再跟舊檔合併。

## 現在有什麼

- `web/`：網頁版 MVP，貼連結 → 解析 → 四池抓取 → 統計 → 匯出 UIGF v4 / CSV → 匯入合併，資料存 IndexedDB。
  - `core.mjs`：三端共用核心（純 JS，無依賴），解析、抓取、轉 UIGF、合併、匯入、匯出、統計。
  - `core.test.mjs`：`node --test`，15 項全過。
  - `worker-proxy.js`：Cloudflare Worker 轉發範本（官方 API allowlist，不記 log、不存資料），瀏覽器直打被 CORS 擋時用。
  - `metadata-nap-zh-tw.json`：絕區零 metadata 種子表（64 個物品）。
- `ARCHITECTURE.md`：架構評估與實作計畫。
- `docs/ascent-collab.md`：Android 用 Ascent 協作抓連結的流程。

## 匯入

支援 UIGF v2.0–v4.2、SRGF v1.0（崩鐵專用）、CSV。匯入前驗 UID 一致，按 id 去重，舊紀錄優先保留，絕不被新抓的蓋掉。180 天外的舊抽只能靠匯入補回來。

## Android 抓連結

不要把 Ascent 的程式碼併進來（Ascent 是 AGPLv3，會污染授權）。正確做法是兩個 App 協作：Ascent 抓連結（複製到剪貼簿）→ ChiGacha 貼上解析抓取。詳見 `docs/ascent-collab.md`。

## 授權與來源

本專案核心邏輯參考 HoYo.Gacha（MIT OR Apache-2.0），請保留原授權聲明。僅供個人學習交流使用，資料只存使用者本地，不收集帳密。

## 本機試跑

```bash
cd web && python3 -m http.server 8000
# 開 http://localhost:8000/（勿用 file://，ES module 讀不到 core.mjs）
```
