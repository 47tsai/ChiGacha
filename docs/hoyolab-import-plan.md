# ChiGacha：貼連結讀取補齊 ＋ 從 HoYoLAB 導入 — 方案設計

> 狀態：**功能 1「貼連結讀取」已實作並推上線（2026-12-06）**：原千星奇遇 1000、鐵聯動池 21/22、絕 102/103、鳴潮 Convene 連結皆已補齊；HoYoLAB 導入（功能 2）尚未做——齊定案先做連結、HoYoLAB 只原、絕、後做。
> 遠端 HEAD（查 `zzz-gacha-app.muse-github-snapshot-sync.json`，共 50 筆）：`ef22a2c9`（崩鐵 Saber 光錐圖修正）。
> 研究日期：2026-12-06。

## 一、HoyoBuddy「從 HoYoLAB 導入」是怎麼做的（已查原始碼）

來源（皆為公開原始碼，main 分支，2026-12-06 讀取）：

- `seriaati/hoyo-buddy` `hoyo_buddy/ui/hoyo/gacha/import_.py`
  - `GachaImportView._add_items`（L155–163）：「從 HoYoLAB 導入」按鈕**只在** `platform == HOYOLAB` 且（遊戲是絕區零，或是原神且 `can_use_cookie_token`）時出現。
  - `HoyolabImport.callback`（L374–407）：絕區走 `_import_from_chronicle`，其他走 `_fetch_authkey` 再 `import_with_authkey`。
- `seriaati/hoyo-buddy` `hoyo_buddy/hoyo/gacha_import.py`
  - `fetch_authkey`（L144–162）：用帳號 Cookie 產生 authkey；Cookie 失效時先用 `stoken` + `ltmid_v2` 刷新 `cookie_token` 再試。
  - `fetch_genshin_records`（L166–268）：`wish_history` + `mw_wish_history`（千星奇遇也抓）；400 池併回 301。
  - `fetch_starrail_records`（L272–319）：`warp_history`（authkey 方式）。
  - `fetch_zzz_records`（L323–339）：`signal_history`（authkey 方式）。
  - `fetch_zzz_chronicle_records`（L343–359）：`chronicle_signal_history`（戰績 API，不用 authkey）。
  - `_fetch_new_records`（L44–86）：**只抓比每池 cursor 新的紀錄**，不是每次全抓。
- `seriaati/genshin.py` `genshin/client/components/gacha.py`
  - `fetch_authkey`（L113–171）：POST `routes.GEN_AUTHKEY_URL`，參數 `game_uid` / `region` / `game_biz` / `auth_appid="webview_gacha"`；**需要 `cookie_token_v2`（＋`account_mid_v2`、`account_id_v2`）**；僅海外服（`@region_specific(OVERSEAS)`）。
  - `_get_gacha_page`（L174–258）：聯動池（FATE）走 `getLdGachaLog`，千星奇遇（MW）走 `getBeyondGachaLog`，其餘走 `getGachaLog`；參數一律 `gacha_type` + `real_gacha_type` + `size=20` + `end_id`。
- `genshin.py` 官方文件（`seria.is-a.dev/genshin.py/authentication/`）：authkey 24 小時有效、唯讀、**可安全分享**；HoYoLAB 帳號可用含 `cookie_token_v2` 的 Cookie 直接產生 authkey。

**結論（重點）：**

1. HoyoBuddy 的一鍵導入有兩個不同機制：
   - **原神**：已綁定帳號的 Cookie → 產生 authkey → 用 authkey 打 `getGachaLog`（＋千星奇遇 `getBeyondGachaLog`）。
   - **絕區**：不用 authkey，直接用 Cookie 打 HoYoLAB **戰績 API**（`chronicle_signal_history`）。
2. **崩鐵沒有一鍵 HoYoLAB 導入**：按鈕條件根本不含崩鐵。崩鐵在 HoyoBuddy 也只能貼連結（`warp_history` 需 authkey，但沒有「用 Cookie 產生 authkey再抓」的入口）。
3. 前提是「帳號已綁定」：HoyoBuddy 是 Discord bot + PostgreSQL，帳號 Cookie 存在它伺服器（Fernet 加密）。**ChiGacha 是 GitHub Pages 純靜態站，沒有伺服器、沒有資料庫**，這是最大的架構差異。

## 二、功能 1：貼連結讀取（三款補齊）— 現況與缺口

**現況（已實查本地檔案）：基礎建設其實三款都有了**，任務背景說「原、鐵沒有」不完全準確：

- `web/core.mjs`：三款端點、 `parseGachaUrl`、`buildApiUrl`、`fetchAllPools`、`fetchPool`（含 `stopAtEndId` 增量、`-101` 不重試、`-110` 重試）都已寫好；絕區雙送 `gacha_type` + `real_gacha_type` 已實作（2026-12-04 真實連結實測）。
- `web/hk4e-import.html`、`web/hkrpg-import.html`、`web/nap-import.html`：三頁都有「貼抽卡連結直接讀」輸入框 + 「用連結讀取」按鈕。
- `web/worker-proxy.js`：Cloudflare Worker 範本已備好（allowlist 只放官方主機、只轉 GET、不記 log）；`web/settings.mjs` 已有 Proxy 欄位（存 localStorage）。

**缺口（待確認後才修）：**

| # | 缺口 | 說明 |
|---|------|------|
| 1 | 原神千星奇遇（1000）抓不到 | `GAMES.hk4e.pools` 沒有 1000；千星奇遇要走另一端點 `getBeyondGachaLog`（genshin.py 實作），`worker-proxy.js` 目前只放行 `getGachaLog` / `getLdGachaLog`。另：千星 3 金不算 S 的規則已在 `isSRecord`，抓回來不會污染 S 數。 |
| 2 | 崩鐵聯動池（21/22）抓不到 | `GAMES.hkrpg.pools` 只有 1/2/11/12；聯動池要走 `getLdGachaLog`，`core.mjs` 雖已定義 `endpointLdOfficial` / `endpointLdOversea`，但 `buildApiUrl` 目前全部走 `parsed.endpoint`，沒有按池切換端點。 |
| 3 | 絕區 102/103 不歪池怎麼拆，未驗證 | 官方 API 只有 1/2/3/5 四型；站上 102/103 是 UIGF 層的區分。連結抓回的 2/3 池紀錄是否含復刻抽、要不要按卡池時間對 `banners.json` 拆分，**需實測一條含復刻抽的連結才能確定**，現在不能斷言。 |
| 4 | 原、鐵從未用真實連結實測過 | 只有絕區在 2026-12-04 用真實連結實測過；原、鐵的 `parseGachaUrl` / `fetchAllPools` 只有 mock 測試（`core.test.mjs` 只有絕區連結的測試案例）。 |
| 5 | 連結讀取目前每次全抓 | `fetchPool` 已支援 `stopAtEndId` 增量（等同 HoyoBuddy 的 `gacha_cursors`），但 `import.mjs` 沒存 cursor。改增量是優化項，可做可不做。 |

**功能 1 實作清單（待確認）：**

1. `core.mjs`：hk4e pools 加 1000（走 `getBeyondGachaLog`）；hkrpg pools 加 21/22（`buildApiUrl` 按池切端點到 `getLdGachaLog`）；nap 102/103 拆分規則待實測後定。
2. `worker-proxy.js`：放行路徑加 `getBeyondGachaLog`。
3. `import.mjs`（可選）：存每池最新 id，下次連結讀取只抓新的。
4. `core.test.mjs`：補原、鐵連結的 mock 測試（21/22 走 Ld 端點、1000 走 Beyond 端點、400 併 301）。
5. 實測：齊提供原、鐵、絕各一條真實連結（或 Ascent 抓的），驗全池抓完、`-101` / `-110` 報錯、400 併 301。

功能 1 不需要新架構、不需要登入、不需要新帳號。

## 三、功能 2：從 HoYoLAB 導入（不用連結）— 三種路線

關鍵前提：ChiGacha 是純靜態站，**沒有地方可以「保管」登入狀態**。HoyoBuddy 能做是因為它有伺服器 + 資料庫。靜態站要做，只能選以下三種路線：

### 路線 A：瀏覽器本地 Cookie（純前端，沿用現有 Worker 代理）— 推薦

- 做法：使用者去 hoyolab.com 登入後，從瀏覽器開發者工具複製 Cookie（`ltuid_v2` / `ltoken_v2` / `cookie_token_v2` / `account_id_v2` / `account_mid_v2`），貼到設定頁，只存 **自己瀏覽器的 localStorage**（與現有 Proxy 網址同一儲存方式）。
- 流程：前端拿 Cookie 調自己的 Worker → Worker 代打 `genAuthKey`（原神，產生 24 小時 authkey，用完即丟、不存）或戰績 API（絕區）→ 再打 `getGachaLog` → 走現有 `fetchAllPools` / `mergeRecords` 合併。
- 優點：不用新後端、不用註冊、不用付費、沿用現有 Worker 模式。
- 缺點與風險：
  - Cookie 是**完整登入憑證**，等同帳號密碼；雖然只存自己裝置、只經過自己的 Worker，但使用者要自己判斷風險，設定頁必須寫清楚。
  - Cookie 會過期，過期要重貼；`cookie_token` 刷新（HoyoBuddy 的 `update_cookie_token`）在純前端很難做，過期就只能重貼。
  - 手機上複製 Cookie 很麻煩（Android Chrome 要開開發者工具，不方便）。
  - **崩鐵不做**（HoyoBuddy 也沒有崩鐵一鍵導入）。
- 實作範圍：設定頁加「HoYoLAB Cookie」區（貼 Cookie、清除、效期提示）；`worker-proxy.js` 加兩個轉發目標（`genAuthKey` POST、`ZZZ 戰績`，確切主機與路徑實作時以 genshin.py chronicle 元件為準；allowlist 只放這兩個官方主機，POST 只允許這兩個路徑，不寫 log、不存 KV/D1）；`core.mjs` 加 `fetchAuthkeyViaProxy()` 與 `fetchChronicleSignals()`；匯入頁加「從 HoYoLAB 導入」按鈕（原神、絕區頁；崩鐵頁不加）；`core.test.mjs` 加 mock 測試。

### 路線 B：HoYoLAB OAuth 正規登入 — 不建議

- 做法：網站接 HoYoLAB OAuth，點「登入 HoYoLAB」跳官方授權頁，授權後拿 token 回來。
- 優點：不用手抄 Cookie，體驗最好，token 可撤銷。
- 缺點：需要後端（至少一個 Worker）接 OAuth callback、換 token、保管 token；需要向官方申請 OAuth client，**HoYoLAB 不一定開放給個人開發者申請**；ChiGacha 目前沒有任何後端服務與帳號系統（chi-auth 是另一套，且私 repo 是瑩負責）；工程量最大，且申請可能被拒。
- 結論：先確認官方是否開放個人申請再考慮，現階段不建議。

### 路線 C：沿用 HoyoBuddy（不做進網站）— 零成本備案

- 做法不變：要「不用連結」就去 HoyoBuddy Discord bot 按「從 HoYoLAB 導入」，匯出 UIGF 再匯入 ChiGacha（網站已有 UIGF 匯入）。
- 優點：零開發、零風險、已經能用。
- 缺點：多一道手續。

## 四、建議順序

1. **功能 1 先**（貼連結讀取補齊 + 實測）：改動小、無敏感憑證、三款都能用。
2. **功能 2 後**，採**路線 A**，只做原神 + 絕區（跟 HoyoBuddy 一樣，崩鐵維持貼連結）。

## 五、要齊確認的事（未確認前不動手）

1. 功能 1：同意補齊池子（原神 1000 千星奇遇、崩鐵 21/22 聯動、絕區 102/103 拆分待實測）+ 實測時提供三款真實連結嗎？
2. 功能 2 路線：選 A（設定頁貼 Cookie）、B（OAuth 登入，工程大、可能申請不到）、C（不做，繼續用 HoyoBuddy 匯出再匯入）？
3. 功能 2 若選 A：Cookie 只存你自己瀏覽器 localStorage、只經過你自己的 Worker，可以接受嗎？（敏感憑證，必須你點頭。）
4. 功能 2 崩鐵：HoyoBuddy 也沒有崩鐵一鍵導入，先只做原、絕，崩鐵維持貼連結，可以嗎？
5. 功能 2 的絕區戰績 API：HoyoBuddy 的 chronicle 能查多久以前的紀錄（是否也是 180 天）？待實測驗證；若只能查近期，舊紀錄還是要靠匯出檔補。
6. 優先順序：功能 1 先、功能 2 後，還是兩個一起做？
