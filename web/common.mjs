// ChiGacha 共用工具：首頁／紀錄頁／匯入頁／設定頁共用。
// 純邏輯＋fetch，不碰各頁的版面；遊戲清單與檔案位置來自 games.json。
import { parseImportFile } from './core.mjs';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const maskUid = (uid) => { const s = String(uid || ''); return s.length > 7 ? s.slice(0, 3) + '****' + s.slice(-3) : s; };
export const fmt = (n, d = 1) => (n == null || Number.isNaN(n) ? '—' : Number(n).toFixed(d));

// games.json 只抓一次，各頁共用（新增遊戲改這一份設定就好）
let manifestPromise = null;
export function loadManifest() {
  if (!manifestPromise) manifestPromise = fetch('./games.json').then((r) => r.json());
  return manifestPromise;
}
export function gameEntry(manifest, gameId) {
  return (manifest?.games || []).find((g) => g.id === gameId) || null;
}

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
 * 優化：本地已有匯入紀錄時，不抓預設 data 檔（省一次大檔請求）；只有用預設資料時才抓。
 * 回傳 { entry, banners, meta, uid, records, imported }。
 */
export async function loadGameBundle(gameId) {
  const manifest = await loadManifest();
  const entry = gameEntry(manifest, gameId);
  if (!entry) throw new Error(`games.json 沒有 ${gameId} 這款遊戲`);
  const [banners, meta] = await Promise.all([
    fetch('./banners.json').then((r) => r.json()),
    fetch(entry.meta).then((r) => r.json()),
  ]);
  const local = loadLocal(gameId);
  if (local) return { entry, banners, meta, uid: local.uid, records: local.records, imported: true };
  const data = await fetch(entry.data).then((r) => r.json());
  const parsed = parseImportFile(JSON.stringify(data), entry.data, gameId, { metadata: meta });
  return { entry, banners, meta, uid: parsed.uid, records: parsed.records, imported: false };
}
