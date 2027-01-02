// ChiGacha 自製確認彈窗：取代 window.confirm（Android WebView 的原生
// 對話框樣式很舊、跟站上風格不一致）。樣式在 viewer.css，色票全走
// chi-system token，深淺色自動跟 data-chi-theme。
// 行為與 window.confirm 一致：確定 resolve(true)，取消／點遮罩／
// Esc resolve(false)，取消不做任何事。
// 富內容模式（v1.1.12 匯入預覽 diff）：傳 { title, bodyHtml } 時標題＋
// 可捲動內文取代純文字；bodyHtml 由呼叫端組裝並自行 esc 所有外部字串。
export function confirmDialog(message, { confirmLabel = '確定', cancelLabel = '取消', title = null, bodyHtml = null } = {}) {
  return new Promise((resolve) => {
    const previouslyFocused = document.activeElement;
    const backdrop = document.createElement('div');
    backdrop.className = 'confirm-backdrop';
    const box = document.createElement('div');
    box.className = bodyHtml ? 'confirm-box confirm-rich' : 'confirm-box';
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', title || message);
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
    let body = null;
    if (bodyHtml) {
      const head = document.createElement('h3');
      head.className = 'confirm-title';
      head.textContent = title || message;
      body = document.createElement('div');
      body.className = 'confirm-body';
      body.tabIndex = 0;
      body.innerHTML = bodyHtml;
      box.append(head, body, row);
    } else {
      const text = document.createElement('p');
      text.className = 'confirm-text';
      text.textContent = message;
      box.append(text, row);
    }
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
        // 焦點在內文（可捲動時）／取消／確定之間循環，不跑出彈窗
        e.preventDefault();
        const focusables = body ? [body, cancelBtn, confirmBtn] : [cancelBtn, confirmBtn];
        const i = focusables.indexOf(document.activeElement);
        const next = e.shiftKey
          ? focusables[(i <= 0 ? focusables.length : i) - 1]
          : focusables[(i + 1) % focusables.length];
        next.focus();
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
