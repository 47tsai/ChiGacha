// ChiGacha 匯出頁（四遊戲共用一頁，頁內切換遊戲）：匯出／恢復。
// 匯出邏輯原在 import.mjs，2026-12-29 拆頁時原段搬過來，格式與檔名不變；
// 各遊戲專屬按鈕在 export.html 用 data-games 標記顯示，其餘隱藏。
import { GAMES } from './games-meta.mjs?v=1.1.12';
import {
  exportUigfV4, exportCsv,
  exportWuWaTrackerText, wuwaTrackerFilename, exportPaimonMoeText, paimonMoeFilename,
  exportWuWaTrackerProfileText, wuwaTrackerProfileFilename,
  exportRngMoeText, rngMoeFilename,
  exportStarRailStationText, starRailStationFilename, triggerDownload,
} from './core-export.mjs?v=1.1.12';
import { exportHoyoBuddyText, hoyoBuddyFilename } from './core-records.mjs?v=1.1.12';
import { buildBannerIndex } from './core-stats.mjs?v=1.1.12';
import { loadGameBundle, clearLocal, esc } from './common.mjs?v=1.1.12';
import { renderSidebar } from './sidebar.mjs?v=1.1.12';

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

function download(name, text, type) {
  // a 先進 DOM 再點（見 core-export.mjs triggerDownload 註解）；失敗直接拋，由各按鈕 catch 後 say()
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
// WuWaTracker 設定檔：只有鳴潮頁有這個按鈕（要先匯設定檔再匯喚取紀錄，見 core-export.mjs 註解）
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
$('#resetBtn').addEventListener('click', async () => {
  clearLocal(GAME);
  const bundle = await loadGameBundle(GAME);
  state.bundle = bundle;
  say('已恢復預設資料');
});


Promise.all([loadGameBundle(GAME), renderSidebar(GAME, 'export')])
  .then(([bundle]) => { state.bundle = bundle; })
  .catch((e) => {
    $('#app').innerHTML = `<div class="card"><div class="empty">載入失敗：${esc(e.message)}（請用 http(s) 開，不要用 file://）</div></div>`;
  });
