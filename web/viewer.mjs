// ChiGacha 紀錄展示頁（各遊戲獨立頁共用）：只負責展示紀錄。
// 匯入／連結讀取／匯出在 import 頁，設定在 settings 頁，分工見 README。
// 版面與邏輯三遊戲共用；遊戲由所在頁面在載入前設定 window.CHIGACHA_GAME。
import {
  GAMES, summarize, sPulls, poolLabel, pityInfo, barPct,
  buildBannerIndex, classifyLimitedPull, limitedStats, luckTitle,
  PERMANENT_POOLS, LIMITED_CHAR_POOLS, LIMITED_WEAPON_POOLS,
  orderedPools, poolStats,
} from './core.mjs';
import { loadGameBundle, esc, fmt, maskUid } from './common.mjs';
import { renderSidebar } from './sidebar.mjs';

const GAME = window.CHIGACHA_GAME;
if (!GAME || !GAMES[GAME]) {
  document.querySelector('#app').innerHTML =
    `<div class="card"><div class="empty">這個頁面沒有指定遊戲（請從首頁選遊戲進入）。</div></div>`;
  throw new Error(`未知的遊戲：${GAME}`);
}
const LIMITED_SET = new Set([...(LIMITED_CHAR_POOLS[GAME] || []), ...(LIMITED_WEAPON_POOLS[GAME] || [])]);

const state = {
  pool: null,
  bundle: null,   // { entry, banners, meta, uid, records, imported }
  bannerIndex: {},
  sCache: new Map(), // 池 → S 清單（舊到新，附墊數）；紀錄不變時不重算
};

const $ = (s) => document.querySelector(s);

function metaOf(itemId) {
  return state.bundle?.meta?.items?.[String(itemId)] || null;
}
function nameOf(rec) {
  return rec.name || metaOf(rec.item_id)?.name || `#${rec.item_id}`;
}
function iconOf(rec) {
  return metaOf(rec.item_id)?.icon || null;
}
function picHtml(rec) {
  const icon = iconOf(rec);
  const name = nameOf(rec);
  const inner = icon
    ? `<img src="${esc(icon)}" alt="${esc(name)}" loading="lazy" decoding="async" onerror="this.parentNode.innerHTML='<div class=initial>${esc(name.slice(0, 1))}</div>'">`
    : `<div class="initial">${esc(name.slice(0, 1))}</div>`;
  return `<div class="pic">${inner}</div>`;
}
function wallPicHtml(itemId, count) {
  const rec = { item_id: itemId, name: metaOf(itemId)?.name || '' };
  const icon = iconOf(rec);
  const name = nameOf(rec);
  const inner = icon
    ? `<img src="${esc(icon)}" alt="${esc(name)}" loading="lazy" decoding="async" onerror="this.parentNode.innerHTML='<div class=initial>${esc(name.slice(0, 1))}</div>'">`
    : `<div class="initial">${esc(name.slice(0, 1))}</div>`;
  const badge = `<span class="cnt">${count}</span>`;
  return `<div class="pic">${inner}${badge}</div>`;
}

/** 某池的 S 清單（舊到新，附墊數），算過的留快取 */
function sListOf(pool) {
  if (!state.sCache.has(pool)) {
    state.sCache.set(pool, sPulls(state.bundle.records.filter((r) => String(r.gacha_type) === pool), GAME));
  }
  return state.sCache.get(pool);
}

function wallSection(records, title, pools) {
  const sList = sPulls(records.filter((r) => pools.includes(String(r.gacha_type))), GAME);
  const byItem = new Map();
  for (const r of sList) byItem.set(r.item_id, (byItem.get(r.item_id) || 0) + 1);
  const items = [...byItem.entries()].sort((a, b) => b[1] - a[1]);
  if (items.length === 0) return `<h3>${title} <b>0 個</b></h3><div class="empty">還沒有</div>`;
  return `<h3>${title} <b>${items.length} 個</b></h3><div class="wall-grid">` +
    items.map(([id, count]) =>
      `<div class="wall-item">${wallPicHtml(id, count)}</div>`).join('') +
    `</div>`;
}

/** 墊數條顏色：分段從每池保底去算（pityInfo 的 warm/hot），不寫死；info 為 null 時一律綠 */
function barClass(info, pity) {
  if (!info) return '';
  if (pity >= info.hot) return 'hot';
  if (pity >= info.warm) return 'warm';
  return '';
}

/** 白字放不放得進條子：依實際渲染寬度量，文字溢出彩色條子就放外面（tiny，正文色）；
 * 不是寫死的百分比——手機版軌道比較窄，同樣的墊數也可能放不進；白字可以超出條子外面，
 * 但條子本身不能超出卡片 */
function fixTinyText() {
  document.querySelectorAll('#poolSec .pbar i').forEach((el) => {
    el.classList.toggle('tiny', el.scrollWidth > el.clientWidth + 1);
  });
}

/** 已墊行：與 S 列共用同一條軌道（.pbar），條長＝墊數／90（滿條＝90 抽）；
 * 獨立一列，不影響任何 S 列條子的長度；白字不影響條長（inline width＋flex:none）；
 * 行尾留空佔位，不顯示空圈圈 */
function pityRowHtml(poolSum, info) {
  const pct = barPct(poolSum.pity);
  const bar = barClass(info, poolSum.pity);
  const tiny = pct < 12;
  return `<div class="srow pity-row">
    <div class="pic"><div class="initial">?</div></div>
    <div class="pbar"><i class="${bar}${tiny ? ' tiny' : ''}" style="width:${pct}%"><span>已墊${poolSum.pity}抽</span></i></div>
    <span class="seal-ph" aria-hidden="true"></span>
  </div>`;
}

/** 只重繪池子區塊：切池時不重建統計與頭像牆 */
function renderPool() {
  const d = state.bundle;
  const sum = summarize(d.records, GAME);
  // 全部池子都要列出：0 抽的池也顯示（0 抽／0 S／已墊 0 抽），不能省略
  const pools = orderedPools(GAME, d.records, d.entry?.pools || []);
  if (!state.pool || !pools.includes(state.pool)) state.pool = pools[0];
  const pool = state.pool;
  const poolSum = poolStats(sum.byPool, pool);
  const poolS = [...sListOf(pool)].reverse(); // 顯示新到舊（墊數已在 sPulls 內照舊到新算好）
  const info = pityInfo(GAME, pool);
  const isLimited = LIMITED_SET.has(pool);

  $('#poolSec').innerHTML = `
    <div class="pools">${pools.map((p) => {
      const ps = poolStats(sum.byPool, p);
      return `<button data-pool="${p}" class="${p === pool ? 'on' : ''}">${esc(poolLabel(GAME, p))}<small>${ps.count}抽 · S${ps.s} · 已墊${ps.pity}</small></button>`;
    }).join('')}</div>
    ${pityRowHtml(poolSum, info)}
    ${poolS.length === 0
      ? (poolSum.count === 0 ? '<div class="empty">這個池還沒有抽卡紀錄</div>' : '<div class="empty">這個池還沒出 S</div>')
      : poolS.map((r) => {
        // 微信式 S 列：只留頭像＋墊數條，墊數寫在條子裡面；歪的在行尾蓋紅色圓章
        const cls = isLimited ? classifyLimitedPull(state.bannerIndex, GAME, pool, r.item_id, r.time) : null;
        const pct = barPct(r.pity);
        const bar = barClass(info, r.pity);
        const tiny = pct < 12;
        return `<div class="srow">${picHtml(r)}
          <div class="pbar"><i class="${bar}${tiny ? ' tiny' : ''}" style="width:${pct}%"><span>${r.pity}抽</span></i></div>
          ${cls === 'off' ? '<span class="seal">歪</span>' : '<span class="seal-ph" aria-hidden="true"></span>'}
        </div>`;
      }).join('')}`;
  // 白字放不放得進條子，依這次渲染的實際寬度重算一次
  fixTinyText();
}

/** 整頁重繪：只在紀錄載入／改變時跑一次 */
function renderAll() {
  const d = state.bundle;
  const app = $('#app');
  if (!d || !d.records.length) {
    app.innerHTML = `<div class="card"><div class="empty">沒有紀錄，請到「匯入分析」匯入檔案或貼連結讀取。</div></div>`;
    return;
  }
  const sum = summarize(d.records, GAME);
  const lim = limitedStats(d.records, GAME, state.bannerIndex);
  // 每常駐平均：常駐池可能不只一個（鳴潮有常駐共鳴者＋常駐武器兩個池），合併計算；
  // 只有一個常駐池的遊戲結果與原來完全相同
  let permCount = 0;
  let permS = 0;
  for (const p of PERMANENT_POOLS[GAME] || []) {
    permCount += sum.byPool[p]?.count || 0;
    permS += sum.byPool[p]?.s || 0;
  }
  const permAvg = permS > 0 ? permCount / permS : null;

  const tags = [];
  if (lim.char.maxUpStreak >= 2) tags.push(`角色 <b>${lim.char.maxUpStreak} 連 UP</b>`);
  if (lim.char.maxOffStreak >= 2) tags.push(`角色 <b>${lim.char.maxOffStreak} 連歪</b>`);
  if (lim.weapon.s > 0 && lim.weapon.winRate != null) tags.push(`武器 <b>${fmt(lim.weapon.winRate * 100, 0)}% 不歪</b>`);
  if (d.imported) tags.push(`已匯入 <b>${d.records.length} 抽</b>（本地保存）`);

  const pools = orderedPools(GAME, d.records, d.entry?.pools || []);
  const wallLimited = wallSection(d.records, '限定 S', [...LIMITED_SET]);
  const wallPerm = wallSection(d.records, '常駐 S', pools.filter((p) => !LIMITED_SET.has(p)));

  app.innerHTML = `
  <div class="viewer-cols">
    <div class="viewer-side">
      <div class="card">
        <div class="uid-row"><span class="uid">UID ${esc(maskUid(d.uid))}</span><span class="title-badge">${esc(luckTitle(lim.char.upAvg, GAME))}</span></div>
        <div class="big3">
          <div><div class="num">${sum.total}</div><div class="lbl">總抽數</div></div>
          <div><div class="num accent">${fmt(sum.avgPity)}</div><div class="lbl">平均出金（抽）</div></div>
          <div><div class="num">${sum.s}</div><div class="lbl">S 總數</div></div>
        </div>
        ${tags.length ? `<div class="chips">${tags.map((t) => `<span class="chip">${t}</span>`).join('')}</div>` : ''}
        <div class="stats">
          <div><div class="num ${lim.char.winRate != null ? 'accent' : ''}">${lim.char.winRate != null ? fmt(lim.char.winRate * 100) + '%' : '—'}</div><div class="lbl">角色保底不歪率</div></div>
          <div><div class="num">${lim.char.upAvg != null ? fmt(lim.char.upAvg) + '抽' : '—'}</div><div class="lbl">每角色 UP 平均</div></div>
          <div><div class="num">${permAvg != null ? fmt(permAvg) + '抽' : '—'}</div><div class="lbl">每常駐平均</div></div>
          ${GAME !== 'ww' ? `<div><div class="num">${lim.weapon.winRate != null ? fmt(lim.weapon.winRate * 100) + '%' : '—'}</div><div class="lbl">武器不歪率</div></div>` : ''}
          <div><div class="num">${lim.weapon.upAvg != null ? fmt(lim.weapon.upAvg) + '抽' : '—'}</div><div class="lbl">每武器 UP 平均</div></div>
        </div>
      </div>

      <div class="card wall">${wallLimited}</div>
      <div class="card wall">${wallPerm}</div>
    </div>

    <div class="card pool-sec" id="poolSec"></div>
  </div>`;

  // 池子切換用事件委派（綁一次就好，不用每次重繪重綁）
  $('#poolSec').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-pool]');
    if (!btn) return;
    state.pool = btn.dataset.pool;
    renderPool();
  });
  renderPool();
}

const FOOT_NOTES = {
  hk4e: '時間皆為台北時間。原神「千星奇遇」池是 HoyoBuddy 非標準匯出（89 抽、3 金不算 S）。蜃炎夢火、夢遊布的圖還沒公布，先以首字顯示。',
};
$('#footNote').textContent = FOOT_NOTES[GAME] ||
  '時間皆為台北時間。蜃炎夢火、夢遊布的圖還沒公布，先以首字顯示。';

Promise.all([loadGameBundle(GAME), renderSidebar(GAME, 'records')])
  .then(([bundle]) => {
    state.bundle = bundle;
    state.bannerIndex = buildBannerIndex(bundle.banners);
    state.sCache.clear();
    renderAll();
  })
  .catch((e) => {
    $('#app').innerHTML = `<div class="card"><div class="empty">載入失敗：${esc(e.message)}（請用 http(s) 開，不要用 file://）</div></div>`;
  });

// 視口寬度變了（例如手機旋轉），軌道寬度跟著變，白字放不放得進要重算；只重繪池子區塊
let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (state.bundle && document.querySelector('#poolSec')) renderPool();
  }, 150);
});
