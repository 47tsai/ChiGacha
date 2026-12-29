// ChiGacha 匯入分析頁（各遊戲獨立頁共用）：匯入檔案、貼連結讀取、匯出、恢復預設。
// 展示只在紀錄頁，設定在設定頁，分工見 README。
import {
  GAMES, parseGachaUrl, fetchAllPools, mergeRecords, parseImportFile,
  exportUigfV4, exportCsv, exportHoyoBuddyText, hoyoBuddyFilename, summarize, poolLabel,
  exportWuWaTrackerText, wuwaTrackerFilename, exportPaimonMoeText, paimonMoeFilename,
  exportWuWaTrackerProfileText, wuwaTrackerProfileFilename,
  exportRngMoeText, rngMoeFilename, buildBannerIndex,
  exportStarRailStationText, starRailStationFilename, triggerDownload,
  orderedPools, poolStats, pushSync,
  parseWwConveneUrl, fetchWwPools, assignWwRecordIds,
} from './core.mjs';
import { loadGameBundle, saveLocal, clearLocal, esc, fmt, maskUid, proxyUrl, syncKey, syncUrl } from './common.mjs?v=20261216-2';
import { renderSidebar } from './sidebar.mjs?v=20261229-sidebar';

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

function renderSummary() {
  const d = state.bundle;
  const sum = summarize(d.records, GAME);
  const pools = orderedPools(GAME, d.records, d.entry?.pools || []);
  $('#dataCard').innerHTML = `
    <div class="uid-row"><span class="uid">UID ${esc(maskUid(d.uid))}</span><span class="title-badge">${d.imported ? '已匯入（本地保存）' : '預設資料'}</span></div>
    <div class="big3">
      <div><div class="num">${sum.total}</div><div class="lbl">總抽數</div></div>
      <div><div class="num accent">${fmt(sum.avgPity)}</div><div class="lbl">平均出金（抽）</div></div>
      <div><div class="num">${sum.s}</div><div class="lbl">S 總數</div></div>
    </div>
    <div class="pool-counts">${pools.map((p) => {
      const ps = poolStats(sum.byPool, p);
      return `<div><span>${esc(poolLabel(GAME, p))}</span><b>${ps.count} 抽 · S ${ps.s}</b></div>`;
    }).join('')}</div>`;
}

/** 有填同步金鑰就把目前紀錄推上 GitHub（merge 只增不刪）；回傳給使用者看的一句話。 */
async function autoSync(mode = 'merge') {
  if (!syncKey()) return '';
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

async function importText(text, filename) {
  try {
    const parsed = parseImportFile(text, filename, GAME, { metadata: state.bundle.meta });
    const cur = state.bundle;
    const { merged, added, skipped, uid } = mergeRecords(cur.records, parsed.records, cur.uid);
    state.bundle = { ...cur, uid, records: merged, imported: true };
    saveLocal(GAME, state.bundle);
    const inc = parsed.incomplete.length ? `；${parsed.incomplete.length} 筆缺名稱／類型（種子表沒有的新物品）` : '';
    renderSummary();
    say(`已匯入 ${parsed.format}：新增 ${added} 抽，跳過重複 ${skipped} 抽，現在共 ${merged.length} 抽${inc}${await autoSync()}`);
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
    say(`這是${parsed.gameName}的連結，請到${parsed.gameName}的匯入頁再讀取`, false);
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
    const cur = state.bundle;
    const { merged, added, skipped, uid } = mergeRecords(cur.records, rows, cur.uid);
    state.bundle = { ...cur, uid, records: merged, imported: true };
    saveLocal(GAME, state.bundle);
    renderSummary();
    say(`讀取完成：新增 ${added} 抽，跳過重複 ${skipped} 抽，現在共 ${merged.length} 抽${await autoSync()}`);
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
    const { merged, added, skipped, uid } = mergeRecords(cur.records, withIds, cur.uid);
    state.bundle = { ...cur, uid, records: merged, imported: true };
    saveLocal(GAME, state.bundle);
    renderSummary();
    say(`讀取完成：新增 ${added} 抽，跳過重複 ${skipped} 抽，現在共 ${merged.length} 抽${await autoSync()}`);
  } catch (e) {
    say(`讀取失敗：${e.message}`, false);
  }
}

function download(name, text, type) {
  // a 先進 DOM 再點（見 core.mjs triggerDownload 註解）；失敗直接拋，由各按鈕 catch 後 say()
  triggerDownload(document, name, text, type);
}
$('#exportJsonBtn').addEventListener('click', () => {
  const d = state.bundle;
  try {
    const name = `chigacha-${GAME}-${d.uid}.json`;
    download(name, JSON.stringify(exportUigfV4(d.records, d.uid), null, 1), 'application/json');
    say(`已匯出 UIGF JSON：${d.records.length} 抽（${name}）`);
  } catch (e) {
    say(`匯出失敗：${e.message}`, false);
  }
});
// HoyoBuddy 格式：只有原／鐵／絕三頁有這個按鈕（鳴潮頁沒有，用 ?. 守著）
$('#exportHoyoBuddyBtn')?.addEventListener('click', () => {
  const d = state.bundle;
  try {
    const name = hoyoBuddyFilename(d.uid);
    download(name, exportHoyoBuddyText(d.records, d.uid, GAME), 'application/json');
    say(`已匯出 HoyoBuddy 格式：${d.records.length} 抽（${name}）`);
  } catch (e) {
    say(`匯出失敗：${e.message}`, false);
  }
});
// Paimon.moe 格式：只有原神頁有這個按鈕（其他頁沒有，用 ?. 守著）
$('#exportPaimonMoeBtn')?.addEventListener('click', async () => {
  const d = state.bundle;
  try {
    const items = await fetch('./paimon-items.json').then((r) => {
      if (!r.ok) throw new Error(`paimon-items.json 載入失敗（${r.status}）`);
      return r.json();
    });
    download(paimonMoeFilename(), exportPaimonMoeText(d.records, d.uid, items, d.banners.hk4e), 'application/json');
    const excluded = d.records.filter((r) => String(r.gacha_type) === '1000').length;
    say(`已匯出 Paimon.moe 格式：${d.records.length - excluded} 抽${excluded ? `（千星奇遇 ${excluded} 抽未匯出，paimon.moe 沒有此池）` : ''}`);
  } catch (e) {
    say(`匯出失敗：${e.message}`, false);
  }
});
// WuWaTracker 喚取紀錄：只有鳴潮頁有這個按鈕（原／鐵／絕沒有，用 ?. 守著）
$('#exportWuWaTrackerBtn')?.addEventListener('click', () => {
  const d = state.bundle;
  try {
    const name = wuwaTrackerFilename(d.uid);
    download(name, exportWuWaTrackerText(d.records, d.uid), 'application/json');
    say(`已匯出 WuWaTracker 喚取紀錄：${d.records.length} 抽（${name}）`);
  } catch (e) {
    say(`匯出失敗：${e.message}`, false);
  }
});
// WuWaTracker 設定檔：只有鳴潮頁有這個按鈕（要先匯設定檔再匯喚取紀錄，見 core.mjs 註解）
$('#exportWuWaTrackerProfileBtn')?.addEventListener('click', () => {
  const d = state.bundle;
  try {
    const name = wuwaTrackerProfileFilename(d.uid);
    download(name, exportWuWaTrackerProfileText(d.uid), 'application/json');
    say(`已匯出 WuWaTracker 設定檔（${name}）`);
  } catch (e) {
    say(`匯出失敗：${e.message}`, false);
  }
});
// zzz.rng.moe 格式：只有絕區零頁有這個按鈕（其他遊戲沒有，用 ?. 守著）
$('#exportRngMoeBtn')?.addEventListener('click', () => {
  const d = state.bundle;
  try {
    const name = rngMoeFilename(d.uid);
    download(name, exportRngMoeText(d.records, d.uid, buildBannerIndex(d.banners)), 'application/json');
    say(`已匯出 zzz.rng.moe 格式：${d.records.length} 抽（${name}）`);
  } catch (e) {
    say(`匯出失敗：${e.message}`, false);
  }
});
// Star Rail Station 格式：只有崩鐵頁有這個按鈕（其他遊戲沒有，用 ?. 守著）
$('#exportStarRailStationBtn')?.addEventListener('click', () => {
  const d = state.bundle;
  try {
    const name = starRailStationFilename(d.uid);
    download(name, exportStarRailStationText(d.records, d.uid, buildBannerIndex(d.banners)), 'application/octet-stream');
    say(`已匯出 Star Rail Station 格式：${d.records.length} 抽（${name}）`);
  } catch (e) {
    say(`匯出失敗：${e.message}`, false);
  }
});
$('#exportCsvBtn').addEventListener('click', () => {
  const d = state.bundle;
  try {
    const name = `chigacha-${GAME}-${d.uid}.csv`;
    download(name, exportCsv(d.records), 'text/csv');
    say(`已匯出 CSV：${d.records.length} 抽（${name}）`);
  } catch (e) {
    say(`匯出失敗：${e.message}`, false);
  }
});
$('#syncBtn')?.addEventListener('click', async () => {
  if (!syncKey()) { say('還沒填同步金鑰：請先到設定頁填，填完讀取／匯入會自動同步。', false); return; }
  say('同步中…');
  const msg = await autoSync();
  say(msg.replace(/^；/, ''), !msg.includes('同步失敗'));
});
$('#syncOverwriteBtn')?.addEventListener('click', async () => {
  if (!syncKey()) { say('還沒填同步金鑰：請先到設定頁填。', false); return; }
  if (!window.confirm('以這台裝置的紀錄覆蓋 GitHub 上的資料？手動修正／刪除紀錄時才用，平常同步請按「同步到 GitHub」。')) return;
  say('覆蓋同步中…');
  const msg = await autoSync('overwrite');
  say(msg.replace(/^；/, ''), !msg.includes('同步失敗'));
});
$('#resetBtn').addEventListener('click', async () => {
  clearLocal(GAME);
  const bundle = await loadGameBundle(GAME);
  state.bundle = bundle;
  say('已恢復預設資料');
  renderSummary();
});

Promise.all([loadGameBundle(GAME), renderSidebar(GAME, 'import')])
  .then(([bundle]) => {
    state.bundle = bundle;
    renderSummary();
    renderProxyState();
  })
  .catch((e) => {
    $('#app').innerHTML = `<div class="card"><div class="empty">載入失敗：${esc(e.message)}（請用 http(s) 開，不要用 file://）</div></div>`;
  });
