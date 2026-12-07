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

export const GAMES = {
  hk4e: {
    id: 'hk4e',
    name: '原神',
    bizCn: 'hk4e_cn',
    bizGlobal: 'hk4e_global',
    endpointOfficial: 'https://public-operation-hk4e.mihoyo.com/gacha_info/api/getGachaLog',
    endpointOversea: 'https://public-operation-hk4e-sg.hoyoverse.com/gacha_info/api/getGachaLog',
    // 千星奇遇（Miliastra Wonderland）走另一端點 getBeyondGachaLog（genshin.py 實作），同主機。
    endpointBeyondOfficial: 'https://public-operation-hk4e.mihoyo.com/gacha_info/api/getBeyondGachaLog',
    endpointBeyondOversea: 'https://public-operation-hk4e-sg.hoyoverse.com/gacha_info/api/getBeyondGachaLog',
    pools: [
      { api: 100, uigf: 100, name: '新手', en: 'Beginner' },
      { api: 200, uigf: 200, name: '常駐', en: 'Permanent' },
      { api: 301, uigf: 301, name: '角色活動', en: 'Character Event' },
      { api: 302, uigf: 302, name: '武器活動', en: 'Weapon Event' },
      { api: 500, uigf: 500, name: '集錄', en: 'Chronicled' },
      // 千星奇遇的 MW EVENT（2000）與服裝池（20011/20012/20021/20022）站內沒有池設定，暫不抓。
      { api: 1000, uigf: 1000, name: '千星奇遇', en: 'Miliastra Wonderland', endpoint: 'beyond' },
    ],
  },
  hkrpg: {
    id: 'hkrpg',
    name: '崩壞：星穹鐵道',
    bizCn: 'hkrpg_cn',
    bizGlobal: 'hkrpg_global',
    endpointOfficial: 'https://public-operation-hkrpg.mihoyo.com/common/hkrpg_gacha_record/api/getGachaLog',
    endpointOversea: 'https://public-operation-hkrpg-sg.hoyoverse.com/common/hkrpg_gacha_record/api/getGachaLog',
    endpointLdOfficial: 'https://public-operation-hkrpg.mihoyo.com/common/hkrpg_gacha_record/api/getLdGachaLog',
    endpointLdOversea: 'https://public-operation-hkrpg-sg.hoyoverse.com/common/hkrpg_gacha_record/api/getLdGachaLog',
    pools: [
      { api: 1, uigf: 1, name: '常駐', en: 'Permanent' },
      { api: 2, uigf: 2, name: '新手', en: 'Beginner' },
      { api: 11, uigf: 11, name: '角色活動', en: 'Character Event' },
      { api: 12, uigf: 12, name: '光錐活動', en: 'Light Cone Event' },
      // 聯動池（Fate，genshin.py StarRailBannerType FATE_CHARACTER=21 / FATE_WEAPON=22）走 getLdGachaLog。
      { api: 21, uigf: 21, name: '聯動角色', en: 'Collab Character', endpoint: 'ld' },
      { api: 22, uigf: 22, name: '聯動光錐', en: 'Collab Light Cone', endpoint: 'ld' },
    ],
  },
  nap: {
    id: 'nap',
    name: '絕區零',
    bizCn: 'nap_cn',
    bizGlobal: 'nap_global',
    endpointOfficial: 'https://public-operation-nap.mihoyo.com/common/gacha_record/api/getGachaLog',
    endpointOversea: 'https://public-operation-nap-sg.hoyoverse.com/common/gacha_record/api/getGachaLog',
    // 官方 API gacha_type → UIGF v4 gacha_type（以齊的 675 抽實檔驗證）。
    // 102／103 是官方 API 本來就有的型別（genshin.py ZZZBannerType：
    // EXCLUSIVE_RESCREENING=102 角色不歪池、REVERBERATION=103 音擎不歪池），
    // 不是時間拆分——請求時直接帶 gacha_type=102/103（real_gacha_type 同值）。
    pools: [
      { api: 1, uigf: 2003, name: '常駐', en: 'Stable Channel' },
      { api: 2, uigf: 2001, name: '獨家', en: 'Exclusive Channel' },
      { api: 3, uigf: 2002, name: '音擎', en: 'W-Engine Channel' },
      { api: 5, uigf: 3001, name: '邦布', en: 'Bangboo Channel' },
      { api: 102, uigf: 102, name: '角色不歪池', en: 'Exclusive Rescreening' },
      { api: 103, uigf: 103, name: '音擎不歪池', en: 'W-Engine Reverberation' },
    ],
  },
  ww: {
    id: 'ww',
    name: '鳴潮',
    // Kuro 喚取紀錄 API（非 HoYo 遊戲，沒有 game_biz／authkey）：
    // 遊戲內喚取紀錄頁的 Convene 連結帶 svr_id／player_id／record_id，
    // POST https://gmserver-api.aki-game2.net/gacha/record/query（國際服；國服 .com），
    // 一池一次回傳全部紀錄（官方只留 6 個月），連結約 10–20 分鐘過期。
    // 做法對照 Solaris Record（Kirara02/solaris-record）convene_api.dart／convene_url.dart。
    endpoint: 'https://gmserver-api.aki-game2.net/gacha/record/query',
    endpointCn: 'https://gmserver-api.aki-game2.com/gacha/record/query',
    // 保底 80（新手池 50），限定共鳴者 50/50、限定武器 100% 當期；保底同類池繼承。
    pools: [
      { api: 1, uigf: 1, name: '限定共鳴者', en: 'Featured Resonator' },
      { api: 2, uigf: 2, name: '限定武器', en: 'Featured Weapon' },
      { api: 3, uigf: 3, name: '常駐共鳴者', en: 'Permanent Resonator' },
      { api: 4, uigf: 4, name: '常駐武器', en: 'Permanent Weapon' },
      { api: 5, uigf: 5, name: '新手', en: 'Novice Convene' },
      { api: 6, uigf: 6, name: '新手自選', en: "Beginner's Choice Convene" },
      { api: 7, uigf: 7, name: '回歸', en: 'Giveback Event Convene' },
    ],
  },
};

// 官方 API rank_type → UIGF rank_type。
// 絕區零：API 2/3/4（B/A/S）→ UIGF 3/4/5，須 +1；
// 原神／崩鐵：官方 API 回傳即為星級（3/4/5），與 UIGF 相同，不加。
// （舊版無條件 +1 只對絕區零正確，原神／崩鐵抓取會把 5 星寫成 6 星，2026-12-05 修正。）
export function apiRankToUigf(rank, gameId = 'nap') {
  const n = Number(rank);
  return String(gameId === 'nap' ? n + 1 : n);
}
export function uigfRankToApi(rank, gameId = 'nap') {
  const n = Number(rank);
  return String(gameId === 'nap' ? n - 1 : n);
}

const URL_REGEX = /^https:\/\/.*(mihoyo\.com|hoyoverse\.com).*\?.*(authkey=.+).*$/i;
const KNOWN_REGIONS = new Set([
  'prod_gf_cn', 'prod_gf_jp', 'prod_gf_eu', 'prod_gf_us', 'prod_gf_sg',
  'prod_gf_kr', 'prod_official_usa', 'prod_official_eur', 'prod_official_asia',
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
 * 注意：entry.rank 的基準依遊戲而異——絕區零種子表存的是 API rank（2/3/4），
 * 原神／崩鐵種子表存的是 UIGF 星級（3/4/5，因官方 API 回傳即為星級）；
 * gameId 決定補 rank 時要不要 +1，傳錯遊戲會補錯星級。
 */
export function applyMetadata(rec, metadata, gameId = 'nap') {
  if (!metadata) return rec;
  if (rec.name && rec.rank_type && rec.item_type) return rec; // 欄位齊全就不查表
  const entry = metadata instanceof Map
    ? metadata.get(String(rec.item_id))
    : metadata[String(rec.item_id)];
  if (!entry) return rec;
  return {
    ...rec,
    name: rec.name || entry.name || '',
    // 絕區零 entry.rank 是 API rank，補進 UIGF 欄位前須 +1；原／鐵 entry.rank 已是 UIGF 星級，直接用
    rank_type: rec.rank_type || (entry.rank != null ? apiRankToUigf(entry.rank, gameId) : ''),
    item_type: rec.item_type || entry.type || '',
  };
}

/** 官方一筆 log → UIGF v4 形狀的內部紀錄（id 保留字串，避免大整數精度遺失）。 */
export function apiRecordToUigf(rec, pool, metadata = null, gameId = 'nap') {
  const base = {
    uid: String(rec.uid),
    gacha_id: String(rec.gacha_id ?? '0'),
    gacha_type: String(pool.uigf),
    item_id: String(rec.item_id ?? ''),
    count: String(rec.count ?? '1'),
    time: String(rec.time),
    // 上游 GachaLog：name 欄位又名 item_name，空字串視為缺失
    name: String(rec.name ?? rec.item_name ?? ''),
    lang: String(rec.lang ?? ''),
    item_type: String(rec.item_type ?? ''),
    rank_type: rec.rank_type === '' || rec.rank_type == null ? '' : apiRankToUigf(rec.rank_type, gameId),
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
      const row = apiRecordToUigf(rec, pool, metadata, parsed.game);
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
 * 只補這兩欄，不動 rank_type（各遊戲種子表的 rank 基準不同——絕區零表是 API rank，
 * 原神／崩鐵表是 UIGF 星級；rank 在匯入檔裡本來就有，缺了就交給 findIncomplete 提醒）。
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
// 照 WuWaTracker 匯出檔（wuwatracker-pulls_{uid}.json）的結構一模一樣
// （對照齊上傳的原檔 wuwatracker-pulls_700040763_21_lmrc.json，415 筆）：
//   {data: [[cardPoolType, [records...]], ...],
//    version: '0.0.1-beta', lastUpdated: <ISO>, syncVersion: -1}
// 每池一組，池內時間升序、num 連號；每筆欄位順序同原檔：
//   num, p4, p5, cardPoolType, resourceId, qualityLevel, name, resourceType,
//   count, time, isSorted, group
// 墊數語義（對照原檔 415 筆全數驗算，0 誤差）：
//   num：池內時間升序第幾抽（1 起）；p5：距上次 5 星的抽數（含本抽）；
//   p4：距上次 4 星「以上」的抽數（含本抽——5 星也會重算，遊戲 10 抽保底是 4 星以上）；
//   group：同一秒內連續抽的第幾抽（1 起；同一秒的 10 連共用時間戳，group 1–10）。
// 時間：站內是 UTC-8 存檔時間（原檔 UTC 減 8 小時），匯出加 8 小時回 UTC，
//   寫 ISO 'YYYY-MM-DDTHH:MM:SS+00:00'。
// resourceType：共鳴者 'Resonator'、4／5 星武器 'Weapon'；3 星武器在
//   2024-12-09（UTC）前寫 'Item'、之後寫 'Weapon'——原檔四池的 3 星
//   Item／Weapon 切換都落在同一個時間窗（最後 Item 2024-12-07、最早 Weapon
//   2024-12-10），應是 WuWaTracker／Kuro API 在 12 月初改了寫法；新紀錄
//   （2025 年以後）一律是現行的 'Weapon'。4 星武器原檔有一筆例外寫 'Item'
//   （塵雲旋臂 2025-01-02，單一筆噪音），匯出仍照規則寫 'Weapon'。
//   （WuWaTracker 以 resourceId 認物品，resourceType 只影響顯示。）
const WW_WEAPON_ITEM_CUTOFF_UTC = '2024-12-09T00:00:00+00:00';
// name：站內存的繁中名（原檔是英文；WuWaTracker 以 resourceId 認物品，名字只顯示用）。
// 池：站內有的池全出，再加原檔有的基本池 1–7（沒抽的是空陣列），順序 1,2,3,4,5,6,7,10；
//   聯動池 10 的 cardPoolType 未經 WuWaTracker 實測確認，先照站內池號寫 10。
// 文字格式同原檔：緊湊 JSON（無縮排）、無結尾換行。
// 檔名：wuwatracker-pulls_{uid}.json（與原檔同格式）。
const WUWA_TRACKER_VERSION = '0.0.1-beta';
// 原檔的 7 個基本池（1–7）永遠都在，沒抽的是空陣列；站內其他池（聯動 10）再往後加
const WUWA_TRACKER_BASE_POOLS = [1, 2, 3, 4, 5, 6, 7];

/** 站內 UTC-8 存檔時間 'YYYY-MM-DD HH:MM:SS' → UTC ISO 'YYYY-MM-DDTHH:MM:SS+00:00'。 */
export function wwArchiveTimeToUtcIso(siteTime) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(String(siteTime || '').trim());
  if (!m) throw new Error(`時間格式不正確：${siteTime}`);
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) + 8 * 3600 * 1000;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+00:00');
}

/** WuWaTracker 的 resourceType（見上：3 星武器按 2024-12-09 切換寫法）。utcIso 是匯出用的 UTC 時間。 */
export function wwExportResourceType(r, utcIso = '') {
  const rank = Number(r.rank_type);
  if (r.item_type === '共鳴者' || /共鳴|resonator/i.test(String(r.item_type || ''))) return 'Resonator';
  if (rank >= 4) return 'Weapon';
  return String(utcIso || '') >= WW_WEAPON_ITEM_CUTOFF_UTC ? 'Weapon' : 'Item';
}

export function exportWuWaTracker(records, uid) {
  const numUid = Number(uid);
  if (!Number.isInteger(numUid) || numUid <= 0) throw new Error(`UID 格式不正確：${uid}`);
  const byPool = new Map();
  for (const r of records || []) {
    const p = Number(r.gacha_type);
    if (!Number.isInteger(p)) continue;
    if (!byPool.has(p)) byPool.set(p, []);
    byPool.get(p).push(r);
  }
  // 站內有的池全出（不漏任何一筆），再加原檔有的基本池 1–7，數字升序
  const poolNums = [...new Set([...byPool.keys(), ...WUWA_TRACKER_BASE_POOLS])].sort((a, b) => a - b);
  const data = poolNums.map((pool) => {
    const rows = (byPool.get(pool) || [])
      .slice()
      .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
    let lastHit = 0; // 最近一次 4 星以上的 num（1 起，0 表示還沒出過）
    let last5 = 0; // 最近一次 5 星的 num
    let run = 0; // 同一秒內連續抽的第幾抽
    let prevTime = null;
    const list = rows.map((r, idx) => {
      const num = idx + 1;
      run = r.time === prevTime ? run + 1 : 1;
      prevTime = r.time;
      const rank = Number(r.rank_type) || 0;
      const utcTime = wwArchiveTimeToUtcIso(r.time);
      const row = {
        num,
        p4: num - lastHit,
        p5: num - last5,
        cardPoolType: pool,
        resourceId: Number(r.item_id),
        qualityLevel: rank,
        name: String(r.name || ''),
        resourceType: wwExportResourceType(r, utcTime),
        count: Number(r.count ?? 1) || 1,
        time: utcTime,
        isSorted: true,
        group: run,
      };
      if (rank >= 4) lastHit = num;
      if (rank === 5) last5 = num;
      return row;
    });
    return [pool, list];
  });
  return {
    data,
    version: WUWA_TRACKER_VERSION,
    lastUpdated: new Date().toISOString(),
    syncVersion: -1,
  };
}

/** WuWaTracker 匯出檔文字（緊湊 JSON、無結尾換行，與原檔位元組格式一致）。 */
export function exportWuWaTrackerText(records, uid) {
  return JSON.stringify(exportWuWaTracker(records, uid));
}

/** WuWaTracker 匯出檔名（與原檔同格式）。 */
export function wuwaTrackerFilename(uid) {
  return `wuwatracker-pulls_${uid}.json`;
}

// ── WuWaTracker Profile 匯出（v4 profiles 檔，鳴潮專用） ──
// 格式對照齊的 wuwatracker-profiles 匯出檔（version '0.0.2'）：
// 頂層 {data: [{playerId, achievements: [], items: [], todos: [],
// queryArgs: {playerId, recordId, serverId, languageCode: 'en', serverArea: 'global'}}],
// version: '0.0.2', lastUpdated, syncVersion: 0}；檔名 wuwatracker-profiles.json。
// v4 的 pulls（wuwatracker-pulls_{uid}.json，0.0.1-beta，見上）與 profiles 是兩個檔，
// 要用 Data Settings 的 Import Profile／Import Pull History 各匯一次。
// 只匯 pulls 時，若站上沒有該 playerId 的有效 profile，就報
// "Your active profile ID is invalid. We're changing it to Guest."，
// 所以要先匯這個 profile 檔註冊 profile，再匯 pulls 檔。
// recordId／serverId 是 Convene 連結帶的當次值（約 10–20 分鐘過期），
// 站內不存（record_id 只留記憶體），這裡寫空字串；下次在 WuWaTracker
// 貼新的 Convene 連結匯入時它會自己更新，profile 本人只認 playerId。
const WUWA_TRACKER_PROFILE_VERSION = '0.0.2';

/** 站內鳴潮 UID → WuWaTracker v4 profiles 檔物件（0.0.2，與齊的匯出檔同結構）。 */
export function exportWuWaTrackerProfile(uid) {
  const strUid = String(uid ?? '').trim();
  const numUid = Number(strUid);
  if (!strUid || !Number.isInteger(numUid) || numUid <= 0) throw new Error(`UID 格式不正確：${uid}`);
  return {
    data: [{
      playerId: strUid,
      achievements: [],
      items: [],
      todos: [],
      queryArgs: {
        playerId: strUid,
        recordId: '',
        serverId: '',
        languageCode: 'en',
        serverArea: 'global',
      },
    }],
    version: WUWA_TRACKER_PROFILE_VERSION,
    lastUpdated: new Date().toISOString(),
    syncVersion: 0,
  };
}

/** WuWaTracker Profile 匯出檔文字（緊湊 JSON、無結尾換行）。 */
export function exportWuWaTrackerProfileText(uid) {
  return JSON.stringify(exportWuWaTrackerProfile(uid));
}

/** WuWaTracker Profile 匯出檔名（與 v4 profiles 匯出檔同名）。 */
export function wuwaTrackerProfileFilename() {
  return 'wuwatracker-profiles.json';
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
export function summarizeGame(jsonText, filename, gameId) {
  const parsed = parseImportFile(jsonText, filename, gameId);
  const sum = summarize(parsed.records, gameId);
  return { uid: parsed.uid, total: sum.total, s: sum.s, avgPity: sum.avgPity };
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

/** 平均出金（總抽／S 數）對應的歐氣稱號。規則見 README，純顯示用。 */
export function luckTitle(avgPity) {
  if (avgPity == null) return '—';
  if (avgPity <= 60) return '小歐皇';
  if (avgPity <= 70) return '歐氣平平';
  if (avgPity <= 80) return '小非酋';
  return '大非酋';
}
