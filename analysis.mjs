// ChiGacha 分析頁（四遊戲共用一頁，頁內切換遊戲）：統計卡＋圖表。
// 數字全用 core-stats.mjs 既有定義（v1.1.7 從 core.mjs 拆出）（summarize／limitedStats／poolStats），與紀錄頁同一套算法，不另算。
// 圖表（v1.1.2）純前端長條，不引入圖表庫：出貨抽數分布、每月抽數、歐非紀錄。
import {
  GAMES, summarize, poolLabel, orderedPools, poolStats,
  buildBannerIndex, limitedStats, pityDistribution, monthlyPulls, extremeS, PULL_CURRENCY,
} from './core-stats.mjs?v=1.1.10';
import { loadGameBundle, esc, fmt, maskUid, chiNum } from './common.mjs?v=1.1.10';
import { renderSidebar } from './sidebar.mjs?v=1.1.10';

const GAME = window.CHIGACHA_GAME;
if (!GAME || !GAMES[GAME]) {
  document.querySelector('#app').innerHTML =
    `<div class="card"><div class="empty">這個頁面沒有指定遊戲（請從首頁選遊戲進入）。</div></div>`;
  throw new Error(`未知的遊戲：${GAME}`);
}

function nameOf(bundle, r) {
  return r?.name || bundle?.meta?.items?.[String(r?.item_id)]?.name || (r ? `#${r.item_id}` : '—');
}

function renderSummary(bundle) {
  const d = bundle;
  const sum = summarize(d.records, GAME);
  const bannerIndex = buildBannerIndex(d.banners);
  const lim = limitedStats(d.records, GAME, bannerIndex);
  const pools = orderedPools(GAME, d.records, d.entry?.pools || []);
  const dist = pityDistribution(d.records, GAME);
  const monthly = monthlyPulls(d.records);
  const extreme = extremeS(d.records, GAME, bannerIndex);
  const currency = PULL_CURRENCY[GAME];
  const maxBin = Math.max(1, ...dist.bins.map((b) => b.count));
  const maxMonth = Math.max(1, ...monthly.map((m) => m.count));
  const upCurrency = lim.char.upAvg != null && currency
    ? `每角色 UP 平均 ${fmt(lim.char.upAvg)} 抽 ≈ ${Math.round(lim.char.upAvg * currency.per).toLocaleString()} ${currency.name}`
    : '';

  document.querySelector('#app').innerHTML = `
  <div class="card" id="dataCard">
    <div class="uid-row"><span class="uid">UID ${esc(maskUid(d.uid))}</span><span class="title-badge">${d.imported ? '已匯入（本地保存）' : '預設資料'}</span></div>
    <div class="big3">
      <div><div class="num">${chiNum(sum.total, `${sum.total} 抽`)}</div><div class="lbl">總抽數</div></div>
      <div><div class="num accent">${fmt(sum.avgPity)}</div><div class="lbl">平均出金（抽）</div></div>
      <div><div class="num">${chiNum(sum.s, `${sum.s} 個 S`)}</div><div class="lbl">S 總數</div></div>
    </div>
    <div class="stats">
      <div><div class="num ${lim.char.winRate != null ? 'accent' : ''}">${lim.char.winRate != null ? fmt(lim.char.winRate * 100) + '%' : '—'}</div><div class="lbl">角色保底不歪率</div></div>
      <div><div class="num">${lim.char.upAvg != null ? fmt(lim.char.upAvg) + '抽' : '—'}</div><div class="lbl">每角色 UP 平均</div></div>
      ${GAME !== 'ww' ? `<div><div class="num">${lim.weapon.winRate != null ? fmt(lim.weapon.winRate * 100) + '%' : '—'}</div><div class="lbl">武器不歪率</div></div>` : ''}
      <div><div class="num">${lim.weapon.upAvg != null ? fmt(lim.weapon.upAvg) + '抽' : '—'}</div><div class="lbl">每武器 UP 平均</div></div>
    </div>
    ${upCurrency ? `<div class="currency-note">${esc(upCurrency)}</div>` : ''}
    <div class="pool-counts">${pools.map((p) => {
      const ps = poolStats(sum.byPool, p);
      return `<div><span>${esc(poolLabel(GAME, p))}</span><b>${ps.count} 抽 · S ${ps.s} · 已墊 ${ps.pity}</b></div>`;
    }).join('')}</div>
  </div>

  <div class="card chart-card">
    <h3>出貨抽數分布 <b>${dist.total} 金</b></h3>
    <div class="dist-chart" role="img" aria-label="出貨抽數分布，平均 ${fmt(dist.avg)} 抽">
      ${dist.bins.map((b) => `
      <div class="dist-col" title="${b.from}–${b.to} 抽出貨 ${b.count} 次">
        <div class="dist-count">${b.count || ''}</div>
        <div class="dist-bar-wrap"><i style="height:${Math.max(b.count ? 4 : 0, (b.count / maxBin) * 100)}%"></i></div>
        <div class="dist-lbl">${b.from}–${b.to}</div>
      </div>`).join('')}
    </div>
    <div class="chart-note">平均出金 ${fmt(dist.avg)} 抽（分布平均線位置約在 ${dist.avg != null ? Math.ceil(dist.avg / 10) * 10 - 9 : '—'}–${dist.avg != null ? Math.ceil(dist.avg / 10) * 10 : '—'} 抽桶）</div>
  </div>

  <div class="card chart-card">
    <h3>每月抽數</h3>
    <div class="month-chart">
      ${monthly.map((m) => `
      <div class="month-row" title="${esc(m.month)} 共 ${m.count} 抽">
        <span class="month-lbl">${esc(m.month)}</span>
        <span class="month-bar"><i style="width:${(m.count / maxMonth) * 100}%"></i></span>
        <b>${m.count}</b>
      </div>`).join('') || '<div class="empty">還沒有紀錄</div>'}
    </div>
  </div>

  <div class="card chart-card">
    <h3>歐非紀錄</h3>
    <div class="pool-counts">
      <div><span>最長連不歪（角色池）</span><b>${lim.char.maxUpStreak} 連</b></div>
      <div><span>最長連歪（角色池）</span><b>${lim.char.maxOffStreak} 連</b></div>
      <div><span>最歐一金</span><b>${extreme.luckiest ? `${esc(nameOf(d, extreme.luckiest))} · ${extreme.luckiest.pity}抽 · ${esc(extreme.luckiest.date)}` : '—'}</b></div>
      <div><span>最非一金</span><b>${extreme.unluckiest ? `${esc(nameOf(d, extreme.unluckiest))} · ${extreme.unluckiest.pity}抽 · ${esc(extreme.unluckiest.date)}` : '—'}</b></div>
    </div>
  </div>`;
}

Promise.all([loadGameBundle(GAME), renderSidebar(GAME, 'analysis')])
  .then(([bundle]) => renderSummary(bundle))
  .catch((e) => {
    document.querySelector('#app').innerHTML = `<div class="card"><div class="empty">載入失敗：${esc(e.message)}（請用 http(s) 開，不要用 file://）</div></div>`;
  });
