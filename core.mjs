// ChiGacha core — 三端共用核心邏輯（純 JS、無 DOM、無依賴）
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
// 唯一依賴是同目錄內嵌的 lz-string.mjs（Star Rail Station .dat 的壓縮格式用）。

import { compressToUTF16 } from './lz-string.mjs?v=1.1.5';

export { GAMES, DEFAULT_PROXY_URL, DEFAULT_SYNC_URL } from './games-meta.mjs?v=1.1.5';
import { GAMES } from './games-meta.mjs?v=1.1.5';

// 站內 rank_type 慣例＝站上資料檔（HoyoBuddy 匯出）慣例：
// 絕區零存官方 API rank 2/3/4（B/A/S），原神／崩鐵存星級 3/4/5。
// 連結抓取的官方 rank 原樣就是站內值，不可 +1——舊版 +1 讓貼連結同步
// 寫進 repo 的絕區零紀錄星級多 1（2026-12-13 那 8 筆，2026-12-15 已修正資料）。
// metadata 種子表 rank 基準不同：絕區零表存 UIGF 星級 3/4/5（比站內多 1），
// 原神／崩鐵表與站內相同；補 rank 時絕區零須 -1（見 applyMetadata）。
export function apiRankToUigf(rank, gameId = 'nap') {
  const n = Number(rank);
  return String(gameId === 'nap' ? n + 1 : n);
}
export function uigfRankToApi(rank, gameId = 'nap') {
  const n = Number(rank);
  return String(gameId === 'nap' ? n - 1 : n);
}

// 官方 API 回傳的抽卡時間是伺服器時區的牆上時間；站內／資料檔存 UTC。
// 連結 region → 伺服器 UTC offset（小時）：亞服／國服 +8、歐服 +1、美服 -5。
const REGION_TZ_OFFSET = {
  prod_gf_cn: 8, prod_gf_jp: 8, prod_gf_sg: 8, prod_gf_kr: 8,
  prod_official_asia: 8, prod_official_cht: 8,
  prod_gf_eu: 1, prod_official_eur: 1,
  prod_gf_us: -5, prod_official_usa: -5,
};
export function regionTzOffset(region) {
  return REGION_TZ_OFFSET[region] ?? 8;
}

/** 伺服器牆上時間字串（YYYY-MM-DD HH:mm:ss）→ UTC 字串。解析失敗原樣回傳。 */
export function serverTimeToUtc(timeStr, tzOffsetHours = 8) {
  const d = new Date(String(timeStr).replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return String(timeStr);
  d.setUTCHours(d.getUTCHours() - tzOffsetHours);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

const URL_REGEX = /^https:\/\/.*(mihoyo\.com|hoyoverse\.com).*\?.*(authkey=.+).*$/i;
const KNOWN_REGIONS = new Set([
  'prod_gf_cn', 'prod_gf_jp', 'prod_gf_eu', 'prod_gf_us', 'prod_gf_sg',
  'prod_gf_kr', 'prod_official_usa', 'prod_official_eur', 'prod_official_asia',
  'prod_official_cht',
]);

function gameFromBiz(gameBiz) {
  if (gameBiz.startsWith('hk4e')) return GAMES.hk4e;
  if (gameBiz.startsWith('hkrpg')) return GAMES.hkrpg;
  if (gameBiz.startsWith('nap')) return GAMES.nap;
  return null;
}

/**
 * 解析 gs / webstatic / public-operation 連結（HoYo.Gacha url_finder 同款規則）。
 * 回傳 { game, server, region, gameBiz, lang, authkey, authkeyVer, signType, authAppid,
 *         gachaType, initGachaType, endpoint }；缺必填參數時 throw，訊息指明缺哪個。
 */
export function parseGachaUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url || !URL_REGEX.test(url)) {
    throw new Error('連結格式不正確：須為 mihoyo.com / hoyoverse.com 的連結且帶有 authkey');
  }
  const qIndex = url.indexOf('?');
  // 注意：gs 連結尾端有 #/info，必須先去掉，否則最後一個參數會被污染
  const hashIndex = url.indexOf('#', qIndex);
  const queryStr = hashIndex >= 0 ? url.slice(qIndex + 1, hashIndex) : url.slice(qIndex + 1);
  const params = new URLSearchParams(queryStr);
  const need = (name) => {
    const v = params.get(name);
    if (v === null || v === '') throw new Error(`連結缺少必填參數：${name}`);
    return v;
  };
  const signType = need('sign_type');
  const authkeyVer = need('authkey_ver');
  const authkey = need('authkey');
  const gameBiz = need('game_biz');
  const region = need('region');
  const lang = need('lang');
  const game = gameFromBiz(gameBiz);
  if (!game) throw new Error(`不支援的 game_biz：${gameBiz}`);
  if (!KNOWN_REGIONS.has(region)) throw new Error(`不支援的 region：${region}`);
  const server = gameBiz.endsWith('_cn') ? 'official' : 'oversea';
  const endpoint = server === 'official' ? game.endpointOfficial : game.endpointOversea;
  // ZZZ 用 real_gacha_type / init_log_gacha_base_type；原、鐵用 gacha_type / init_type 或 default_gacha_type
  const gachaParam = game.id === 'nap' ? 'real_gacha_type' : 'gacha_type';
  const initParam = game.id === 'nap'
    ? 'init_log_gacha_base_type'
    : game.id === 'hkrpg' ? 'default_gacha_type' : 'init_type';
  const num = (s) => (s === null || s === '' ? null : Number(s));
  return {
    game: game.id,
    gameName: game.name,
    server,
    region,
    gameBiz,
    lang,
    authkey,
    authkeyVer,
    signType,
    authAppid: params.get('auth_appid') || null,
    gachaType: num(params.get(gachaParam)),
    initGachaType: num(params.get(initParam)),
    // ZZZ 頁面連結另帶 init_log_gacha_type（UIGF 型別，如 2001=獨家），供顯示初始池用；
    // 抓取時以 real_gacha_type / init_log_gacha_base_type（API 型別 1/2/3/5）為準
    initLogGachaType: game.id === 'nap' ? num(params.get('init_log_gacha_type')) : null,
    endpoint,
  };
}

/** 組出單一池、單一頁的 getGachaLog API 網址（size 固定 20，官方上限）。 */
/** 按池選端點：一般池用連結本身的端點；原神千星奇遇走 getBeyondGachaLog、崩鐵聯動池走 getLdGachaLog。 */
function endpointFor(parsed, pool) {
  const game = GAMES[parsed.game];
  if (pool && typeof pool === 'object' && pool.endpoint === 'beyond') {
    return parsed.server === 'official' ? game.endpointBeyondOfficial : game.endpointBeyondOversea;
  }
  if (pool && typeof pool === 'object' && pool.endpoint === 'ld') {
    return parsed.server === 'official' ? game.endpointLdOfficial : game.endpointLdOversea;
  }
  return parsed.endpoint;
}

export function buildApiUrl(parsed, poolOrType, endId = '0', size = 20) {
  const pool = poolOrType && typeof poolOrType === 'object' ? poolOrType : null;
  const apiGachaType = pool ? pool.api : poolOrType;
  const q = new URLSearchParams({
    authkey_ver: parsed.authkeyVer,
    sign_type: parsed.signType,
    auth_appid: parsed.authAppid || 'webview_gacha',
    lang: parsed.lang,
    game_biz: parsed.gameBiz,
    region: parsed.region,
    authkey: parsed.authkey,
    gacha_type: String(apiGachaType),
    size: String(size),
    end_id: String(endId),
  });
  // ZZZ 必須同時帶 real_gacha_type（與 gacha_type 相同值），否則回 -110 / -100
  if (parsed.game === 'nap') q.set('real_gacha_type', String(apiGachaType));
  return `${endpointFor(parsed, pool)}?${q.toString()}`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 帶重試的單次請求（HoYo.Gacha requester.rs：最多 5 次、退避 200ms→5s）。
 * 對照上游重試規則：只重試「-110 訪問過於頻繁」與網路逾時；-101（authkey 過期）
 * 與其他 retcode 直接報錯，重試無用。
 * fetchFn(url) 須回傳已 parse 的 JSON {retcode, message, data}。
 */
export async function requestWithRetry(fetchFn, url, attempts = 5) {
  let delay = 200;
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const json = await fetchFn(url);
      if (!json || typeof json.retcode !== 'number') {
        throw new Error('官方回傳格式異常（無 retcode）');
      }
      if (json.retcode === 0) return json;
      if (json.retcode === -110) {
        // 上游 VisitTooFrequently：可重試（退避後再打）
        throw new RetryableError(`官方忙碌：retcode -110（${json.message || '訪問過於頻繁'}），稍後重試`);
      }
      if (json.retcode === -101) {
        throw new Error('authkey 已過期或失效（retcode -101）：請重新抓連結，不要重試');
      }
      throw new Error(`官方拒絕：retcode ${json.retcode}（${json.message || ''}）`);
    } catch (e) {
      lastErr = e;
      if (e instanceof RetryableError || isTimeoutError(e)) {
        if (i < attempts - 1) {
          await sleep(delay);
          delay = Math.min(delay * 2, 5000);
          continue;
        }
      }
      throw e; // -101 / 其他 retcode / 格式異常：直接報錯，不重試
    }
  }
  throw lastErr || new Error('請求失敗');
}

/** 標記可重試的暫時性錯誤（-110、逾時），與直接報錯的錯誤區分。 */
export class RetryableError extends Error {}
function isTimeoutError(e) {
  return /timeout|timed out|abort/i.test(String(e?.message || e || ''));
}

/**
 * metadata 補值（對照上游 gacha_fetcher.rs，issues #59/#163/#166）：
 * 絕區零／崩鐵 API 有時回空的 name / rank_type / item_type，須以 item_id 查表補回。
 * metadata 格式：{ [item_id]: { name, rank, type } }，
 * 可由 Map 或一般物件傳入；不傳則不補值（缺欄位會留在 findIncomplete 的回報裡）。
 * 注意：entry.rank 的基準依遊戲而異——絕區零種子表存的是 UIGF 星級（3/4/5，
 * 比站內 API rank 多 1，補值時須 -1），原神／崩鐵種子表與站內同為星級；
 * gameId 決定補 rank 時要不要 -1，傳錯遊戲會補錯星級。
 */
const metadataNameIndex = new WeakMap(); // 種子表物件 → Map(名稱 → [item_id...])
function nameToItemIds(table) {
  if (!metadataNameIndex.has(table)) {
    const index = new Map();
    const entries = table instanceof Map ? table.entries() : Object.entries(table);
    for (const [itemId, entry] of entries) {
      if (!entry?.name) continue;
      if (!index.has(entry.name)) index.set(entry.name, []);
      index.get(entry.name).push(String(itemId));
    }
    metadataNameIndex.set(table, index);
  }
  return metadataNameIndex.get(table);
}

export function applyMetadata(rec, metadata, gameId = 'nap') {
  if (!metadata) return rec;
  // 種子表檔案是 {game, items:{...}} 包裝（網站傳入的就是整份），先拆到 items 層
  const table = metadata instanceof Map ? metadata : (metadata.items || metadata);
  let itemId = String(rec.item_id || '');
  if (!itemId && rec.name) {
    // 原神官方 API 不回 item_id（空字串），以名稱反查種子表；同名多筆（如旅行者）
    // 分不出來就不填，絕不亂猜（與 VPS 同步同一原則）
    const ids = nameToItemIds(table).get(rec.name) || [];
    if (ids.length === 1) itemId = ids[0];
  }
  if (itemId === String(rec.item_id || '') && rec.name && rec.rank_type && rec.item_type) {
    return rec; // 欄位齊全就不查表
  }
  const entry = table instanceof Map ? table.get(itemId) : table[itemId];
  if (!entry) return itemId !== String(rec.item_id || '') ? { ...rec, item_id: itemId } : rec;
  return {
    ...rec,
    item_id: itemId,
    name: rec.name || entry.name || '',
    // 絕區零 entry.rank 是 UIGF 星級，補進站內欄位前須 -1 轉回 API rank；原／鐵直接用
    rank_type: rec.rank_type || (entry.rank != null ? uigfRankToApi(entry.rank, gameId) : ''),
    item_type: rec.item_type || entry.type || '',
  };
}

/**
 * 官方一筆 log → 站內內部紀錄（id 保留字串，避免大整數精度遺失）。
 * 時間：官方回伺服器牆上時間，轉 UTC 存（與站上資料檔一致；舊版原樣存，
 * 貼連結同步寫進 repo 的紀錄時間晚 8 小時，2026-12-15 已修正資料）。
 * rank：官方值原樣即站內值（絕區零 API rank 2/3/4），不可 +1。
 * tzOffsetHours：伺服器 UTC offset，亞服預設 +8（fetchPool 依連結 region 傳入）。
 */
export function apiRecordToUigf(rec, pool, metadata = null, gameId = 'nap', tzOffsetHours = 8) {
  const base = {
    uid: String(rec.uid),
    gacha_id: String(rec.gacha_id ?? '0'),
    gacha_type: String(pool.uigf),
    item_id: String(rec.item_id ?? ''),
    count: String(rec.count ?? '1'),
    time: serverTimeToUtc(rec.time, tzOffsetHours),
    // 上游 GachaLog：name 欄位又名 item_name，空字串視為缺失
    name: String(rec.name ?? rec.item_name ?? ''),
    lang: String(rec.lang ?? ''),
    item_type: String(rec.item_type ?? ''),
    rank_type: rec.rank_type === '' || rec.rank_type == null ? '' : String(rec.rank_type),
    id: String(rec.id),
  };
  return applyMetadata(base, metadata, gameId);
}

/** 找出缺 name 或 rank_type 的不完整紀錄（API 回空欄位且 metadata 也補不到）。 */
export function findIncomplete(records) {
  return (records || []).filter((r) => !r.name || !r.rank_type || !r.item_type);
}

/**
 * 抓單一池全部頁數。stopAtEndId：增量模式，已知最新一筆 id，只收比它新的
 *（HoYo.Gacha scraper 的 last_end_id 語意；id 用 BigInt 比較）。
 */
export async function fetchPool(fetchFn, parsed, pool, opts = {}) {
  const onProgress = opts.onProgress || (() => {});
  const onIncomplete = opts.onIncomplete || null;
  const metadata = opts.metadata || null;
  const stopAtEndId = opts.stopAtEndId ? BigInt(opts.stopAtEndId) : null;
  const results = [];
  let endId = '0';
  let page = 0;
  for (;;) {
    // 對照上游 scraper.rs：已抓完 5、10、15… 頁才睡 500ms（即第 6、11、16 頁前睡），
    // 不是第 5、10 頁前睡。
    if (page > 0 && page % 5 === 0) {
      onProgress({ pool, page: page + 1, fetched: results.length, phase: 'sleeping' });
      await sleep(500);
    }
    page += 1;
    onProgress({ pool, page, fetched: results.length, phase: 'fetching' });
    const url = buildApiUrl(parsed, pool, endId, 20);
    const json = await requestWithRetry(fetchFn, url);
    const list = json?.data?.list || [];
    if (!Array.isArray(list) || list.length === 0) break;
    let hitStop = false;
    for (const rec of list) {
      if (stopAtEndId !== null && BigInt(rec.id) <= stopAtEndId) {
        hitStop = true;
        break;
      }
      const row = apiRecordToUigf(rec, pool, metadata, parsed.game, regionTzOffset(parsed.region));
      if ((!row.name || !row.rank_type || !row.item_type) && onIncomplete) onIncomplete(row);
      results.push(row);
    }
    onProgress({ pool, page, fetched: results.length, phase: 'page' });
    if (hitStop) break;
    endId = String(list[list.length - 1].id);
    if (list.length < 20) break; // 不滿一頁代表到底了
  }
  onProgress({ pool, page, fetched: results.length, phase: 'done' });
  return results;
}

/** 四池（或指定遊戲全部池）依序抓完。回傳 UIGF 形狀的紀錄陣列（依時間倒序）。 */
export async function fetchAllPools(fetchFn, parsed, opts = {}) {
  const game = GAMES[parsed.game];
  const pools = opts.pools || game.pools;
  const all = [];
  for (const pool of pools) {
    const rows = await fetchPool(fetchFn, parsed, pool, {
      ...opts,
      stopAtEndId: opts.stopAtEndIds?.[pool.api] || null,
    });
    all.push(...rows);
  }
  return sortRecordsDesc(all);
}

function compareIdDesc(a, b) {
  try {
    const d = BigInt(b) - BigInt(a);
    return d > 0n ? 1 : d < 0n ? -1 : 0;
  } catch {
    return a < b ? 1 : a > b ? -1 : 0; // 非純數字 id 時退回字串比較
  }
}

export function sortRecordsDesc(records) {
  return [...records].sort((a, b) => {
    if (a.time !== b.time) return a.time < b.time ? 1 : -1;
    return compareIdDesc(a.id, b.id);
  });
}

// ---- 鳴潮（Kuro 喚取紀錄 API）----
// 對照 Solaris Record（Kirara02/solaris-record）convene_api.dart／convene_url.dart：
//   連結格式：https://.../aki/gacha/index.html#/record?svr_id=..&player_id=..&record_id=..
//   （參數在 # 後的 fragment，讀不到時退回一般 query；svr_id／player_id／record_id 必填）
//   請求：POST https://gmserver-api.aki-game2.net/gacha/record/query（國際服；國服 .com），
//   JSON body {cardPoolId, cardPoolType, languageCode, playerId, recordId, serverId}；
//   回傳 {code, message, data: [{cardPoolType, resourceId, resourceType, name, count, qualityLevel, time}]}，
//   code 非 0 即連結失效（約 10–20 分鐘過期），429 限流；一池一次回傳全部紀錄（官方只留 6 個月），不用分頁。
// 注意：Kuro API 不回 id，id 由 assignWwRecordIds 按站內約定合成（見下）。
//   cardPoolId：連結的 resources_id，否則 gacha_id，否則 '1'。

/** 解析鳴潮 Convene 連結（fragment 優先，退回一般 query）。 */
export function parseWwConveneUrl(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) throw new Error('請先貼上連結');
  let u;
  try { u = new URL(raw); } catch { throw new Error('連結格式不正確'); }
  // 參數在 # 後（#/record?svr_id=..&player_id=..&record_id=..），讀不到時退回一般 query
  const frag = u.hash ? u.hash.replace(/^#\/?/, '') : '';
  const fragQ = frag.includes('?') ? frag.slice(frag.indexOf('?') + 1) : '';
  const fragParams = fragQ ? new URLSearchParams(fragQ) : null;
  const pick = (key) => fragParams?.get(key) || u.searchParams.get(key) || '';
  const serverId = pick('svr_id');
  const playerId = pick('player_id');
  const recordId = pick('record_id');
  if (!serverId || !playerId || !recordId) {
    throw new Error('連結缺少 svr_id／player_id／record_id（請從遊戲內喚取紀錄頁重新複製連結）');
  }
  const host = u.hostname || '';
  const intl = /oversea/i.test(host) || host.endsWith('.net');
  return {
    game: 'ww',
    serverId, playerId, recordId,
    cardPoolId: pick('resources_id') || pick('gacha_id') || '1',
    lang: pick('lang') || 'zh-Hant',
    endpoint: intl ? GAMES.ww.endpoint : GAMES.ww.endpointCn,
  };
}

/** 從種子表取一筆（metadata-ww.json 是 {game, items:{id:{name, rank, type, icon}}}，getMetadata 讀的是 .items 層）。 */
function wwMetadataEntry(metadata, itemId) {
  if (!metadata) return null;
  const table = metadata instanceof Map ? metadata : (metadata.items || metadata);
  if (table instanceof Map) return table.get(String(itemId)) || null;
  return table[String(itemId)] || null;
}

/**
 * Kuro 單筆紀錄轉 UIGF v4（跟站內 data-ww.json 同形）。
 * qualityLevel 即 UIGF 星級；name／item_type 用種子表正規化為繁中（跟既有紀錄一致，不受連結 lang 影響），
 * 種子表沒有才用 API 回的名字。時間照 API 回的寫法原樣存（跟 HoYo 連結抓取一樣）。
 * id 不在這裡編（Kuro API 不回 id），由 assignWwRecordIds 補上。
 */
export function wwApiRecordToUigf(rec, pool, metadata = null, uid = '') {
  const itemId = String(rec.resourceId ?? '');
  const entry = wwMetadataEntry(metadata, itemId);
  const rt = String(rec.resourceType || '');
  const itemType = /resonator|角色|共鳴/i.test(rt) ? '共鳴者'
    : /weapon|武器/i.test(rt) ? '武器'
    : (entry?.type || rt);
  return {
    uid: String(uid),
    gacha_id: '0',
    gacha_type: String(pool.uigf),
    item_id: itemId,
    count: String(rec.count ?? '1'),
    time: String(rec.time),
    name: entry?.name || String(rec.name ?? ''),
    lang: 'zh-tw',
    item_type: itemType,
    rank_type: String(rec.qualityLevel),
    id: '', // 由 assignWwRecordIds 補上（Kuro API 不回 id）
  };
}

/** 單池一次 POST 抓完全部紀錄（官方只留 6 個月）。code 429 限流可重試，其他非 0 即連結失效。 */
export async function fetchWwPool(fetchPostFn, parsed, pool, opts = {}) {
  const onProgress = opts.onProgress || (() => {});
  const payload = {
    cardPoolId: parsed.cardPoolId,
    cardPoolType: String(pool.api),
    languageCode: parsed.lang || 'zh-Hant',
    playerId: parsed.playerId,
    recordId: parsed.recordId,
    serverId: parsed.serverId,
  };
  let delay = 200;
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    onProgress({ pool, page: 1, fetched: 0, phase: 'fetching' });
    let json;
    try {
      json = await fetchPostFn(parsed.endpoint, payload);
    } catch (e) {
      lastErr = e;
      if (isTimeoutError(e) && attempt < 4) { await sleep(delay); delay = Math.min(delay * 2, 5000); continue; }
      throw e;
    }
    if (!json || typeof json.code !== 'number') throw new Error('官方回傳格式異常（無 code）');
    if (json.code === 0) {
      const list = Array.isArray(json.data) ? json.data : [];
      const rows = list.map((rec) => wwApiRecordToUigf(rec, pool, opts.metadata, parsed.playerId));
      onProgress({ pool, page: 1, fetched: rows.length, phase: 'done' });
      return rows;
    }
    // code 429：限流，可重試；其他非 0：連結失效或參數錯誤，重試無用
    if (json.code === 429 && attempt < 4) {
      lastErr = new RetryableError('官方忙碌：code 429，稍後重試');
      await sleep(delay);
      delay = Math.min(delay * 2, 5000);
      continue;
    }
    throw new Error(`官方拒絕：code ${json.code}（${json.message || ''}）—連結可能已過期（約 10–20 分鐘），請重新抓連結`);
  }
  throw lastErr || new Error('請求失敗');
}

/**
 * 鳴潮全池依序抓完（每池一次 POST，全量回傳，不用分頁）。
 * 只抓 API 有的 1–7 池：聯動池 10 的 API 型別未驗證（站內 10 池是對帳時自訂的）、
 * 新旅池 8／9 站內沒有池設定，實測有真實連結時再補。
 */
export async function fetchWwPools(fetchPostFn, parsed, opts = {}) {
  const pools = opts.pools || GAMES.ww.pools.filter((p) => p.api >= 1 && p.api <= 7);
  const all = [];
  for (const pool of pools) {
    const rows = await fetchWwPool(fetchPostFn, parsed, pool, opts);
    all.push(...rows);
  }
  return sortRecordsDesc(all);
}

/**
 * 鳴潮連結抓回的紀錄沒有 id（Kuro API 不回 id），站內 id 約定是
 *「UTC 毫秒＋池號＋池內時間順序 5 位」（data-ww.json 驗證：1027 筆後加紀錄的 id 毫秒＝存檔時間當 UTC 算）。
 * 去重：同池、同時間、同 item_id 視為同一抽（multiset 配對），沿用既有 id，
 * mergeRecords 會按 id 跳過；其餘按合併後的池內時間順序編號，重抓時 id 保持穩定。
 * 既有紀錄本身不改（不傳回新物件、不加欄位）。
 */
export function assignWwRecordIds(existing, fetched) {
  const byPool = new Map();
  for (const r of existing || []) {
    const p = String(r.gacha_type);
    if (!byPool.has(p)) byPool.set(p, []);
    byPool.get(p).push(r);
  }
  const usedByPool = new Map(); // 池 → 已配對的既有紀錄 index 集合
  const out = [];
  const freshByPool = new Map();
  for (const rec of fetched || []) {
    const p = String(rec.gacha_type);
    const key = `${rec.time}|${rec.item_id}`;
    const list = byPool.get(p) || [];
    const used = usedByPool.get(p) || new Set();
    const idx = list.findIndex((r, i) => !used.has(i) && `${r.time}|${r.item_id}` === key);
    if (idx >= 0) {
      used.add(idx);
      usedByPool.set(p, used);
      out.push({ ...rec, id: String(list[idx].id) });
    } else {
      if (!freshByPool.has(p)) freshByPool.set(p, []);
      freshByPool.get(p).push(rec);
    }
  }
  // 新紀錄編號：合併既有＋新紀錄，按（時間、既有優先、鍵）排，順序即池內編號
  for (const [p, fresh] of freshByPool) {
    const merged = [
      ...(byPool.get(p) || []).map((r) => ({ time: r.time, existing: true, key: String(r.id) })),
      ...fresh.map((r) => ({ time: r.time, existing: false, key: `${r.item_id}|${r.name}`, rec: r })),
    ].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1
      : (a.existing !== b.existing ? (a.existing ? -1 : 1) : (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))));
    let rank = 0;
    const rankOf = new Map();
    for (const m of merged) { rank += 1; rankOf.set(m, rank); }
    for (const m of merged) {
      if (m.existing) continue;
      const ms = Date.parse(String(m.rec.time).replace(' ', 'T') + 'Z');
      const msStr = Number.isNaN(ms) ? '0' : String(ms);
      out.push({ ...m.rec, id: `${msStr}${p}${String(rankOf.get(m)).padStart(5, '0')}` });
    }
  }
  return out;
}

export function validateUid(uid, gameId) {
  const s = String(uid || '');
  if (!/^\d{9,10}$/.test(s)) throw new Error(`UID 格式不正確：${s}`);
  // 各遊戲 UID 首位慣例（寬鬆檢查，只擋明顯錯誤）
  if (gameId === 'nap' && !s.startsWith('1')) throw new Error(`絕區零 UID 應以 1 開頭：${s}`);
  return s;
}

/**
 * 合併：現有紀錄 + 新抓／匯入的紀錄，按 id 去重，舊紀錄優先保留（絕不被蓋掉）。
 * 兩邊 UID 必須一致（有 UID 的那邊為準；兩邊都有且不同 → 拒絕）。
 * 回傳 { merged, added, skipped, uid }。
 */
export function mergeRecords(existing, incoming, expectedUid = null) {
  const byId = new Map();
  let uid = expectedUid ? String(expectedUid) : null;
  for (const r of existing || []) {
    const id = String(r.id);
    if (!byId.has(id)) byId.set(id, r);
    if (r.uid) {
      if (uid && String(r.uid) !== uid) throw new Error(`UID 不一致：現有 ${uid}，匯入 ${r.uid}`);
      uid = String(r.uid);
    }
  }
  let added = 0;
  let skipped = 0;
  for (const r of incoming || []) {
    const id = String(r.id);
    if (r.uid) {
      if (uid && String(r.uid) !== uid) throw new Error(`UID 不一致：現有 ${uid}，匯入 ${r.uid}`);
      uid = String(r.uid);
    }
    if (byId.has(id)) { skipped += 1; continue; } // 已有 → 跳過，舊的不被蓋掉
    byId.set(id, r);
    added += 1;
  }
  return { merged: sortRecordsDesc([...byId.values()]), added, skipped, uid };
}

// ---- 匯入解析 ----

// ZZZ 官方 API gacha_type → UIGF（匯入的 CSV / 舊版檔若用官方型別才需要轉）
const API_TO_UIGF_NAP = { 1: 2003, 2: 2001, 3: 2002, 5: 3001 };

function normalizeRecord(raw, gameId, accountUid = null) {
  const r = { ...raw };
  for (const k of ['uid', 'gacha_id', 'gacha_type', 'item_id', 'count', 'time', 'name', 'lang', 'item_type', 'rank_type', 'id']) {
    if (r[k] === undefined || r[k] === null) r[k] = '';
    else r[k] = String(r[k]);
  }
  // UID：每筆沒有就用帳號層的補（UIGF v4 多帳號格式的帳號層 uid；HoyoBuddy 匯出檔每筆皆無 uid）
  if (!r.uid && accountUid) r.uid = String(accountUid);
  // 池：uigf_gacha_type 優先（UIGF 標準：它才是池的 UIGF 型別，gacha_type 是官方型別；
  // 例如角色活動池-2 的官方 gacha_type 是 400，uigf_gacha_type 是 301）
  const uigfGt = raw.uigf_gacha_type;
  if (uigfGt !== undefined && uigfGt !== null && uigfGt !== '' && !Number.isNaN(Number(uigfGt))) {
    r.gacha_type = String(Number(uigfGt));
  }
  if (gameId === 'nap') {
    const gt = Number(r.gacha_type);
    if (API_TO_UIGF_NAP[gt]) r.gacha_type = String(API_TO_UIGF_NAP[gt]); // 官方型別 → UIGF
  }
  if (!r.count) r.count = '1';
  if (!r.gacha_id) r.gacha_id = '0';
  if (!r.time || !r.id) throw new Error('匯入資料缺 time 或 id');
  return r;
}

// UIGF v4 多遊戲格式的遊戲鍵 → 內部遊戲 id（hksr 為 hkrpg 的別名）
const UIGF_GAME_KEYS = { hk4e: 'hk4e', hkrpg: 'hkrpg', hksr: 'hkrpg', nap: 'nap', ww: 'ww' };
const GAME_TO_UIGF_KEY = { hk4e: 'hk4e', hkrpg: 'hkrpg', nap: 'nap', ww: 'ww' };

function uigfVersionOf(data) {
  // HoyoBuddy 匯出用 info.version（'v4.0'），標準 UIGF 用 info.uigf_version
  return String(data?.info?.uigf_version || data?.info?.version || '');
}

/**
 * UIGF 解析（v2.0–v4.2），認得三種形狀：
 *   1. {info, list} 單一帳號（v2 / v3 / v4 簡化版，含本專案匯出格式）
 *   2. {info, hk4e|hkrpg|nap|ww: [{uid, timezone, list}, ...]} v4 多遊戲多帳號
 *      （HoyoBuddy v1.19 匯出即此格式；每筆無 uid、無 name、無 item_type，uid 只在帳號層）
 *   3. {info, hk4e: {uid, list}} 單一帳號物件版
 * 回傳 { uid, records, format, game }。gameId 指定要取的遊戲；沒指定則取第一個非空區段。
 */
function parseUigfJson(data, gameId) {
  const version = uigfVersionOf(data);
  if (version && !/^v[234]\./.test(version)) {
    throw new Error(`不支援的 UIGF 版本：${version}，支援 v2.0–v4.2`);
  }
  const verLabel = version || 'v4.0';
  const presentGames = Object.keys(UIGF_GAME_KEYS).filter((k) => {
    const sec = data?.[k];
    if (Array.isArray(sec)) return sec.length > 0;
    return sec && typeof sec === 'object';
  });
  const pickSection = (key) => {
    const sec = data?.[key];
    if (!sec) return null;
    return Array.isArray(sec) ? sec : [sec];
  };
  let section = null;
  let sectionGame = null;
  const wantKey = gameId ? GAME_TO_UIGF_KEY[gameId] : null;
  if (wantKey) {
    section = pickSection(wantKey);
    if (section && section.length > 0) {
      sectionGame = gameId;
    } else if (Array.isArray(data?.list)) {
      section = null; // 舊格式 {info, list}：沒有遊戲區段，退回舊路徑
    } else {
      const avail = presentGames.length > 0 ? presentGames.join('、') : '（無）';
      throw new Error(`檔案裡沒有${GAMES[gameId]?.name || gameId}的紀錄，可用的遊戲：${avail}`);
    }
  } else if (presentGames.length > 0) {
    const key = presentGames[0];
    section = pickSection(key);
    sectionGame = UIGF_GAME_KEYS[key];
  }
  if (section) {
    const accounts = section.filter((a) => a && typeof a === 'object');
    if (accounts.length === 0) throw new Error('UIGF 遊戲區段內沒有帳號資料');
    const uids = [...new Set(accounts
      .map((a) => (a.uid === undefined || a.uid === null || a.uid === '' ? null : String(a.uid)))
      .filter(Boolean))];
    if (uids.length > 1) {
      throw new Error(`檔案內含多個帳號（UID：${uids.join('、')}），請分開匯出單一帳號再匯入`);
    }
    const uid = uids[0] || (data?.info?.uid ? String(data.info.uid) : null);
    if (!uid) throw new Error('UIGF 檔缺少 UID（帳號層與 info 皆無），無法驗證帳號');
    const records = [];
    for (const acc of accounts) {
      if (!Array.isArray(acc.list)) continue;
      const lang = acc.lang || data?.info?.lang || '';
      for (const r of acc.list) {
        const row = normalizeRecord(r, sectionGame, uid);
        if (!row.lang) row.lang = String(lang);
        records.push(row);
      }
    }
    if (records.length === 0) throw new Error('UIGF 遊戲區段內沒有紀錄（list 為空）');
    return { uid, records, format: `UIGF ${verLabel}`, game: sectionGame };
  }
  // 舊格式：{info, list} 單一帳號
  const uid = data?.info?.uid;
  if (!uid) throw new Error('UIGF 檔缺少 info.uid，無法驗證帳號');
  if (!Array.isArray(data.list)) throw new Error('UIGF 檔缺少 list');
  return { uid: String(uid), records: data.list.map((r) => normalizeRecord(r, gameId, String(uid))), format: `UIGF ${verLabel}`, game: gameId || null };
}

function parseSrgfJson(data, gameId) {
  const version = data?.info?.srgf_version || '';
  if (!/^v1\./.test(version)) throw new Error(`不支援的 SRGF 版本：${version || '（無版本）'}，支援 v1.0`);
  if (gameId !== 'hkrpg') {
    throw new Error('SRGF 是崩壞：星穹鐵道專用格式，絕區零／原神請用 UIGF 匯入');
  }
  const uid = data?.info?.uid;
  if (!uid) throw new Error('SRGF 檔缺少 info.uid，無法驗證帳號');
  if (!Array.isArray(data.list)) throw new Error('SRGF 檔缺少 list');
  // SRGF 欄位與 UIGF 相同，gacha_type 沿用官方值（11/12/1/2）
  return { uid: String(uid), records: data.list.map((r) => normalizeRecord(r, gameId)), format: `SRGF ${version}` };
}

function parseCsv(text, gameId) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 2) throw new Error('CSV 沒有資料列');
  const header = lines[0].split(',').map((s) => s.trim());
  const required = ['uid', 'gacha_id', 'gacha_type', 'item_id', 'count', 'time', 'name', 'lang', 'item_type', 'rank_type', 'id'];
  for (const col of required) {
    if (!header.includes(col)) throw new Error(`CSV 缺少欄位：${col}`);
  }
  const records = [];
  let uid = null;
  for (const line of lines.slice(1)) {
    // 欄位內可能有逗號（名稱含逗號極少見），用簡易 CSV 解析：支援雙引號包覆
    const cells = [];
    let cur = '';
    let inQuote = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { inQuote = !inQuote; continue; }
      if (ch === ',' && !inQuote) { cells.push(cur); cur = ''; continue; }
      cur += ch;
    }
    cells.push(cur);
    const row = {};
    header.forEach((h, i) => { row[h] = (cells[i] || '').trim(); });
    if (row.uid) {
      if (uid && row.uid !== uid) throw new Error(`CSV 內 UID 不一致：${uid} 與 ${row.uid}`);
      uid = row.uid;
    }
    records.push(normalizeRecord(row, gameId));
  }
  if (!uid) throw new Error('CSV 沒有 UID，無法驗證帳號');
  return { uid, records, format: 'CSV（HoYo.Gacha 匯出欄位）' };
}

/**
 * 匯入補值：用 item_id 查 metadata 種子表補 name / item_type。
 * 只補這兩欄，不動 rank_type（各遊戲種子表的 rank 基準不同——絕區零表是 UIGF 星級、
 * 比站內多 1，原神／崩鐵表與站內相同；rank 在匯入檔裡本來就有，缺了就交給 findIncomplete 提醒）。
 * metadata 可為 Map、一般物件 {item_id: {name, type}}，或 {items: {...}} 包裝。
 * 補不到的紀錄原樣保留，不整批失敗。
 */
export function applyImportMetadata(record, metadata, gameId) {
  if (!metadata) return record;
  if (record.name && record.item_type) return record;
  const table = metadata instanceof Map ? metadata : (metadata.items || metadata);
  const entry = table instanceof Map
    ? table.get(String(record.item_id))
    : table[String(record.item_id)];
  if (!entry) return record;
  return {
    ...record,
    name: record.name || entry.name || '',
    item_type: record.item_type || entry.type || '',
  };
}

/**
 * 匯入檔案內容（文字）→ { uid, records, format, game, incomplete }。
 * 支援 UIGF v2.0–v4.2、SRGF v1.0、CSV。呼叫端再用 mergeRecords 合併並驗 UID。
 * opts.metadata：種子表（見 applyImportMetadata），匯入時補 name / item_type；
 * incomplete：補完仍缺 name 或 item_type 的紀錄（例如種子表沒有的新物品），呼叫端列入提醒。
 */
export function parseImportFile(text, filename, gameId, opts = {}) {
  const name = String(filename || '').toLowerCase();
  let parsed;
  if (name.endsWith('.csv')) {
    parsed = parseCsv(text, gameId);
  } else {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('檔案不是合法的 JSON 或 CSV');
    }
    if (data?.info?.srgf_version) {
      parsed = parseSrgfJson(data, gameId);
    } else if (data?.info?.uigf_version || data?.info?.version || data?.hk4e || data?.hkrpg || data?.hksr || data?.nap || data?.ww || Array.isArray(data?.list)) {
      parsed = parseUigfJson(data, gameId);
    } else {
      throw new Error('無法識別檔案格式：需為 UIGF / SRGF JSON 或 CSV');
    }
  }
  const records = parsed.records.map((r) => applyImportMetadata(r, opts.metadata, gameId));
  return { ...parsed, records, incomplete: findIncomplete(records) };
}

/** 匯出 UIGF v4.0（多帳號合併格式的單帳號版，與齊的實檔同結構）。 */
export function exportUigfV4(records, uid, lang = 'zh-tw') {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const exportTime = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  return {
    info: {
      uid: String(uid),
      lang,
      uigf_version: 'v4.0',
      export_timestamp: Math.floor(now.getTime() / 1000),
      export_time: exportTime,
      export_app: 'ChiGacha',
      export_app_version: '0.1.0',
    },
    list: sortRecordsDesc(records),
  };
}

// ---- HoyoBuddy 格式匯出 ----
//
// 照 HoyoBuddy v1.19.0 匯出檔的結構一模一樣（對照齊上傳的三份原檔）：
//   {info: {export_timestamp, export_app: 'Hoyo Buddy', export_app_version: 'v1.19.0', version: 'v4.0'},
//    hk4e|hkrpg|nap: [{uid: <數字>, timezone: 0, list: [...]}]}
// 每筆只留原檔有的欄位（順序同原檔）：
//   原神／絕區零：id, uigf_gacha_type, gacha_type, item_id, time, rank_type
//   崩鐵：再加尾欄 gacha_id: ''（原檔全空字串）
// 絕區零的兩欄型別寫官方型別（1/2/3/5），不是 UIGF（2001…）——原檔就是這樣寫的。
// rank_type 照原值寫（絕區零是 API rank 2/3/4，不 +1；原神千星奇遇 1000 池的 rank '2' 亦照原值）。
// 不重排：照傳入紀錄順序匯出（預設資料即原檔順序；匯入／抓取後的紀錄是時間倒序）。
// 檔名：{uid}_hoyo_buddy_gacha_log_export_uigf_v4_0_0_{隨機4碼}.json（與原檔同格式）。
const HOYO_BUDDY_GAME_KEYS = { hk4e: 'hk4e', hkrpg: 'hkrpg', nap: 'nap' };
const HOYO_BUDDY_APP_VERSION = 'v1.19.0';

// 絕區零 UIGF 型別 → 官方型別（HoyoBuddy 的 nap 檔兩欄都寫官方型別 1/2/3/5，
// 不是 UIGF 2001/2002/2003/3001；102／103 兩邊相同，不用轉）
const UIGF_TO_API_NAP = { 2001: '2', 2002: '3', 2003: '1', 3001: '5' };

function hoyoBuddyRecord(r, gameId) {
  // 池型別：原／鐵直接用內部 gacha_type（即 UIGF 型別，與原檔一致）；
  // 絕區零要轉回官方型別（見上），兩欄寫同一個值。
  const gt = gameId === 'nap'
    ? (UIGF_TO_API_NAP[String(r.gacha_type)] || String(r.gacha_type))
    : String(r.gacha_type);
  const row = {
    id: String(r.id),
    uigf_gacha_type: gt,
    gacha_type: gt,
    item_id: String(r.item_id),
    time: String(r.time),
    rank_type: String(r.rank_type),
  };
  if (gameId === 'hkrpg') row.gacha_id = '';
  return row;
}

export function exportHoyoBuddy(records, uid, gameId) {
  const key = HOYO_BUDDY_GAME_KEYS[gameId];
  if (!key) throw new Error(`不支援匯出 HoyoBuddy 格式的遊戲：${gameId}（只支援原神／崩鐵／絕區零）`);
  const numUid = Number(uid);
  if (!Number.isInteger(numUid) || numUid <= 0) throw new Error(`UID 格式不正確：${uid}`);
  return {
    info: {
      export_timestamp: Math.floor(Date.now() / 1000),
      export_app: 'Hoyo Buddy',
      export_app_version: HOYO_BUDDY_APP_VERSION,
      version: 'v4.0',
    },
    [key]: [{
      uid: numUid,
      timezone: 0,
      list: (records || []).map((r) => hoyoBuddyRecord(r, gameId)),
    }],
  };
}

/** HoyoBuddy 匯出檔文字（2 空格縮排、無結尾換行，與原檔位元組格式一致）。 */
export function exportHoyoBuddyText(records, uid, gameId) {
  return JSON.stringify(exportHoyoBuddy(records, uid, gameId), null, 2);
}

/** HoyoBuddy 匯出檔名（隨機 4 碼 a-z0-9，與原檔 w5rg／s9lr／yur8／7kqu 同格式）。 */
export function hoyoBuddyFilename(uid) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) suffix += chars[Math.floor(Math.random() * chars.length)];
  return `${uid}_hoyo_buddy_gacha_log_export_uigf_v4_0_0_${suffix}.json`;
}

// ---- GitHub 同步（Worker 保管 token，見 worker-sync.js）----

/**
 * 同步用的資料檔格式：與站上預設 data-*.json 一模一樣的 wrapper，
 * Worker 收到後跟 repo 現有檔案按 id 合併再 commit 回去。
 * 原／鐵／絕即 HoyoBuddy 格式；鳴潮照 data-ww.json 的 ChiGacha wrapper。
 */
export function exportSyncData(records, uid, gameId) {
  if (gameId !== 'ww') return exportHoyoBuddy(records, uid, gameId);
  return {
    info: {
      uid: String(uid),
      lang: 'zh-tw',
      uigf_version: 'v4.0',
      export_timestamp: Math.floor(Date.now() / 1000),
      export_app: 'ChiGacha',
      export_app_version: '0.1.0',
    },
    ww: [{
      uid: String(uid),
      timezone: 0,
      list: sortRecordsDesc(records).map((r) => ({
        uid: String(r.uid || uid),
        gacha_id: String(r.gacha_id || '0'),
        gacha_type: String(r.gacha_type),
        item_id: String(r.item_id),
        count: String(r.count || '1'),
        time: String(r.time),
        name: String(r.name || ''),
        lang: String(r.lang || 'zh-tw'),
        item_type: String(r.item_type || ''),
        rank_type: String(r.rank_type),
        id: String(r.id),
      })),
    }],
  };
}

/**
 * 把紀錄推給同步 Worker。fetchFn(url, options) 回傳 Response-like（json()）。
 * mode 'merge' 只增不刪；'overwrite' 以這台為準覆蓋（手動修正用）。
 * 回傳 Worker 的 { ok, added, total, committed }；失敗拋出帶訊息的 Error。
 */
export async function pushSync(fetchFn, { syncUrl, key, gameId, uid, records, mode = 'merge' }) {
  if (!key) throw new Error('還沒填同步金鑰（到設定頁填）');
  const res = await fetchFn(`${String(syncUrl).replace(/\/$/, '')}/sync/${gameId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ uid: String(uid), mode, data: exportSyncData(records, uid, gameId) }),
  });
  let data = null;
  try { data = await res.json(); } catch { /* 非 JSON */ }
  if (!res.ok || !data?.ok) throw new Error(data?.error || `同步失敗（HTTP ${res.status}）`);
  return data;
}

// ---- Paimon.moe 格式匯出（原神）----
//
// 照 paimon.moe 的本地備份檔（paimon-moe-local-data.json）結構：
//   {ar, characters, collectables-updated, converted, info, list, locale,
//    update-time, weapons, wish-counter-character-event, wish-counter-setting,
//    wish-counter-standard, wish-uid, wl}
// 沒有 wish-counter-weapon-event（站上目前沒有武器池紀錄；有 302 紀錄時才會出現）。
// 對照齊的範例備份檔 paimon-moe-local-data_18_ukst.json（UID 888918815，
// 2024-08-29 轉檔、2026-06-21 匯出，提瓦特小助手 v3.0.0、UIGF v2.2）。
// 計數器演算法完整照抄 paimon.moe 原始碼（MadeBaruna/paimon-moe
// src/routes/wish/import.svelte 的 processWishes，含卡池查表與 rateoff 累計）：
// 用範例檔驗證過——拿範例 list 截至 2024-12-11 的紀錄重算，角色池 716 筆與
// 常駐池 189 筆的 pity／rate／保底狀態與範例檔存的計數器完全一致
// （唯一差異是範例檔是舊版格式：rateoff.legendary 缺 total／prevPity／
// totalPityFeatured／avgPityFeatured／featuredTotal 五欄、常駐池的 pulls 沒有
// rate 欄位，匯出照現行原始碼寫齊全）。
//   - 墊數：5 星墊與 4 星墊獨立算（5 星不重置 4 星墊、4 星不重置 5 星墊）；3 星 pity 固定 1。
//   - rate（只有角色／武器池有）：0 輸 50/50、1 贏 50/50、2 大保底必中，
//     rate = guaranteed（上次是否歪）+ winRateOff（這次是否 UP）。
//   - 卡池查表：按時間找卡池，301／400 同期合併查（paimon.moe 每期只有一條
//     卡池紀錄，featured 同時含兩個池的 5 星、featuredRare 同時含 4 星 UP）；
//     查不到下一期就沿用上一期（卡池空檔期的抽卡沿用前一期，與原始碼一致）。
//   - avgPityFeatured：paimon.moe 原始碼無零保護（featuredTotal 為 0 時是 NaN，
//     JSON 寫成 null），這裡照抄不另加保護。
// list 每筆欄位順序同範例檔：uid、gacha_type、item_id（永遠 ''，paimon.moe
// 不用 item_id、只認名字）、count（'1'）、time、name（簡體中文）、lang（'zh-cn'）、
// item_type（簡體「角色」／「武器」）、rank_type、id、_isoTime、uigf_gacha_type
// （400 池寫 '301'，與範例檔一致；gacha_type 本身保留 '400'）。
// 時間：站內原神時間是 UTC（伺服器時間減 8 小時，與鳴潮的 UTC-8 存檔同一慣例），
// paimon.moe 的 list 與卡池查表都用伺服器時間（UTC+8）；匯出時全部加 8 小時。
// 已驗證：範例檔 1492 筆與站上同一批紀錄逐筆對照，時間全部正好差 8.0 小時，
// 加 8 小時後 list 與範例檔完全一致、計數器也與範例檔存的完全一致。
// 名字與 slug 的對照表在 web/paimon-items.json（item_id → {slug, name}，
// slug 取自 paimon.moe 的 characters.js／weaponList.js，name 取自 zh.json 簡體名）。
// characters／weapons 字典：wish＝實際抽到次數（範例檔那份是舊的、凍結在轉檔時；
// 這裡照最新紀錄重算），免費角 default 1（amber、kaeya、lisa、barbara、xiangling、
// traveler_anemo／geo／electro／dendro，與範例檔一致）。
// 千星奇遇（1000 池）排除：paimon.moe 沒有此池型、沒有物品資料也沒有計數器
// （89 抽，含 63 筆 25xxxx／27xxxx 未知物品）；匯出只含 301／400／200／302。
// 301／400 區分：HoyoBuddy 的匯出檔把 400 池也寫成 301（gacha_type 與
// uigf_gacha_type 都是 '301'），站上數據繼承了這一點，無法區分兩池；
// 範例檔（提瓦特小助手匯出，保留 400）證明其中 320 筆其實是 400 池。
// 匯出照站上數據寫（全寫 301），不猜測：按同秒一批的 UP 5 星推斷只能救回
// 12／320 筆（含 400 池 5 星 6 隻中的 3 隻），半調子修正比不修更誤導。
// 計數器不受影響（paimon.moe 本來就把 400 併進 301 算）；只影響 list 的
// gacha_type 與計數器 pulls 的 code 欄位在 paimon.moe 裡的池子顯示。
// 真要修應以範例檔為準、把站上 data-genshin.json 的 320 筆改回 400——
// 那是站上數據修正，須齊逐項確認，不在這次匯出裡做。
// ar／wl 取自齊自己的範例備份檔（60／9）。
// 文字格式同範例檔：緊湊 JSON（無縮排）、無結尾換行。檔名 paimon-moe-local-data.json。

// 免費送的角色（paimon.moe characters 字典裡 default: 1 的九個，與範例檔一致）。
const PAIMON_FREE_CHARACTERS = ['amber', 'kaeya', 'lisa', 'traveler_geo', 'traveler_anemo', 'barbara', 'xiangling', 'traveler_electro', 'traveler_dendro'];
// 齊自己的 ar／世界等級（取自他的 paimon-moe 備份範例檔）。
const PAIMON_AR = 60;
const PAIMON_WL = 9;

/** 'YYYY-MM-DD HH:MM:SS' → unix 秒（本地時間，與 paimon.moe 的 dayjs 解析一致）；格式不對回 null。 */
function paimonTimeToUnix(time) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(String(time || '').trim());
  if (!m) return null;
  return Math.floor(new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() / 1000);
}

/** 站內時間（UTC）→ 伺服器時間（UTC+8），'YYYY-MM-DD HH:MM:SS' 進出；格式不對回原值。 */
export function paimonSiteTimeToServerTime(time) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(String(time || '').trim());
  if (!m) return String(time || '');
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  d.setTime(d.getTime() + 8 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * 卡池期表：把 banners.json 某池型的條目按 start 分組（301／400 同期合併、302 另算），
 * 每期 {start, end, featured: [slug], featuredRare: [slug]}，按 start 升序。
 * featured 用 up 的 slug、featuredRare 用 up4 的 slug（up4 見 banners.json，取自 paimon.moe 的 banners.js）。
 */
export function paimonBannerPeriods(bannerEntries, items) {
  const byStart = new Map();
  for (const e of bannerEntries || []) {
    const start = paimonTimeToUnix(e.start);
    const end = paimonTimeToUnix(e.end);
    if (start == null || end == null) continue;
    if (!byStart.has(e.start)) byStart.set(e.start, { start, end, featured: new Set(), featuredRare: new Set() });
    const p = byStart.get(e.start);
    p.end = Math.max(p.end, end);
    for (const id of e.up || []) {
      const it = items?.[String(id)];
      if (it?.slug) p.featured.add(it.slug);
    }
    for (const id of e.up4 || []) {
      const it = items?.[String(id)];
      if (it?.slug) p.featuredRare.add(it.slug);
    }
  }
  return [...byStart.values()].sort((a, b) => a.start - b.start)
    .map((p) => ({ start: p.start, end: p.end, featured: [...p.featured], featuredRare: [...p.featuredRare] }));
}

/**
 * paimon.moe 計數器（照抄 import.svelte processWishes，見上方註解）。
 * pulls：時間升序 [{time, type: 'character'|'weapon', code: '301'|'400'|'200'|'302', id: slug, rank: 3|4|5}]。
 * periods：paimonBannerPeriods() 的結果（與 withRate 的池型對應）。
 * withRate：角色／武器池 true（算 rate／guaranteed／rateoff），常駐池 false。
 * 查不到卡池時視為不在 UP（paimon.moe 原始碼會直接報錯中斷匯入；這裡不讓匯出整批失敗）。
 */
export function paimonComputeCounter(pulls, periods, withRate) {
  let rateOn = withRate;
  let rateUp = false;
  let rateUpRare = false;
  const rateOffLegendary = { total: 0, win: 0, lose: 0, prevPity: 0, totalPityFeatured: 0, avgPityFeatured: 0, featuredTotal: 0, maxStreak: 0, currentStreak: 0 };
  const rateOffRare = { win: 0, lose: 0, maxStreak: 0, currentStreak: 0 };
  let currentBanner = null;
  let currentBannerIndex = -1;
  let lastBanner;
  let lastBannerIndex;
  let rare = 0;
  let legendary = 0;
  let latestLegendary = null;
  let latestRare = null;
  const out = [];
  for (const p of pulls) {
    rare++;
    legendary++;
    const row = { type: p.type, code: p.code, id: p.id, time: p.time, pity: 0 };
    if (rateOn) {
      const unixTime = paimonTimeToUnix(p.time);
      if (unixTime == null) {
        rateOn = false; // 照 paimon.moe：時間解析失敗就整段不算 rate
      } else if (currentBanner === null || currentBanner.end < unixTime) {
        lastBannerIndex = currentBannerIndex;
        let found = null;
        for (let i = currentBannerIndex + 1; i < periods.length; i++) {
          if (unixTime >= periods[i].start && unixTime < periods[i].end) { found = { index: i, banner: periods[i] }; break; }
        }
        if (found === null) {
          currentBannerIndex = lastBannerIndex;
          currentBanner = lastBanner; // 查不到下一期就沿用上一期
        } else {
          currentBanner = found.banner;
          currentBannerIndex = found.index;
          lastBanner = currentBanner;
        }
      }
    }
    const rank = Number(p.rank) || 0;
    if (rank === 5) {
      if (rateOn) {
        const guaranteed = rateUp;
        const winRateOff = currentBanner ? currentBanner.featured.includes(p.id) : false;
        rateUp = !winRateOff;
        row.rate = (guaranteed ? 1 : 0) + (winRateOff ? 1 : 0);
        rateOffLegendary.total++;
        if (rateUp) {
          rateOffLegendary.lose++;
          rateOffLegendary.maxStreak = Math.max(rateOffLegendary.maxStreak, rateOffLegendary.currentStreak);
          rateOffLegendary.currentStreak = 0;
        } else if (!guaranteed) {
          rateOffLegendary.totalPityFeatured += legendary;
          rateOffLegendary.featuredTotal++;
          rateOffLegendary.win++;
          rateOffLegendary.currentStreak++;
        }
        if (row.rate === 2) {
          rateOffLegendary.totalPityFeatured += rateOffLegendary.prevPity + legendary;
          rateOffLegendary.featuredTotal++;
        }
        rateOffLegendary.prevPity = legendary;
      }
      latestLegendary = row;
      row.pity = legendary;
      legendary = 0;
    } else if (rank === 4) {
      if (rateOn) {
        const guaranteed = rateUpRare;
        const winRateOff = currentBanner ? currentBanner.featuredRare.includes(p.id) : false;
        rateUpRare = !winRateOff;
        row.rate = (guaranteed ? 1 : 0) + (winRateOff ? 1 : 0);
        if (rateUpRare) {
          rateOffRare.lose++;
          rateOffRare.maxStreak = Math.max(rateOffRare.maxStreak, rateOffRare.currentStreak);
          rateOffRare.currentStreak = 0;
        } else if (!guaranteed) {
          rateOffRare.win++;
          rateOffRare.currentStreak++;
        }
      }
      latestRare = row;
      row.pity = rare;
      rare = 0;
    } else {
      row.pity = 1;
    }
    out.push(row);
  }
  const data = { total: out.length, legendary, rare, pulls: out };
  if (rateOn) {
    rateOffLegendary.maxStreak = Math.max(rateOffLegendary.maxStreak, rateOffLegendary.currentStreak);
    rateOffLegendary.avgPityFeatured = rateOffLegendary.totalPityFeatured / rateOffLegendary.featuredTotal;
    rateOffRare.maxStreak = Math.max(rateOffRare.maxStreak, rateOffRare.currentStreak);
    data.guaranteed = {
      legendary: latestLegendary !== null ? latestLegendary.rate === 0 : false,
      rare: latestRare !== null ? latestRare.rate === 0 : false,
    };
    data.rateoff = { legendary: rateOffLegendary, rare: rateOffRare };
  }
  return data;
}

/**
 * 匯出 Paimon.moe 本地備份檔。
 * records：站內原神紀錄（parseImportFile 後的格式，須有 gacha_type／item_id／time／rank_type／id／item_type）。
 * items：paimon-items.json（item_id → {slug, name}）。
 * banners：banners.json 的 hk4e 陣列。
 * 千星奇遇（1000 池）直接排除（見上方註解）；1000 以外沒有 slug 的紀錄直接報錯，
 * 不無聲丟資料。回傳值頂層鍵順序同範例檔（字母順序）。
 */
export function exportPaimonMoe(records, uid, items, banners) {
  const numUid = Number(uid);
  if (!Number.isInteger(numUid) || numUid <= 0) throw new Error(`UID 格式不正確：${uid}`);
  if (!items || typeof items !== 'object') throw new Error('缺少 paimon-moe 物品對照表（paimon-items.json）');
  const hk4e = Array.isArray(banners) ? banners : banners?.hk4e;
  if (!Array.isArray(hk4e)) throw new Error('缺少卡池表（banners.json 的 hk4e）');
  const byPool = { 301: [], 400: [], 200: [], 302: [] };
  const listRows = [];
  const charWish = new Map();
  const weapWish = new Map();
  for (const r of records || []) {
    const gt = String(r.gacha_type);
    if (gt === '1000') continue; // 千星奇遇：paimon.moe 沒有此池，直接排除
    if (!Object.hasOwn(byPool, gt)) throw new Error(`不支援匯出 Paimon.moe 格式的池型：${gt}`);
    const it = items[String(r.item_id)];
    if (!it?.slug || !it?.name) throw new Error(`Paimon.moe 沒有 ${r.item_id}（${r.name || '未知物品'}）的資料，無法匯出；請先更新 paimon-items.json`);
    const isWeapon = r.item_type === 'weapon' || r.item_type === '武器';
    const serverTime = paimonSiteTimeToServerTime(r.time); // 站內 UTC → 伺服器時間（見上方註解）
    byPool[gt].push({
      time: serverTime,
      type: isWeapon ? 'weapon' : 'character',
      code: gt,
      id: it.slug,
      rank: Number(r.rank_type) || 0,
    });
    const wish = isWeapon ? weapWish : charWish;
    wish.set(it.slug, (wish.get(it.slug) || 0) + 1);
    listRows.push({
      uid: String(numUid),
      gacha_type: gt,
      item_id: '',
      count: '1',
      time: serverTime,
      name: it.name,
      lang: 'zh-cn',
      item_type: isWeapon ? '武器' : '角色',
      rank_type: String(r.rank_type),
      id: String(r.id),
      _isoTime: serverTime.replace(' ', 'T'),
      uigf_gacha_type: gt === '400' ? '301' : gt,
    });
  }
  // 時間升序；同一秒的抽按站內倒序反轉回時間順序（站內是時間倒序存檔，
  // paimon.moe 的 combined 是時間升序；同一秒內順序反了會算錯 4 星墊）。
  const chrono = (arr) => arr
    .map((p, i) => ({ ...p, _i: i }))
    .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : b._i - a._i))
    .map(({ _i, ...p }) => p);
  const charPeriods = paimonBannerPeriods(hk4e.filter((e) => e.type === 301 || e.type === 400), items);
  const weapPeriods = paimonBannerPeriods(hk4e.filter((e) => e.type === 302), items);
  const ce = paimonComputeCounter(chrono([...byPool[301], ...byPool[400]]), charPeriods, true);
  const std = paimonComputeCounter(chrono(byPool[200]), charPeriods, false);
  const wePulls = chrono(byPool[302]);
  const we = wePulls.length ? paimonComputeCounter(wePulls, weapPeriods, true) : null;
  const characters = {};
  for (const slug of PAIMON_FREE_CHARACTERS) {
    characters[slug] = { default: 1, wish: charWish.get(slug) || 0, manual: 0 };
  }
  for (const slug of [...charWish.keys()].sort()) {
    if (characters[slug]) continue;
    characters[slug] = { default: 0, wish: charWish.get(slug), manual: 0 };
  }
  const weapons = {};
  for (const slug of [...weapWish.keys()].sort()) {
    weapons[slug] = { default: 0, manual: 0, wish: weapWish.get(slug) };
  }
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const out = {
    ar: PAIMON_AR,
    characters,
    'collectables-updated': true,
    converted: now.toISOString(),
    info: {
      uid: String(numUid),
      lang: 'zh-cn',
      export_time: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
      export_timestamp: now.getTime(),
      export_app: 'ChiGacha',
      export_app_version: '0.1.0',
      uigf_version: 'v4.0',
    },
    list: sortRecordsDesc(listRows),
    locale: 'zh',
    'update-time': now.toISOString(),
    weapons,
    'wish-counter-character-event': ce,
    'wish-counter-setting': { firstTime: false, manualInput: false },
    'wish-counter-standard': std,
  };
  if (we) out['wish-counter-weapon-event'] = we;
  out['wish-uid'] = numUid;
  out.wl = PAIMON_WL;
  return out;
}

/** Paimon.moe 匯出檔文字（緊湊 JSON、無結尾換行，與範例備份檔位元組格式一致）。 */
export function exportPaimonMoeText(records, uid, items, banners) {
  return JSON.stringify(exportPaimonMoe(records, uid, items, banners));
}

/** Paimon.moe 匯出檔名（與 paimon.moe 的「Download Data」備份檔同名）。 */
export function paimonMoeFilename() {
  return 'paimon-moe-local-data.json';
}

// ---- WuWaTracker 格式匯出（鳴潮）----
//
// 照 WuWaTracker 現行站匯出檔（wuwatracker-pulls_{uid}.json，0.0.2）的結構
// （對照齊 2026-12-07 從現行站下載的檔案
// 700040763_2026-12-07_wuwatracker-pulls_23_4t5q.json，575 筆）：
//   {siteVersion: 'v4.8.34', version: '0.0.2', date: <匯出當下 ISO>,
//    playerId: '<uid>', pulls: [{cardPoolType, resourceId, qualityLevel,
//    name, time, isSorted, group}, ...]}
// pulls 平坦、不分池、無紀錄的池不出現；每筆只有 7 鍵（順序同站方檔）。
// 全域按 time 降序，同時間 pool 升序、group 降序。
// group：同一 (pool, time) 內按 (time, id) 升序的第幾抽（1 起；同一秒的
//   10 連共用時間戳，group 1–10），是站方去重的 key 之一
//   （uniqueKey = ISO 時間 + '-' + group）。
// 時間：站內是 UTC-8 存檔時間，匯出加 8 小時回 UTC，寫 ISO
//   'YYYY-MM-DDTHH:MM:SS+00:00'（站方檔混用 +00:00 與 Z，皆接受）。
// name：英文名（站方按英文名找圖與顯示；繁中名會顯示
//   domain.name.items.<繁中名>、圖變「*」）。對照表 WW_EN_NAME
//   （item_id → 站方英文寫法）：46 個取自舊站方檔（38 個按 resourceId
//   對照，8 個取自該檔 resourceId 為 null 的紀錄：白芷／異響空靈／無眠
//   烈火／悖論噴流／呼嘯重音／安可／椿／千古洑流）；12 個取自巴哈 3.8 版
//   官方中英對照表（緋雪／莫寧／愛彌斯／卡卡羅／麗貝卡／鑒心／卡提西婭／
//   守岸人／琳奈／露西／不屈命定之冠／永遠的啟明星；卡卡羅／鑒心站方全球
//   統計頁亦有）。對照表沒有的未來新物品沿用站內名字。
// resourceId：站方寫法——有數字的寫數字；Camellya（1603）、Encore
//   （1203）、千古洑流（21020015）在站方檔是 null，照寫 null。
//   （舊站方檔另有零星 3／4 星 null，那是舊資料缺漏、不是規則，不跟。）
const WUWA_TRACKER_VERSION = '0.0.2';
// 站方現行版號（設定檔匯出共用，見下）。
const WUWA_TRACKER_SITE_VERSION = 'v4.8.34';

// item_id → 站方英文名（見上；站方按英文名找圖與顯示）。
const WW_EN_NAME = {
  // 3 星武器（舊站方檔）
  '21010013': 'Broadblade of Night',
  '21010023': 'Originite: Type I',
  '21010043': 'Broadblade of Voyager',
  '21020013': 'Sword of Night',
  '21020023': 'Originite: Type II',
  '21020043': 'Sword of Voyager',
  '21030013': 'Pistols of Night',
  '21030023': 'Originite: Type III',
  '21030043': 'Pistols of Voyager',
  '21040013': 'Gauntlets of Night',
  '21040023': 'Originite: Type IV',
  '21040043': 'Gauntlets of Voyager',
  '21050013': 'Rectifier of Night',
  '21050023': 'Originite: Type V',
  '21050043': 'Rectifier of Voyager',
  // 4 星共鳴者（舊站方檔；白芷見上）
  '1102': 'Sanhua',
  '1103': 'Baizhi',
  '1106': 'Youhu',
  '1202': 'Chixia',
  '1204': 'Mortefi',
  '1303': 'Yuanwu',
  '1402': 'Yangyang',
  '1403': 'Aalto',
  '1504': 'Lumi',
  '1601': 'Taoqi',
  '1602': 'Danjin',
  // 4 星武器（舊站方檔；異響空靈／無眠烈火／悖論噴流／呼嘯重音見上）
  '21010024': 'Discord',
  '21010044': 'Dauntless Evernight',
  '21020064': 'Lunar Cutter',
  '21020084': 'Endless Collapse',
  '21030024': 'Cadenza',
  '21030044': 'Undying Flame',
  '21030064': 'Novaburst',
  '21030084': 'Relativistic Jet',
  '21040024': 'Marcato',
  '21040084': 'Celestial Spiral',
  '21050024': 'Variation',
  '21050084': 'Fusion Accretion',
  // 5 星共鳴者（舊站方檔；安可／椿見上；其餘巴哈 3.8 版官方對照表）
  '1104': 'Lingyang',
  '1107': 'Carlotta',
  '1108': 'Hiyuki',
  '1203': 'Encore',
  '1209': 'Mornye',
  '1210': 'Aemeath',
  '1301': 'Calcharo',
  '1308': 'Rebecca',
  '1405': 'Jianxin',
  '1409': 'Cartethyia',
  '1503': 'Verina',
  '1505': 'Shorekeeper',
  '1508': 'Chisa',
  '1509': 'Lynae',
  '1511': 'Lucy',
  '1603': 'Camellya',
  // 5 星武器（舊站方檔；千古洑流見上；其餘巴哈 3.8 版官方對照表）
  '21010015': 'Lustrous Razor',
  '21020015': 'Emerald of Genesis',
  '21020056': "Defier's Thorn",
  '21020076': 'Everbright Polestar',
};

// 站方寫 null resourceId 的物品（見上；其餘一律寫數字）。
const WW_NULL_RESOURCE_ID = new Set(['1203', '1603', '21020015']);

/** 站內 UTC-8 存檔時間 'YYYY-MM-DD HH:MM:SS' → UTC ISO 'YYYY-MM-DDTHH:MM:SS+00:00'。 */
export function wwArchiveTimeToUtcIso(siteTime) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(String(siteTime || '').trim());
  if (!m) throw new Error(`時間格式不正確：${siteTime}`);
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) + 8 * 3600 * 1000;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+00:00');
}

/** item_id → 站方 resourceId（見上）。 */
export function wwExportResourceId(itemId) {
  return WW_NULL_RESOURCE_ID.has(String(itemId)) ? null : Number(itemId);
}

/** item_id → 站方英文名；對照表沒有的沿用站內名字。 */
export function wwExportName(itemId, fallbackName) {
  return WW_EN_NAME[String(itemId)] || String(fallbackName || '');
}

export function exportWuWaTracker(records, uid) {
  const numUid = Number(uid);
  if (!Number.isInteger(numUid) || numUid <= 0) throw new Error(`UID 格式不正確：${uid}`);
  // 池內按 (time, id) 升序算 group；全域按 time 降序（同值 pool 升序、group 降序）
  const byPool = new Map();
  for (const r of records || []) {
    const p = Number(r.gacha_type);
    if (!Number.isInteger(p)) continue;
    if (!byPool.has(p)) byPool.set(p, []);
    byPool.get(p).push(r);
  }
  const pulls = [];
  for (const [pool, rows] of byPool) {
    const sorted = rows.slice().sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
    let run = 0;
    let prevTime = null;
    for (const r of sorted) {
      run = r.time === prevTime ? run + 1 : 1;
      prevTime = r.time;
      pulls.push({
        cardPoolType: pool,
        resourceId: wwExportResourceId(r.item_id),
        qualityLevel: Number(r.rank_type) || 0,
        name: wwExportName(r.item_id, r.name),
        time: wwArchiveTimeToUtcIso(r.time),
        isSorted: true,
        group: run,
      });
    }
  }
  pulls.sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : (a.cardPoolType - b.cardPoolType || b.group - a.group)));
  return {
    siteVersion: WUWA_TRACKER_SITE_VERSION,
    version: WUWA_TRACKER_VERSION,
    date: new Date().toISOString(),
    playerId: String(numUid),
    pulls,
  };
}

/** WuWaTracker 匯出檔文字（2 空格縮排、無結尾換行，與站方匯出檔位元組格式一致）。 */
export function exportWuWaTrackerText(records, uid) {
  return JSON.stringify(exportWuWaTracker(records, uid), null, 2);
}

/** WuWaTracker 匯出檔名（wuwatracker-pulls_{uid}.json；站方只認這個開頭，
    {uid}_{YYYY-MM-DD}_wuwatracker-pulls.json 會被匯入擋下，見 2026-12-07 實測）。 */
export function wuwaTrackerFilename(uid) {
  return `wuwatracker-pulls_${uid}.json`;
}

// ── WuWaTracker 設定檔匯出（鳴潮專用） ──
// 格式對照齊 2026-12-07 從現行站（v4.8.34）匯出的設定檔
// （檔名 {uid}_{YYYY-MM-DD}_wuwatracker-profile_{HH}_{隨機4碼}.json）：
// 單一 profile 物件 {id, siteVersion: 'v4.8.34', version: 2,
// achievements: [], items: [], todos: [], createdAt}，沒有 queryArgs——
// 設定檔只認 id（playerId），queryArgs（recordId／serverId）是 Convene 連結的
// 當次值，下次在 WuWaTracker 貼新連結匯喚取紀錄時它會自己更新。
// WuWaTracker 設定頁只有兩個匯入入口：匯入設定檔（對應這個檔）、
// 匯入喚取紀錄（對應 wuwatracker-pulls_{uid}.json，見上）。舊格式
// （0.0.1-beta）喚取紀錄檔裡沒有 playerId，匯入時是掛在目前啟用的設定檔
// 上，所以沒有有效的設定檔就會報 "Your active profile ID is invalid.
// We're changing it to Guest."；現行 0.0.2 喚取紀錄檔自帶頂層 playerId，
// 2026-12-07 實測清空後直接匯入也沒跳 Guest。先匯設定檔再匯喚取紀錄
// 仍是最保險的順序。
// 先前 0.0.2 data 陣列格式（{data: [{playerId, ..., queryArgs}], version: '0.0.2',
// lastUpdated, syncVersion: 0}）是 v4.0 時代（2025-04）的 profiles 備份，
// 現行站的匯出設定檔已改成這個單一物件格式，舊格式不再出。
const WUWA_TRACKER_PROFILE_VERSION = 2;

/** 站內鳴潮 UID → WuWaTracker 設定檔物件（v4.8.34 單一 profile 格式）。 */
export function exportWuWaTrackerProfile(uid) {
  const strUid = String(uid ?? '').trim();
  const numUid = Number(strUid);
  if (!strUid || !Number.isInteger(numUid) || numUid <= 0) throw new Error(`UID 格式不正確：${uid}`);
  return {
    id: strUid,
    siteVersion: WUWA_TRACKER_SITE_VERSION,
    version: WUWA_TRACKER_PROFILE_VERSION,
    achievements: [],
    items: [],
    todos: [],
    createdAt: new Date().toISOString(),
  };
}

/** WuWaTracker 設定檔匯出檔文字（緊湊 JSON、無結尾換行）。 */
export function exportWuWaTrackerProfileText(uid) {
  return JSON.stringify(exportWuWaTrackerProfile(uid));
}

/** WuWaTracker 設定檔匯出檔名（與現行站匯出檔同格式：{uid}_{YYYY-MM-DD}_wuwatracker-profile_{HH}_{隨機4碼}.json，月／日／時補 0）。 */
export function wuwaTrackerProfileFilename(uid) {
  const now = new Date();
  const rand = Array.from({ length: 4 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
  const p2 = (n) => String(n).padStart(2, '0');
  return `${uid}_${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}_wuwatracker-profile_${p2(now.getHours())}_${rand}.json`;
}

// ── zzz.rng.moe 匯出（絕區零專用） ──
// 格式對照齊的 rng.moe 備份檔 zzz-rngmoe-backup_2026-12-7_20_0kzi.json（version 1、game 'zzz'）：
// 頂層 {version: 1, game: 'zzz', data: {actionIdx, profileIdx: 2, profiles: {'1': {...}}, curProfileId: 1}}；
// profile 內 stores：0 是抽卡本體（identityHash／gachaBanners／gachaTypes／items／lastManualImportUid／
// share／itemAppend／flags／ambiguousPullCount／scheduleFingerprint），1 是 itemList（空陣列）、
// 2 是版本開關（全空）、3 是設定（player_gender 'm'、inventory_limit false）。
// 池型別：官方 1→1001 常駐、2→2001 獨家、3→3001 音擎、5→5001 邦布；
// UIGF 2003→1001、2001→2001、2002→3001、3001→5001；不歪池 102→12001、103→13001。
// 卡池 id：常駐 1001001、邦布 5001001（單一桶）；獨家／音擎是 2001000／3001000＋序號，
// 序號按卡池開始時間順序對照站上 JS 的 banner 圖檔 key（2001001_mellow_waveride.webp …
// 2001072_burning_night_into_day.webp），以備份檔 1592 筆全數驗算、0 誤差；
// 不歪池復刻桶：第 1 次 2002001／3002001、第 2 次 2002004／3002004。
// result：B 與常駐／邦布／不歪池一律 0；獨家／音擎 S：1＝贏 50/50、2＝歪、3＝大保底必 UP
// （classifyLimitedPull＋大保底狀態機，與 limitedStats 同邏輯，備份檔 S 全數吻合）；
// 獨家／音擎 A：站內沒有各池 A UP 名單、無法判定，寫 0（不影響任何統計，見 README；
// 4 星對錯齊說沒那麼重要）。pity：B＝0、A＝距上次 A／S 的抽數、S＝距上次 S 的抽數；
// no＝池內時間升序編號。統計公式（與備份檔存值逐項驗算一致）：winRate＝S 結果 1 數／
// （1＋2 數），非限定池 0；avgPityS／avgPityA＝S／A pity 平均（無則 0）；
// 現墊＝距上次 S／A 或 S 的抽數；s_challenge_win_streak／lose_streak＝S 挑戰最長連勝／
// 連敗（結果 3 大保底不打斷連勝敗）。時間：站內 UTC-8 存檔加 8 小時回真 UTC 毫秒
// （與 WuWaTracker 匯出同規則）；卡池檔期比對用台北時間（toTaipeiTime，站內存檔加 16 小時）。
// identityHash／scheduleFingerprint：推導方式未公開（不是 UID 的 crc32／md5／sha1），
// 沿用齊備份檔的值（同一帳號、同一卡池表版本）；rng.moe 匯入時若不認，站上再改。
const RNG_MOE_POOLS = [1001, 2001, 3001, 5001, 12001, 13001];
const NAP_TO_RNGMOE_TYPE = {
  1: 1001, 2003: 1001,
  2: 2001, 2001: 2001,
  3: 3001, 2002: 3001,
  5: 5001, 3001: 5001,
  102: 12001, 103: 13001,
};
// 獨家／音擎卡池序號表（rng.moe 站上 JS 的 banner 圖檔 key 順序）：第 N 個獨家檔期（開始時間順）取第 N 個。
const RNG_MOE_SERIALS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31, 33, 35, 37, 39, 41, 43, 45, 47, 49, 51, 53, 55, 57, 59, 61, 64, 66, 68, 70, 72];
// 齊的 rng.moe 備份檔（同一 UID、同一卡池表版本）的 profile 固定值。
const RNG_MOE_IDENTITY_HASH = '286c3cf6';
const RNG_MOE_SCHEDULE_FINGERPRINT = '9c34607f';

/** rng.moe 卡池 id：池型別＋抽卡時間（台北）→ banner id；需要 buildBannerIndex 產生的索引。 */
export function rngMoeBannerId(bannerIndex, rngType, timeStr) {
  if (rngType === 1001) return 1001001;
  if (rngType === 5001) return 5001001;
  const nap = bannerIndex?.nap || [];
  const t = toTaipeiTime(timeStr);
  if (rngType === 12001 || rngType === 13001) {
    // 不歪池復刻桶：102 檔期按開始時間順序，第 1 次 2002001／3002001、第 2 次 2002004／3002004
    const reruns = nap.filter((b) => b.type === 102).map((b) => b.start).sort();
    let idx = 0;
    for (let i = 0; i < reruns.length; i++) if (reruns[i] <= t) idx = i;
    return (rngType === 12001 ? 2002001 : 3002001) + 3 * idx;
  }
  // 獨家／音擎：2001 檔期開始時間順序 → 序號表（音擎與同檔期獨家共用序號）
  const slots = nap.filter((b) => b.type === 2001).map((b) => b.start).sort();
  let idx = 0;
  for (let i = 0; i < slots.length; i++) if (slots[i] <= t) idx = i;
  const serial = idx < RNG_MOE_SERIALS.length
    ? RNG_MOE_SERIALS[idx]
    : RNG_MOE_SERIALS[RNG_MOE_SERIALS.length - 1] + 2 * (idx - RNG_MOE_SERIALS.length + 1);
  return (rngType === 2001 ? 2001000 : 3001000) + serial;
}

/** 一池／一卡池的 rng.moe 統計（與備份檔存值公式一致）。 */
function rngMoeStats(rows, limited, pityS, pityA, lastItemId) {
  let count2 = 0;
  let count3 = 0;
  let count4 = 0;
  let sumS = 0;
  let sumA = 0;
  let nS = 0;
  let nA = 0;
  let sWin = 0;
  let sChal = 0;
  let maxWin = 0;
  let maxLose = 0;
  let curWin = 0;
  let curLose = 0;
  for (const x of rows) {
    if (x.rarity === 2) count2++;
    else if (x.rarity === 3) { count3++; sumA += x.pity; nA++; }
    else if (x.rarity === 4) {
      count4++; sumS += x.pity; nS++;
      if (!limited) continue;
      if (x.result === 1) { sWin++; sChal++; curWin++; curLose = 0; maxWin = Math.max(maxWin, curWin); }
      else if (x.result === 2) { sChal++; curLose++; curWin = 0; maxLose = Math.max(maxLose, curLose); }
      // result 3（大保底）：不打斷連勝／連敗
    }
  }
  return {
    count2, count3, count4,
    avgPityS: nS ? sumS / nS : 0,
    avgPityA: nA ? sumA / nA : 0,
    sWinCount: sWin,
    sChallengeCount: sChal,
    winRate: limited && sChal ? sWin / sChal : 0,
    pityS, pityA, lastItemId,
    s_challenge_win_streak: maxWin,
    s_challenge_lose_streak: maxLose,
  };
}

/** 站內絕區零紀錄 → zzz.rng.moe 備份檔物件（version 1）。records 用站內格式（rank_type 2/3/4、gacha_type 官方或 UIGF）。 */
export function exportRngMoe(records, uid, bannerIndex) {
  const numUid = Number(uid);
  if (!Number.isInteger(numUid) || numUid <= 0) throw new Error(`UID 格式不正確：${uid}`);
  // 池內時間升序（同秒按 id）；站內是時間倒序，先重排
  const sorted = (records || []).slice().sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
  // 全池 UP S 名單（classifyLimitedPull 回 unknown 時的退路：出現在任一卡池 UP 名單算 UP）
  const upSets = new Map();
  for (const p of [2001, 2002]) {
    const s = new Set();
    for (const b of bannerIndex?.nap || []) if (b.type === p) for (const id of b.up) s.add(String(id));
    upSets.set(p, s);
  }
  const items = {};
  const lastS = {};
  const lastA = {};
  const guaranteed = { 2001: false, 3001: false };
  const bannerRows = new Map();
  for (const t of RNG_MOE_POOLS) { items[t] = []; lastS[t] = 0; lastA[t] = 0; }
  for (const r of sorted) {
    const rngType = NAP_TO_RNGMOE_TYPE[Number(r.gacha_type)];
    if (!rngType) continue; // 不認得的池型別不匯出
    const rank = Number(r.rank_type) || 0; // 站內絕區零 rank 是官方 2/3/4＝rng.moe rarity
    const poolRows = items[rngType];
    const no = poolRows.length + 1;
    const pity = rank === 4 ? no - lastS[rngType] : rank === 3 ? no - lastA[rngType] : 0;
    let result = 0;
    if (rank === 4 && (rngType === 2001 || rngType === 3001)) {
      const apiType = rngType === 2001 ? 2001 : 2002;
      let cls = classifyLimitedPull(bannerIndex, 'nap', apiType, r.item_id, r.time);
      if (cls === 'unknown') cls = upSets.get(apiType)?.has(String(r.item_id)) ? 'up' : 'off';
      if (cls === 'up') { result = guaranteed[rngType] ? 3 : 1; guaranteed[rngType] = false; }
      else { result = 2; guaranteed[rngType] = true; }
    }
    const bannerId = rngMoeBannerId(bannerIndex, rngType, r.time);
    const row = {
      uid: String(r.id),
      id: Number(r.item_id),
      timestamp: Date.parse(String(r.time).replace(' ', 'T') + 'Z') + 8 * 3600 * 1000,
      rarity: rank,
      gacha: bannerId,
      gachaType: rngType,
      pity,
      manual: false,
      no,
      result,
    };
    poolRows.push(row);
    if (!bannerRows.has(bannerId)) bannerRows.set(bannerId, []);
    bannerRows.get(bannerId).push(row);
    if (rank >= 3) lastA[rngType] = no;
    if (rank === 4) lastS[rngType] = no;
  }
  const gachaTypes = {};
  for (const t of RNG_MOE_POOLS) {
    const rows = items[t];
    const st = rngMoeStats(rows, t === 2001 || t === 3001, rows.length - lastS[t], rows.length - lastA[t], rows.length ? rows[rows.length - 1].uid : '');
    gachaTypes[t] = {
      id: t,
      lastItemId: st.lastItemId,
      count2: st.count2, count3: st.count3, count4: st.count4,
      avgPityS: st.avgPityS, avgPityA: st.avgPityA,
      winRate: st.winRate, sWinCount: st.sWinCount, sChallengeCount: st.sChallengeCount,
      pity: { pityS: st.pityS, pityA: st.pityA },
      s_challenge_win_streak: st.s_challenge_win_streak,
      s_challenge_lose_streak: st.s_challenge_lose_streak,
    };
  }
  const gachaBanners = {};
  for (const id of [...bannerRows.keys()].sort((a, b) => a - b)) {
    const rows = bannerRows.get(id);
    const st = rngMoeStats(rows, rows[0].gachaType === 2001 || rows[0].gachaType === 3001, 0, 0, '');
    gachaBanners[id] = {
      id, gachaType: rows[0].gachaType,
      count2: st.count2, count3: st.count3, count4: st.count4,
      avgPityS: st.avgPityS, avgPityA: st.avgPityA,
      sWinCount: st.sWinCount, sChallengeCount: st.sChallengeCount,
      winRate: st.winRate,
      s_challenge_win_streak: st.s_challenge_win_streak,
      s_challenge_lose_streak: st.s_challenge_lose_streak,
    };
  }
  return {
    version: 1,
    game: 'zzz',
    data: {
      actionIdx: Date.now(),
      profileIdx: 2,
      profiles: {
        1: {
          name: 'Default',
          id: 1,
          bindUid: numUid,
          stores: {
            0: {
              identityHash: RNG_MOE_IDENTITY_HASH,
              gachaBanners,
              gachaTypes,
              items,
              lastManualImportUid: 0,
              share: { name: 'Proxy', profile: 3200000 },
              itemAppend: { 1011: 1, 1031: 1, 1081: 1 },
              flags: { full: true },
              ambiguousPullCount: 0,
              scheduleFingerprint: RNG_MOE_SCHEDULE_FINGERPRINT,
            },
            1: { itemList: [] },
            2: { version: 2, enabled: {}, arcadeEnabled: {}, poEnabled: {} },
            3: { version: 1, settings: { player_gender: 'm', inventory_limit: false } },
          },
          version: 12,
        },
      },
      curProfileId: 1,
    },
  };
}

/** zzz.rng.moe 匯出檔文字（緊湊 JSON、無結尾換行，與原檔位元組格式一致）。 */
export function exportRngMoeText(records, uid, bannerIndex) {
  return JSON.stringify(exportRngMoe(records, uid, bannerIndex));
}

/** zzz.rng.moe 匯出檔名（與原檔同格式：zzz-rngmoe-backup_YYYY-M-D_H_隨機4碼.json）。 */
export function rngMoeFilename(uid) {
  const now = new Date();
  const rand = Array.from({ length: 4 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
  return `zzz-rngmoe-backup_${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}_${now.getHours()}_${rand}.json`;
}

// ---- Star Rail Station 格式匯出（崩鐵）----
//
// 對照齊上傳的原檔 starrailstation-backup_2026-12-7_19_na18.dat（.dat，111K，
// 2598 筆，2026-12-07 備份）實測解開：
//   檔頭 3 位元組 'srs'，之後是 lz-string compressToUTF16(JSON)（UTF-8 文字檔，
//   見 web/lz-string.mjs；以 node 的 lz-string 套件驗算：壓縮結果 byte-identical、
//   解回與原 JSON 完全一致）。
//   {version: 2, profiles: {"1": {id, name, key}}, storageActionIdx, nextIdx,
//    data: {stores: {"1_warp-v2", "1_warp-social", "profileDataNew"}}, curAccountIdx}
//   1_warp-v2：{types: {1,2,11,12,21,22}, banners: {gachaId: {...}}, identities: {},
//                items_1, items_2, items_11, items_12, items_21, items_22}
//   單筆：{uid（紀錄 id 字串）, itemId（數字）, timestamp（毫秒 epoch）,
//          gachaType, gachaId（卡池 id）, rarity, manual: false,
//          pity4, pity5, pullNo（池內時間順序 1 起）, result,
//          anchorItemId: "0", sort: 1000000000 - pullNo}
//   items 陣列是 pullNo 降序（最新一抽在前）。
// result 語義（以原檔數據驗證）：0＝無 50/50 競爭（3 星、常駐／新手池、
//   或 UP 資料未知的 4 星）；2＝贏下 50/50；3＝大保底必 UP（上一金歪了）；
//   4＝輸掉 50/50（歪）。4 星與 5 星皆適用；聯動池（21／22）沒有 4 星 50/50，
//   4 星一律 2。5 星的 50/50 狀態機與站內 limitedStats 同邏輯（大保底不計入挑戰）。
// 墊數（以原檔驗證）：pity4／pity5 是池級 running count（含本抽）：每抽各＋1，
//   4 星出後 pity4 歸零、5 星出後 pity5 歸零（5 星不重算 pity4、4 星不重算 pity5——
//   5 星當抽的 pity4 是距上次 4 星的抽數，不是 1）。
// 聚合（types／banners，皆以原檔自身 items 重建、全部比對相符）：
//   pullCount3／4／5；avgPity5／avgPity4／avgPity4Char／avgPity4LC＝該池 5 星／
//   4 星／4 星角色（itemId＜20000）／4 星光錐（itemId≥20000）抽到時身上帶的池級
//   墊數之平均，無則 0；pity4／pity5＝池內最後一金之後的抽數（若最新一抽本身就是
//   該星級則為 0）；guarantee5／guarantee4＝池內最後一金是否為 result 4；
//   lastItemId＝池內最新一抽的 uid；rateupChallenges＝5 星中 result 2＋4 的個數，
//   rateupWins＝result 2 的個數。banners 同上（無 guarantee／lastItemId）；
//   其中 pity4／pity5 是卡池內自上次同星級後的抽數，avgPity 用抽到時身上帶的
//   池級墊數平均。
// 卡池 id：原檔已知的沿用（見 SRS_BANNER_MAP）；原檔沒有的（2026-05-15 之後的新
//   卡池、以及原檔沒抽到的舊卡池）按卡池開始時間順編（11 號池 2121 起、12 號池
//   3068 起、21 號池 5002）——僅匯出用、未經官方證實；以後站內卡池表新增條目時，
//   匯出只對「實際有抽卡的條目」按同規則續編（以已編最大號＋1），空條目不佔號。
// 卡池比對：站內卡池時間是 UTC+8 寫法、站內抽卡時間是 UTC，開始時間減 8 小時後
//   再比（與 toTaipeiTime 的＋16 小時不同：站內崩鐵時間就是 UTC，＋16 小時會把
//   卡池開始前 8 小時內的抽誤判到新卡池，實測 27 筆 3／4 星受影響、0 筆 5 星；
//   以原檔 2598 筆時間戳驗證，減 8 小時 0 筆落出窗口）。
// 並行卡池（同一站內卡池條目對到兩個 SRS 卡池，如 2015／2016）：5 星按自己的 UP
//   表分（UP 在誰那池就歸誰；歪的 5 星兩個表都沒有，歸 session）；4 星按 UP 表分
//   （分不出來的歸 session）；3 星歸 session；session（紀錄 id 前 10 碼相同）的
//   卡池取該 session 內 UP 訊號的多數（平手取最早的訊號，沒訊號歸該條目在原檔中
//   抽數多的那池）。池級統計不受卡池分配影響；5 星 UP 一定分對。
// 時間：站內時間字串就是 UTC（與原檔毫秒時間戳一致，2598 筆共同紀錄中 2540 筆
//   完全相符；58 筆不符是齊指示改過日期的那批，匯出照站內時間）。
// profile／dupePresets：沿用原檔備份的值（同一帳號；dupePresets 是使用者在 SRS
//   手動設的命座預設、不是抽卡推導的，見下方註解）。
// 檔名：starrailstation-backup_{年}-{月}-{日}_{時}_{隨機4碼}.dat（月日不補零，
//   與原檔同格式）。

// 站內卡池條目 → SRS 卡池 id。key 是 `${type}:${start}`（start 照 banners.json 原字串）。
// ids[0] 是預設池（該條目在原檔中抽數最多的卡池；單一卡池時只有一個）。
// 原檔沒有的條目是按開始時間順編的新號（見上方註解）。
const SRS_BANNER_MAP = {
  '11:2023-10-11 06:00:00': [2011],
  '11:2023-12-06 12:00:00': [2016, 2015],
  '11:2023-12-27 06:00:00': [2017],
  '11:2024-01-17 12:00:00': [2020],
  '11:2024-02-29 12:00:00': [2023],
  '11:2024-03-27 06:00:00': [2025],
  '11:2024-04-17 12:00:00': [2027],
  '11:2024-05-29 12:00:00': [2032, 2031],
  '11:2024-06-19 06:00:00': [2033, 2034],
  '11:2024-10-02 12:00:00': [2045],
  '11:2024-10-23 06:00:00': [2121],
  '11:2024-11-13 12:00:00': [2122],
  '11:2024-12-04 06:00:00': [2123],
  '11:2024-12-25 12:00:00': [2124],
  '11:2025-01-15 06:00:00': [2055],
  '11:2025-02-26 06:00:00': [2063],
  '11:2025-04-09 06:00:00': [2067],
  '11:2025-04-30 12:00:00': [2071],
  '11:2025-05-21 06:00:00': [2073],
  '11:2025-07-02 06:00:00': [2077, 2079],
  '11:2025-07-23 12:00:00': [2125],
  '11:2025-08-13 06:00:00': [2126],
  '11:2025-09-02 12:00:00': [2127],
  '11:2025-09-24 06:00:00': [2128],
  '11:2025-10-15 12:00:00': [2129],
  '11:2025-11-05 06:00:00': [2130],
  '11:2026-02-13 06:00:00': [2105],
  '11:2026-03-03 12:00:00': [2109],
  '11:2026-04-22 06:00:00': [2116],
  '11:2026-05-13 12:00:00': [2120],
  '11:2026-07-15 06:00:00': [2131],
  '11:2026-08-26 06:00:00': [2132],
  '11:2026-09-28 06:00:00': [2133],
  '11:2026-11-11 06:00:00': [2134],
  '12:2024-03-27 06:00:00': [3025],
  '12:2025-01-15 06:00:00': [3055],
  '12:2025-02-05 12:00:00': [3061],
  '12:2025-04-09 06:00:00': [3067],
  '12:2025-04-30 12:00:00': [3068],
  '12:2025-05-21 06:00:00': [3069],
  '12:2025-06-11 12:00:00': [3070],
  '21:2025-07-11 12:00:00': [5001],
  '21:2026-07-24 12:00:00': [5002],
  '22:2025-07-11 12:00:00': [6001],
};
// 並行卡池的 5 星 UP 分配（key 同上；值是 {卡池 id: [UP 的 5 星 itemId]}）。
// 以原檔 .dat 的 5 星 result 2／3 為準；沒抽到的那池用站內 up 剩下的補
// （如 2015 沒出過金，1302 是該條目 up 扣掉 2016 的 1006 後剩下的）。
const SRS_MERGED_UP5 = {
  '11:2023-12-06 12:00:00': { 2016: [1006], 2015: [1302] },
  '11:2024-05-29 12:00:00': { 2032: [1208], 2031: [1315] },
  '11:2024-06-19 06:00:00': { 2033: [1310], 2034: [1303] },
  '11:2025-07-02 06:00:00': { 2077: [1408], 2079: [1403, 1313, 1306] },
};
// 4 星 UP 表（以原檔 .dat 逐卡池萃出：result 2／3 的 4 星即當期 UP；
// 原檔沒抽全的卡池可能少列——該卡池沒出過的 UP 4 星不會在表裡，
// 屆時該 4 星 result 寫 0，不影響任何統計。2020／2031 的 UP 4 星原檔完全沒出過，不列＝空）。
const SRS_UP4 = {
  2011: [1108, 1201, 1202],
  2015: [1009, 1215],
  2016: [1009],
  2017: [1001, 1202],
  2023: [1108, 1201, 1215],
  2025: [1002, 1106, 1301],
  2027: [1103, 1110, 1111],
  2032: [1106, 1109, 1111],
  2033: [1214, 1301, 1312],
  2034: [1214, 1301, 1312],
  2045: [1105, 1312],
  2055: [1009, 1105, 1223],
  2063: [1109, 1110],
  2067: [1110],
  2071: [1002],
  2073: [1103, 1105, 1312],
  2077: [1001, 1202, 1207],
  2079: [1202],
  2105: [1106, 1201, 1215],
  2109: [1201, 1215],
  2116: [1109, 1214, 1301],
  2120: [1110, 1206, 1210],
  3025: [21000, 21001, 21017],
  3055: [21003, 21020],
  3061: [21017, 21051],
  3067: [21000, 21001, 21044],
};
// 齊的 Star Rail Station 備份檔（同一帳號）的固定值。
const SRS_PROFILE_ID = 'd25d5845';
const SRS_PROFILE_NAME = '默认';
// dupePresets 是使用者在 SRS 手動設的命座預設、不是抽卡推導的
// （原檔 29 位 4 星以上角色抽過 2 次以上，dupePresets 只有 8 位）；匯出沿用備份值。
const SRS_DUPE_PRESETS = { 1001: 1, 1002: 1, 1013: 3, 1103: 1, 1110: 1, 1201: 1, 1207: 1, 1305: 1 };
const SRS_NEXT_IDX = 21;
const SRS_PROFILE_DATA_IDX = 20;

/** 站內時間 'YYYY-MM-DD HH:MM:SS'（UTC）→ 毫秒 epoch。 */
function srsTimeToMs(timeStr) {
  const ms = Date.parse(String(timeStr || '').replace(' ', 'T') + 'Z');
  if (Number.isNaN(ms)) throw new Error(`時間格式不正確：${timeStr}`);
  return ms;
}

/** 一池／一卡池的 SRS 統計（與原檔存值公式一致，見上方註解）。rows 是已算好 pity／result 的列。 */
function srsStats(rows) {
  let pullCount3 = 0, pullCount4 = 0, pullCount5 = 0;
  let sum5 = 0, sum4 = 0, sum4Char = 0, sum4LC = 0;
  let n5 = 0, n4 = 0, n4Char = 0, n4LC = 0;
  let rateupWins = 0, rateupChallenges = 0;
  for (const x of rows) {
    if (x.rarity === 3) pullCount3++;
    else if (x.rarity === 4) {
      pullCount4++; sum4 += x.pity4; n4++;
      if (x.itemId < 20000) { sum4Char += x.pity4; n4Char++; }
      else { sum4LC += x.pity4; n4LC++; }
    } else if (x.rarity === 5) {
      pullCount5++; sum5 += x.pity5; n5++;
      if (x.result === 2) { rateupWins++; rateupChallenges++; }
      else if (x.result === 4) rateupChallenges++;
    }
  }
  return {
    pullCount3, pullCount4, pullCount5,
    avgPity4Char: n4Char ? sum4Char / n4Char : 0,
    avgPity4LC: n4LC ? sum4LC / n4LC : 0,
    avgPity4: n4 ? sum4 / n4 : 0,
    avgPity5: n5 ? sum5 / n5 : 0,
    rateupWins, rateupChallenges,
  };
}

/** 站內崩鐵紀錄 → Star Rail Station 備份檔物件（version 2）。bannerIndex 是 buildBannerIndex 的結果（必填，5 星 UP 判定與卡池對照用）。 */
export function exportStarRailStation(records, uid, bannerIndex) {
  const numUid = Number(uid);
  if (!Number.isInteger(numUid) || numUid <= 0) throw new Error(`UID 格式不正確：${uid}`);
  if (!bannerIndex?.hkrpg) throw new Error('匯出 Star Rail Station 需要卡池表（bannerIndex）');
  const rows = (records || []).slice().sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0)));
  const knownPools = new Set([1, 2, 11, 12, 21, 22]);
  for (const r of rows) {
    const p = Number(r.gacha_type);
    if (Number.isInteger(p) && !knownPools.has(p)) throw new Error(`不支援的池型別：${r.gacha_type}`);
  }
  // 卡池條目 → SRS id：表裡有的用表裡的；表裡沒有的（以後新增的卡池）只對「實際有
  // 抽卡的條目」按開始時間順編（空條目不佔號，避免未來新卡池編號跳號、也避免
  // fallback 號與官方真實編號衝突）。
  const entryIds = new Map();
  const maxIdByType = new Map();
  for (const [k, ids] of Object.entries(SRS_BANNER_MAP)) {
    entryIds.set(k, ids);
    const t = Number(k.split(':')[0]);
    maxIdByType.set(t, Math.max(maxIdByType.get(t) || 0, ...ids));
  }
  const slots = [];
  for (const e of (bannerIndex.hkrpg || []).slice().sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))) {
    const k = `${e.type}:${e.start}`;
    slots.push({ pool: e.type, startMs: srsTimeToMs(e.start) - 8 * 3600 * 1000, ids: entryIds.get(k) || null, up: e.up || new Set(), key: k, hasPulls: false });
  }
  const slotFor = (pool, t) => {
    let best = null;
    for (const s of slots) {
      if (s.pool !== pool) continue;
      if (s.startMs <= t && (!best || s.startMs > best.startMs)) best = s;
    }
    if (!best) for (const s of slots) {
      if (s.pool !== pool) continue;
      if (!best || s.startMs < best.startMs) best = s;
    }
    return best;
  };
  // 預掃：標記哪些卡池條目實際有抽卡，再只對這些未映射條目按開始時間順編新號
  //（slots 已按開始時間排序，依序編號即為順編）。
  for (const r of rows) {
    const slot = slotFor(Number(r.gacha_type), srsTimeToMs(r.time));
    if (slot) slot.hasPulls = true;
  }
  for (const type of [1, 2, 11, 12, 21, 22]) {
    let next = (maxIdByType.get(type) || 0) + 1;
    for (const s of slots) {
      if (s.pool !== type || s.ids || !s.hasPulls) continue;
      s.ids = [next];
      entryIds.set(s.key, [next]);
      maxIdByType.set(type, next);
      next += 1;
    }
  }
  // 某卡池的 5 星 UP 表（並行卡池用 SRS_MERGED_UP5 的分配，否則用條目的 up）。
  const up5For = (slot, gid) => {
    if (!slot) return new Set();
    const merged = SRS_MERGED_UP5[slot.key];
    if (merged && merged[gid]) return new Set(merged[gid].map(String));
    return new Set(slot.up || []);
  };
  const up4Has = (gid, itemId) => (SRS_UP4[gid] || []).includes(itemId);
  const types = {};
  const banners = {};
  const itemsOut = {};
  for (const pool of [1, 2, 11, 12, 21, 22]) {
    const poolRows = rows.filter((r) => Number(r.gacha_type) === pool);
    // 每筆對到條目
    const enriched = poolRows.map((r) => {
      if (pool === 1) return { r, slot: null, gid: 1001 };
      if (pool === 2) return { r, slot: null, gid: 4001 };
      const slot = slotFor(pool, srsTimeToMs(r.time));
      return { r, slot, gid: slot ? slot.ids[0] : pool };
    });
    // 並行卡池才需要分：先按條目分組，再在多卡池條目內按 session 分
    const bySlot = new Map();
    for (const x of enriched) {
      const k = x.slot ? x.slot.key : `pool${pool}`;
      if (!bySlot.has(k)) bySlot.set(k, { slot: x.slot, rows: [] });
      bySlot.get(k).rows.push(x);
    }
    for (const { slot, rows: srows } of bySlot.values()) {
      if (!slot || slot.ids.length === 1) continue;
      const sess = new Map();
      for (const x of srows) {
        const sk = String(x.r.id ?? '').slice(0, 10) || String(x.r.id);
        if (!sess.has(sk)) sess.set(sk, []);
        sess.get(sk).push(x);
      }
      // 每個 session 的卡池：取 session 內 UP 訊號的多數（平手取最早的訊號，沒訊號歸預設池）
      const sessGid = new Map();
      for (const [sk, g] of sess) {
        const votes = new Map();
        for (const x of g) {
          const item = String(x.r.item_id);
          const rank = Number(x.r.rank_type);
          let pick = null;
          if (rank === 5) {
            if (up5For(slot, slot.ids[0]).has(item)) pick = slot.ids[0];
            else if (up5For(slot, slot.ids[1]).has(item)) pick = slot.ids[1];
          } else if (rank === 4) {
            const in0 = up4Has(slot.ids[0], Number(item));
            const in1 = up4Has(slot.ids[1], Number(item));
            if (in0 && !in1) pick = slot.ids[0];
            else if (in1 && !in0) pick = slot.ids[1];
          }
          if (pick !== null) votes.set(pick, (votes.get(pick) || 0) + 1);
        }
        let gid = slot.ids[0];
        if (votes.size) {
          let top = -1;
          for (const [p, v] of votes) if (v > top) { top = v; gid = p; }
        }
        sessGid.set(sk, gid);
      }
      // 5 星／4 星有自己的 UP 訊號時，以自己的為準（不跟 session 走）；
      // 其餘（3 星、歪的 5 星、分不出來的 4 星）跟 session。
      for (const x of srows) {
        const item = String(x.r.item_id);
        const itemNum = Number(x.r.item_id);
        const rank = Number(x.r.rank_type);
        if (rank === 5) {
          if (up5For(slot, slot.ids[0]).has(item)) { x.gid = slot.ids[0]; continue; }
          if (up5For(slot, slot.ids[1]).has(item)) { x.gid = slot.ids[1]; continue; }
        } else if (rank === 4) {
          const in0 = up4Has(slot.ids[0], itemNum);
          const in1 = up4Has(slot.ids[1], itemNum);
          if (in0 && !in1) { x.gid = slot.ids[0]; continue; }
          if (in1 && !in0) { x.gid = slot.ids[1]; continue; }
        }
        x.gid = sessGid.get(String(x.r.id ?? '').slice(0, 10) || String(x.r.id));
      }
    }
    // 池級狀態機（時間升序）算 pity／result／pullNo
    let run4 = 0, run5 = 0, pullNo = 0;
    let guar5 = false, guar4 = false;
    const items = [];
    const bannerRows = new Map();
    const bannerRun = new Map();
    for (const x of enriched) {
      const r = x.r;
      const rank = Number(r.rank_type) || 0;
      const itemId = Number(r.item_id) || 0;
      pullNo++;
      run4++; run5++;
      const pity4 = run4, pity5 = run5;
      if (!bannerRun.has(x.gid)) bannerRun.set(x.gid, { run4: 0, run5: 0 });
      const br = bannerRun.get(x.gid);
      br.run4++; br.run5++;
      let result = 0;
      if (rank === 5 && pool !== 1 && pool !== 2) {
        if (up5For(x.slot, x.gid).has(String(itemId))) { result = guar5 ? 3 : 2; guar5 = false; }
        else { result = 4; guar5 = true; }
      } else if (rank === 4 && pool !== 1 && pool !== 2) {
        if (pool === 21 || pool === 22) { result = 2; guar4 = false; }
        else if (up4Has(x.gid, itemId)) { result = guar4 ? 3 : 2; guar4 = false; }
        else { result = 4; guar4 = true; }
      }
      if (rank === 4) { run4 = 0; br.run4 = 0; }
      if (rank === 5) { run5 = 0; br.run5 = 0; }
      const item = {
        uid: String(r.id),
        itemId,
        timestamp: srsTimeToMs(r.time),
        gachaType: pool,
        gachaId: x.gid,
        rarity: rank,
        manual: false,
        pity4, pity5,
        pullNo,
        result,
        anchorItemId: '0',
        sort: 1000000000 - pullNo,
      };
      items.push(item);
      if (!bannerRows.has(x.gid)) bannerRows.set(x.gid, []);
      bannerRows.get(x.gid).push(item);
    }
    const st = srsStats(items);
    types[pool] = {
      type: pool,
      lastItemId: items.length ? items[items.length - 1].uid : '0',
      pullCount3: st.pullCount3, pullCount4: st.pullCount4, pullCount5: st.pullCount5,
      avgPity4Char: st.avgPity4Char, avgPity4LC: st.avgPity4LC,
      avgPity4: st.avgPity4, avgPity5: st.avgPity5,
      pity4: run4, pity5: run5,
      guarantee5: guar5, guarantee4: guar4,
      rateupChallenges: st.rateupChallenges, rateupWins: st.rateupWins,
      advanceInfo: {},
    };
    for (const [gid, brows] of bannerRows) {
      const br = bannerRun.get(gid);
      const bst = srsStats(brows);
      banners[gid] = {
        id: gid,
        type: pool,
        pullCount3: bst.pullCount3, pullCount4: bst.pullCount4, pullCount5: bst.pullCount5,
        avgPity4Char: bst.avgPity4Char, avgPity4LC: bst.avgPity4LC,
        avgPity4: bst.avgPity4, avgPity5: bst.avgPity5,
        pity4: br.run4, pity5: br.run5,
        rateupWins: bst.rateupWins, rateupChallenges: bst.rateupChallenges,
        advanceInfo: {},
      };
    }
    itemsOut[pool] = items.slice().reverse();
  }
  return {
    version: 2,
    profiles: { 1: { id: SRS_PROFILE_ID, name: SRS_PROFILE_NAME, key: '1' } },
    storageActionIdx: Date.now(),
    nextIdx: SRS_NEXT_IDX,
    data: {
      stores: {
        '1_warp-v2': {
          types,
          banners,
          identities: {},
          items_1: itemsOut[1] || [],
          items_2: itemsOut[2] || [],
          items_11: itemsOut[11] || [],
          items_12: itemsOut[12] || [],
          items_21: itemsOut[21] || [],
          items_22: itemsOut[22] || [],
        },
        '1_warp-social': { name: String(numUid), icon: 8001, presets: {}, dupePresets: { ...SRS_DUPE_PRESETS } },
        profileDataNew: { curAccountId: '1', curAccountIdx: SRS_PROFILE_DATA_IDX, accountStore: { 1: { id: SRS_PROFILE_ID, name: SRS_PROFILE_NAME, key: '1' } } },
      },
    },
    curAccountIdx: 1,
  };
}

/** Star Rail Station 匯出檔文字（'srs'＋lz-string compressToUTF16 緊湊 JSON，與原檔位元組格式一致）。 */
export function exportStarRailStationText(records, uid, bannerIndex) {
  return 'srs' + compressToUTF16(JSON.stringify(exportStarRailStation(records, uid, bannerIndex)));
}

/** Star Rail Station 匯出檔名（與原檔同格式：starrailstation-backup_YYYY-M-D_H_隨機4碼.dat）。 */
export function starRailStationFilename(uid) {
  const now = new Date();
  const rand = Array.from({ length: 4 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
  return `starrailstation-backup_${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}_${now.getHours()}_${rand}.dat`;
}

/** 匯出 CSV（欄位與 HoYo.Gacha 匯出一致，可再匯回）。 */
export function exportCsv(records) {
  const cols = ['uid', 'gacha_id', 'gacha_type', 'item_id', 'count', 'time', 'name', 'lang', 'item_type', 'rank_type', 'id'];
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.join(',')];
  for (const r of sortRecordsDesc(records)) lines.push(cols.map((c) => esc(r[c])).join(','));
  return lines.join('\n');
}

/**
 * 觸發瀏覽器下載（匯入頁的 download() 用這個）。
 * a 必須先 append 進 document.body 再 click：有些手機瀏覽器／WebView 對不在 DOM 裡的
 * a 點了也沒反應（2026-12-07 實測：絕區零匯出按鈕與 UIGF 匯出按鈕在手機上都點了沒反應）。
 * 點完立刻把 a 從 DOM 移除，blob URL 延後 revoke（預設 1000ms，太早 revoke 會取消下載）。
 * doc 參數化是為了 node 測試能用假 document 驗證「先 append、再 click、後 remove」的順序。
 * 失敗時直接拋錯，由呼叫端用 say() 顯示，不要靜默失敗。
 */
export function triggerDownload(doc, name, text, type, { revokeDelayMs = 1000 } = {}) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = doc.createElement('a');
  a.href = url;
  a.download = name;
  doc.body.appendChild(a);
  try {
    a.click();
  } finally {
    doc.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), revokeDelayMs);
  }
  return url;
}

/** 統計：總數、各池數量、S 數、各池墊（距上次 S 的抽數）、最早／最晚。 */
export function summarize(records, gameId = null) {
  const byPool = {};
  let earliest = null;
  let latest = null;
  let sTotal = 0;
  for (const r of records || []) {
    const p = byPool[r.gacha_type] || (byPool[r.gacha_type] = { count: 0, s: 0, pity: 0 });
    p.count += 1;
    if (isSRecord(r, gameId)) { p.s += 1; sTotal += 1; }
    if (!earliest || r.time < earliest) earliest = r.time;
    if (!latest || r.time > latest) latest = r.time;
  }
  // 墊：各池從最新往回數，到第一個 S 為止的抽數
  for (const [gt, p] of Object.entries(byPool)) {
    const rows = sortRecordsDesc((records || []).filter((r) => r.gacha_type === gt));
    let pity = 0;
    for (const r of rows) {
      if (isSRecord(r, gameId)) break;
      pity += 1;
    }
    p.pity = pity;
    p.avg = p.s > 0 ? p.count / p.s : null; // 每金平均抽數
  }
  const total = (records || []).length;
  return { total, s: sTotal, avgPity: sTotal > 0 ? total / sTotal : null, byPool, earliest, latest };
}

/**
 * 解析一包遊戲紀錄 JSON 並算出摘要（首頁卡片／設定頁的資料概況用）：
 * { uid, total, s, avgPity }。只回摘要，不回全部紀錄。
 */
export function summarizeGame(jsonText, filename, gameId, opts = {}) {
  const parsed = parseImportFile(jsonText, filename, gameId, { metadata: opts.metadata });
  const sum = summarize(parsed.records, gameId);
  const out = { uid: parsed.uid, total: sum.total, s: sum.s, avgPity: sum.avgPity };
  // 首頁儀表板欄位（墊抽／大小保底／最近出金）：有給 banners 才判大小保底，
  // 沒給時 guaranteed 為 null、recent 的 cls 為 null，其餘照算。
  if (opts.dashboard) {
    out.dashboard = dashboardSummary(
      parsed.records, gameId,
      opts.banners ? buildBannerIndex(opts.banners) : null,
    );
  }
  return out;
}

// ---- 顯示用：S 判定、墊數、池名、保底、UP/歪 ----

/**
 * 是否為 S（金）。絕區零匯入檔的 rank_type 是官方 API rank（S=4），
 * UIGF 標準檔是 5，兩種都認；原神／崩鐵只認 5。
 * 例外：原神千星奇域（1000 池）的金不算 S（齊定案：不計入 S 總數），
 * 因此也不計入各池 S 數、現墊、平均出金與 S 清單。
 * gameId 不傳時維持舊行為（只認 '5'），既有測試不受影響。
 */
export function isSRecord(rec, gameId = null) {
  if (gameId === 'nap') return rec.rank_type === '4' || rec.rank_type === '5';
  if (gameId === 'hk4e' && String(rec.gacha_type) === '1000') return false;
  return rec.rank_type === '5';
}

/** S 紀錄舊到新，每筆附墊數（從上一個 S 之後算起，含本抽）。墊數按池分別計算。 */
export function sPulls(records, gameId = null) {
  const rows = [...(records || [])].sort((a, b) => {
    if (a.time !== b.time) return a.time < b.time ? -1 : 1;
    return compareIdDesc(b.id, a.id); // 同一秒：id 小的先（較早的一抽）
  });
  const sinceByPool = new Map();
  const out = [];
  for (const r of rows) {
    const key = String(r.gacha_type);
    const since = (sinceByPool.get(key) || 0) + 1;
    sinceByPool.set(key, since);
    if (isSRecord(r, gameId)) {
      out.push({ ...r, pity: since });
      sinceByPool.set(key, 0);
    }
  }
  return out;
}

// UIGF 池型 → 顯示名稱（含絕區零不歪池 102/103、原神非標準 1000）
const POOL_LABELS = {
  hk4e: { 100: '新手', 200: '常駐', 301: '角色活動', 302: '武器活動', 500: '集錄', 1000: '千星奇遇' },
  hkrpg: { 1: '常駐', 2: '新手', 11: '角色活動', 12: '光錐活動', 21: '聯動角色', 22: '聯動光錐' },
  nap: { 2001: '獨家', 2002: '音擎', 2003: '常駐', 3001: '邦布', 102: '角色不歪池', 103: '音擎不歪池' },
  ww: { 1: '限定共鳴者', 2: '限定武器', 3: '常駐共鳴者', 4: '常駐武器', 5: '新手', 6: '新手自選', 7: '回歸', 10: '聯動角色' },
};
export function poolLabel(gameId, gachaType) {
  const map = POOL_LABELS[gameId] || {};
  // 絕區零舊檔可能仍用官方型別 1/2/3/5，顯示時同樣對照
  const napApi = { 1: '常駐', 2: '獨家', 3: '音擎', 5: '邦布' };
  return map[String(gachaType)] || (gameId === 'nap' ? napApi[String(gachaType)] : undefined) || `池 ${gachaType}`;
}

// 保底數（HoyoBuddy constants.py）。soft（hard−16）保留在回傳值內供參考，條子變色不用它。
const HARD_PITY = {
  hk4e: { 100: 20, 200: 90, 301: 90, 302: 80, 500: 90, 1000: 70 },
  hkrpg: { 1: 90, 2: 50, 11: 90, 12: 80, 21: 90, 22: 80 },
  nap: { 2001: 90, 2002: 80, 2003: 90, 3001: 80, 102: 90, 103: 80 },
  // 鳴潮：每池硬保底 80（新手池 50 抽內必出 5 星共鳴者）；軟保底約 65～66 抽起（社群實測，官方未公布）
  ww: { 1: 80, 2: 80, 3: 80, 4: 80, 5: 50, 6: 80, 7: 80, 10: 80 },
};

// 條子滿刻度＝90 抽（齊定）：條長＝墊數／90，與該池保底無關；
// 白字只寫在條子裡（條子太短時顯示在條子右邊），不參與長度計算
// （viewer 用 inline width＋flex:none，字再長也不撐寬／壓短條子）。
export const BAR_FULL_PULLS = 90;

/** 條長百分比：墊數／90；超過滿條不超出 100%。 */
export function barPct(pity) {
  return Math.min(100, (pity / BAR_FULL_PULLS) * 100);
}

// 條子三段色分段不寫死，從每池保底去算：黃從保底×2/3 起、紅從保底×3/4 起。
// 保底 90 的池：黃 60～67、紅 ≥68（與星穹鐵道工坊一致）；保底 80：黃 53～59、紅 ≥60；
// 保底 70：黃 47～52、紅 ≥53；保底 50：黃 33～37、紅 ≥38；保底 20：黃 13～14、紅 ≥15。
export function pityInfo(gameId, gachaType) {
  const hard = HARD_PITY[gameId]?.[String(gachaType)];
  if (!hard) return null;
  return { hard, soft: hard - 16, warm: Math.round(hard * 2 / 3), hot: Math.round(hard * 3 / 4) };
}

/**
 * 某遊戲「全部」池子：有紀錄的＋0 抽的都要列出，不能省略。
 * 來源：GAMES 的標準池 ＋ POOL_LABELS 的額外池（原神 1000、崩鐵 21／22、
 * 絕區 102／103）＋紀錄裡實際出現的池（未來新池先有紀錄、設定還沒補也不會消失）。
 * 順序：preferredOrder（games.json 裡各遊戲設定的顯示順序）優先，未列出的按池號排最後。
 * 新增遊戲：只要在 GAMES／POOL_LABELS／HARD_PITY 補設定、games.json 加一筆，就會顯示。
 */
export function orderedPools(gameId, records, preferredOrder = []) {
  const known = new Set([
    ...(GAMES[gameId]?.pools || []).map((p) => String(p.uigf)),
    ...Object.keys(POOL_LABELS[gameId] || {}),
  ]);
  for (const r of records || []) known.add(String(r.gacha_type));
  const rank = (p) => {
    const i = preferredOrder.indexOf(p);
    return i >= 0 ? i : 1000 + Number(p);
  };
  return [...known].sort((a, b) => rank(a) - rank(b));
}

/** 某池統計；0 抽的池回 0 值，不回 undefined（空池也要顯示 0 抽／0 S／已墊 0 抽）。 */
export function poolStats(byPool, pool) {
  return byPool?.[String(pool)] || { count: 0, s: 0, pity: 0 };
}

/**
 * 紀錄時間轉台北時間。檔案裡的時間不是 UTC 也不是台北時間，而是 UTC-8：
 * 證據——上游 metadata 的卡池開始時間是台北時間（+08:00 明確標註），
 * 若把檔案時間當 UTC（+8h），絕區零有 8 抽 S 會落在該角色第一次當 UP 的卡池
 * 開始之前（例如柚葉 2025-07-15 19:28→台北 07-16 03:28，但 2.1 維護到 11:00
 * 才開服，柚葉根本還抽不到）；改當 UTC-8（+16h），89 抽限定 S 全部落在
 * 卡池時間內、零矛盾，且多抽恰好落在開池後數分鐘（如愛芮 1501 號卡
 * 12:00 開池、抽在 12:02），原神／崩鐵的判定在兩種換算下完全相同。
 * 來源應是匯出時把 UTC 時間又減了 8 小時（重複換算）。顯示與卡池比對一律用此換算。
 */
export function toTaipeiTime(timeStr) {
  const d = new Date(String(timeStr).replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return String(timeStr);
  d.setHours(d.getHours() + 16);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

// 限定池分類（50/50 角色池與 75/25 武器池分開算不歪率）
export const LIMITED_CHAR_POOLS = { hk4e: ['301'], hkrpg: ['11', '21'], nap: ['2001', '102'], ww: ['1', '10'] };
export const LIMITED_WEAPON_POOLS = { hk4e: ['302'], hkrpg: ['12', '22'], nap: ['2002', '103'], ww: ['2'] };
// 常駐池（每常駐平均用；鳴潮有兩個常駐池——共鳴者與武器，平均合併計算，見 viewer.mjs）
export const PERMANENT_POOLS = { hk4e: ['200'], hkrpg: ['1'], nap: ['2003'], ww: ['3', '4'] };

/** banners.json → { gameId: [{ type, start, up: Set }] }，按 start 排序。 */
export function buildBannerIndex(bannersByGame) {
  const index = {};
  for (const [gameId, list] of Object.entries(bannersByGame || {})) {
    index[gameId] = (list || [])
      .map((b) => ({ type: Number(b.type), start: String(b.start), up: new Set((b.up || []).map(String)) }))
      .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  }
  return index;
}

/**
 * 判定一抽限定 S 是 UP 還是歪。
 * 規則：取「開始時間最晚、且開始時間 <= 抽卡時間（台北時間）」的那個卡池，
 * 抽到的物品在該池 UpGolden 內就是 UP，否則是歪。
 * 用 start 而不用 end 比對：上游 metadata 的 EndTime 在絕區零有缺口／錯值
 *（如 37 天的「一池」），start 與 UpGolden 才是可信的部分。
 * 抽卡時間晚於最後一個已知卡池的開始時間、或遊戲沒有卡池資料時，回 'unknown'。
 * 例外——絕區零不歪池（102／103）：復刻跟 UP 是同一池，出的 S 一律是當期，
 * 直接判 UP，不查卡池表。
 * 例外——原神角色活動池有兩個並行池（301／400）：官方 API 分開記，但 HoyoBuddy
 * 匯出全部記成 301；限定角只能從自己的 UP 池出，301 紀錄裡出現 400 的 UP 角
 * 必定是抽了 400 池，應判 UP。所以 hk4e 301 判定時，把同一時段 301／400 的
 * UP 併在一起看（400 紀錄本身仍只對 400 的表）。
 */
export function classifyLimitedPull(bannerIndex, gameId, poolUigf, itemId, timeStr) {
  // 絕區零不歪池（102 角色／103 音擎）：復刻跟 UP 是同一池，出的 S 一定是當期，不可能歪。
  if (gameId === 'nap' && (Number(poolUigf) === 102 || Number(poolUigf) === 103)) return 'up';
  const types = (gameId === 'hk4e' && Number(poolUigf) === 301) ? [301, 400] : [Number(poolUigf)];
  const list = (bannerIndex?.[gameId] || []).filter((b) => types.includes(b.type));
  if (list.length === 0) return 'unknown';
  const t = toTaipeiTime(timeStr);
  let curStart = null;
  for (const b of list) {
    if (b.start <= t && (curStart === null || b.start > curStart)) curStart = b.start;
  }
  if (!curStart) return 'unknown';
  const up = new Set();
  for (const b of list) if (b.start === curStart) for (const id of b.up) up.add(id);
  return up.has(String(itemId)) ? 'up' : 'off';
}

/**
 * 限定池統計：角色池與武器池各算不歪率、每 UP 平均抽數、連 UP／連歪。
 * 只算主池（各列表第一個）：崩鐵 11／12、絕區 2001／2002——聯動池（21／22）與
 * 絕區不歪池（102／103）各有自己的保底，不計入主池的不歪率與每 UP 平均（與微信一致：
 * 崩鐵角色 9 勝／22 次＝40.9%、每 UP 角色 98.5 抽；合併算會變成 10／24＝41.7%）。
 * 不歪率＝小保底（50/50）勝率：只算真正拼 50/50 的那幾抽，大保底必 UP 的一抽
 * 不計入分母與分子。微信（提瓦特小助手）與 HoyoBuddy 皆如此算——原神 7 勝／15 次
 * ＝46.7%（HoyoBuddy 顯示 47%）；舊算法把全部 UP 除以全部金（15／23＝65.2%）是錯的。
 * 連 UP＝連續贏下小保底（50/50 勝）的次數；連歪＝連續輸掉小保底的次數——只看 50/50
 * 嘗試。歪＋後面那隻必 UP 的限定算一組（大保底）：大保底 UP 屬於前一組歪，不計入
 * 連 UP、也不打斷連歪（原神最後 4 金是「大保底 UP＋3 連勝」，所以是 3 連 UP 不是
 * 4 連 UP，微信提瓦特小助手同為 3；崩鐵開局連輸 6 次 50/50，微信顯示角色 6 連歪）。
 * 注意：鐵／絕的微信小程式是照連續出金算連 UP（大保底 UP 也算），跟這裡不同，所以
 * 崩鐵站上 4 連 UP（微信徽章 5）、絕區 3 連 UP（微信 4）。未判定的抽會打斷連勝／連歪。
 */
export function limitedStats(records, gameId, bannerIndex) {
  const calc = (pools, countFifty = true) => {
    const sList = sPulls((records || []).filter((r) => pools.includes(String(r.gacha_type))), gameId);
    let up = 0;
    let off = 0;
    let unknown = 0;
    let maxUp = 0;
    let maxLoss = 0;
    let curUp = 0;
    let curLoss = 0;
    // 50/50 統計：guaranteed 為真表示上一金歪了，下一金必 UP（大保底），不計入 50/50
    let fifty = 0;
    let fiftyWin = 0;
    let guaranteed = false;
    for (const r of sList) {
      const c = classifyLimitedPull(bannerIndex, gameId, r.gacha_type, r.item_id, r.time);
      // 連 UP 只算連續贏下小保底（50/50 勝）：大保底 UP 屬於前一組歪（歪＋大保底＝一組），不計入連 UP
      if (c === 'up') { up += 1; if (!guaranteed) { curUp += 1; maxUp = Math.max(maxUp, curUp); } }
      else if (c === 'off') { off += 1; curUp = 0; }
      else { unknown += 1; curUp = 0; curLoss = 0; }
      if (!countFifty) continue; // 沒有 50/50 的池（鳴潮限定武器 100% 當期）：不計 50/50 勝率，winRate 為 null、頁面不顯示
      if (c === 'unknown') { guaranteed = false; continue; } // 未判定：不計入 50/50，保底狀態也無從得知，重置
      if (guaranteed) { guaranteed = c === 'off'; continue; } // 大保底抽：UP 則保底消耗完畢，歪則（資料異常）保底續存；不影響連歪
      fifty += 1;
      if (c === 'up') { fiftyWin += 1; curLoss = 0; } // 50/50 勝：連歪歸零
      else { curLoss += 1; maxLoss = Math.max(maxLoss, curLoss); guaranteed = true; } // 50/50 輸：連歪＋1，下一金必 UP
    }
    const total = (records || []).filter((r) => pools.includes(String(r.gacha_type))).length;
    return {
      pulls: total,
      s: sList.length,
      up,
      off,
      unknown,
      winRate: fifty > 0 ? fiftyWin / fifty : null,
      fifty,
      fiftyWin,
      upAvg: up > 0 ? total / up : null, // 每出一隻 UP 平均花幾抽
      maxUpStreak: maxUp,
      maxOffStreak: maxLoss,
    };
  };
  // 角色／武器統計只算主池（各列表第一個）；限定 S 牆仍用全部限定池（見 viewer.mjs 的 LIMITED_SET）
  // 鳴潮限定武器池 100% 當期、不會歪，沒有 50/50 可拼：不計不歪率（winRate 為 null，頁面顯示 —）
  const main = (list) => (list || []).slice(0, 1);
  return {
    char: calc(main(LIMITED_CHAR_POOLS[gameId])),
    weapon: calc(main(LIMITED_WEAPON_POOLS[gameId]), gameId !== 'ww'),
  };
}

/**
 * 限定池多金統計（2026-12-15 齊定案）：限定池（角色＋武器＋聯動／不歪池）內，
 * 相鄰兩金間隔小於 10 抽（不含 10）視為連出；連出 2 金算一次雙金、3 金算一次
 * 三金，依此類推，不重複計。回傳 {2: 次數, 3: 次數, ...}。
 */
export function multiGoldStats(records, gameId) {
  const pools = [...(LIMITED_CHAR_POOLS[gameId] || []),
                 ...(LIMITED_WEAPON_POOLS[gameId] || [])];
  const counts = {};
  for (const pool of pools) {
    const sList = sPulls((records || []).filter(
      (r) => String(r.gacha_type) === String(pool)), gameId);
    let cluster = 1;
    for (let i = 1; i < sList.length; i++) {
      if (sList[i].pity < 10) cluster += 1;
      else {
        if (cluster >= 2) counts[cluster] = (counts[cluster] || 0) + 1;
        cluster = 1;
      }
    }
    if (cluster >= 2) counts[cluster] = (counts[cluster] || 0) + 1;
  }
  return counts;
}

/** 每角色 UP 平均的理論期望（抽）：90 保底三款 93.4、鳴潮 80 保底 81.2。 */
export const UP_AVG_EXPECTATION = { hk4e: 93.4, hkrpg: 93.4, nap: 93.4, ww: 81.2 };

/**
 * 歐氣稱號：看角色池每 UP 平均（含現墊，與頁面顯示的每 UP 平均同一數字），
 * 分段是期望值的絕對偏移、浮動計算不寫死：≤期望−10 小歐皇、≤期望+10 歐氣平平、
 * ≤期望+25 小非酋、>期望+25 大非酋。規則見 README，純顯示用。
 */
export function luckTitle(upAvg, gameId) {
  const exp = UP_AVG_EXPECTATION[gameId];
  if (upAvg == null || exp == null) return '—';
  if (upAvg <= exp - 10) return '小歐皇';
  if (upAvg <= exp + 10) return '歐氣平平';
  if (upAvg <= exp + 25) return '小非酋';
  return '大非酋';
}

// ---- 改版 v1.1.0 衍生統計（只呈現，不改既有統計定義）----

/** 每抽貨幣換算（四款皆 160／抽）：原石／星瓊／菲林／星聲。 */
export const PULL_CURRENCY = {
  hk4e: { name: '原石', per: 160 },
  hkrpg: { name: '星瓊', per: 160 },
  nap: { name: '菲林', per: 160 },
  ww: { name: '星聲', per: 160 },
};

/**
 * 某限定池目前大小保底狀態：true＝大保底（上一金歪了，下一金必 UP）、
 * false＝小保底、null＝判定不了（沒卡池表或最後一金未判定）。
 * 狀態機與 limitedStats 相同：歪→大保底，大保底抽 UP→消耗完畢。
 */
export function guaranteeState(records, gameId, bannerIndex, pool) {
  if (!bannerIndex) return null;
  const sList = sPulls((records || []).filter((r) => String(r.gacha_type) === String(pool)), gameId);
  let guaranteed = false;
  let seen = false;
  for (const r of sList) {
    const c = classifyLimitedPull(bannerIndex, gameId, pool, r.item_id, r.time);
    if (c === 'unknown') return null;
    seen = true;
    guaranteed = c === 'off' ? true : false;
  }
  return seen ? guaranteed : false;
}

/**
 * 最近出金清單（新到舊，跨池）：每筆附該池墊數、池名、台北日期、
 * 限定池的 UP／歪判定（cls：'up'／'off'／'unknown'，非限定池為 null）。
 * name 可能為空（HoYo 資料靠 metadata 補名），顯示端自行 fallback。
 */
export function recentSList(records, gameId, bannerIndex, limit = 10) {
  const limited = new Set([...(LIMITED_CHAR_POOLS[gameId] || []), ...(LIMITED_WEAPON_POOLS[gameId] || [])]);
  const pools = [...new Set((records || []).map((r) => String(r.gacha_type)))];
  const all = [];
  for (const pool of pools) {
    for (const r of sPulls((records || []).filter((x) => String(x.gacha_type) === pool), gameId)) {
      all.push(r);
    }
  }
  all.sort((a, b) => (a.time !== b.time ? (a.time < b.time ? 1 : -1) : compareIdDesc(a.id, b.id)));
  return all.slice(0, limit).map((r) => ({
    name: r.name || '',
    item_id: r.item_id,
    pool: String(r.gacha_type),
    poolLabel: poolLabel(gameId, r.gacha_type),
    pity: r.pity,
    date: toTaipeiTime(r.time).slice(0, 10),
    cls: limited.has(String(r.gacha_type)) && bannerIndex
      ? classifyLimitedPull(bannerIndex, gameId, r.gacha_type, r.item_id, r.time)
      : null,
  }));
}

/**
 * 首頁總覽儀表板摘要：角色／武器主池目前墊抽＋保底上限＋大小保底＋最近出金。
 * 只讀 summarize／pityInfo／guaranteeState／recentSList，不另算統計。
 */
export function dashboardSummary(records, gameId, bannerIndex = null) {
  const sum = summarize(records, gameId);
  const poolInfo = (pool) => {
    if (!pool) return null;
    const ps = poolStats(sum.byPool, pool);
    const info = pityInfo(gameId, pool);
    return {
      pool: String(pool),
      label: poolLabel(gameId, pool),
      pity: ps.pity,
      hard: info?.hard ?? null,
      soft: info?.soft ?? null,
      guaranteed: guaranteeState(records, gameId, bannerIndex, pool),
    };
  };
  return {
    char: poolInfo((LIMITED_CHAR_POOLS[gameId] || [])[0]),
    weapon: poolInfo((LIMITED_WEAPON_POOLS[gameId] || [])[0]),
    recent: recentSList(records, gameId, bannerIndex, 1)[0] || null,
  };
}

/**
 * 出貨抽數分布（分析頁長條圖）：S 墊數依 bucket 分桶（預設 10 抽一桶，
 * 1–10／11–20／…／81–90，超過 90 進最後一桶），附平均出金抽數標平均線。
 */
export function pityDistribution(records, gameId, bucket = 10) {
  const pools = [...new Set((records || []).map((r) => String(r.gacha_type)))];
  const pities = [];
  for (const pool of pools) {
    for (const r of sPulls((records || []).filter((x) => String(x.gacha_type) === pool), gameId)) {
      pities.push(r.pity);
    }
  }
  const maxBin = Math.ceil(90 / bucket);
  const bins = Array.from({ length: maxBin }, (_, i) => ({
    from: i * bucket + 1,
    to: (i + 1) * bucket,
    count: 0,
  }));
  for (const p of pities) {
    const idx = Math.min(maxBin - 1, Math.floor((p - 1) / bucket));
    bins[idx].count += 1;
  }
  return {
    bins,
    total: pities.length,
    avg: pities.length ? pities.reduce((a, b) => a + b, 0) / pities.length : null,
  };
}

/**
 * 每月抽數（分析頁時間長條）：以台北時間月份分桶，首末月之間缺月補 0，
 * 讓時間軸連續。回傳 [{ month: 'YYYY-MM', count }] 舊到新。
 */
export function monthlyPulls(records) {
  const byMonth = new Map();
  for (const r of records || []) {
    const m = toTaipeiTime(r.time).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(m)) continue;
    byMonth.set(m, (byMonth.get(m) || 0) + 1);
  }
  if (byMonth.size === 0) return [];
  const months = [...byMonth.keys()].sort();
  const [sy, sm] = months[0].split('-').map(Number);
  const [ey, em] = months[months.length - 1].split('-').map(Number);
  const out = [];
  for (let y = sy, m = sm; y < ey || (y === ey && m <= em);) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    out.push({ month: key, count: byMonth.get(key) || 0 });
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

/** 最歐一金（墊數最少）／最非一金（墊數最多），同墊數取最早一筆。 */
export function extremeS(records, gameId, bannerIndex = null) {
  const list = recentSList(records, gameId, bannerIndex, Number.MAX_SAFE_INTEGER);
  if (list.length === 0) return { luckiest: null, unluckiest: null };
  const byPityAsc = [...list].sort((a, b) => a.pity - b.pity || (a.date < b.date ? -1 : 1));
  const byPityDesc = [...list].sort((a, b) => b.pity - a.pity || (a.date < b.date ? -1 : 1));
  return { luckiest: byPityAsc[0], unluckiest: byPityDesc[0] };
}
