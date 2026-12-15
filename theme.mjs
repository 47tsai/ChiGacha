// ChiGacha 主題切換（chi-system 契約：key chi-theme-mode，system／light／dark，預設跟隨系統）。
// 首頁與各遊戲頁共用。<head> 內的同步小腳本負責首次繪製前套用，避免閃爍；
// 這裡負責按鈕文字、切換與系統主題變更跟隨。
export const THEME_KEY = 'chi-theme-mode';
const THEME_LABEL = { system: '跟隨系統', light: '淺色', dark: '深色' };
const THEME_NEXT = { system: 'light', light: 'dark', dark: 'system' };

export function currentThemeMode() {
  try { return localStorage.getItem(THEME_KEY) || 'system'; } catch { return 'system'; }
}

export function applyTheme(mode) {
  const eff = mode === 'dark' ? 'dark' : mode === 'light' ? 'light'
    : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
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
