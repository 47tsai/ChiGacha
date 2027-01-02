// ChiGacha 共用工具：首頁／紀錄頁／匯入頁／設定頁共用。
// 純邏輯＋fetch，不碰各頁的版面；遊戲清單與檔案位置來自 games.json。
import { DEFAULT_PROXY_URL, DEFAULT_SYNC_URL } from './games-meta.mjs?v=1.1.11';
// core-records 只在真的要解析／合併紀錄時才動態載入（v1.1.7 拆 core 後，
// 解析／合併獨立成精簡模組，不再拖抓取與匯出格式表）：
// 首頁與側欄只用 esc／fetchJson／loadManifest，不必先吞它。
let corePromise = null;
const loadCore = () => (corePromise ??= import('./core-records.mjs?v=1.1.11'));

// Service worker：network-first，讓改版後第一次進站就是新版，不用手動重整。
// updateViaCache:'none' 避免 sw.js 本身被 HTTP 快取卡住舊版。
// 已有舊 SW 控制頁面時，新版接管後自動重載一次（sessionStorage 防迴圈）；
// 第一次安裝（原本沒 controller）不重載，避免進站閃一下。
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    // 防迴圈用時間戳：同一次接管只重載一次，但同 session 之後再部署新版
    // 還能再重載（舊版用布林旗標，第二次更新就被擋、要手動重整）。
    try {
      const last = Number(sessionStorage.getItem('chigacha-sw-reloaded') || 0);
      if (Date.now() - last < 30000) return;
      sessionStorage.setItem('chigacha-sw-reloaded', String(Date.now()));
    } catch { /* sessionStorage 不可用就直接重載 */ }
    location.reload();
  });
  navigator.serviceWorker
    .register(new URL('./sw.js', import.meta.url), { updateViaCache: 'none' })
    .then((reg) => {
      // 主動檢查新版：瀏覽器預設更新檢查可能隔很久，部署後下一次進站
      // 就該發現。回到前景時再查一次（節流 60 秒），不用手動重整。
      let lastCheck = 0;
      const check = () => {
        if (Date.now() - lastCheck < 60000) return;
        lastCheck = Date.now();
        reg.update().catch(() => {});
      };
      check();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
    })
    .catch(() => { /* SW 註冊失敗不擋站台功能，退回一般 HTTP 快取 */ });
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const maskUid = (uid) => { const s = String(uid || ''); return s.length > 7 ? s.slice(0, 3) + '****' + s.slice(-3) : s; };
export const fmt = (n, d = 1) => (n == null || Number.isNaN(n) ? '—' : Number(n).toFixed(d));

// chi-system v2.2.0 數字滾動（ChiNumber，chi-system/motion.js）：整數大數字用，
// 值與口徑不變、只換呈現；motion.js 沒載到就退回原數字文字。
export const chiNum = (value, label) =>
  (typeof window !== 'undefined' && window.ChiNumber)
    ? window.ChiNumber.html(value, { label: label ?? String(value) })
    : String(value);

/** 資料檔 export_timestamp（秒）→ 台北時間 'MM/DD HH:mm'；沒有就回空字串 */
export function fmtUpdatedAt(ts) {
  const n = Number(ts);
  if (!n) return '';
  const d = new Date((n + 8 * 3600) * 1000);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

// 資料檔一律向伺服器重新驗證（no-cache：沒變回 304 用快取，變了立刻拿新版）。
// GitHub Pages 給 max-age=600，不驗證的話同步完 10 分鐘內網站會看起來沒更新。
export const NO_CACHE = { cache: 'no-cache' };

/** 抓 JSON 並檢查 HTTP 狀態：404／500 回的是錯誤頁 HTML，直接 .json() 只會丟看不懂的解析錯誤 */
export async function fetchJson(url, label) {
  const r = await fetch(url, NO_CACHE);
  if (!r.ok) throw new Error(`${label}載入失敗（HTTP ${r.status}）`);
  return r.json();
}

// games.json 只抓一次，各頁共用（新增遊戲改這一份設定就好）；
// 失敗不留著 rejected promise，之後重試要能重新抓
let manifestPromise = null;
export function loadManifest() {
  if (!manifestPromise) {
    manifestPromise = fetchJson('./games.json', '遊戲清單').catch((e) => {
      manifestPromise = null;
      throw e;
    });
  }
  return manifestPromise;
}
// summary.json（側欄膠囊＋首頁卡片共用）：只抓一次，避免首頁抓兩次
let summaryPromise = null;
export function loadSummary() {
  if (!summaryPromise) {
    summaryPromise = fetchJson('./summary.json', '首頁摘要')
      .then((d) => d?.games || null)
      .catch(() => { summaryPromise = null; return null; });
  }
  return summaryPromise;
}
export function gameEntry(manifest, gameId) {
  return (manifest?.games || []).find((g) => g.id === gameId) || null;
}

export function proxyUrl() {
  try { return localStorage.getItem('chigacha-proxy') || DEFAULT_PROXY_URL; } catch { return DEFAULT_PROXY_URL; }
}
export function syncKey() {
  try { return localStorage.getItem('chigacha-sync-key') || ''; } catch { return ''; }
}
export function syncUrl() { return DEFAULT_SYNC_URL; }

export function loadLocal(gameId) {
  try {
    const raw = localStorage.getItem(`chigacha-records-${gameId}`);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj || !Array.isArray(obj.records) || !obj.uid) return null;
    return obj;
  } catch { return null; }
}
export function saveLocal(gameId, data) {
  try { localStorage.setItem(`chigacha-records-${gameId}`, JSON.stringify({ uid: data.uid, records: data.records })); } catch {}
}
export function clearLocal(gameId) {
  try { localStorage.removeItem(`chigacha-records-${gameId}`); } catch {}
}

/**
 * 載入某遊戲需要的全部資料：games.json 設定、限定卡池表、名稱／頭像種子表、紀錄。
 * 本地紀錄與站上預設資料一律合併（id 去重、舊紀錄優先）：別台裝置同步到
 * repo 的新紀錄不會被這台的舊本地資料擋住，這台讀到的新抽也不會消失。
 * 回傳 { entry, banners, meta, uid, records, imported, updatedAt }。
 */
export async function loadGameBundle(gameId, { fresh = false, banners: needBanners = true } = {}) {
  // 卡池表路徑固定、core 模組也不依賴 games.json：與 manifest 平行抓，
  // 不等 games.json 回來才開始（v1.1.11 量測：瀑布少一趟來回）。
  // 匯入／設定頁用不到卡池表（123KB），needBanners=false 就不抓。
  const corePromise = loadCore();
  const bannersPromise = needBanners ? fetchJson('./banners.json', '卡池表') : Promise.resolve(null);
  // manifest 先失敗時這兩個 promise 沒人接，避免 unhandled rejection（錯誤仍由 Promise.all 拋出）
  corePromise.catch(() => {});
  bannersPromise.catch(() => {});
  const manifest = await loadManifest();
  const entry = gameEntry(manifest, gameId);
  if (!entry) throw new Error(`games.json 沒有 ${gameId} 這款遊戲`);
  // fresh：立刻同步後重抓紀錄，繞過 GitHub Pages／CDN 快取
  const dataUrl = fresh ? `${entry.data}?t=${Date.now()}` : entry.data;
  const [{ parseImportFile, mergeRecords }, banners, meta, data] = await Promise.all([
    corePromise,
    bannersPromise,
    fetchJson(entry.meta, '名稱表'),
    fetchJson(dataUrl, '抽卡紀錄'),
  ]);
  const parsed = parseImportFile(data, entry.data, gameId, { metadata: meta });
  const updatedAt = data?.info?.export_timestamp || null;
  const local = loadLocal(gameId);
  if (!local) return { entry, banners, meta, uid: parsed.uid, records: parsed.records, imported: false, updatedAt };
  try {
    const { merged, uid } = mergeRecords(parsed.records, local.records, parsed.uid);
    return { entry, banners, meta, uid, records: merged, imported: true, updatedAt };
  } catch {
    // 本地 UID 與預設不一致（換帳號殘留）：以預設資料為準，不讓整站打不開
    return { entry, banners, meta, uid: parsed.uid, records: parsed.records, imported: false, updatedAt };
  }
}
