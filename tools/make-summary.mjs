// 產生 summary.json：首頁只抓這一份小檔案顯示四款總覽，不用抓四份完整紀錄。
// 由 GitHub Actions 在 data-*.json 變更時自動跑（.github/workflows/summary.yml），
// 也可手動：node tools/make-summary.mjs [資料目錄，預設 repo 根目錄]
// v1.1.0 起每款多帶 dashboard（角色／武器池墊抽、大小保底、最近出金），
// 大小保底判定需要 banners.json、最近出金名稱需要各遊戲 metadata 補名，
// 兩者都在 repo 內，CI 產生時一併讀；讀不到就退回無 dashboard 的舊格式，
// 首頁有 fallback 不會壞。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarizeGame } from '../core.mjs';

const root = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'games.json'), 'utf8'));
const maskUid = (uid) => {
  const s = String(uid || '');
  return s.length > 7 ? s.slice(0, 3) + '****' + s.slice(-3) : s;
};
const readJsonIf = (path) => {
  try { return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null; }
  catch { return null; }
};
const banners = readJsonIf(join(root, 'banners.json'));

const games = {};
for (const g of manifest.games) {
  const text = readFileSync(join(root, g.data), 'utf8');
  const metadata = g.meta ? readJsonIf(join(root, g.meta)) : null;
  const sum = summarizeGame(text, g.data, g.id, { metadata, banners, dashboard: true });
  let updatedAt = null;
  try { updatedAt = JSON.parse(text)?.info?.export_timestamp || null; } catch {}
  games[g.id] = {
    uidMasked: maskUid(sum.uid),
    total: sum.total,
    s: sum.s,
    avgPity: sum.avgPity,
    updatedAt,
    dashboard: sum.dashboard || null,
  };
}

const out = { generatedAt: Math.floor(Date.now() / 1000), games };
writeFileSync(join(root, 'summary.json'), JSON.stringify(out, null, 2) + '\n');
console.log('summary.json', JSON.stringify(games));
