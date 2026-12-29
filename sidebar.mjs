// ChiGacha 側邊欄：首頁／紀錄頁／匯入頁／設定頁共用。
// 樣式參考 merch 等 chi-system 站：收合開關在側邊欄頂列右側，收合態頂列改直列
// （logo 在上、開關在下）；手機版用標頭的 ☰ 開抽屜。
// 遊戲清單來自 games.json（新增遊戲自動出現）；收合狀態存 localStorage。
import { GAMES } from './core.mjs';
import { loadManifest, esc, fetchJson } from './common.mjs?v=20261216-2';
import { initTheme } from './theme.mjs';

const COLLAPSE_KEY = 'chigacha-sidebar-collapsed';
const PAGES = { records: '紀錄', import: '匯入分析', settings: '設定' };
const PAGE_SHORT = { records: '紀', import: '匯', settings: '設' };

function pagesOf(g) {
  if (g.pages) return g.pages;
  return { records: `./${g.id}.html`, import: `./${g.id}-import.html`, settings: `./${g.id}-settings.html` };
}

export async function renderSidebar(currentGame, currentPage) {
  let games = [];
  let totals = {};
  try {
    const manifest = await loadManifest();
    games = (manifest.games || []).filter((g) => GAMES[g.id]);
  } catch { /* games.json 讀不到時退回 GAMES 內建清單 */ }
  try {
    // 側欄抽數膠囊：summary.json 的實際總抽數（CI 依紀錄檔產生），抓不到就不顯示、不編數字
    totals = (await fetchJson('./summary.json', '首頁摘要'))?.games || {};
  } catch { totals = {}; }
  if (!games.length) {
    games = Object.keys(GAMES).map((id) => ({ id, pages: pagesOf({ id }) }));
  }
  const el = document.querySelector('#sidebar');
  if (!el) return;

  const links = [`<a class="side-link${currentPage === 'home' ? ' on' : ''}" href="./index.html"><span class="short">首</span><span class="lbl">首頁</span></a>`];
  links.push('<div class="side-label">遊戲</div>');
  for (const g of games) {
    const name = GAMES[g.id].name;
    const pages = pagesOf(g);
    const isCurrent = g.id === currentGame;
    const total = totals[g.id]?.total;
    const cnt = Number.isFinite(total) ? `<span class="cnt" title="總抽數">${total}抽</span>` : '';
    links.push(`<a class="side-link${isCurrent && currentPage === 'records' ? ' on' : ''}" data-game="${esc(g.id)}" href="${esc(pages.records)}"><span class="short">${esc(name.slice(0, 1))}</span><span class="lbl">${esc(name)}</span>${cnt}</a>`);
    if (isCurrent) {
      for (const [key, label] of Object.entries(PAGES)) {
        links.push(`<a class="side-link sub${currentPage === key ? ' on' : ''}" href="${esc(pages[key])}"><span class="short">${PAGE_SHORT[key]}</span><span class="lbl">${label}</span></a>`);
      }
    }
  }

  el.innerHTML = `
    <div class="side-head">
      <span class="side-brand">ChiGacha</span>
      <button class="side-collapse" id="sideCollapse" type="button" aria-label="收合側邊欄">«</button>
    </div>
    <nav class="side-nav">${links.join('')}</nav>
    <div class="side-foot">
      <button class="theme-btn" id="themeBtn" type="button">跟隨系統</button>
    </div>`;

  // 收合：狀態存 localStorage，套在 <html> 上（殼頁 head 內小腳本會在首次繪製前先套用，避免閃爍）
  const root = document.documentElement;
  const applyCollapse = (collapsed) => {
    root.classList.toggle('side-collapsed', collapsed);
    const btn = document.querySelector('#sideCollapse');
    if (btn) btn.textContent = collapsed ? '»' : '«';
  };
  try { applyCollapse(localStorage.getItem(COLLAPSE_KEY) === '1'); } catch { applyCollapse(false); }
  document.querySelector('#sideCollapse').addEventListener('click', () => {
    const next = !root.classList.contains('side-collapsed');
    try { localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0'); } catch {}
    applyCollapse(next);
  });

  // 手機版抽屜：標頭 ☰ 開、遮罩或點連結關
  document.querySelector('#menuBtn')?.addEventListener('click', () => root.classList.add('side-open'));
  document.querySelector('#scrim')?.addEventListener('click', () => root.classList.remove('side-open'));
  el.addEventListener('click', (e) => {
    if (e.target.closest('a')) root.classList.remove('side-open');
  });

  initTheme();
}
