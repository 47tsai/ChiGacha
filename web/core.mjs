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
    pools: [
      { api: 100, uigf: 100, name: '新手', en: 'Beginner' },
      { api: 200, uigf: 200, name: '常駐', en: 'Permanent' },
      { api: 301, uigf: 301, name: '角色活動', en: 'Character Event' },
      { api: 302, uigf: 302, name: '武器活動', en: 'Weapon Event' },
      { api: 500, uigf: 500, name: '集錄', en: 'Chronicled' },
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
    ],
  },
  nap: {
    id: 'nap',
    name: '絕區零',
    bizCn: 'nap_cn',
    bizGlobal: 'nap_global',
    endpointOfficial: 'https://public-operation-nap.mihoyo.com/common/gacha_record/api/getGachaLog',
    endpointOversea: 'https://public-operation-nap-sg.hoyoverse.com/common/gacha_record/api/getGachaLog',
    // 官方 API gacha_type → UIGF v4 gacha_type（以齊的 675 抽實檔驗證）
    pools: [
      { api: 1, uigf: 2003, name: '常駐', en: 'Stable Channel' },
      { api: 2, uigf: 2001, name: '獨家', en: 'Exclusive Channel' },
      { api: 3, uigf: 2002, name: '音擎', en: 'W-Engine Channel' },
      { api: 5, uigf: 3001, name: '邦布', en: 'Bangboo Channel' },
    ],
  },
};

// 官方 API rank_type → UIGF rank_type（API 2/3/4 = B/A/S → UIGF 3/4/5）
export function apiRankToUigf(rank) {
  return String(Number(rank) + 1);
}
export function uigfRankToApi(rank) {
  return String(Number(rank) - 1);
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
export function buildApiUrl(parsed, apiGachaType, endId = '0', size = 20) {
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
  return `${parsed.endpoint}?${q.toString()}`;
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
 * metadata 格式：{ [item_id]: { name, rank（API rank_type，2/3/4）, type } }，
 * 可由 Map 或一般物件傳入；不傳則不補值（缺欄位會留在 findIncomplete 的回報裡）。
 * 注意：這裡補的是 API rank，轉 UIGF 時才 +1。
 */
export function applyMetadata(rec, metadata) {
  if (!metadata) return rec;
  if (rec.name && rec.rank_type && rec.item_type) return rec; // 欄位齊全就不查表
  const entry = metadata instanceof Map
    ? metadata.get(String(rec.item_id))
    : metadata[String(rec.item_id)];
  if (!entry) return rec;
  return {
    ...rec,
    name: rec.name || entry.name || '',
    // entry.rank 是 API rank_type，補進 UIGF 欄位前須 +1（與 apiRecordToUigf 一致）
    rank_type: rec.rank_type || (entry.rank != null ? apiRankToUigf(entry.rank) : ''),
    item_type: rec.item_type || entry.type || '',
  };
}

/** 官方一筆 log → UIGF v4 形狀的內部紀錄（id 保留字串，避免大整數精度遺失）。 */
export function apiRecordToUigf(rec, pool, metadata = null) {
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
    rank_type: rec.rank_type === '' || rec.rank_type == null ? '' : apiRankToUigf(rec.rank_type),
    id: String(rec.id),
  };
  return applyMetadata(base, metadata);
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
    const url = buildApiUrl(parsed, pool.api, endId, 20);
    const json = await requestWithRetry(fetchFn, url);
    const list = json?.data?.list || [];
    if (!Array.isArray(list) || list.length === 0) break;
    let hitStop = false;
    for (const rec of list) {
      if (stopAtEndId !== null && BigInt(rec.id) <= stopAtEndId) {
        hitStop = true;
        break;
      }
      const row = apiRecordToUigf(rec, pool, metadata);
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

function normalizeRecord(raw, gameId) {
  const r = { ...raw };
  for (const k of ['uid', 'gacha_id', 'gacha_type', 'item_id', 'count', 'time', 'name', 'lang', 'item_type', 'rank_type', 'id']) {
    if (r[k] === undefined || r[k] === null) r[k] = '';
    else r[k] = String(r[k]);
  }
  if (gameId === 'nap') {
    const gt = Number(r.gacha_type);
    if (API_TO_UIGF_NAP[gt]) r.gacha_type = String(API_TO_UIGF_NAP[gt]); // 官方型別 → UIGF
  }
  if (!r.time || !r.id) throw new Error('匯入資料缺 time 或 id');
  return r;
}

function parseUigfJson(data, gameId) {
  const version = data?.info?.uigf_version || '';
  if (!/^v[234]\./.test(version)) {
    throw new Error(`不支援的 UIGF 版本：${version || '（無版本）'}，支援 v2.0–v4.2`);
  }
  const uid = data?.info?.uid;
  if (!uid) throw new Error('UIGF 檔缺少 info.uid，無法驗證帳號');
  if (!Array.isArray(data.list)) throw new Error('UIGF 檔缺少 list');
  return { uid: String(uid), records: data.list.map((r) => normalizeRecord(r, gameId)), format: `UIGF ${version}` };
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
 * 匯入檔案內容（文字）→ { uid, records, format }。
 * 支援 UIGF v2.0–v4.2、SRGF v1.0、CSV。呼叫端再用 mergeRecords 合併並驗 UID。
 */
export function parseImportFile(text, filename, gameId) {
  const name = String(filename || '').toLowerCase();
  if (name.endsWith('.csv')) return parseCsv(text, gameId);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('檔案不是合法的 JSON 或 CSV');
  }
  if (data?.info?.uigf_version) return parseUigfJson(data, gameId);
  if (data?.info?.srgf_version) return parseSrgfJson(data, gameId);
  throw new Error('無法識別檔案格式：需為 UIGF / SRGF JSON 或 CSV');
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
export function summarize(records) {
  const byPool = {};
  let earliest = null;
  let latest = null;
  for (const r of records || []) {
    const p = byPool[r.gacha_type] || (byPool[r.gacha_type] = { count: 0, s: 0, pity: 0 });
    p.count += 1;
    if (r.rank_type === '5') p.s += 1;
    if (!earliest || r.time < earliest) earliest = r.time;
    if (!latest || r.time > latest) latest = r.time;
  }
  // 墊：各池從最新往回數，到第一個 S 為止的抽數
  for (const [gt, p] of Object.entries(byPool)) {
    const rows = sortRecordsDesc((records || []).filter((r) => r.gacha_type === gt));
    let pity = 0;
    for (const r of rows) {
      if (r.rank_type === '5') break;
      pity += 1;
    }
    p.pity = pity;
  }
  return { total: (records || []).length, byPool, earliest, latest };
}
