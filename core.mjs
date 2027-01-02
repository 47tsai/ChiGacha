// ChiGacha core — 三端共用核心邏輯（純 JS、無 DOM、無依賴）
// v1.1.7 拆分：實作依用途拆到 core-shared／core-stats／core-records／
// core-fetch／core-export，站內各頁只載需要的模組；本檔保留為 facade，
// re-export 全部公開 API，舊 import 路徑（測試、Android／Windows 殼、
// summary 產生工具）不變。函式行為與拆分前逐字一致，未改統計定義、
// 資料格式、名稱、同步邏輯與儲存 key。
//
// 設計對照 HoYo.Gacha（MIT OR Apache-2.0）：
//   - 連結解析規則：crates/url_finder（regex + 必填參數 sign_type/authkey_ver/authkey/game_biz/region/lang；
//     ZZZ 用 real_gacha_type + init_log_gacha_base_type）
//   - 端點表：crates/game_biz/src/api.rs
//   - 分頁抓取：crates/url_scraper/src/scraper.rs（size=20、end_id 迴圈、
//     已抓 5/10/15 頁才睡 500ms）與 requester.rs（只重試 -110 與逾時，
//     -101 直接報錯；最多 5 次、退避 200ms→5s）
//     差異（有意）：本版不滿 20 筆就提前停，省一次空請求；上游會多打一次空頁。
//     另一差異：ZZZ 請求參數——上游只送 real_gacha_type + init_log_gacha_base_type，
//     本版雙送 gacha_type + real_gacha_type（2026-12-04 以真實連結實測 retcode 0）；
//     待齊提供新連結時再實測上游單參數版，見 core.test.mjs 備註測試。
//   - 匯入匯出：tauri/src/business/converters.rs（UIGF v2-v4.2、SRGF v1.0、CSV 僅匯出，
//     欄位 uid,gacha_id,gacha_type,item_id,count,time,name,lang,item_type,rank_type,id；
//     UID 不一致即拒絕匯入）
//   - 儲存衝突策略：gacha_fetcher.rs（FullUpdate 會刪舊資料，絕不能用在合併舊檔；
//     合併一律用 id 去重、舊紀錄優先保留）
//
// 安全規則：authkey 只存在記憶體與使用者自己的裝置，絕不寫入檔案、絕不送到第三方。
// 瀏覽器直連官方 API 通常會被 CORS 擋下，見 worker-proxy.js（使用者自己部署的轉發）。
//
// 唯一依賴是同目錄內嵌的 lz-string.mjs（Star Rail Station .dat 的壓縮格式用，
// 只在 core-export 載入）。

export { GAMES, DEFAULT_PROXY_URL, DEFAULT_SYNC_URL } from './games-meta.mjs?v=1.1.12';
export { sortRecordsDesc } from './core-shared.mjs?v=1.1.12';
export * from './core-stats.mjs?v=1.1.12';
export * from './core-records.mjs?v=1.1.12';
export * from './core-fetch.mjs?v=1.1.12';
export * from './core-export.mjs?v=1.1.12';
