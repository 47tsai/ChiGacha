// ChiGacha 主題切換（chi-system 契約：key chi-theme-mode，system／light／dark，預設跟隨系統）。
// 首頁與各遊戲頁共用。<head> 內的同步小腳本負責首次繪製前套用，避免閃爍；
// 這裡負責按鈕文字、切換與系統主題變更跟隨。
//
// 殼與網站的跟隨系統契約（2026-12-31）：Android WebView 的
// prefers-color-scheme 不跟系統（實測恆 dark），所以 App 注入時除了
// chi-theme-mode 與 data-chi-theme，還寫 chi-theme-system-effective
// （App 算好的系統有效亮度 light／dark）。網站 mode=system 時優先用
// 覆寫值、沒有才用 matchMedia——這樣不論 App 注入與 sidebar
// initTheme 誰先誰後，最終都跟 App 的有效亮度一致。一般瀏覽器沒有
// 覆寫值，行為不變；App 關閉期間系統切換造成覆寫值過期，下次開 App
// 時 onPageFinished 注入會更新。
export const THEME_KEY = 'chi-theme-mode';
export const THEME_SYSTEM_EFFECTIVE_KEY = 'chi-theme-system-effective';
const THEME_LABEL = { system: '跟隨系統', light: '淺色', dark: '深色' };
const THEME_NEXT = { system: 'light', light: 'dark', dark: 'system' };

export function currentThemeMode() {
  try { return localStorage.getItem(THEME_KEY) || 'system'; } catch { return 'system'; }
}

/** 純函式：模式＋殼覆寫值＋matchMedia 結果 → 實際亮度（測試覆蓋優先序）。 */
export function effectiveTheme(mode, { override = null, prefersDark = false } = {}) {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  if (override === 'dark' || override === 'light') return override;
  return prefersDark ? 'dark' : 'light';
}

function shellSystemEffective() {
  try { return localStorage.getItem(THEME_SYSTEM_EFFECTIVE_KEY); } catch { return null; }
}

export function applyTheme(mode) {
  const eff = effectiveTheme(mode, {
    override: shellSystemEffective(),
    prefersDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
  });
  document.documentElement.setAttribute('data-chi-theme', eff);
  const btn = document.querySelector('#themeBtn');
  if (btn) btn.textContent = THEME_LABEL[mode] || '跟隨系統';
}

export function initTheme() {
  const btn = document.querySelector('#themeBtn');
  if (btn) {
    btn.addEventListener('click', () => {
      const next = THEME_NEXT[currentThemeMode()] || 'system';
      try { localStorage.setItem(THEME_KEY, next); } catch {}
      applyTheme(next);
    });
  }
  applyTheme(currentThemeMode());
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (currentThemeMode() === 'system') applyTheme('system');
  });
}
