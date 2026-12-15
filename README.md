# ChiGacha

以 [HoYo.Gacha](https://github.com/lgou2w/HoYo.Gacha) 為底，改成同時兼容電腦、網頁、手機版的抽卡紀錄工具。支援原神、崩壞：星穹鐵道、絕區零、鳴潮。

網頁版是抽卡紀錄查看器：首頁選遊戲，點卡片進該遊戲。分三種頁：紀錄展示、匯入分析、設定。內建四份已補好的紀錄，也能匯入 UIGF／SRGF／CSV，或貼連結直接讀（HoYo 三款貼 Ascent 抓到的連結、鳴潮貼遊戲內 Convene 連結，經自己部署的 Cloudflare Worker 轉發）。沒有抽記錄的卡池也列出來（0 抽／0 S／已墊 0 抽）。

## 現在有什麼

- repo 根目錄：網頁版查看器（GitHub Pages 直接服務根目錄；`web/` 只剩舊連結轉跳頁）。頁面分工：首頁選遊戲 → 每遊戲三頁（紀錄展示／匯入分析／設定）。原神／絕區零紀錄頁有「立刻同步」按鈕，經同步 Worker 觸發 VPS 即時抓取。
  - `index.html`：首頁，選遊戲（卡片由 `games.json` 驅動，點卡片直達各遊戲紀錄頁）。
  - `hk4e.html`／`hkrpg.html`／`nap.html`／`ww.html`：各遊戲紀錄展示頁（殼頁，只定遊戲 id，共用 `viewer.mjs`）。
  - `hk4e-import.html`／`hkrpg-import.html`／`nap-import.html`／`ww-import.html`：各遊戲匯入分析頁（匯入檔案、貼連結讀取、匯出、恢復預設，共用 `import.mjs`）。
  - `hk4e-settings.html`／`hkrpg-settings.html`／`nap-settings.html`／`ww-settings.html`：各遊戲設定頁（主題、轉發 Proxy、資料管理，共用 `settings.mjs`）。
  - `viewer.mjs`／`import.mjs`／`settings.mjs`：三種頁面的共用邏輯；`common.mjs`：共用載入與工具（遊戲包載入、localStorage、格式化）；`sidebar.mjs`：側邊欄（遊戲清單由 `games.json` 驅動，收合狀態存 localStorage）；`viewer.css`：共用樣式（chi-system tokens）；`theme.mjs`：主題切換。
  - `games.json`：遊戲註冊表（id、data／metadata 檔、三頁對照、池子顯示順序），首頁卡片、側邊欄、各頁導覽都讀它。
  - `core.mjs`：三端共用核心（純 JS，無依賴），解析、抓取、轉 UIGF、合併、匯入、匯出、統計、卡池 UP／歪判定；`orderedPools` 列出某遊戲全部池子（含 0 抽的），`summarizeGame` 直接回摘要（首頁卡片用）。
  - `core.test.mjs`：`node --test`，45 項全過（含四份真實檔案的總數／各池 S 數／現墊／關鍵墊數錨點）。
  - `data-genshin.json`／`data-hsr.json`／`data-zzz.json`／`data-ww.json`：預設紀錄（原神 1814 抽、崩鐵 3477 抽、絕區零 3482 抽、鳴潮 1442 抽）。
  - `metadata-hk4e.json`／`metadata-hkrpg.json`／`metadata-nap.json`／`metadata-ww.json`：名稱＋頭像種子表（前三份由上游 HoYo.Gacha `GachaMetadata.json`＋HoYoLAB 官方圖源產生，見 `tools/generate-metadata.mjs`；蜃炎夢火、夢遊布的官方圖檔尚未公布，暫以首字顯示。鳴潮名稱由 WuWaTracker `resonators.ts`／`weapons.ts`／`i18n/messages/zh-TW.json` 產生；共鳴者頭像取自 nanoka（hakush.in 後繼站）`static.nanoka.cc/assets/ww/UIResources/Common/Image/IconRoleHead256/`，依遊戲內資產路徑對照，31 位全有；武器圖亦取自 nanoka `static.nanoka.cc/assets/ww/UIResources/Common/Image/IconWeapon/`，依武器 item_id 對照 `T_IconWeapon{itemId}_UI.webp`，28 件全有）。
  - `banners.json`：限定卡池表（上游 metadata＋手動補充，`manual: true`）。2026-12-15 起由 VPS 每日 07:00 台北自動更新：原神卡池取 paimon.moe、崩鐵／絕區零取官方 calendar、物品名稱圖示取公開繁中資料源，merge-only 只新增不覆寫手補，有變更或衝突發 Discord 通知；寫入經同步 Worker 的 `/data/*` 端點（只認 VPS 金鑰）。`tools/generate-metadata.mjs` 已退役，重跑會洗掉手補，不要再跑。
  - `worker-proxy.js`：Cloudflare Worker 轉發範本（官方 API allowlist，不記 log、不存資料），瀏覽器直打被 CORS 擋時用。
  - `worker-sync.js`：Cloudflare Worker 同步範本。網站讀取／匯入後把紀錄交給它，由它跟 repo 現有 `data-*.json` 按 id 合併再 commit 回 GitHub（GitHub token 只存 Worker secret，寫入須帶同步金鑰）。已部署為 `chigacha-sync` Worker，轉發 Proxy 已部署為 `chigacha-proxy` 並寫成站上預設值；同步金鑰在設定頁填、只存本地，填了才自動同步。開站時本地紀錄與預設資料一律合併，別台同步的新紀錄不會被舊本地擋住。
- `ARCHITECTURE.md`：架構評估與實作計畫（部分檔案清單已舊，以本 README 為準）。
- `docs/ascent-collab.md`：Android 用 Ascent 協作抓連結的流程。

## 顯示規則

- 時間皆為台北時間：檔案原始時間為 UTC-8，顯示時 ＋16 小時換算（已用卡池開服時間驗證）。
- 墊數按池分別算；S 清單新到舊（最新在最上面），墊數在 `sPulls` 內照舊到新算好；墊數條三段色不寫死，分段從每池保底去算（黃從保底×2/3 起、紅從保底×3/4 起；保底 90 的池就是綠＜60、黃 60～67、紅≥68）。條長＝墊數／90（滿條＝90 抽），白字不影響條長；白字太長就放條子外面（依實際渲染寬度判斷，不是寫死的百分比），條子本身不超出卡片。S 清單第一條是「已墊」行，與 S 列共用同一條軌道：桌面版軌道最多 540px、窄了跟著縮（不斷點附近不溢出卡片），手機版軌道自適應卡片寬度、不超出卡片、不橫向捲動。歪的紅章固定在每列最右邊對齊，沒歪的行尾留空佔位、不顯示空圈圈。電腦版 ≥1200px 時紀錄頁改兩欄：左邊是統計（UID、歐氣稱號、總抽數、平均出金、S 總數、連 UP／連歪、角色不歪率、每角色 UP 平均、每常駐平均、武器不歪率、每武器 UP 平均；鳴潮沒有武器不歪率格）＋限定 S／常駐 S 頭像牆，右邊是 S 清單墊數條；手機維持單欄不變。
- 沒有抽記錄的卡池也會顯示（0 抽／0 S／已墊 0 抽），不會省略。
- 限定池 UP／歪以「開始時間最晚、且開始時間 ≤ 抽卡時間」的卡池判定，不用 EndTime（上游 EndTime 有缺口／錯值）。絕區零不歪池（102 角色／103 音擎）例外：復刻跟 UP 是同一池，出的 S 一律算 UP、不可能歪。不歪率只算小保底（50/50）勝率：歪的下一隻必 UP（大保底），那隻不計入分母與分子；只算真正拼 50/50 的那幾抽（與微信／HoyoBuddy 一致，原神 7 勝／15 次＝46.7%）。角色／武器不歪率與每角色／每武器 UP 平均只算主池（崩鐵 11／12、絕區 2001／2002），聯動池與絕區不歪池各有自己的保底、不計入（崩鐵角色 9 勝／22 次＝40.9%、每 UP 98.5 抽，與微信一致）。每武器 UP 平均＝武器池總抽／UP 武器數（崩鐵光錐 145、絕區音擎 35.4、鳴潮限定武器 80；原神無武器池紀錄，顯示 —）。鳴潮限定武器池 100% 當期、不會歪，沒有 50/50 可拼，武器不歪率那格直接刪掉（不留「—」佔位）。連歪＝連續輸掉小保底的次數，大保底 UP 不打斷（崩鐵 6 連歪、原神 5 連歪，與微信一致）。連 UP＝連續贏下小保底（50/50 勝）的次數，大保底 UP 屬於前一組歪、不計入（原神 3 連 UP，與微信一致；崩鐵 4 連 UP、絕區 3 連 UP，鐵／絕微信小程式是照連續出金算，數字不同）。
- 歐氣稱號（純顯示）：看角色池每 UP 平均（含現墊，與頁面顯示的每 UP 平均同一數字），分段是理論期望的絕對偏移、浮動計算不寫死（期望：原／鐵／絕 93.4、鳴潮 81.2）：≤期望−10「小歐皇」、≤期望+10「歐氣平平」、≤期望+25「小非酋」、>期望+25「大非酋」。
- 原神「千星奇遇」池是 HoyoBuddy 非標準匯出（89 抽、3 金不算 S）。
- 鳴潮：每池硬保底 80 抽（新手池 50 抽內必出 5 星共鳴者），限定共鳴者 50/50、限定武器 100% 當期；「每常駐平均」是兩個常駐池（共鳴者＋武器）合併計算。限定武器卡池表暫缺（5 星武器 resourceId 無可靠來源），限定武器 S 目前判 unknown、不誤判為歪；卡池表只到 2025-02-12（洛可可／今汐復刻），之後的新卡池要再補。共鳴者頭像取自 nanoka（`static.nanoka.cc/assets/ww/UIResources/Common/Image/IconRoleHead256/`，31 位全有）；武器圖取自 nanoka（`static.nanoka.cc/assets/ww/UIResources/Common/Image/IconWeapon/`，依武器 item_id 對照，28 件全有）。

## 新增遊戲（以後擴充用）

池子與遊戲的結構沒有寫死三款，新增遊戲只要加資料與設定：

1. `core.mjs`：`GAMES` 加一款（id、名稱、端點、標準池 `pools`）；`POOL_LABELS` 補各池名稱、`HARD_PITY` 補各池保底數；限定池進 `LIMITED_CHAR_POOLS`／`LIMITED_WEAPON_POOLS`，常駐池進 `PERMANENT_POOLS`（沒有就留空陣列，統計會顯示 —）。
2. `games.json` 加一筆：`{ "id", "page", "data", "meta", "pools" }`（`pools` 是池子顯示順序；沒列出的池會自動補在最後，紀錄裡的新池也不會消失）。
3. 放上預設紀錄 `data-*.json`（UIGF v4）與名稱／頭像種子表 `metadata-*.json`（見 `tools/generate-metadata.mjs`）。
4. 複製三份殼頁（紀錄／匯入分析／設定，如 `hk4e.html`／`hk4e-import.html`／`hk4e-settings.html`），改 `window.CHIGACHA_GAME`、`<title>`、副標題三處。
5. 首頁卡片與側邊欄會自動出現；`node --test core.test.mjs` 要全過。

## 匯入

支援 UIGF v2.0–v4.2、SRGF v1.0（崩鐵專用）、CSV。匯入前驗 UID 一致，按 id 去重，舊紀錄優先保留，不被新抓的蓋掉。180 天外的舊抽只能靠匯入補回來。UIGF v4 認得 HoyoBuddy 匯出的多遊戲格式（`hk4e`／`hkrpg`／`nap` 陣列，帳號層 uid 補進每筆），匯入時用種子表補名稱／類型，補不到的列入提醒、不整批失敗。鳴潮連結讀取：貼遊戲內喚取紀錄頁的 Convene 連結（帶 svr_id／player_id／record_id），POST 到國際服 `gmserver-api.aki-game2.net/gacha/record/query`（國服 `.com`；做法對照 Solaris Record），連結約 10–20 分鐘過期、官方只留 6 個月；一池一次回傳全部紀錄，不用分頁。Kuro API 不回 id，id 按站內約定合成（UTC 毫秒＋池號＋池內時間順序 5 位），重抓時按同池、同時間、同 item_id 配對去重。聯動池 10 的 API 型別未驗證、新旅池 8／9 站內無池設定，暫不抓，實測有真實連結時再補。WuWaTracker 原生匯出格式（`{data: [[cardPoolType, [...]], ...]}`）也不支援直接匯入，需先轉成 UIGF v4（見 `data-ww.json` 的轉檔方式：時間 UTC 減 8 小時存檔、id 為 UTC 毫秒＋池號＋num）。

## 匯出

下載統一走 `core.mjs` 的 `triggerDownload`：a 元素先 append 進 `document.body` 再 `click()`（有些手機瀏覽器／WebView 對不在 DOM 裡的 a 點了也沒反應，2026-12-07 實測絕區零與 UIGF 匯出按鈕在手機上都點了沒反應），點完立刻移除，blob URL 延後 1000ms 才 revoke；各匯出按鈕都包 try/catch，失敗時在頁面顯示錯誤訊息、不靜默失敗。

匯入頁的「匯出 UIGF JSON」是 ChiGacha 自己的 `{info, list}` 格式；原／鐵／絕另有「匯出 HoyoBuddy 格式」按鈕（鳴潮沒有），匯出檔與 HoyoBuddy v1.19.0 的匯出檔格式、欄位、結構一模一樣：`{info: {export_timestamp, export_app: 'Hoyo Buddy', export_app_version: 'v1.19.0', version: 'v4.0'}, hk4e|hkrpg|nap: [{uid, timezone: 0, list}]}`，每筆只留原檔欄位（原神／絕區零 6 欄、崩鐵再加尾欄 `gacha_id: ''`；絕區零兩欄型別寫官方型別 1/2/3/5、rank 照原值寫），檔名 `{uid}_hoyo_buddy_gacha_log_export_uigf_v4_0_0_{隨機4碼}.json`，2 空格縮排、無結尾換行。匯出內容就是網站顯示的數據（含補過的占位抽、修正過的日期），順序不重排。`exportHoyoBuddy`／`exportHoyoBuddyText`／`hoyoBuddyFilename` 在 `core.mjs`，測試含三份真實檔案與原檔逐筆對照。原神另有「匯出 Paimon.moe 格式」按鈕，匯出檔是 paimon.moe 的本地備份檔（`paimon-moe-local-data.json`），與範例備份檔格式、欄位、結構一模一樣：`{ar, characters, collectables-updated, converted, info, list, locale, update-time, weapons, wish-counter-character-event, wish-counter-setting, wish-counter-standard, wish-uid, wl}`；list 每筆 12 欄（uid／gacha_type／item_id（永遠空字串）／count／time／name（簡體）／lang（zh-cn）／item_type（簡體角色／武器）／rank_type／id／_isoTime／uigf_gacha_type，400 池寫 301）；時間由站內 UTC 存檔加 8 小時回伺服器時間；計數器演算法照 paimon.moe 原始碼（processWishes）重算，拿範例檔驗證過——角色池 716 筆、常駐池 189 筆的 pity／rate／保底狀態與範例檔存的完全一致；千星奇遇（1000 池）paimon.moe 沒有此池，不匯出（1814 抽匯出 1725 筆）。已知限制：HoyoBuddy 匯出檔把 400 池也寫成 301，站上數據無法區分兩池，範例檔證明其中 320 筆其實是 400 池——計數器不受影響（paimon.moe 本來就把 400 併進 301 算），只影響 list 的 gacha_type 顯示；真要修應以範例檔為準改站上數據，須齊確認。名字與 slug 的對照表在 `paimon-items.json`（item_id → {slug, name}），卡池 4 星 UP 名單（up4）已補進 `banners.json`（取自 paimon.moe 的 banners.js）。檔名 `paimon-moe-local-data.json`，緊湊 JSON、無結尾換行。`exportPaimonMoe`／`exportPaimonMoeText`／`paimonMoeFilename`／`paimonComputeCounter`／`paimonBannerPeriods` 在 `core.mjs`，測試含站內真實檔案（1725 筆、計數器與範例檔對照）。鳴潮另有「匯出 WuWaTracker 喚取紀錄」按鈕，匯出檔與 WuWaTracker 現行站（v4.8.34）的匯出檔格式、欄位、結構一模一樣：{`siteVersion: 'v4.8.34', version: '0.0.2', date, playerId, pulls: [...]`}，每筆 7 欄（cardPoolType／resourceId／qualityLevel／name／time／isSorted／group），pulls 平坦、不分池，全域按 time 降序（同時間 pool 升序、group 降序）；group 是同一 (pool, time) 內按 (time, id) 升序的第幾抽；時間由站內 UTC-8 存檔加 8 小時回 UTC（ISO `+00:00`）；名字是英文（站方按英文名找圖與顯示，繁中名會顯示 `domain.name.items.<繁中名>`、圖變「*」），對照表在 `core.mjs` 的 `WW_EN_NAME`（58 個物品：46 個取自舊站方檔、12 個取自巴哈 3.8 版官方中英對照表）；resourceId 照站方寫法，Camellya／Encore／千古洑流寫 null、其餘寫數字；聯動池 10 的 cardPoolType 未經 WuWaTracker 實測確認。檔名 `wuwatracker-pulls_{uid}.json`（站方只認這個開頭，`{uid}_{YYYY-MM-DD}_wuwatracker-pulls.json` 會被匯入擋下），2 空格縮排、無結尾換行。`exportWuWaTracker`／`exportWuWaTrackerText`／`wuwaTrackerFilename`／`wwExportResourceId`／`wwExportName` 在 `core.mjs`，測試含站內真實檔案 1442 抽與站方檔形狀對照。另有「匯出 WuWaTracker 設定檔」按鈕，匯出檔與現行站（v4.8.34）的匯出設定檔格式、欄位、結構一模一樣：單一 profile 物件 `{id, siteVersion: 'v4.8.34', version: 2, achievements: [], items: [], todos: [], createdAt}`，createdAt 是匯出當下時間；檔名 `{uid}_{YYYY-MM-DD}_wuwatracker-profile_{HH}_{隨機4碼}.json`，緊湊 JSON、無結尾換行。WuWaTracker 設定頁只有兩個匯入入口：匯入設定檔（對這個檔）、匯入喚取紀錄（對 pulls 檔）；喚取紀錄檔裡沒有 playerId，是掛在目前啟用的設定檔上，所以要先匯設定檔再匯喚取紀錄，否則會報 active profile ID 無效、改成 Guest。先前 0.0.2 data 陣列格式（`{data: [{playerId, ..., queryArgs}], version: '0.0.2', lastUpdated, syncVersion: 0}`）是 v4.0 時代的 profiles 備份，現行站已改成這個單一物件格式，不再出。`exportWuWaTrackerProfile`／`exportWuWaTrackerProfileText`／`wuwaTrackerProfileFilename` 在 `core.mjs`。絕區零另有「匯出 zzz.rng.moe 格式」按鈕，匯出檔與 zzz.rng.moe 的備份檔格式、欄位、結構一模一樣：`{version: 1, game: 'zzz', data: {actionIdx, profileIdx: 2, profiles: {'1': {name: 'Default', id: 1, bindUid, stores: {'0': {identityHash, gachaBanners, gachaTypes, items, lastManualImportUid: 0, share, itemAppend, flags, ambiguousPullCount, scheduleFingerprint}, '1': {itemList: []}, '2': {version: 2, enabled: {}, arcadeEnabled: {}, poEnabled: {}}, '3': {version: 1, settings: {player_gender: 'm', inventory_limit: false}}}}, version: 12}}, curProfileId: 1}}`，池內時間升序；池型別官方 1／2／3／5→1001／2001／3001／5001、UIGF 2003／2001／2002／3001 亦同、不歪池 102／103→12001／13001；卡池 id 常駐 1001001、邦布 5001001，獨家／音擎是 2001000／3001000＋序號（序號按卡池開始時間順序對照站上 JS 的 banner 圖檔 key），不歪池復刻桶第 1 次 2002001／3002001、第 2 次 2002004／3002004；每筆 `uid` 是紀錄 id、`id` 是 item_id、`timestamp` 是站內 UTC-8 存檔加 8 小時的真 UTC 毫秒、`rarity` 即站內 rank（2／3／4）、`pity` 是 B 0／A 距上次 A 或 S／S 距上次 S、`no` 是池內編號、`result` 是 B 與常駐／邦布／不歪池 0、獨家／音擎 S 1＝贏 50/50、2＝歪、3＝大保底必 UP；統計公式與原檔一致（winRate＝S 結果 1 數／1＋2 數、avgPityS／avgPityA、現墊、s_challenge_win_streak／lose_streak＝S 挑戰最長連勝／連敗，大保底不打斷）。已知限制：獨家／音擎 A 的 `result` 一律寫 0——站內沒有各池 A UP 名單、無法判定，不影響任何統計（4 星對錯本來就沒那麼重要）；`identityHash`／`scheduleFingerprint` 推導方式未公開（不是 UID 的 crc32／md5／sha1），沿用齊備份檔的值（同一帳號、同一卡池表版本）。檔名 `zzz-rngmoe-backup_YYYY-M-D_H_隨機4碼.json`，緊湊 JSON、無結尾換行。`exportRngMoe`／`exportRngMoeText`／`rngMoeFilename`／`rngMoeBannerId` 在 `core.mjs`，測試含齊的備份檔還原後再匯出 1592 筆全數對照（A result 除外）。崩鐵另有「匯出 Star Rail Station 格式」按鈕，匯出檔是 Star Rail Station 的備份檔（`.dat`）：檔頭 3 位元組 `srs`＋lz-string UTF-16 壓縮 JSON（`lz-string.mjs` 內嵌 lz-string 1.4.5 的 compressToUTF16／decompressFromUTF16，WTFPL），與齊的備份檔 `starrailstation-backup_2026-12-7_19_na18.dat` 格式、欄位、結構一模一樣：`{version: 2, profiles: {'1': {id: 'd25d5845', name: '默认', key: '1'}}, storageActionIdx, nextIdx: 21, data: {stores: {'1_warp-v2': {types, banners, identities: {}, items_1, items_2, items_11, items_12, items_21, items_22}, '1_warp-social': {name: UID, icon: 8001, presets: {}, dupePresets}, profileDataNew}}, curAccountIdx: 1}`；每筆 13 欄（uid／itemId／timestamp（毫秒 epoch）／gachaType／gachaId／rarity／manual: false／pity4／pity5／pullNo／result／anchorItemId: '0'／sort: 1000000000 - pullNo），池內時間倒序；pity4／pity5 是池級 running count（含本抽，4 星出後 pity4 歸零、5 星出後 pity5 歸零，5 星不重算 pity4）；result：0＝無 50/50 競爭（3 星、常駐／新手池、或 UP 資料未知的 4 星）、2＝贏下 50/50、3＝大保底必 UP、4＝輸掉 50/50（4 星與 5 星皆適用；聯動池 21／22 沒有 4 星 50/50，4 星一律 2）；types／banners 聚合公式與原檔一致（pullCount3／4／5、avgPity5／avgPity4／avgPity4Char／avgPity4LC＝抽到時身上帶的池級墊數之平均、pity4／pity5＝最後一金之後的抽數、guarantee5／guarantee4＝最後一金是否為 result 4、lastItemId＝池內最新一抽的 uid、rateupChallenges＝5 星中 result 2＋4 的個數、rateupWins＝result 2 的個數）；卡池 id：原檔已知的沿用（站內卡池條目→SRS 卡池 id 的對照表在 `core.mjs` 的 SRS_BANNER_MAP，34 條目），原檔沒有的（2026-05-15 之後的新卡池）按卡池開始時間順編（11 號池 2121 起、12 號池 3068 起、21 號池 5002），僅匯出用、未經官方證實，且只對實際有抽卡的條目編號（空條目不佔號）；卡池比對：站內卡池時間是 UTC+8 寫法、站內抽卡時間是 UTC，開始時間減 8 小時後再比（與 toTaipeiTime 的＋16 小時不同，實測減 8 小時 0 筆落出窗口）；常駐／新手池卡池 id 固定 1001／4001；profile id、dupePresets（使用者在 SRS 手動設的命座預設、不是抽卡推導的）沿用齊備份檔的值。已知限制：並行卡池（同一站內條目對到兩個 SRS 卡池，如 2015／2016、2031／2032、2033／2034、2077／2079）的 3／4 星無法靠時間或 session 分辨（2033／2034 的 220 抽大 session 混了兩個卡池），分不出來的歸該條目在原檔中抽數多的那池——5 星按自己的 UP 表分、一定分對，池級統計不受影響；實測與原 .dat 交叉比對（2598 筆共同紀錄）：時間戳相符 2540 筆（58 筆不符是齊指示改過日期的那批，匯出照站內時間）、5 星 result 42／42 全對、池 11 不歪率 9／22＝40.9% 與站上顯示一致、並行卡池 2015／2016 為 [23, 40] 與原檔完全一致。檔名 `starrailstation-backup_{年}-{月}-{日}_{時}_{隨機4碼}.dat`（月日不補零，與原檔同格式）。`exportStarRailStation`／`exportStarRailStationText`／`starRailStationFilename` 在 `core.mjs`，測試含站內真實檔案 3476 抽與原檔交叉比對。

## Android 抓連結

不要把 Ascent 的程式碼併進來（Ascent 是 AGPLv3，會污染授權）。正確做法是兩個 App 協作：Ascent 抓連結（複製到剪貼簿）→ ChiGacha 貼上解析抓取。詳見 `docs/ascent-collab.md`。

## 授權與來源

核心邏輯參考 HoYo.Gacha（MIT OR Apache-2.0），保留原授權聲明。

## 本機試跑

```bash
cd web && python3 -m http.server 8000
# 開 http://localhost:8000/（勿用 file://，ES module 讀不到 core.mjs）
```

- 快取：`viewer.css`／`viewer.mjs` 的引用帶 `?v=日期`（現為 `?v=20261206`），改這兩檔後要同步改 HTML 裡的版號，否則瀏覽器／CDN 會繼續吃舊快取、看起來像沒改。
