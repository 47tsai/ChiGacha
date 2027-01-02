// ChiGacha 匯入頁（四遊戲共用一頁，頁內切換遊戲）：匯入檔案、貼連結讀取、同步到 GitHub。
// 分析在 analysis 頁、匯出／恢復在 export 頁、設定在 settings 頁，分工見 README。
import { GAMES } from './games-meta.mjs?v=1.1.12';
import { parseGachaUrl, fetchAllPools, parseWwConveneUrl, fetchWwPools, assignWwRecordIds } from './core-fetch.mjs?v=1.1.12';
import { parseImportFile, pushSync } from './core-records.mjs?v=1.1.12';
import { poolLabel, importDiff } from './core-stats.mjs?v=1.1.12';
import { loadGameBundle, saveLocal, esc, proxyUrl, syncKey, syncUrl } from './common.mjs?v=1.1.12';
import { renderSidebar } from './sidebar.mjs?v=1.1.12';
import { confirmDialog } from './confirm.mjs?v=1.1.12';

const GAME = window.CHIGACHA_GAME;
if (!GAME || !GAMES[GAME]) {
  document.querySelector('#app').innerHTML =
    `<div class="card"><div class="empty">這個頁面沒有指定遊戲（請從首頁選遊戲進入）。</div></div>`;
  throw new Error(`未知的遊戲：${GAME}`);
}

const state = { bundle: null };
const $ = (s) => document.querySelector(s);
const ioMsg = $('#ioMsg');
function say(msg, ok = true) { ioMsg.textContent = msg; ioMsg.className = 'msg ' + (ok ? 'ok' : 'err'); }

/** 有填同步金鑰就把目前紀錄推上 GitHub（merge 只增不刪）；回傳給使用者看的一句話。 */
async function autoSync(mode = 'merge') {
  // 沒填金鑰要明講未同步，不能靜默跳過讓使用者以為已同步（2026-12-31 齊實測踩到）
  if (!syncKey()) return '；未同步：還沒填同步金鑰（到設定頁填，填完讀取／匯入會自動同步）';
  try {
    const r = await pushSync((u, o) => fetch(u, o), {
      syncUrl: syncUrl(), key: syncKey(), gameId: GAME,
      uid: state.bundle.uid, records: state.bundle.records, mode,
    });
    return r.committed
      ? `；已同步到 GitHub（雲端共 ${r.total} 抽）`
      : `；GitHub 已是最新（共 ${r.total} 抽）`;
  } catch (e) {
    return `；同步失敗：${e.message}（本地紀錄還在，之後可再按同步）`;
  }
}

/** 匯入預覽 diff 的彈窗內文（所有外部字串都 esc）。 */
function diffBodyHtml(diff) {
  const stat = (num, label) => `<div class="diff-stat"><b>${num}</b><span>${label}</span></div>`;
  const pools = diff.byPool.map((p) =>
    `<div class="diff-row"><span>${esc(p.label)}</span><span class="diff-num">+${p.count} 抽</span></div>`).join('');
  const range = diff.timeRange
    ? (diff.timeRange.from === diff.timeRange.to
      ? esc(diff.timeRange.from)
      : `${esc(diff.timeRange.from)} ～ ${esc(diff.timeRange.to)}`)
    : '—';
  const sList = diff.newS.length
    ? diff.newS.map((r) =>
      `<div class="diff-row"><span><span class="diff-s-name">${esc(r.name)}</span> ` +
      `<span class="diff-s-meta">${esc(r.label)} · ${esc(r.time)}</span></span>` +
      `<span class="diff-num">${r.pity} 抽</span></div>`).join('')
    : '<div class="diff-note">這批沒有新增 S</div>';
  const warn = diff.incompleteCount
    ? `<div class="diff-warn">⚠ ${diff.incompleteCount} 筆缺名稱／類型（種子表沒有的新物品），匯入後統計可能不完整</div>`
    : '';
  return `<div class="diff-summary">` +
    stat(`+${diff.added} 抽`, '新增') +
    stat(`${diff.skipped} 抽`, '跳過重複') +
    stat(`${diff.beforeTotal} 抽`, '匯入前總數') +
    stat(`${diff.afterTotal} 抽`, '匯入後總數') +
    `</div>` +
    `<div class="diff-sec">各池新增</div>${pools}` +
    `<div class="diff-sec">新增時間範圍（台北時間）</div><div>${range}</div>` +
    `<div class="diff-sec">新增 S（${diff.newS.length}）</div>${sList}` +
    warn +
    `<div class="diff-note">按「匯入」才會存到這台並自動同步；取消什麼都不會變。</div>`;
}

/**
 * 三個匯入入口統一走預覽（v1.1.12，齊定案：先列差異、確認才匯入）：
 * 算 diff → 跳預覽 → 按匯入才 saveLocal＋autoSync；
 * 取消／Esc／點遮罩＝不存不同步；added=0 不跳窗直接講沒有新紀錄。
 * UID 不一致在 importDiff 內 throw，維持現行錯誤訊息、不進預覽。
 */
async function previewAndImport(incoming, { donePrefix, incomplete = null } = {}) {
  const cur = state.bundle;
  const diff = importDiff(cur.records, incoming, {
    gameId: GAME, expectedUid: cur.uid, metadata: cur.meta, incomplete,
  });
  if (diff.added === 0) {
    say(`沒有新紀錄（跳過重複 ${diff.skipped} 抽）`);
    return false;
  }
  const ok = await confirmDialog('匯入預覽', {
    title: '匯入預覽',
    confirmLabel: `匯入 ${diff.added} 抽`,
    bodyHtml: diffBodyHtml(diff),
  });
  if (!ok) {
    say('已取消，紀錄未變');
    return false;
  }
  state.bundle = { ...cur, uid: diff.uid, records: diff.merged, imported: true };
  saveLocal(GAME, state.bundle);
  const inc = diff.incompleteCount ? `；${diff.incompleteCount} 筆缺名稱／類型（種子表沒有的新物品）` : '';
  const syncMsg = await autoSync();
  say(`${donePrefix}：新增 ${diff.added} 抽，跳過重複 ${diff.skipped} 抽，現在共 ${diff.merged.length} 抽${inc}${syncMsg}`,
    !/未同步|同步失敗/.test(syncMsg));
  return true;
}

async function importText(text, filename) {
  try {
    const parsed = parseImportFile(text, filename, GAME, { metadata: state.bundle.meta });
    await previewAndImport(parsed.records, {
      donePrefix: `已匯入 ${parsed.format}`, incomplete: parsed.incomplete,
    });
  } catch (e) {
    say(`匯入失敗：${e.message}`, false);
  }
}

function renderProxyState() {
  const el = $('#proxyState');
  if (!el) return; // 沒有連結讀取區的頁面直接跳過
  const proxy = proxyUrl();
  const pages = state.bundle.entry?.pages || {};
  el.innerHTML = proxy
    ? `轉發 Proxy：${esc(proxy)}（<a href="${esc(pages.settings || './settings.html')}">去設定改</a>）`
    : `轉發 Proxy：${esc(proxy)}（預設值，可到<a href="${esc(pages.settings || './settings.html')}">設定</a>改）`;
}

$('#fileInput').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  importText(await f.text(), f.name);
  e.target.value = '';
});
const drop = $('#dropZone');
drop.addEventListener('click', () => $('#fileInput').click());
['dragover', 'dragenter'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', async (e) => {
  const f = e.dataTransfer.files[0];
  if (f) importText(await f.text(), f.name);
});

$('#fetchBtn')?.addEventListener('click', async () => {
  const rawUrl = $('#linkInput').value.trim();
  const proxy = proxyUrl();
  if (!rawUrl) { say('先貼上抽卡連結', false); return; }
  if (!proxy) { say('沒有填轉發 Proxy：請先到設定頁部署 Worker 再填網址，或改用 JSON 檔案匯入。', false); return; }
  // 鳴潮走 Kuro 喚取紀錄 API（Convene 連結，POST），不是 HoYo 的 authkey 連結
  if (GAME === 'ww') { await fetchWwLink(rawUrl, proxy); return; }
  let parsed;
  try {
    parsed = parseGachaUrl(rawUrl);
  } catch (e) {
    say(`連結解析失敗：${e.message}`, false);
    return;
  }
  if (parsed.game !== GAME) {
    say(`這是${parsed.gameName}的連結，請先在上面切換到${parsed.gameName}再讀取`, false);
    return;
  }
  say('讀取中…（每池最多 20 筆一頁，翻完為止）');
  try {
    const fetchFn = async (url) => {
      const res = await fetch(`${proxy.replace(/\/$/, '')}?url=${encodeURIComponent(url)}`);
      return res.json();
    };
    const rows = await fetchAllPools(fetchFn, parsed, {
      metadata: state.bundle.meta,
      onProgress: ({ pool, page, fetched, phase }) => {
        if (phase === 'fetching') say(`讀取 ${poolLabel(GAME, pool.uigf)}：第 ${page} 頁，已抓 ${fetched} 抽…`);
      },
    });
    await previewAndImport(rows, { donePrefix: '讀取完成' });
  } catch (e) {
    say(`讀取失敗：${e.message}`, false);
  }
});

/** 鳴潮：貼 Convene 連結讀取（Kuro API，POST 到 Worker 轉發；每池一次請求，全量回傳）。 */
async function fetchWwLink(rawUrl, proxy) {
  let parsed;
  try {
    parsed = parseWwConveneUrl(rawUrl);
  } catch (e) {
    say(`連結解析失敗：${e.message}`, false);
    return;
  }
  if (parsed.playerId !== state.bundle.uid) {
    say(`連結的玩家 ID（${parsed.playerId}）跟這份紀錄的 UID（${state.bundle.uid}）不一致，請確認連結是不是同一帳號`, false);
    return;
  }
  say('讀取中…（每池一次請求，官方只留 6 個月）');
  try {
    const fetchPostFn = async (url, payload) => {
      const res = await fetch(`${proxy.replace(/\/$/, '')}?url=${encodeURIComponent(url)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return res.json();
    };
    const rows = await fetchWwPools(fetchPostFn, parsed, {
      metadata: state.bundle.meta,
      onProgress: ({ pool, fetched, phase }) => {
        if (phase === 'fetching') say(`讀取 ${poolLabel(GAME, pool.uigf)}…`);
        if (phase === 'done') say(`讀取 ${poolLabel(GAME, pool.uigf)}：${fetched} 抽…`);
      },
    });
    const cur = state.bundle;
    // Kuro API 不回 id：先按站內約定合成（同池、同時間、同 item_id 沿用既有 id 去重）
    const withIds = assignWwRecordIds(cur.records, rows);
    await previewAndImport(withIds, { donePrefix: '讀取完成' });
  } catch (e) {
    say(`讀取失敗：${e.message}`, false);
  }
}

$('#syncBtn')?.addEventListener('click', async () => {
  if (!syncKey()) { say('還沒填同步金鑰：請先到設定頁填，填完讀取／匯入會自動同步。', false); return; }
  say('同步中…');
  const msg = await autoSync();
  say(msg.replace(/^；/, ''), !/未同步|同步失敗/.test(msg));
});
$('#syncOverwriteBtn')?.addEventListener('click', async () => {
  if (!syncKey()) { say('還沒填同步金鑰：請先到設定頁填。', false); return; }
  if (!await confirmDialog('以這台裝置的紀錄覆蓋 GitHub 上的資料？手動修正／刪除紀錄時才用，平常同步請按「同步到 GitHub」。')) return;
  say('覆蓋同步中…');
  const msg = await autoSync('overwrite');
  say(msg.replace(/^；/, ''), !/未同步|同步失敗/.test(msg));
});
Promise.all([loadGameBundle(GAME, { banners: false }), renderSidebar(GAME, 'import')])
  .then(([bundle]) => {
    state.bundle = bundle;
    renderProxyState();
  })
  .catch((e) => {
    $('#app').innerHTML = `<div class="card"><div class="empty">載入失敗：${esc(e.message)}（請用 http(s) 開，不要用 file://）</div></div>`;
  });
