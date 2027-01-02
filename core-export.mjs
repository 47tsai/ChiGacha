// ChiGacha core-export — 第三方格式匯出（v1.1.7 從 core.mjs 拆出）。
// UIGF／CSV／paimon.moe／WuWaTracker／rng.moe／Star Rail Station 格式表都在這裡，
// 只有匯出頁載入。格式與檔名與原 core.mjs 逐字一致。
import { compressToUTF16 } from './lz-string.mjs?v=1.1.11';
import { sortRecordsDesc } from './core-shared.mjs?v=1.1.11';
import { toTaipeiTime, classifyLimitedPull } from './core-stats.mjs?v=1.1.11';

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

