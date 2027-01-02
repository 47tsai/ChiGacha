// ChiGacha core-fetch — 連結解析與官方 API 抓取（v1.1.7 從 core.mjs 拆出）。
// 只有匯入頁（貼連結讀取）需要；紀錄／分析／匯出／設定頁不載。
// 設計對照與安全規則見 core.mjs 檔頭（authkey 只存在記憶體與使用者裝置）。
import { GAMES } from './games-meta.mjs?v=1.1.12';
import { sortRecordsDesc } from './core-shared.mjs?v=1.1.12';
export { GAMES } from './games-meta.mjs?v=1.1.12';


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
