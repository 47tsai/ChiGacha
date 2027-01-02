// ChiGacha core-stats — 統計與顯示判定（v1.1.7 從 core.mjs 拆出）。
// 紀錄頁／分析頁／設定頁只載這支＋core-records，不再吞匯出格式表（paimon／
// WuWaTracker／rng.moe／Star Rail Station）與連結抓取邏輯。
// 統計定義與原 core.mjs 逐字一致，未改任何算法。
import { GAMES } from './games-meta.mjs?v=1.1.12';
import { compareIdDesc, sortRecordsDesc } from './core-shared.mjs?v=1.1.12';
import { parseImportFile, mergeRecords } from './core-records.mjs?v=1.1.12';
export { GAMES } from './games-meta.mjs?v=1.1.12';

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

// 總花費顯示（齊 2027-01-02 定案）：只是顯示切換，不改紀錄與統計。
// 歪＋大保底合併成一條時總抽數可達兩倍保底，滿條改 180 抽（2×90），
// 同池所有列同刻度才比得出貴便宜；一般模式刻度不變。
export const TOTAL_COST_BAR_FULL_PULLS = BAR_FULL_PULLS * 2;

/** 總花費模式條長百分比：總抽數／180；超過滿條不超出 100%。 */
export function totalCostBarPct(total) {
  return Math.min(100, (total / TOTAL_COST_BAR_FULL_PULLS) * 100);
}

/**
 * 總花費合併（純顯示）：輸入舊到新的 S 列 [{ r, cls }]（r.pity 為該金墊數，
 * cls 為 'up'／'off'／'unknown'／null），輸出舊到新的顯示列
 * [{ r, cls, total, parts, hasOff }]。
 * 連續的歪累積到下一個 UP 合併成一列（原神武器定軌連歪兩次也全加）：
 * r／cls 用 UP 那隻，total＝各歪 pity＋UP pity，parts 為合併明細（舊到新），
 * hasOff 表示含歪（顯示端保留歪印章）。沒有歪的 UP 單列。
 * 最後還沒等到 UP 的 pending 歪保持單列（不跟已墊合併）；
 * unknown／null 單列且中斷累積，它之前的 pending 歪先單列輸出。
 */
export function mergeTotalCostRows(rows) {
  const out = [];
  let pending = [];
  const standalone = (row) => ({
    r: row.r, cls: row.cls, total: row.r.pity, parts: [row], hasOff: row.cls === 'off',
  });
  const flushPending = () => {
    for (const row of pending) out.push(standalone(row));
    pending = [];
  };
  for (const row of rows || []) {
    if (row.cls === 'off') {
      pending.push(row);
    } else if (row.cls === 'up') {
      const parts = [...pending, row];
      pending = [];
      out.push({
        r: row.r,
        cls: 'up',
        total: parts.reduce((sum, p) => sum + p.r.pity, 0),
        parts,
        hasOff: parts.some((p) => p.cls === 'off'),
      });
    } else {
      flushPending();
      out.push(standalone(row));
    }
  }
  flushPending();
  return out;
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
 * 匯入前預覽 diff（v1.1.12，齊定案：紀錄增刪先列差異、確認才匯入）。
 * 只算不存：內部走 mergeRecords（UID 不一致照樣 throw，不進預覽），
 * 回傳合併結果＋給預覽彈窗的差異摘要：
 * { merged, added, skipped, uid, addedRecords, beforeTotal, afterTotal,
 *   byPool: [{ pool, label, count }], timeRange: { from, to } | null,
 *   newS: [{ id, name, pool, label, time, pity }], incompleteCount }
 * newS 墊數在合併後脈絡按池算（sPulls 對 merged 算、再以 id 對回新增），
 * 時間一律台北時間；名稱用紀錄 name、缺了用 metadata 補、再缺用 #item_id。
 */
export function importDiff(existing, incoming, { gameId = null, expectedUid = null, metadata = null, incomplete = null } = {}) {
  const { merged, added, skipped, uid, addedRecords } = mergeRecords(existing, incoming, expectedUid);
  const byPoolMap = new Map();
  for (const r of addedRecords) {
    const pool = String(r.gacha_type);
    byPoolMap.set(pool, (byPoolMap.get(pool) || 0) + 1);
  }
  const byPool = [...byPoolMap.entries()].map(([pool, count]) => ({
    pool, label: poolLabel(gameId, pool), count,
  }));
  let timeRange = null;
  if (addedRecords.length) {
    const times = addedRecords.map((r) => String(r.time)).sort();
    timeRange = {
      from: toTaipeiTime(times[0]).slice(0, 16),
      to: toTaipeiTime(times[times.length - 1]).slice(0, 16),
    };
  }
  const addedIds = new Set(addedRecords.map((r) => String(r.id)));
  const newS = sPulls(merged, gameId)
    .filter((r) => addedIds.has(String(r.id)))
    .map((r) => ({
      id: String(r.id),
      name: r.name || metadata?.items?.[String(r.item_id)]?.name || `#${r.item_id}`,
      pool: String(r.gacha_type),
      label: poolLabel(gameId, r.gacha_type),
      time: toTaipeiTime(r.time).slice(0, 16),
      pity: r.pity,
    }));
  return {
    merged, added, skipped, uid, addedRecords,
    beforeTotal: (existing || []).length,
    afterTotal: merged.length,
    byPool, timeRange, newS,
    incompleteCount: Array.isArray(incomplete) ? incomplete.length : (incomplete || 0),
  };
}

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
