// Kleine Helfer für die Oberfläche: Elemente bauen, Hinweisleiste, Fenster von unten.
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === false || value == null) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, value);
  }
  const add = (kid) => {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) kid.forEach(add);
    else el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  };
  kids.forEach(add);
  return el;
}

let toastTimer;
export function toast(message, { action, onAction, ms = 4000 } = {}) {
  const bar = document.getElementById('toast');
  clearTimeout(toastTimer);
  bar.replaceChildren(h('span', { class: 'toast-text' }, message));
  if (action) {
    bar.append(h('button', { type: 'button', class: 'toast-action', onclick: () => { hideToast(); onAction?.(); } }, action));
  }
  bar.hidden = false;
  requestAnimationFrame(() => bar.classList.add('show'));
  toastTimer = setTimeout(hideToast, ms);
}

export function hideToast() {
  const bar = document.getElementById('toast');
  clearTimeout(toastTimer);
  bar.classList.remove('show');
  setTimeout(() => { if (!bar.classList.contains('show')) bar.hidden = true; }, 200);
}

// Fenster von unten. Zurück-Taste und Wischen von Android schließen es.
export function openSheet({ title, content, onClose, label }) {
  let closed = false;
  history.pushState({ sheet: true }, '', location.href);
  const root = h('div', { class: 'sheet-root' },
    h('div', { class: 'sheet-scrim', onclick: () => close() }),
    h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': label ?? title },
      h('div', { class: 'sheet-head' }, h('h2', {}, title), h('button', { class: 'icon-btn', type: 'button', 'aria-label': '×', onclick: () => close() }, '×')),
      h('div', { class: 'sheet-body' }, content),
    ),
  );
  const onPop = () => close(true);
  const onKey = (e) => e.key === 'Escape' && close();
  window.addEventListener('popstate', onPop);
  document.addEventListener('keydown', onKey);
  document.body.append(root);
  requestAnimationFrame(() => root.classList.add('open'));

  function close(viaBack = false) {
    if (closed) return;
    closed = true;
    window.removeEventListener('popstate', onPop);
    document.removeEventListener('keydown', onKey);
    root.classList.remove('open');
    setTimeout(() => root.remove(), 220);
    if (!viaBack && history.state?.sheet) history.back();
    onClose?.();
  }
  return { close, el: root };
}
