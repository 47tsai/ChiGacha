// ChiGacha 自製確認彈窗：取代 window.confirm（Android WebView 的原生
// 對話框樣式很舊、跟站上風格不一致）。樣式在 viewer.css，色票全走
// chi-system token，深淺色自動跟 data-chi-theme。
// 行為與 window.confirm 一致：確定 resolve(true)，取消／點遮罩／
// Esc resolve(false)，取消不做任何事。
export function confirmDialog(message, { confirmLabel = '確定', cancelLabel = '取消' } = {}) {
  return new Promise((resolve) => {
    const previouslyFocused = document.activeElement;
    const backdrop = document.createElement('div');
    backdrop.className = 'confirm-backdrop';
    const box = document.createElement('div');
    box.className = 'confirm-box';
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', message);
    const text = document.createElement('p');
    text.className = 'confirm-text';
    text.textContent = message;
    const row = document.createElement('div');
    row.className = 'confirm-row';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = cancelLabel;
    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'primary';
    confirmBtn.textContent = confirmLabel;
    row.append(cancelBtn, confirmBtn);
    box.append(text, row);
    backdrop.append(box);

    const done = (value) => {
      document.removeEventListener('keydown', onKeydown, true);
      backdrop.remove();
      if (previouslyFocused && previouslyFocused.focus) previouslyFocused.focus();
      resolve(value);
    };
    const onKeydown = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); done(false); }
      if (e.key === 'Tab') {
        // 焦點只在取消／確定兩顆按鈕之間循環
        e.preventDefault();
        (document.activeElement === confirmBtn ? cancelBtn : confirmBtn).focus();
      }
    };
    cancelBtn.addEventListener('click', () => done(false));
    confirmBtn.addEventListener('click', () => done(true));
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) done(false); });
    document.addEventListener('keydown', onKeydown, true);
    document.body.append(backdrop);
    // 破壞性操作預設焦點放取消，避免誤按 Enter 直接確定
    cancelBtn.focus();
  });
}
