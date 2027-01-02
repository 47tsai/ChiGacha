// ChiGacha core-records — 紀錄解析／合併／同步（v1.1.7 從 core.mjs 拆出）。
// 每頁載入資料都要 parseImportFile＋mergeRecords（common.loadGameBundle），
// 所以這支保持精簡：不含連結抓取、不含第三方匯出格式表。
// HoyoBuddy 匯出與 pushSync 在這裡，因為同步（匯入頁）與匯出頁都要用。
import { GAMES } from './games-meta.mjs?v=1.1.12';
import { sortRecordsDesc } from './core-shared.mjs?v=1.1.12';
export { GAMES } from './games-meta.mjs?v=1.1.12';
export { sortRecordsDesc } from './core-shared.mjs?v=1.1.12';

/** 找出缺 name 或 rank_type 的不完整紀錄（API 回空欄位且 metadata 也補不到）。 */
export function findIncomplete(records) {
  return (records || []).filter((r) => !r.name || !r.rank_type || !r.item_type);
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
 * 回傳 { merged, added, skipped, uid, addedRecords }（addedRecords 為實際新增的紀錄，匯入預覽 diff 用）。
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
  const addedRecords = [];
  for (const r of incoming || []) {
    const id = String(r.id);
    if (r.uid) {
      if (uid && String(r.uid) !== uid) throw new Error(`UID 不一致：現有 ${uid}，匯入 ${r.uid}`);
      uid = String(r.uid);
    }
    if (byId.has(id)) { skipped += 1; continue; } // 已有 → 跳過，舊的不被蓋掉
    byId.set(id, r);
    addedRecords.push(r);
    added += 1;
  }
  return { merged: sortRecordsDesc([...byId.values()]), added, skipped, uid, addedRecords };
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
    // text 也可以是已解析的 JSON 物件（站內資料檔 fetch 回來就是物件，
    // 不必 stringify 再 parse 一次；v1.1.11 量測：原神檔往返約 17ms、手機節流下更明顯）
    let data = text;
    if (typeof text === 'string') {
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error('檔案不是合法的 JSON 或 CSV');
      }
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
