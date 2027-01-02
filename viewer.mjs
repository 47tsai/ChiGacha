// ChiGacha 紀錄展示頁（各遊戲獨立頁共用）：只負責展示紀錄。
// 匯入／連結讀取／匯出在 import 頁，設定在 settings 頁，分工見 README。
// 版面與邏輯三遊戲共用；遊戲由所在頁面在載入前設定 window.CHIGACHA_GAME。
import {
  GAMES, summarize, sPulls, poolLabel, pityInfo, barPct, totalCostBarPct, mergeTotalCostRows,
  buildBannerIndex, classifyLimitedPull, limitedStats, luckTitle, multiGoldStats,
  PERMANENT_POOLS, LIMITED_CHAR_POOLS, LIMITED_WEAPON_POOLS,
  orderedPools, poolStats, recentSList, guaranteeState,
} from './core-stats.mjs?v=1.1.12';
import { loadGameBundle, esc, fmt, maskUid, syncKey, syncUrl, fmtUpdatedAt, chiNum } from './common.mjs?v=1.1.12';
import { renderSidebar } from './sidebar.mjs?v=1.1.12';

const GAME = window.CHIGACHA_GAME;
if (!GAME || !GAMES[GAME]) {
  document.querySelector('#app').innerHTML =
    `<div class="card"><div class="empty">這個頁面沒有指定遊戲（請從首頁選遊戲進入）。</div></div>`;
  throw new Error(`未知的遊戲：${GAME}`);
}
const LIMITED_SET = new Set([...(LIMITED_CHAR_POOLS[GAME] || []), ...(LIMITED_WEAPON_POOLS[GAME] || [])]);

// 總花費顯示切換（齊 2027-01-02 定案，取代原本全部／UP／歪篩選）：
// 開＝歪＋大保底合併成一條總花費，關＝一金一條原顯示。只是顯示，
// 不改紀錄與統計；預設關，狀態存 localStorage 跨遊戲／重整保留。
const TOTAL_COST_KEY = 'chigacha-total-cost';
function loadTotalCost() {
  try { return localStorage.getItem(TOTAL_COST_KEY) === '1'; } catch { return false; }
}

const state = {
  pool: null,
  bundle: null,   // { entry, banners, meta, uid, records, imported }
  bannerIndex: {},
  sum: null,      // summarize 結果快取；切池／重繪不重算，紀錄換了才清掉
  filter: { q: '' }, // S 列搜尋：名稱關鍵字（總花費模式合併列任一隻都搜得到）
  totalCost: loadTotalCost(),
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
    ? `<img src="${esc(icon)}" alt="${esc(name)}" width="44" height="44" loading="lazy" decoding="async" onerror="this.parentNode.innerHTML='<div class=initial>${esc(name.slice(0, 1))}</div>'">`
    : `<div class="initial">${esc(name.slice(0, 1))}</div>`;
  return `<div class="pic">${inner}</div>`;
}
function wallPicHtml(itemId, count) {
  const rec = { item_id: itemId, name: metaOf(itemId)?.name || '' };
  const icon = iconOf(rec);
  const name = nameOf(rec);
  const inner = icon
    ? `<img src="${esc(icon)}" alt="${esc(name)}" width="40" height="40" loading="lazy" decoding="async" onerror="this.parentNode.innerHTML='<div class=initial>${esc(name.slice(0, 1))}</div>'">`
    : `<div class="initial">${esc(name.slice(0, 1))}</div>`;
  const badge = `<span class="cnt">${count}</span>`;
  return `<div class="pic">${inner}${badge}</div>`;
}

/** 紀錄時間（UTC 字串）→ 台北時間顯示，給 S 列的 title 用 */
function taipeiTime(rec) {
  const t = Date.parse(`${String(rec.time).replace(' ', 'T')}Z`);
  if (Number.isNaN(t)) return '';
  return new Date(t + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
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
    items.map(([id, count]) => {
      const name = metaOf(id)?.name || `#${id}`;
      return `<div class="wall-item" title="${esc(name)} ×${count}">${wallPicHtml(id, count)}</div>`;
    }).join('') +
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
  const bars = [...document.querySelectorAll('#poolList .pbar i')];
  // 先全拿掉 tiny 再量：tiny 時標籤在條外（絕對定位），量到的位置不是條內狀態，
  // 不先移除的話視窗變寬也退不回條內白字。
  // 寫入與讀取分開批次（v1.1.11）：舊版逐列 remove→讀寬度，每列都強制一次 reflow，
  // 切池／切換總花費／搜尋打字都付這個成本；批次後只剩一次版面計算。
  for (const el of bars) el.classList.remove('tiny');
  const verdicts = bars.map((el) => {
    const span = el.querySelector('span');
    // content-visibility 跳過渲染的列量到 0，跳過不判定；列進視口時由 observer 補量
    if (!span || el.clientWidth === 0) return null;
    // 判定用標籤實際寬度＋左內距 10px＋右側留白 6px，不用 scrollWidth
    // （flex 子元素會被壓縮，scrollWidth 在不同瀏覽器/字體下不可靠）。
    return el.clientWidth < span.offsetWidth + 16;
  });
  bars.forEach((el, i) => { if (verdicts[i] != null) el.classList.toggle('tiny', verdicts[i]); });
}

/** 已墊行：與 S 列共用同一條軌道（.pbar），條長＝墊數／90（滿條＝90 抽；
 * 總花費模式同池同刻度，滿條 180 抽，數字照舊不跟 pending 歪合併）；
 * 獨立一列，不影響任何 S 列條子的長度；白字不影響條長（inline width＋flex:none）；
 * 行尾留空佔位，不顯示空圈圈 */
function pityRowHtml(poolSum, info, totalMode = false) {
  const pct = totalMode ? totalCostBarPct(poolSum.pity) : barPct(poolSum.pity);
  const bar = barClass(info, poolSum.pity);
  const tiny = pct < 12;
  return `<div class="srow pity-row">
    <div class="pic"><div class="initial">?</div></div>
    <div class="pbar"><i class="${bar}${tiny ? ' tiny' : ''}" style="width:${pct}%"><span>已墊${poolSum.pity}抽</span></i></div>
    <span class="seal-ph" aria-hidden="true"></span>
  </div>`;
}

/** S 列清單（已墊行＋搜尋後的 S 列）：打字搜尋時只重繪這塊，搜尋框不失焦。
 * 總花費模式（限定池）：歪＋大保底合併一列，滿條 180 抽，含歪保留歪印章，
 * title 寫明細；搜尋合併列裡任一隻（含歪的那隻）都找得到。 */
function renderPoolList() {
  const d = state.bundle;
  const sum = state.sum;
  const pool = state.pool;
  const poolSum = poolStats(sum.byPool, pool);
  const info = pityInfo(GAME, pool);
  const isLimited = LIMITED_SET.has(pool);
  const totalMode = isLimited && state.totalCost;
  const q = state.filter.q.trim();
  // 分類結果跟著 sCache 一起快取（v1.1.11）：紀錄與卡池表不變時，
  // 搜尋打字／總花費切換／切回同池都不必逐列重跑 classifyLimitedPull。
  // sCache 在載入與同步後會 clear，bannerIndex 換新時不會用到舊分類。
  if (!state.clsCache) state.clsCache = new Map();
  if (!state.clsCache.has(pool)) {
    state.clsCache.set(pool, sListOf(pool)
      .map((r) => ({ r, cls: isLimited ? classifyLimitedPull(state.bannerIndex, GAME, pool, r.item_id, r.time) : null })));
  }
  const classified = state.clsCache.get(pool);
  const display = totalMode
    ? mergeTotalCostRows(classified)
    : classified.map(({ r, cls }) => ({ r, cls, total: r.pity, parts: [{ r, cls }], hasOff: cls === 'off' }));
  const rows = display
    .filter(({ parts }) => !q || parts.some((p) => nameOf(p.r).includes(q)))
    .reverse();
  $('#poolList').innerHTML = `
    ${pityRowHtml(poolSum, info, totalMode)}
    ${rows.length === 0
      ? (poolSum.count === 0 ? '<div class="empty">這個池還沒有抽卡紀錄</div>'
        : q ? '<div class="empty">沒有符合搜尋的 S</div>'
        : '<div class="empty">這個池還沒出 S</div>')
      : rows.map(({ r, total, parts, hasOff }) => {
        // 微信式 S 列：只留頭像＋墊數條，墊數寫在條子裡面；含歪的在行尾蓋紅色圓章
        const pct = totalMode ? totalCostBarPct(total) : barPct(total);
        const bar = barClass(info, total);
        const tiny = pct < 12;
        const title = parts.length > 1
          ? `${nameOf(r)} · 總花費${total}抽（${parts.map((p) => `${p.cls === 'off' ? '歪' : 'UP'}${p.r.pity}`).join('＋')}）· ${taipeiTime(r)}`
          : `${nameOf(r)} · ${total}抽 · ${taipeiTime(r)}`;
        const seal = hasOff
          ? `<span class="seal" title="${parts.length > 1 ? '含歪（總花費含歪的抽數）' : '歪（非 UP）'}" aria-label="${parts.length > 1 ? '含歪' : '歪（非 UP）'}">歪</span>`
          : '<span class="seal-ph" aria-hidden="true"></span>';
        return `<div class="srow" title="${esc(title)}">${picHtml(r)}
          <div class="pbar"><i class="${bar}${tiny ? ' tiny' : ''}" style="width:${pct}%"><span>${total}抽</span></i></div>
          ${seal}
        </div>`;
      }).join('')}`;
  // 白字放不放得進條子，依這次渲染的實際寬度重算一次
  fixTinyText();
  // content-visibility 的列捲進視口才有實際寬度，進來時補量一次短條標籤。
  // observer 只留一個（v1.1.11）：舊版每次重繪都新建一個、舊的還掛在已移除的列上。
  if (window.IntersectionObserver) {
    state.tinyIo?.disconnect();
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { fixTinyText(); io.disconnect(); }
    }, { rootMargin: '200px' });
    state.tinyIo = io;
    document.querySelectorAll('#poolList .srow').forEach((el) => io.observe(el));
  }
}

/** 只重繪池子區塊：切池時不重建統計與頭像牆 */
function renderPool() {
  const d = state.bundle;
  if (!state.sum) state.sum = summarize(d.records, GAME);
  const sum = state.sum;
  // 全部池子都要列出：0 抽的池也顯示（0 抽／0 S／已墊 0 抽），不能省略
  const pools = orderedPools(GAME, d.records, d.entry?.pools || []);
  if (!state.pool || !pools.includes(state.pool)) state.pool = pools[0];
  const pool = state.pool;
  const isLimited = LIMITED_SET.has(pool);

  $('#poolSec').innerHTML = `
    <div class="pools">${pools.map((p) => {
      const ps = poolStats(sum.byPool, p);
      return `<button type="button" data-pool="${p}" aria-pressed="${p === pool}" class="${p === pool ? 'on' : ''}">${esc(poolLabel(GAME, p))}<small>${ps.count}抽 · S${ps.s} · 已墊${ps.pity}</small></button>`;
    }).join('')}</div>
    <div class="pool-tools">
      <input type="search" id="sSearch" placeholder="搜尋 S 名稱" aria-label="搜尋 S 名稱" value="${esc(state.filter.q)}">
      ${isLimited ? `<div class="total-toggle"><button type="button" data-total-cost aria-pressed="${state.totalCost}" class="${state.totalCost ? 'on' : ''}" title="歪＋大保底合併成一條總花費">總花費</button></div>` : ''}
    </div>
    <div id="poolList"></div>`;
  $('#sSearch').addEventListener('input', (e) => {
    state.filter.q = e.target.value;
    renderPoolList();
  });
  renderPoolList();
}

/** 原神／絕區零「立刻同步」：經同步 Worker 觸發 VPS 即時抓取，等結果回來再重抓紀錄。
 * 金鑰用設定頁存的那組；沒填就提示去填，不另外要使用者輸入。 */
async function syncNow() {
  const btn = $('#syncNowBtn');
  const msg = $('#syncNowMsg');
  const key = syncKey();
  if (!key) {
    msg.textContent = '還沒填同步金鑰（到設定頁填，填完就能用這顆按鈕）';
    return;
  }
  btn.disabled = true;
  btn.textContent = '同步中…';
  msg.textContent = '正在叫 VPS 抓最新紀錄，約十幾秒';
  try {
    const res = await fetch(`${syncUrl()}/trigger`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: GAME }),
      signal: AbortSignal.timeout(180000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const err = data?.results?.find((r) => r.error)?.error || data?.error || `同步失敗（${res.status}）`;
      throw new Error(err);
    }
    const r = data.results?.find((x) => x.game === GAME) || data.results?.[0];
    const text = r && r.added > 0
      ? `同步完成：新增 ${r.added} 抽（共 ${r.total} 抽）`
      : '同步完成：沒有新紀錄';
    state.bundle = await loadGameBundle(GAME, { fresh: true });
    state.bannerIndex = buildBannerIndex(state.bundle.banners);
    state.sum = null;
    state.sCache.clear();
    state.clsCache?.clear();
    renderAll();
    const msg2 = $('#syncNowMsg');
    if (msg2) msg2.textContent = text;
  } catch (e) {
    msg.textContent = e.name === 'TimeoutError'
      ? '等太久了，同步可能還在跑，稍後重整看看'
      : `同步失敗：${e.message}`;
    btn.disabled = false;
    btn.textContent = '立刻同步';
  }
}

/** 整頁重繪：只在紀錄載入／改變時跑一次 */
function renderAll() {
  const d = state.bundle;
  const app = $('#app');
  if (!d || !d.records.length) {
    app.innerHTML = `<div class="card"><div class="empty">沒有紀錄，請到「匯入」匯入檔案或貼連結讀取。</div></div>`;
    return;
  }
  if (!state.sum) state.sum = summarize(d.records, GAME);
  const sum = state.sum;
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
  if (lim.char.maxUpStreak >= 2) tags.push(`角色 <b>${lim.char.maxUpStreak} 連不歪</b>`);
  if (lim.char.maxOffStreak >= 2) tags.push(`角色 <b>${lim.char.maxOffStreak} 連歪</b>`);
  const multiGold = multiGoldStats(d.records, GAME);
  const goldNames = { 2: '雙金', 3: '三金', 4: '四金', 5: '五金' };
  for (const n of Object.keys(multiGold).map(Number).sort((a, b) => a - b)) {
    tags.push(`<b>${goldNames[n] || `${n} 金`}×${multiGold[n]}</b>`);
  }
  if (lim.weapon.s > 0 && lim.weapon.winRate != null) tags.push(`武器 <b>${fmt(lim.weapon.winRate * 100, 0)}% 不歪</b>`);
  if (d.imported) tags.push(`已匯入 <b>${d.records.length} 抽</b>（本地保存）`);

  const pools = orderedPools(GAME, d.records, d.entry?.pools || []);
  const wallLimited = wallSection(d.records, '限定 S', [...LIMITED_SET]);
  const wallPerm = wallSection(d.records, '常駐 S', pools.filter((p) => !LIMITED_SET.has(p)));

  // 墊抽總覽（v1.1.2，v1.1.4 起排在統計大面板之後）：有紀錄的池逐列進度條（墊抽／保底上限），
  // 距保底與軟保底小字；限定主池標大小保底。池子長條圖在右欄往下，不動。
  const pityRows = pools
    // 原神千星奇遇（1000）不列入目前墊抽（齊定案）；紀錄與長條圖分頁仍保留
    .filter((p) => !(GAME === 'hk4e' && p === '1000'))
    .filter((p) => poolStats(sum.byPool, p).count > 0)
    .map((p) => {
      const ps = poolStats(sum.byPool, p);
      const info = pityInfo(GAME, p);
      const pct = info ? Math.min(100, (ps.pity / info.hard) * 100) : 0;
      const guar = LIMITED_SET.has(p) ? guaranteeState(d.records, GAME, state.bannerIndex, p) : null;
      const softNote = !info ? ''
        : ps.pity >= info.soft ? '已進軟保底區'
        : `距軟保底約 ${info.soft - ps.pity} 抽`;
      return `<div class="pity-ov-row">
        <div class="pity-ov-head"><span>${esc(poolLabel(GAME, p))}${guar == null ? '' : ` <span class="guar ${guar ? 'is-guar' : ''}">${guar ? '大保底' : '小保底'}</span>`}</span><b>${chiNum(ps.pity, `已墊 ${ps.pity} 抽`)}<small>/${info?.hard ?? '—'}</small></b></div>
        <div class="dash-bar" role="img" aria-label="${esc(poolLabel(GAME, p))}已墊 ${ps.pity} 抽，保底 ${info?.hard ?? '—'} 抽"><i class="${barClass(info, ps.pity)}" style="width:${pct}%"></i></div>
        <div class="pity-ov-sub">${info ? `距保底 ${Math.max(0, info.hard - ps.pity)} 抽 · ${softNote}` : ''}</div>
      </div>`;
    }).join('');

  // 最近出金牆（v1.1.4）：最近 10 次 S，頭像圖＋抽數角標，歪的加小標記；
  // 圖示重用長條圖／S 牆同一套 iconOf（metadata icon），無圖或載入失敗退回首字磚，
  // 退回只換圖區、不吃掉角標與歪標。
  const recentWall = recentSList(d.records, GAME, state.bannerIndex, 10).map((r) => {
    const name = r.name || metaOf(r.item_id)?.name || `#${r.item_id}`;
    const icon = iconOf(r);
    const pic = icon
      ? `<img src="${esc(icon)}" alt="${esc(name)}" width="44" height="44" loading="lazy" decoding="async" onerror="this.outerHTML='<span class=recent-initial>${esc(name.slice(0, 1))}</span>'">`
      : `<span class="recent-initial">${esc(name.slice(0, 1))}</span>`;
    return `<div class="recent-item" title="${esc(name)} · ${r.pity}抽 · ${esc(r.poolLabel)} · ${esc(r.date)}">
      <div class="recent-tile">${pic}<span class="cnt">${r.pity}</span>${r.cls === 'off' ? '<span class="off-mark">歪</span>' : ''}</div>
      <div class="recent-name">${esc(name)}</div>
    </div>`;
  }).join('');

  app.innerHTML = `
  <div class="viewer-cols">
    <div class="viewer-side">
      <div class="card">
        <div class="uid-row"><span class="uid">UID ${esc(maskUid(d.uid))}</span><span class="title-badge">${esc(luckTitle(lim.char.upAvg, GAME))}</span>${(GAME === 'hk4e' || GAME === 'nap') ? '<button class="primary sync-btn" id="syncNowBtn" type="button">立刻同步</button>' : ''}</div>
        ${d.updatedAt ? `<div class="updated-at">資料更新 ${fmtUpdatedAt(d.updatedAt)}</div>` : ''}
        ${(GAME === 'hk4e' || GAME === 'nap') ? '<div class="msg" id="syncNowMsg" aria-live="polite"></div>' : ''}
        <div class="big3">
          <div><div class="num">${chiNum(sum.total, `${sum.total} 抽`)}</div><div class="lbl">總抽數</div></div>
          <div><div class="num accent">${fmt(sum.avgPity)}</div><div class="lbl">平均出金（抽）</div></div>
          <div><div class="num">${chiNum(sum.s, `${sum.s} 個 S`)}</div><div class="lbl">S 總數</div></div>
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
      <div class="card pity-ov"><h3>目前墊抽</h3>${pityRows}</div>
      <div class="card wall"><h3>最近出金</h3><div class="recent-grid">${recentWall}</div></div>

      <div class="card wall">${wallLimited}</div>
      <div class="card wall">${wallPerm}</div>
    </div>

    <div class="card pool-sec" id="poolSec"></div>
  </div>`;

  const syncBtn = $('#syncNowBtn');
  if (syncBtn) syncBtn.addEventListener('click', syncNow);

  // 池子切換用事件委派（綁一次就好，不用每次重繪重綁）
  $('#poolSec').addEventListener('click', (e) => {
    const totalBtn = e.target.closest('button[data-total-cost]');
    if (totalBtn) {
      state.totalCost = !state.totalCost;
      try { localStorage.setItem(TOTAL_COST_KEY, state.totalCost ? '1' : '0'); } catch {}
      // 只更新按鈕狀態＋重繪清單，不重建工具列（搜尋框內容與焦點不跳）
      totalBtn.setAttribute('aria-pressed', String(state.totalCost));
      totalBtn.classList.toggle('on', state.totalCost);
      renderPoolList();
      return;
    }
    const btn = e.target.closest('button[data-pool]');
    if (!btn) return;
    state.pool = btn.dataset.pool;
    renderPool();
  });
  renderPool();
}

const FOOT_NOTES = {
  hk4e: '時間皆為台北時間。原神「千星奇遇」池是 HoyoBuddy 非標準匯出（89 抽、3 金不算 S）。',
};
$('#footNote').textContent = FOOT_NOTES[GAME] || '時間皆為台北時間。';

async function load() {
  $('#app').innerHTML = '<div class="loading" role="status">載入中…</div>';
  try {
    const [bundle] = await Promise.all([loadGameBundle(GAME), renderSidebar(GAME, 'records')]);
    state.bundle = bundle;
    state.bannerIndex = buildBannerIndex(bundle.banners);
    state.sum = null;
    state.sCache.clear();
    state.clsCache?.clear();
    renderAll();
  } catch (e) {
    $('#app').innerHTML = `<div class="card"><div class="empty">載入失敗：${esc(e.message)}（請用 http(s) 開，不要用 file://）</div>
      <div class="btn-row" style="justify-content:center"><button type="button" id="retryLoadBtn">重新載入</button></div></div>`;
    $('#retryLoadBtn').addEventListener('click', load);
  }
}
load();

// 視口寬度變了（例如手機旋轉），軌道寬度跟著變，白字放不放得進要重算；
// 只重量測文字，不重建池子區塊（避免頭像閃爍、捲動位置跳掉）
let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(fixTinyText, 150);
});
