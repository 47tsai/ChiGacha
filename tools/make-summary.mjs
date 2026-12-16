// 產生 summary.json：首頁只抓這一份小檔案顯示四款總數，不用抓四份完整紀錄。
// 由 GitHub Actions 在 data-*.json 變更時自動跑（.github/workflows/summary.yml），
// 也可手動：node tools/make-summary.mjs [資料目錄，預設 repo 根目錄]
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarizeGame } from '../core.mjs';

const root = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'games.json'), 'utf8'));
const maskUid = (uid) => {
  const s = String(uid || '');
  return s.length > 7 ? s.slice(0, 3) + '****' + s.slice(-3) : s;
};

const games = {};
for (const g of manifest.games) {
  const text = readFileSync(join(root, g.data), 'utf8');
  const sum = summarizeGame(text, g.data, g.id);
  let updatedAt = null;
  try { updatedAt = JSON.parse(text)?.info?.export_timestamp || null; } catch {}
  games[g.id] = {
    uidMasked: maskUid(sum.uid),
    total: sum.total,
    s: sum.s,
    avgPity: sum.avgPity,
    updatedAt,
  };
}

const out = { generatedAt: Math.floor(Date.now() / 1000), games };
writeFileSync(join(root, 'summary.json'), JSON.stringify(out, null, 2) + '\n');
console.log('summary.json', JSON.stringify(games));
