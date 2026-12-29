// ChiGacha 側邊欄：首頁／紀錄頁／匯入頁／設定頁共用。
// 樣式參考 merch 等 chi-system 站：收合開關在側邊欄頂列右側，收合態頂列改直列
// （logo 在上、開關在下）；手機版用標頭的 ☰ 開抽屜。
// 遊戲清單來自 games.json（新增遊戲自動出現）；收合狀態存 localStorage。
import { GAMES } from './core.mjs';
import { loadManifest, esc, fetchJson } from './common.mjs?v=20261216-2';
import { initTheme } from './theme.mjs';
import { GAME_ICONS } from './game-icons.mjs?v=20261229-icons';

const COLLAPSE_KEY = 'chigacha-sidebar-collapsed';
const LAST_GAME_KEY = 'chigacha-last-game';
// 紀錄／匯入分析／設定是所有遊戲共用的功能（齊 2026-12-29 定案）：
// 側欄提出來成共用區、純文字不用圖標，連結跟著目前遊戲走。
const PAGES = { records: '紀錄', import: '匯入分析', settings: '設定' };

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

  // 共用區連結對應的遊戲：目前頁面的遊戲優先；首頁等無遊戲 context 的頁面
  // 用上次看的遊戲，沒有紀錄就用清單第一款。進遊戲頁時順手記下。
  let contextGame = games.find((g) => g.id === currentGame);
  if (contextGame) {
    try { localStorage.setItem(LAST_GAME_KEY, contextGame.id); } catch {}
  } else {
    let lastId = null;
    try { lastId = localStorage.getItem(LAST_GAME_KEY); } catch {}
    contextGame = games.find((g) => g.id === lastId) || games[0];
  }

  const links = [`<a class="side-link${currentPage === 'home' ? ' on' : ''}" href="./index.html"><span class="short">首</span><span class="lbl">首頁</span></a>`];
  links.push('<div class="side-label">遊戲</div>');
  for (const g of games) {
    const name = GAMES[g.id].name;
    const pages = pagesOf(g);
    const total = totals[g.id]?.total;
    const cnt = Number.isFinite(total) ? `<span class="cnt" title="總抽數">${total}抽</span>` : '';
    // 目前遊戲只用 ctx 標記（圖示磚外圈），選中態留給共用區的目前頁面，同一時間只有一列選中
    const ico = GAME_ICONS[g.id]
      ? `<span class="short ico"><img src="${GAME_ICONS[g.id]}" alt="" width="26" height="26"></span>`
      : `<span class="short">${esc(name.slice(0, 1))}</span>`;
    links.push(`<a class="side-link${g.id === currentGame ? ' ctx' : ''}" data-game="${esc(g.id)}" href="${esc(pages.records)}">${ico}<span class="lbl">${esc(name)}</span>${cnt}</a>`);
  }
  if (contextGame) {
    const pages = pagesOf(contextGame);
    links.push(`<div class="side-label">共用 · ${esc(GAMES[contextGame.id].name)}</div>`);
    for (const [key, label] of Object.entries(PAGES)) {
      const on = currentGame === contextGame.id && currentPage === key;
      links.push(`<a class="side-link shared${on ? ' on' : ''}" href="${esc(pages[key])}"><span class="lbl">${label}</span></a>`);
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
