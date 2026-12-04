# ChiGacha — 架構評估與實作計畫

> 目標：以 HoYo.Gacha 為底，改成同時兼容電腦、網頁、手機版的抽卡紀錄 App。
> 支援原神 / 崩壞：星穹鐵道 / 絕區零。重點是**抓包取得連結**（不是只做紀錄顯示），
> 抓到 gs 連結後要能讀取、翻頁抓完 180 天、合併舊檔。
> 狀態：架構評估完成；Fork 尚未建立（見 §0）；程式碼尚未推上任何遠端，全部在
> `~/workspace/zzz-gacha-app/` 本機，main 零推送。

## 0. 倉庫決策（2026-12-05，齊定案）

- **直接 Fork 上游，不要開全新空倉庫**：保留上游歷史、授權（MIT OR Apache-2.0），
  以後可用 GitHub 上游同步追更新。
- 目標位置：`47tsai/HoYo.Gacha`（fork 自 `lgou2w/HoYo.Gacha`）。
- **Fork 執行結果：失敗，未建立。** 2026-12-05 以 GitHub MCP `fork_repository`
  執行（已獲授權確認），回傳 `403 Resource not accessible by integration`
  （`POST https://api.github.com/repos/lgou2w/HoYo.Gacha/forks`）。
  原因是 Muse 的 GitHub App token 沒有 fork 權限；重試同一呼叫不會成功。
  驗證：fork 後再次搜尋 `HoYo.Gacha user:47tsai` 為 0 筆，讀 `47tsai/HoYo.Gacha`
  回 404。**不要用「開新倉庫再推上游內容」代替**——那會失去 fork 關係與上游追蹤，
  也違反齊「直接 Fork」的定案。
- 2026-12-05 齊說「不然你自己載下來做吧」：已 clone 到
  `~/workspace/zzz-gacha-app/hoyo-gacha-upstream/`（commit f4ba5081，未改動上游），
  先在本機做，不推送。後續一次子任務回報安全檢查擋下上游程式碼處理，
  齊 2026-12-05 00:45 明確同意「好，那就改」，繼續在本機對照修改。
  **Fork 仍未建立，仍為 404；任何推送都等 Fork 建好後再走分支。**
- 分支策略（齊指示）：**絕不直接推 main**。網頁／手機版改動一律開分支
  （建議命名：`web/mvp`、`android/ascent-link`、`core/shared`），
  等架構評估完（即本文件）再動分支；合併回 main 前需齊逐項確認。

## 1. 上游 HoYo.Gacha 架構（v1.2.10，clone 檢視，未執行／建置其程式碼）

| 層 | 技術 | 位置 |
|---|---|---|
| 前端 | React 19 + Vite 8 + TypeScript + Fluent UI + TanStack Router/Query | `app/` |
| 後端 | Tauri 2.11 + Rust | `tauri/src/` |
| 包管理 | pnpm workspace，Node ^22 | `package.json` |
| 資料庫 | SQLite 檔 `HoYo.Gacha.v1.db`（放執行目錄，v0 有遷移流程） | `tauri/src/database/` |
| 授權 | MIT OR Apache-2.0（可 fork 改作，須保留授權聲明） | `LICENSE-MIT` / `LICENSE-APACHE` |

### 1.1 核心抓取鏈（可共用的部分，重點）

```
遊戲內開抽卡紀錄 → Chromium 快取 → DirtyGachaUrl → ParsedGachaUrl
→ GachaLogsScraper（分頁） → GachaRecord → SQLite → UIGF/SRGF/CSV 匯出
```

- **連結解析**（`crates/url_finder`）：regex 只驗 `mihoyo.com|hoyoverse.com` +
  含 `authkey`；必填 `sign_type / authkey_ver / authkey / game_biz / region / lang`。
  各遊戲取池參數名不同：原神 `gacha_type / init_type`、崩鐵
  `gacha_type / default_gacha_type`、絕區零 `real_gacha_type / init_log_gacha_base_type`。
  **注意**：絕區零 gs 頁面連結本身沒有 `real_gacha_type`，只有
  `init_log_gacha_type=2001`（UIGF 型別）與 `init_log_gacha_base_type=2`（API 型別）；
  抓取時必須自己按池補 `gacha_type` 與 `real_gacha_type`（兩者同值）。
  **ZZZ 參數差異（待實測）**：上游 `as_queries` 只送 `real_gacha_type`＋
  `init_log_gacha_base_type`，不送 plain `gacha_type`；MVP `buildApiUrl` 雙送
  `gacha_type`＋`real_gacha_type`（2026-12-04 以真實連結實測 retcode 0、
  第一頁 20 筆）。兩種目前皆無反證，待齊提供當天新連結時實測上游單參數版，
  再決定是否改為單參數（見 `web/core.test.mjs` 備註測試）。
- **端點表**（`crates/game_biz/src/api.rs`）：按遊戲 × 伺服器查表。絕區零國際服：
  `https://public-operation-nap-sg.hoyoverse.com/common/gacha_record/api/getGachaLog`；
  崩鐵聯動池另有 `getLdGachaLog`；原神另有 `getBeyondGachaLog`。
- **分頁抓取**（`crates/url_scraper/src/scraper.rs`）：`size=20` 固定、end_id 從 `"0"`
  開始迴圈、每頁取最後一筆 id 當下一頁 `end_id`、空 list 即停；**已抓完 5、10、15…
  頁才睡 500ms（即第 6、11、16 頁前睡）**；支援 `last_end_id` 增量模式
  （只收比已知最新 id 還新的，id 用字串比較；MVP 用 BigInt 比較，更嚴謹）。
  請求重試（`requester.rs`）：最多 5 次、退避 200ms→5s；**只重試 -110
  （VisitTooFrequently）與逾時**，-101（authkey 過期）與其他 retcode 直接報錯。
  MVP `requestWithRetry` 已照此規則改好（原版曾把全部網路錯都重試、-110 直接報錯，
  2026-12-05 已修正，測試覆蓋）。
  差異（有意）：MVP 不滿 20 筆就提前停，省一次空請求；上游會多打一次空頁。
- **轉換與補值**（`tauri/src/business/gacha_fetcher.rs`）：先驗 UID，再解析連結、抓取；
  絕區零有時回空的 `rank_type / item_type / item_name`，此時用內建 metadata
  以 `item_id` 查表補回（上游 issue #59/#163/#166）。語言碼有 alias 修正。
- **儲存衝突**（同一檔）：`save_to_database` 有 No / Yes / FullUpdate 三種。
  **FullUpdate 會先刪掉該池比最舊一筆還新的全部紀錄再重建——絕不能用在合併舊檔，
  否則 180 天外的舊抽會被誤刪。** 合併一律用 id 去重、舊紀錄優先（見 §4）。

### 1.2 Windows 專屬、不能直接搬到網頁／APK 的部分

- **讀 Chromium 快取抓連結**（`crates/diskcache` + `tauri/src/business/gacha_url.rs`）：
  直接讀遊戲瀏覽器核心的磁碟快取檔（`Cache_Data`），解析出 DirtyGachaUrl，
  再打一次 API 驗證並檢查各池 UID 是否一致（不一致即 `InconsistentUid` 錯誤）。
  這是整個專案最依賴作業系統的部分：要知道各遊戲安裝路徑（`game_biz/src/lib.rs`
  的 `NAP_GLOBAL_BIN / _DATA` 等）、要讀本機檔案、要解析 Chromium 快取格式。
  **網頁版完全不能用**（瀏覽器讀不到使用者電腦的檔案）；**手機版也不能用**
  （手機沒有 PC 版遊戲的快取）。
- **Tauri.toml 明訂 `platforms = ["windows"]`**，bundle 目標只有 Windows，
  依賴 WebView2。macOS / Linux 不是改一行設定就能開的：要補各平台遊戲路徑、
  快取位置、打包設定，屬於第二階段工作（見 §6）。
- **前端直接呼叫 Tauri commands**（`app/api/`）：`@tauri-apps/api`、`plugin-shell`、
  `plugin-clipboard-manager` 等。搬上網頁版時，這些呼叫要抽成介面層（見 §3），
  否則網頁版一跑就報錯。

### 1.3 匯入匯出（`tauri/src/business/converters.rs`，2562 行）

- UIGF 匯入／匯出 v2.0–v4.2；SRGF v1.0（**僅崩鐵**）；CSV **只有匯出**，
  欄位固定：`uid,gacha_id,gacha_type,item_id,count,time,name,lang,item_type,rank_type,id`。
- 匯入時 UID 不一致直接拒絕（`Owner uid of the UIGF does not match`），
  這點我們的 MVP 已沿用（§4）。
- UIGF 的 gacha_type 對照表在該檔是**原神專用**（100/200/301/302/500，
  Character2→Character）；絕區零對照上游沒有現成表，以實檔驗證為準：
  官方 API 1→UIGF 2003（常駐）、2→2001（獨家）、3→2002（音擎）、5→3001（邦布）；
  rank_type 一律 +1（API 2/3/4 → UIGF 3/4/5）。
- **桌面版手貼連結已存在，不需新寫 Rust**：前端
  `app/pages/Gacha/components/ManuallyUrl/Dialog.tsx` → 後端
  `business_from_dirty_gacha_url`（`GachaUrl::from_dirty`，先打一頁驗證 UID
  一致才存）。Ascent 複製的連結直接貼進這個對話框即可（見
  `docs/ascent-collab.md`）。本機無 cargo，未在此編譯驗證 Rust。

## 2. Ascent 架構（v2.5.0，clone 檢視，未執行／建置）

| 層 | 技術 |
|---|---|
| App | Flutter 3.9 / Dart（`lib/`，GetX、`flutter_foreground_task`） |
| 原生邏輯 | Rust（`rust/src/`），經 flutter_rust_bridge 2.13 呼叫 |
| 授權 | **GNU AGPLv3**（見 `LICENSE`） |

- **原理**：不需 Root／PC，**模擬 Android 11+ 無線偵錯的 ADB 配對與連線協定
  （ADB over TLS）**，連上後跑 `logcat` 過濾出遊戲 WebView 的抽卡連結。
  關鍵實作在 `rust/src/connect.rs`（CNXN/OPEN/OKAY/WRTE/STLS 訊息、TLS 強制、
  `A_VERSION 0x01000001`）與 `rust/src/pair.rs`（RSA 公鑰編碼、6 位配對碼配對）。
- **流程**：mDNS 找 `_adb-tls-pairing._tcp` → 通知欄回覆配對碼（6 位）與 port →
  配對憑證存 `data_folder` → `127.0.0.1:port` 連線 → 下
  `logcat | grep -E 'https://(webstatic|hk4e-api|...|gs|public-operation-hk4e|...).(mihoyo.com|hoyoverse.com|...)' | grep -i 'gacha'`。
  另有 Shizuku 路線（`shizuku_api`、`lib/foreground/shizuku_connect.dart`，
  用 `logcat -d … | tail -n 1`）與 Root 路線。
- **限制**：Android 11+ 才有無線偵錯；華為／榮耀無無線偵錯、須 PC 開通；
  Vivo／iQOO 部分版本要找客服；配對憑證失效會報 `error.pair_cert_invalid`，
  須重置配對。齊的 POCO F9 Ultra 已實測成功抓到絕區零連結。
- **授權大坑（AGPLv3）**：若把 Ascent 的 Rust/Dart 程式碼直接嵌進我們的 App，
  整個 App 須以 AGPLv3 授權釋出（含提供原始碼）。**建議做法：不要嵌程式碼，
  用「兩個 App 協作」**——使用者在 Ascent 抓到連結後，經分享／複製貼到 ChiGacha
  抓取；或在 ChiGacha 內用 Intent 開 Ascent。如此不觸發 copyleft，
  ChiGacha 可維持上游 HoYo.Gacha 的 MIT/Apache 授權。若日後決定整站 AGPL，
  須齊另外拍板。另一條路是依 Ascent 作者公開的 ADB-TLS 協定說明自行重寫
  （不抄程式碼），成本高，列為備案。

## 3. 三端共用核心設計（已實作 MVP，見 §5）

```
                 ┌─ 網頁版：React/Vite 前端（HoYo.Gacha app/ 直出）+ IndexedDB
                 │
shared core ─────┼─ 電腦版：Tauri（保留）+ SQLite + 讀快取 / 手貼連結
（web/core.mjs） │
                 └─ 手機版：Flutter 或 Tauri Mobile + Ascent 協作抓連結
```

- **共用層 `core.mjs`**（純 JS、無 DOM、無依賴，可被三端 import）：
  `parseGachaUrl` → `buildApiUrl` → `fetchAllPools`（`fetchPool` per 池）
  → `apiRecordToUigf` → `mergeRecords` → `parseImportFile` / `exportUigfV4` / `exportCsv`
  → `summarize`。與上游對照：解析規則、端點表、size=20／end_id 迴圈／
  睡眠時機（第 6、11、16 頁前）／只重試 -110 與逾時／增量 `last_end_id`，
  2026-12-05 已全部照上游行為修正（修正前差異見 git 記錄與測試）。
  另加 `applyMetadata`／`findIncomplete`：API 回空 name／rank／item_type 時
  以 item_id 查表補回，補不到的列入提醒、不讓整批抓取失敗（上游是整批報錯；
  網頁版改為警告是刻意差異，避免一次空欄位毀掉 180 天抓取）。
- **平台差異只留在轉接層**，核心不碰：
  | 能力 | 網頁版 | 電腦版（Tauri） | 手機版 |
  |---|---|---|---|
  | 取連結 | 手貼連結 | 讀 Chromium 快取（原有）＋手貼連結（新增） | Ascent 協作（Intent／複製貼上） |
  | 打 API | 瀏覽器 fetch，CORS 須經自己部署的 Worker 轉發（§3.1） | Rust reqwest 直打，無 CORS 問題 | Dart http 直打，無 CORS 問題 |
  | 存資料 | IndexedDB | SQLite（沿用 `HoYo.Gacha.v1.db`） | SQLite / Drift（Flutter） |
  | 匯入匯出 | 檔案選擇器＋下載 | 檔案對話框（原有） | 系統分享／檔案選擇器 |
- **authkey 安全**：只放記憶體與使用者自己的裝置；不寫入檔案、不送第三方。
  Worker 轉發只到官方 API 主機 allowlist，不記錄、不儲存。

### 3.1 CORS（網頁版最大坑）

瀏覽器 `fetch` 直打 `public-operation-*-sg.hoyoverse.com` 幾乎一定被 CORS 擋下
（官方 API 不回 `Access-Control-Allow-Origin: *`）。解法只有兩種：
1. **自己部署的轉發 Worker**（MVP 已附範本 `web/worker-proxy.js`）：Cloudflare
   Worker 只轉發到官方 API 主機 allowlist、只允許 `getGachaLog / getLdGachaLog`、
   不記 log、不存資料。齊本來就用 Cloudflare Workers，部署成本最低。
   authkey 只經過「齊自己的 Worker」到官方，不經第三方。
2. 桌面／手機版沒有這個問題（原生 HTTP 不受 CORS 限制）。
   **絕對不要**用公開的第三方 CORS proxy 貼 authkey。

### 3.2 其他坑

- **Tauri Mobile**：HoYo.Gacha 目前 `platforms=["windows"]`，手機版不是
  `tauri build` 就能生出來的。要評估 Tauri Mobile（Android／iOS）成熟度，
  或手機版改用 Flutter（與 Ascent 同棧、方便協作，但等於維護第二套前端）。
  決策點：先做網頁版驗證核心，手機版路線等 fork 後再定。
- **Ascent 配對流程**：無線偵錯須開開發人員選項、logbuffer 建議 256k（連結不全
  時調到 1M 以上）、省電／靜音會斷連、配對憑證失效要重置。App 內要把這段
  做成引導頁，不能只丟錯誤碼。
- **authkey 約一天過期**：抓連結與抓取要連續做；過期報 retcode -101 時，
  提示重抓連結，不要重試。
- **官方只留 180 天**：超過的舊抽官方永遠抓不回來，只能靠舊檔匯入補（§4）。
  這也是齊強調「重點是舊的」的原因。
- **metadata 補值**：絕區零 API 有時回空的名稱／星級／類型，須備一份
  item_id→名稱／星級／類型的對照表（上游 `crates/metadata`，資料是執行期
  從網路更新後 bake，非 repo 內靜態檔，無法直接抽取）。MVP 第一版改為：
  種子表 `web/metadata-nap-zh-tw.json`（64 個物品，**由齊自己的 675 抽實檔
  產生，零衝突**，只覆蓋他抽過的物品），`core.mjs` 以 `applyMetadata`
  在轉換時補值，補不到的由 `findIncomplete` 回報提醒。完整表（原神／崩鐵／
  絕區零新物品）列為第二階段，需從上游 metadata 更新器的資料來源補齊。
  另見 §3.2。網頁版另有「從剪貼簿貼上」按鈕（Ascent 複製連結後一鍵貼上）。

## 4. 匯入功能（齊補充，2026-12-05）

- 支援 **UIGF v2.0–v4.2、SRGF v1.0、CSV**。
- 匯入流程：解析格式 → **先驗 UID 一致**（檔內 UID 與庫內／帳號 UID 不同即拒絕，
  報錯要寫明兩邊不一致）→ 按 **id 去重合併** → 回報新增／跳過／總數。
- **舊的不要被新抓的蓋掉**：合併時 id 已存在即跳過，舊紀錄優先保留。
  實例：2026-06-01 的 9 抽常駐在官方 180 天外抓不到，必須由舊 675 抽檔匯入補回。
- SRGF 是崩鐵專用：絕區零／原神帳號匯入 SRGF 須拒絕並說明原因。
- CSV 匯入用 HoYo.Gacha 匯出欄位（`uid,gacha_id,gacha_type,item_id,count,time,
  name,lang,item_type,rank_type,id`）；CSV 內 UID 不一致亦拒絕。
- 匯出：UIGF v4.0（與齊實檔同結構）與 CSV，匯出後可再匯入，總數不變。

## 5. 最小可用版 MVP（已完成，未推送）

位置：`~/workspace/zzz-gacha-app/web/`

| 檔案 | 內容 |
|---|---|
| `core.mjs` | 三端共用核心（§3），純 JS 無依賴；2026-12-05 對照上游修正：-110 可重試、睡眠時機、metadata 補值掛鉤 |
| `core.test.mjs` | Node 單元測試 **15 項**（假資料，不含真實 authkey／UID） |
| `metadata-nap-zh-tw.json` | 絕區零 metadata 種子表（64 物品，齊的 675 抽實檔產生） |
| `index.html` | 網頁版 MVP：貼連結／剪貼簿貼上（Ascent）→ 四池分頁抓取（進度＋metadata 補值提醒）→ 統計／墊 → 匯出 UIGF v4／CSV → 匯入合併 → IndexedDB 儲存、最新 100 筆瀏覽 |
| `worker-proxy.js` | Cloudflare Worker 轉發範本（allowlist＋不記 log） |

另有 `docs/ascent-collab.md`：Ascent 協作流程（複製貼上、AGPL 不併碼、桌面版手貼連結已存在）。
上游 clone 在 `hoyo-gacha-upstream/`（f4ba5081，未改動）；Ascent clone 在 `ascent/`（v2.5.0，僅檢視，未改動）。

### 5.1 測試結果（皆為我自己寫的新程式碼，非上游程式碼）

- `node --test core.test.mjs`：**15 項全過**（原 11 項＋新增 4 項：-110 重試／-101
  只打一次、睡眠時機在第 6 頁前、metadata 補值＋findIncomplete、ZZZ 雙參數
  行為鎖定）。測試過程抓到 1 個真 bug 已修：metadata 補值時 entry.rank 是
  API rank，須 +1 才寫入 UIGF 欄位（否則 S 會被寫成 A）。
- 實檔回歸驗證（以齊的合併檔跑 `parseImportFile → mergeRecords → exportUigfV4 →
  再匯入`，只印總數）：匯入 675 筆、合併新增 675／跳過 0、重複匯入新增 0／
  跳過 675／總數 675、匯出再匯入 675 筆；各池獨家 310（S 6，墊 6）、
  音擎 100（S 2，墊 7）、常駐 115（S 2，墊 53）、邦布 150（S 3，墊 5），
  時間 2026-06-01 至 2026-12-02。與先前人工統計一致。
  metadata 種子表覆蓋實檔全部 64 個 item_id（缺 0 個）。
- `node --check`：`core.mjs`、inline module（`index.html` 內嵌腳本）、
  `worker-proxy.js` 語法皆通過。
- **未做的測試**：尚未用真實 authkey 打官方 API（authkey 約一天效期，
  且不應寫入測試檔）；網頁版尚未在瀏覽器實跑 CORS／Worker 轉發；
  Rust／Tauri 桌面版未編譯（本機無 cargo）。
  下一步實測須齊提供當天新抓的連結再跑，順便驗證 ZZZ 單參數版。

### 5.2 本機試跑網頁版

```bash
cd ~/workspace/zzz-gacha-app/web && python3 -m http.server 8000
# 瀏覽器開 http://localhost:8000/（直接用 file:// 開會因 ES module CORS 讀不到 core.mjs）
```

## 6. 實作順序（建議）

1. **Fork 建立**（待齊點網頁 Fork，見 §0）→ 設 upstream `lgou2w/HoYo.Gacha`，
   定期 `git fetch upstream` 追更新。
2. **分支 `core/shared`**：把 `web/core.mjs` 的邏輯對照上游 Rust 核心抽成共用模組，
   先讓網頁版能貼連結抓完 180 天（第一步驗收：與 675 抽實檔總數對上）。
3. **分支 `web/mvp`**：網頁版部署（Cloudflare Pages＋自有 Worker 轉發），
   實測 CORS 與真實 authkey 抓取。
4. **分支 `desktop/paste-link`**：Tauri 桌面版加手貼連結模式（不動讀快取邏輯），
   驗證與網頁版同一套核心。
5. **手機版路線決策**：Tauri Mobile 或 Flutter＋Ascent 協作（二選一，見 §3.2），
   另開分支；Ascent 程式碼不直接併入（AGPL 考量，見 §2）。
6. **第二階段**：macOS／Linux 遊戲路徑與打包、metadata 補值表、崩鐵聯動池
   `getLdGachaLog`、原神 `getBeyondGachaLog`、多帳號管理（上游已有，沿用）。

## 7. 未完成／待確認

- [ ] Fork `47tsai/HoYo.Gacha`（MCP 權限不足，需網頁手動 Fork，見 §0）
- [ ] 任何程式碼推送（Fork 建好、分支開好後才動；main 不直接推；本機目前零推送）
- [x] 三端共用核心對照上游修正（2026-12-05：-110 重試、睡眠時機、metadata 掛鉤；測試 15 項全過）
- [x] 匯入功能（UIGF／SRGF／CSV，UID 驗證、id 去重、舊紀錄優先；測試覆蓋）
- [x] Ascent 協作文件（`docs/ascent-collab.md`；不併 AGPL 程式碼）
- [ ] 真實 authkey 實測（需齊當天新抓的連結；同時驗證 ZZZ 單參數版）
- [ ] 瀏覽器實跑 CORS／Worker 轉發
- [ ] 手機版技術路線（Tauri Mobile vs Flutter）
- [ ] metadata 完整表（絕區零／原神／崩鐵新物品；目前只有齊的 64 物品種子表）
- [ ] macOS／Linux 支援、Rust／Tauri 桌面版編譯（本機無 cargo）
