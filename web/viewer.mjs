// ChiGacha 紀錄展示頁（各遊戲獨立頁共用）：只負責展示紀錄。
// 匯入／連結讀取／匯出在 import 頁，設定在 settings 頁，分工見 README。
// 版面與邏輯三遊戲共用；遊戲由所在頁面在載入前設定 window.CHIGACHA_GAME。
import {
  GAMES, summarize, sPulls, poolLabel, pityInfo,
  buildBannerIndex, classifyLimitedPull, limitedStats, luckTitle, toTaipeiTime,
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
  const badge = count > 1 ? `<span class="cnt">×${count}</span>` : '';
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
      `<div class="wall-item">${wallPicHtml(id, count)}<div class="nm">${esc(metaOf(id)?.name || `#${id}`)}</div></div>`).join('') +
    `</div>`;
}

/** 已墊行：目前墊數當作 S 清單的第一條（最新狀態），不只放池子頂部 */
function pityRowHtml(poolSum, info) {
  const pct = info ? Math.min(100, (poolSum.pity / info.hard) * 100) : 0;
  const hot = info && poolSum.pity >= info.soft;
  return `<div class="srow pity-row">
    <div class="pic"><div class="initial">墊</div></div>
    <div class="info"><div class="nm">目前已墊</div><div class="dt">距上次 S 之後${info ? ` · 保底 ${info.hard} 抽` : ''}</div></div>
    <div class="bar-wrap"><span class="pity-num"><b>${poolSum.pity}</b> 抽</span><div class="bar"><i class="${hot ? 'hot' : ''}" style="width:${pct}%"></i></div></div>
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
    <p class="pity-line">已墊 <b>${poolSum.pity} 抽</b>${info ? `（保底 ${info.hard} 抽）` : ''} · 共 ${poolSum.count} 抽，S ${poolSum.s} 隻</p>
    ${pityRowHtml(poolSum, info)}
    ${poolS.length === 0
      ? (poolSum.count === 0 ? '<div class="empty">這個池還沒有抽卡紀錄</div>' : '<div class="empty">這個池還沒出 S</div>')
      : poolS.map((r) => {
        const cls = isLimited ? classifyLimitedPull(state.bannerIndex, GAME, pool, r.item_id, r.time) : null;
        const badge = cls === 'up' ? '<span class="badge up">UP</span>' : cls === 'off' ? '<span class="badge off">歪</span>' : '';
        const pct = info ? Math.min(100, (r.pity / info.hard) * 100) : 0;
        const hot = info && r.pity >= info.soft;
        return `<div class="srow">${picHtml(r)}
          <div class="info"><div class="nm">${esc(nameOf(r))}${badge}</div><div class="dt">${esc(toTaipeiTime(r.time).slice(0, 10))}</div></div>
          <div class="bar-wrap"><span class="pity-num"><b>${r.pity}</b> 抽</span><div class="bar"><i class="${hot ? 'hot' : ''}" style="width:${pct}%"></i></div></div>
        </div>`;
      }).join('')}`;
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
  const permPool = PERMANENT_POOLS[GAME][0];
  const permAvg = sum.byPool[permPool]?.avg ?? null;

  const tags = [];
  if (lim.char.maxUpStreak >= 2) tags.push(`角色 <b>${lim.char.maxUpStreak} 連 UP</b>`);
  if (lim.char.maxOffStreak >= 2) tags.push(`角色 <b>${lim.char.maxOffStreak} 連歪</b>`);
  if (lim.weapon.s > 0 && lim.weapon.winRate != null) tags.push(`武器 <b>${fmt(lim.weapon.winRate * 100, 0)}% 不歪</b>`);
  if (d.imported) tags.push(`已匯入 <b>${d.records.length} 抽</b>（本地保存）`);

  const pools = orderedPools(GAME, d.records, d.entry?.pools || []);
  const wallLimited = wallSection(d.records, '限定 S', [...LIMITED_SET]);
  const wallPerm = wallSection(d.records, '常駐 S', pools.filter((p) => !LIMITED_SET.has(p)));

  app.innerHTML = `
  <div class="card">
    <div class="uid-row"><span class="uid">UID ${esc(maskUid(d.uid))}</span><span class="title-badge">${esc(luckTitle(sum.avgPity))}</span></div>
    <div class="big3">
      <div><div class="num">${sum.total}</div><div class="lbl">總抽數</div></div>
      <div><div class="num accent">${fmt(sum.avgPity)}</div><div class="lbl">平均出金（抽）</div></div>
      <div><div class="num">${sum.s}</div><div class="lbl">S 總數</div></div>
    </div>
    ${tags.length ? `<div class="chips">${tags.map((t) => `<span class="chip">${t}</span>`).join('')}</div>` : ''}
    <div class="stats">
      <div><div class="num ${lim.char.winRate != null ? 'accent' : ''}">${lim.char.winRate != null ? fmt(lim.char.winRate * 100) + '%' : '—'}</div><div class="lbl">角色保底不歪率</div></div>
      <div><div class="num">${lim.char.upAvg != null ? fmt(lim.char.upAvg) + '抽' : '—'}</div><div class="lbl">每 UP 平均</div></div>
      <div><div class="num">${permAvg != null ? fmt(permAvg) + '抽' : '—'}</div><div class="lbl">每常駐平均</div></div>
      <div><div class="num">${lim.weapon.winRate != null ? fmt(lim.weapon.winRate * 100) + '%' : '—'}</div><div class="lbl">武器不歪率</div></div>
    </div>
  </div>

  <div class="card wall">${wallLimited}</div>
  <div class="card wall">${wallPerm}</div>

  <div class="card pool-sec" id="poolSec"></div>`;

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
  hk4e: '時間皆為台北時間（檔案原始時間為 UTC-8，已換算）。原神「其他」池是 HoyoBuddy 非標準匯出（63 抽、無 S）。頭像取自 HoYoLAB 官方圖源（simulator／rpgcalc／ZZZGachaInfo）與 nanoka 規律網址；蜃炎夢火、夢遊布的官方圖檔尚未公布，暫以首字顯示。',
};
$('#footNote').textContent = FOOT_NOTES[GAME] ||
  '時間皆為台北時間（檔案原始時間為 UTC-8，已換算）。頭像取自 HoYoLAB 官方圖源（simulator／rpgcalc／ZZZGachaInfo）與 nanoka 規律網址；蜃炎夢火、夢遊布的官方圖檔尚未公布，暫以首字顯示。';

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
