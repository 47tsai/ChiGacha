// ChiGacha 側邊欄：首頁／紀錄頁／匯入頁／設定頁共用。
// 樣式參考 merch 等 chi-system 站：收合開關在側邊欄頂列右側，收合態頂列改直列
// （logo 在上、開關在下）；手機版用標頭的 ☰ 開抽屜。
// 遊戲清單來自 games.json（新增遊戲自動出現）；收合狀態存 localStorage。
import { GAMES } from './games-meta.mjs?v=1.1.11';
import { loadManifest, esc, loadSummary, chiNum } from './common.mjs?v=1.1.11';
import { initTheme } from './theme.mjs?v=1.1.11';
import { GAME_ICONS } from './game-icons.mjs?v=1.1.11';

const COLLAPSE_KEY = 'chigacha-sidebar-collapsed';
const LAST_GAME_KEY = 'chigacha-last-game';
// 分析／匯入／匯出／設定是所有遊戲共用的功能（齊 2026-12-29 定案）：
// 各一個共用頁（頁內切換遊戲），側欄下面常駐四項、純文字不用圖標。
// 紀錄不另設入口：點哪款遊戲就進哪款的紀錄頁。
const PAGES = { analysis: '分析', import: '匯入', export: '匯出', settings: '設定' };

function pagesOf(g) {
  const base = { records: `./${g.id}.html` };
  for (const key of Object.keys(PAGES)) base[key] = `./${key}.html?game=${g.id}`;
  return { ...base, ...(g.pages || {}) };
}

export async function renderSidebar(currentGame, currentPage) {
  let games = [];
  let totals = {};
  // manifest 與 summary 平行抓（v1.1.11：舊版等 games.json 回來才抓 summary，多一趟來回）
  const [manifest, summary] = await Promise.all([
    loadManifest().catch(() => null),
    loadSummary(),
  ]);
  if (manifest) games = (manifest.games || []).filter((g) => GAMES[g.id]);
  // 側欄抽數膠囊：summary.json 的實際總抽數（CI 依紀錄檔產生），抓不到就不顯示、不編數字
  totals = summary || {};
  if (!games.length) {
    games = Object.keys(GAMES).map((id) => ({ id, pages: pagesOf({ id }) }));
  }
  const el = document.querySelector('#sidebar');
  if (!el) return;

  // 常駐四項連結帶的遊戲：目前頁面的遊戲優先；首頁等無遊戲 context 的頁面
  // 用上次看的遊戲，沒有紀錄就用清單第一款。進遊戲頁時順手記下。
  let contextGame = games.find((g) => g.id === currentGame);
  if (contextGame) {
    try { localStorage.setItem(LAST_GAME_KEY, contextGame.id); } catch {}
  } else {
    let lastId = null;
    try { lastId = localStorage.getItem(LAST_GAME_KEY); } catch {}
    contextGame = games.find((g) => g.id === lastId) || games[0];
  }

  const links = [`<a class="side-link shared${currentPage === 'home' ? ' on' : ''}" href="./index.html"><span class="lbl">首頁</span></a>`];
  links.push('<div class="side-label">遊戲</div>');
  for (const g of games) {
    const name = GAMES[g.id].name;
    const pages = pagesOf(g);
    const total = totals[g.id]?.total;
    const cnt = Number.isFinite(total) ? `<span class="cnt" title="總抽數">${chiNum(total, `${total} 抽`)}抽</span>` : '';
    // 紀錄頁：該遊戲列就是選中態；共用頁：目前遊戲只用 ctx 標記（圖示磚外圈），
    // 選中態留給常駐區的目前頁面，同一時間只有一列選中
    const ico = GAME_ICONS[g.id]
      ? `<span class="short ico"><img src="${GAME_ICONS[g.id]}" alt="" width="26" height="26" decoding="async"></span>`
      : `<span class="short">${esc(name.slice(0, 1))}</span>`;
    const cls = g.id !== currentGame ? '' : currentPage === 'records' ? ' on' : ' ctx';
    links.push(`<a class="side-link${cls}" data-game="${esc(g.id)}" href="${esc(pages.records)}">${ico}<span class="lbl">${esc(name)}</span>${cnt}</a>`);
  }
  // 側欄下面常駐四項：固定在底部區塊，不跟著遊戲清單捲走
  const persist = [];
  if (contextGame) {
    const pages = pagesOf(contextGame);
    for (const [key, label] of Object.entries(PAGES)) {
      persist.push(`<a class="side-link shared${currentPage === key ? ' on' : ''}" href="${esc(pages[key])}"><span class="lbl">${label}</span></a>`);
    }
  }

  el.innerHTML = `
    <div class="side-head">
      <span class="side-brand">ChiGacha</span>
      <button class="side-collapse" id="sideCollapse" type="button" aria-label="收合側邊欄" aria-expanded="true">«</button>
    </div>
    <nav class="side-nav">${links.join('')}</nav>
    <nav class="side-persist" aria-label="共用功能">${persist.join('')}</nav>
    <div class="side-foot">
      <button class="theme-btn" id="themeBtn" type="button">跟隨系統</button>
    </div>`;

  // 共用頁的遊戲切換器（分段控制帶 App 圖標）：切換就是到同一頁帶 game 參數，
  // 資料與邏輯照該遊戲載入；網址可分享、重整不跳掉
  const switchEl = document.querySelector('#gameSwitch');
  if (switchEl && currentPage === 'settings') {
    // 設定頁改下拉選單（齊 2026-12-29 定案）：選了切 game 參數，行為同分段控制
    const cur = games.find((g) => g.id === currentGame) || games[0];
    const ico = cur && GAME_ICONS[cur.id]
      ? `<img src="${GAME_ICONS[cur.id]}" alt="" width="24" height="24" decoding="async">` : '';
    switchEl.innerHTML = `<label for="gameSelect">遊戲</label>${ico}<select id="gameSelect" aria-label="切換遊戲">`
      + games.map((g) => `<option value="${esc(g.id)}"${g.id === currentGame ? ' selected' : ''}>${esc(GAMES[g.id].name)}</option>`).join('')
      + '</select>';
    switchEl.querySelector('#gameSelect')?.addEventListener('change', (e) => {
      location.href = `./settings.html?game=${encodeURIComponent(e.target.value)}`;
    });
  } else if (switchEl && PAGES[currentPage]) {
    switchEl.innerHTML = games.map((g) => {
      const name = GAMES[g.id].name;
      const ico = GAME_ICONS[g.id]
        ? `<img src="${GAME_ICONS[g.id]}" alt="" width="20" height="20" decoding="async">`
        : `<span class="gs-short">${esc(name.slice(0, 1))}</span>`;
      const on = g.id === currentGame;
      return `<a class="gs-item${on ? ' on' : ''}" href="./${currentPage}.html?game=${esc(g.id)}" aria-current="${on ? 'page' : 'false'}">${ico}<span>${esc(name)}</span></a>`;
    }).join('');
  }

  // 收合：狀態存 localStorage，套在 <html> 上（殼頁 head 內小腳本會在首次繪製前先套用，避免閃爍）
  const root = document.documentElement;
  const applyCollapse = (collapsed) => {
    root.classList.toggle('side-collapsed', collapsed);
    const btn = document.querySelector('#sideCollapse');
    if (btn) {
      btn.textContent = collapsed ? '»' : '«';
      btn.setAttribute('aria-expanded', String(!collapsed));
      btn.setAttribute('aria-label', collapsed ? '展開側邊欄' : '收合側邊欄');
    }
  };
  try { applyCollapse(localStorage.getItem(COLLAPSE_KEY) === '1'); } catch { applyCollapse(false); }
  document.querySelector('#sideCollapse').addEventListener('click', () => {
    const next = !root.classList.contains('side-collapsed');
    try { localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0'); } catch {}
    applyCollapse(next);
  });

  // 手機版抽屜：標頭 ☰ 開、遮罩或點連結關
  const menuBtn = document.querySelector('#menuBtn');
  const setDrawer = (open) => {
    root.classList.toggle('side-open', open);
    menuBtn?.setAttribute('aria-expanded', String(open));
  };
  menuBtn?.setAttribute('aria-expanded', 'false');
  menuBtn?.setAttribute('aria-controls', 'sidebar');
  menuBtn?.addEventListener('click', () => setDrawer(!root.classList.contains('side-open')));
  document.querySelector('#scrim')?.addEventListener('click', () => setDrawer(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && root.classList.contains('side-open')) setDrawer(false);
  });
  el.addEventListener('click', (e) => {
    if (e.target.closest('a')) setDrawer(false);
  });

  initTheme();
}
