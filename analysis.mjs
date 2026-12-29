// ChiGacha 分析頁（四遊戲共用一頁，頁內切換遊戲）：統計數字卡。
// 數字全用 core.mjs 既有定義（summarize／limitedStats／poolStats），與紀錄頁同一套算法，不另算。
import {
  GAMES, summarize, poolLabel, orderedPools, poolStats,
  buildBannerIndex, limitedStats,
} from './core.mjs';
import { loadGameBundle, esc, fmt, maskUid } from './common.mjs?v=20261216-2';
import { renderSidebar } from './sidebar.mjs?v=20261229-shared';

const GAME = window.CHIGACHA_GAME;
if (!GAME || !GAMES[GAME]) {
  document.querySelector('#app').innerHTML =
    `<div class="card"><div class="empty">這個頁面沒有指定遊戲（請從首頁選遊戲進入）。</div></div>`;
  throw new Error(`未知的遊戲：${GAME}`);
}

function renderSummary(bundle) {
  const d = bundle;
  const sum = summarize(d.records, GAME);
  const lim = limitedStats(d.records, GAME, buildBannerIndex(d.banners));
  const pools = orderedPools(GAME, d.records, d.entry?.pools || []);
  document.querySelector('#dataCard').innerHTML = `
    <div class="uid-row"><span class="uid">UID ${esc(maskUid(d.uid))}</span><span class="title-badge">${d.imported ? '已匯入（本地保存）' : '預設資料'}</span></div>
    <div class="big3">
      <div><div class="num">${sum.total}</div><div class="lbl">總抽數</div></div>
      <div><div class="num accent">${fmt(sum.avgPity)}</div><div class="lbl">平均出金（抽）</div></div>
      <div><div class="num">${sum.s}</div><div class="lbl">S 總數</div></div>
    </div>
    <div class="stats">
      <div><div class="num ${lim.char.winRate != null ? 'accent' : ''}">${lim.char.winRate != null ? fmt(lim.char.winRate * 100) + '%' : '—'}</div><div class="lbl">角色保底不歪率</div></div>
      <div><div class="num">${lim.char.upAvg != null ? fmt(lim.char.upAvg) + '抽' : '—'}</div><div class="lbl">每角色 UP 平均</div></div>
      ${GAME !== 'ww' ? `<div><div class="num">${lim.weapon.winRate != null ? fmt(lim.weapon.winRate * 100) + '%' : '—'}</div><div class="lbl">武器不歪率</div></div>` : ''}
      <div><div class="num">${lim.weapon.upAvg != null ? fmt(lim.weapon.upAvg) + '抽' : '—'}</div><div class="lbl">每武器 UP 平均</div></div>
    </div>
    <div class="pool-counts">${pools.map((p) => {
      const ps = poolStats(sum.byPool, p);
      return `<div><span>${esc(poolLabel(GAME, p))}</span><b>${ps.count} 抽 · S ${ps.s} · 已墊 ${ps.pity}</b></div>`;
    }).join('')}</div>`;
}

Promise.all([loadGameBundle(GAME), renderSidebar(GAME, 'analysis')])
  .then(([bundle]) => renderSummary(bundle))
  .catch((e) => {
    document.querySelector('#app').innerHTML = `<div class="card"><div class="empty">載入失敗：${esc(e.message)}（請用 http(s) 開，不要用 file://）</div></div>`;
  });
