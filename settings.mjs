// ChiGacha 設定頁（各遊戲獨立頁共用）：主題、轉發 Proxy、資料管理。
// 展示只在紀錄頁，匯入／讀取在匯入頁，分工見 README。
import { GAMES } from './games-meta.mjs?v=1.1.12';
import { loadGameBundle, clearLocal, esc, fmt, maskUid, proxyUrl as storedProxyUrl, syncKey } from './common.mjs?v=1.1.12';
import { renderSidebar } from './sidebar.mjs?v=1.1.12';
import { currentThemeMode, applyTheme, THEME_KEY } from './theme.mjs?v=1.1.12';
import { confirmDialog } from './confirm.mjs?v=1.1.12';

const GAME = window.CHIGACHA_GAME;
if (!GAME || !GAMES[GAME]) {
  document.querySelector('#app').innerHTML =
    `<div class="card"><div class="empty">這個頁面沒有指定遊戲（請從首頁選遊戲進入）。</div></div>`;
  throw new Error(`未知的遊戲：${GAME}`);
}

const state = { bundle: null };
const $ = (s) => document.querySelector(s);

function proxyUrl() {
  try { return localStorage.getItem('chigacha-proxy') || ''; } catch { return ''; }
}
function setSyncKey(v) {
  try {
    if (v) localStorage.setItem('chigacha-sync-key', v);
    else localStorage.removeItem('chigacha-sync-key');
  } catch {}
}
function setProxy(v) {
  try { localStorage.setItem('chigacha-proxy', v); } catch {}
}

// ---- 外觀：主題 ----
function initThemeRadios() {
  const cur = currentThemeMode();
  document.querySelectorAll('input[name="theme"]').forEach((r) => {
    r.checked = r.value === cur;
    r.addEventListener('change', () => {
      try { localStorage.setItem(THEME_KEY, r.value); } catch {}
      applyTheme(r.value);
      // 側邊欄底部的快速切換按鈕文字同步
      const btn = document.querySelector('#themeBtn');
      if (btn) btn.textContent = { system: '跟隨系統', light: '淺色', dark: '深色' }[r.value] || '跟隨系統';
    });
  });
}

// ---- 連結讀取：轉發 Proxy ----
function initProxy() {
  if ($('#syncKeyInput')) {
    $('#syncKeyInput').value = syncKey();
    $('#syncKeySaveBtn').addEventListener('click', () => {
      setSyncKey($('#syncKeyInput').value.trim());
      $('#syncKeyMsg').textContent = $('#syncKeyInput').value.trim()
        ? '已儲存。之後讀取／匯入完會自動同步到 GitHub。'
        : '已清除同步金鑰，不再自動同步。';
      $('#syncKeyMsg').className = 'msg ok';
    });
  }
  if (!$('#proxyInput')) return;
  $('#proxyInput').value = proxyUrl();
  $('#proxyInput').placeholder = storedProxyUrl();
  $('#proxySaveBtn').addEventListener('click', () => {
    setProxy($('#proxyInput').value.trim());
    $('#proxyMsg').textContent = '已儲存。';
    $('#proxyMsg').className = 'msg ok';
  });
}

// ---- 資料管理 ----
async function renderDataInfo() {
  const d = state.bundle;
  const { summarize } = await import('./core-stats.mjs?v=1.1.12');
  const sum = summarize(d.records, GAME);
  $('#dataInfo').innerHTML = `
    <div class="uid-row"><span class="uid">UID ${esc(maskUid(d.uid))}</span><span class="title-badge">${d.imported ? '已匯入（本地保存）' : '預設資料'}</span></div>
    <div class="big3">
      <div><div class="num">${sum.total}</div><div class="lbl">總抽數</div></div>
      <div><div class="num">${sum.s}</div><div class="lbl">S 總數</div></div>
      <div><div class="num accent">${fmt(sum.avgPity)}</div><div class="lbl">平均出金（抽）</div></div>
    </div>`;
}
function sayData(msg, ok = true) {
  const el = $('#dataMsg');
  el.textContent = msg;
  el.className = 'msg ' + (ok ? 'ok' : 'err');
}
$('#resetBtn').addEventListener('click', async () => {
  clearLocal(GAME);
  state.bundle = await loadGameBundle(GAME, { banners: false });
  renderDataInfo();
  sayData('已恢復預設資料。');
});
$('#clearBtn').addEventListener('click', async () => {
  if (!await confirmDialog('確定要清除這款遊戲匯入到瀏覽器的紀錄嗎？之後會回到預設資料。')) return;
  clearLocal(GAME);
  state.bundle = await loadGameBundle(GAME, { banners: false });
  renderDataInfo();
  sayData('已清除本地紀錄，回到預設資料。');
});

Promise.all([loadGameBundle(GAME, { banners: false }), renderSidebar(GAME, 'settings')])
  .then(([bundle]) => {
    state.bundle = bundle;
    initThemeRadios();
    initProxy();
    renderDataInfo();
  })
  .catch((e) => {
    $('#app').innerHTML = `<div class="card"><div class="empty">載入失敗：${esc(e.message)}（請用 http(s) 開，不要用 file://）</div></div>`;
  });
