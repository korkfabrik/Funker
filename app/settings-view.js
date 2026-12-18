// Einstellungen als eigene Seite wie bei Merker: Übersicht mit großen Zeilen, jede öffnet eine Unterseite.
// Adressen: #/einstellungen und #/einstellungen/<seite>. Änderungen gelten sofort, ohne Speichern-Knopf.
import { h } from './ui.js';
import { t } from './i18n.js';
import { getSettings, MAX_CHANNELS, backupTitle } from './settings.js';
import { APP_VERSION } from './version.js';

export const SETTINGS_PAGES = ['liste', 'empfaenger', 'sprache', 'darstellung', 'sichern'];

export const pageTitle = (page) => ({
  liste: t('settings.sectionNotes'),
  empfaenger: t('settings.sectionSend'),
  sprache: t('settings.sectionStt'),
  darstellung: t('settings.sectionLook'),
  sichern: t('settings.sectionBackup'),
})[page] ?? t('settings.title');

// Symbole der Übersicht (Strichzeichnungen, 24er Raster)
const ICONS = {
  liste: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  empfaenger: '<path d="M4 12l16-8-6 16-3-7z"/>',
  sprache: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  darstellung: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
  sichern: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>',
  cache: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/>',
  logout: '<path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
};
const svg = (name, size = 22) => {
  const span = h('span', { class: 'svg-wrap', 'aria-hidden': 'true' });
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return span;
};

// Große Zeile der Übersicht: Symbol, Titel, aktueller Stand, Pfeil
function menuRow({ id, iconName, title, summary, onclick, danger = false, action = false }) {
  return h('button', { class: `menu-row${danger ? ' is-danger' : action ? ' is-action' : ''}`, type: 'button', id, onclick },
    h('span', { class: 'menu-icon' }, svg(iconName)),
    h('span', { class: 'menu-text' }, h('span', { class: 'menu-title' }, title), summary ? h('span', { class: 'menu-summary' }, summary) : null),
    danger || action ? null : h('span', { class: 'menu-chevron' }, svg('chevron', 22)));
}

function field(label, control, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, hint ? h('span', { class: 'field-hint' }, hint) : null);
}

const option = (value, text, selected) => h('option', { value, selected }, text);

/**
 * root: Container der Seite. page: null für die Übersicht. ctx: was die Seite von der App braucht.
 */
export function renderSettingsView(root, page, ctx) {
  const view = PAGES[page] ?? overview;
  root.replaceChildren(h('div', { class: 'settings-page', 'data-page': page ?? 'start' }, view(ctx)));
  root.scrollTop = 0;
}

const offlineNote = (ctx) => (ctx.ha.online ? null : h('p', { class: 'form-error' }, t('error.offline')));

function overview(ctx) {
  const { ha } = ctx;
  const s = getSettings();
  const state = !navigator.onLine ? 'offline' : ha.status;
  const info = h('div', { class: 'info' },
    h('div', { class: 'info-row' }, h('span', {}, t('settings.connection')), h('span', { class: `status ${state}` }, t(`status.${state}`))),
    h('div', { class: 'info-row' }, h('span', {}, t('settings.server')), h('span', {}, new URL(ha.auth?.data?.hassUrl ?? location.origin).host)),
    ha.user?.name ? h('div', { class: 'info-row' }, h('span', {}, t('settings.user')), h('span', { id: 'userName' }, ha.user.name)) : null,
    h('div', { class: 'info-row' }, h('span', {}, t('settings.version')), h('span', { class: 'version' }, APP_VERSION)));
  const go = (p) => () => ctx.go(p);
  const sttSummary = [ctx.entityName(s.stt), s.lang || t('settings.langAuto')].filter(Boolean).join(' · ');
  return h('div', { class: 'stack' },
    info,
    h('div', { class: 'menu-group' },
      menuRow({ id: 'menu-liste', iconName: 'liste', title: t('settings.sectionNotes'), summary: s.list ? ctx.entityName(s.list) : t('settings.notSet'), onclick: go('liste') }),
      menuRow({ id: 'menu-empfaenger', iconName: 'empfaenger', title: t('settings.sectionSend'), summary: s.channels.map(ctx.channelName).join(' · ') || t('settings.notSet'), onclick: go('empfaenger') }),
      menuRow({ id: 'menu-sprache', iconName: 'sprache', title: t('settings.sectionStt'), summary: s.stt ? sttSummary : t('settings.notSet'), onclick: go('sprache') }),
      menuRow({ id: 'menu-darstellung', iconName: 'darstellung', title: t('settings.sectionLook'), summary: t(`theme.${ctx.getTheme()}`), onclick: go('darstellung') }),
      menuRow({ id: 'menu-sichern', iconName: 'sichern', title: t('settings.sectionBackup'), summary: t('backup.summary'), onclick: go('sichern') })),
    h('div', { class: 'menu-group' },
      menuRow({ id: 'clearCache', iconName: 'cache', title: t('settings.clearCache'), summary: t('settings.clearCacheHint'), action: true, onclick: () => window.__funkerClearCache?.() }),
      menuRow({ id: 'logoutBtn', iconName: 'logout', title: t('settings.logout'), summary: t('settings.logoutHint'), danger: true, onclick: ctx.logout })));
}

/* ---------- Liste ---------- */

function listPage(ctx) {
  const cur = getSettings();
  const lists = ctx.entitiesOf('todo');
  const list = h('select', { class: 'field-input', id: 'setList', disabled: !ctx.ha.online },
    cur.list ? null : option('', t('settings.choose'), true),
    lists.map((e) => option(e.entity_id, ctx.entityName(e.entity_id), e.entity_id === cur.list)),
    option('__new__', t('settings.listNew')));
  const name = h('input', { class: 'field-input', id: 'setListName', type: 'text', value: 'Funker', autocapitalize: 'sentences' });
  const error = h('p', { class: 'form-error', hidden: true });
  const create = h('button', { class: 'btn primary', type: 'button', id: 'setListCreate', onclick: async () => {
    error.hidden = true;
    create.disabled = true;
    try {
      await ctx.createList(name.value.trim() || 'Funker');
      ctx.refresh();
    } catch (err) {
      error.textContent = ctx.errorText(err);
      error.hidden = false;
      create.disabled = false;
    }
  } }, t('settings.listCreate'));
  const newBox = h('div', { class: 'stack' }, field(t('settings.listName'), name), create);
  const sync = () => { newBox.hidden = list.value !== '__new__'; };
  list.addEventListener('change', async () => {
    sync();
    if (list.value === '__new__' || !list.value || list.value === getSettings().list) return;
    if (!(await ctx.changeList(list.value))) list.value = getSettings().list ?? '';
  });
  sync();
  return h('div', { class: 'stack' }, offlineNote(ctx), field(t('settings.list'), list, t('settings.listHint')), newBox, error);
}

/* ---------- Empfänger ---------- */

function channelsPage(ctx) {
  const cur = getSettings();
  const error = h('p', { class: 'form-error', hidden: true });
  const rows = Array.from({ length: MAX_CHANNELS }, (_, i) => {
    const c = cur.channels[i];
    const sel = h('select', { class: 'field-input', id: `setNotify${i}`, disabled: !ctx.ha.online, 'aria-label': t('settings.channel', { n: i + 1 }) },
      option('', i === 0 ? t('settings.choose') : t('settings.channelNone'), !c),
      ctx.entitiesOf('notify').map((e) => option(e.entity_id, `${ctx.entityName(e.entity_id)} (${e.entity_id})`, e.entity_id === c?.entity)));
    const nm = h('input', { class: 'field-input', id: `setNotifyName${i}`, type: 'text', maxlength: '24', disabled: !ctx.ha.online, value: c?.name ?? '', placeholder: t('settings.channelNamePh'), 'aria-label': t('settings.channelName', { n: i + 1 }), autocapitalize: 'sentences' });
    const move = (dir) => {
      const btn = h('button', {
        class: 'icon-btn move', type: 'button', id: `moveChannel${i}${dir < 0 ? 'Up' : 'Down'}`,
        'aria-label': t(dir < 0 ? 'settings.channelUp' : 'settings.channelDown', { n: i + 1 }),
        disabled: !ctx.ha.online || (dir < 0 ? i === 0 : i === MAX_CHANNELS - 1),
        onclick: () => swap(i, i + dir),
      });
      btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${dir < 0 ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'}"/></svg>`;
      return btn;
    };
    sel.addEventListener('change', save);
    nm.addEventListener('change', save);
    return { sel, nm, el: h('div', { class: 'channel' },
      h('span', { class: 'channel-no', 'aria-hidden': 'true' }, String(i + 1)),
      h('div', { class: 'channel-fields' }, nm, sel),
      h('div', { class: 'channel-move' }, move(-1), move(1))) };
  });
  // Reihenfolge ändern: Werte zweier Zeilen tauschen. Der erste Empfänger ist die Vorwahl.
  function swap(a, b) {
    const ra = rows[a], rb = rows[b];
    [ra.sel.value, rb.sel.value] = [rb.sel.value, ra.sel.value];
    [ra.nm.value, rb.nm.value] = [rb.nm.value, ra.nm.value];
    save();
    // Der Fokus wandert mit, damit man mehrmals hintereinander schieben kann
    const same = rb.el.querySelector(`#moveChannel${b}${b < a ? 'Up' : 'Down'}`);
    (same.disabled ? rb.el.querySelector('.move:not([disabled])') : same)?.focus();
  }
  function save() {
    const channels = rows.filter((r) => r.sel.value).map((r) => ({ entity: r.sel.value, name: r.nm.value.trim() }));
    const twice = new Set(channels.map((c) => c.entity)).size < channels.length;
    error.textContent = !channels.length ? t('settings.needNotify') : twice ? t('settings.channelTwice') : '';
    error.hidden = !error.textContent;
    if (error.hidden) ctx.save({ channels });
  }
  return h('div', { class: 'stack' }, offlineNote(ctx), h('p', { class: 'field-hint' }, t('settings.channelsHint')), rows.map((r) => r.el), error);
}

/* ---------- Spracherkennung ---------- */

function sttPage(ctx) {
  const cur = getSettings();
  const stts = ctx.entitiesOf('stt');
  const sttSel = h('select', { class: 'field-input', id: 'setStt', disabled: !ctx.ha.online },
    cur.stt ? null : option('', t('settings.choose'), true),
    stts.map((e) => option(e.entity_id, ctx.entityName(e.entity_id), e.entity_id === cur.stt)));
  const lang = h('select', { class: 'field-input', id: 'setLang', disabled: !ctx.ha.online }, option('', t('settings.langAuto'), true));
  if (cur.lang) lang.append(option(cur.lang, cur.lang, true));
  const loadLangs = async () => {
    if (!sttSel.value || !ctx.ha.online) return;
    try {
      const langs = (await ctx.ha.sttLanguages(sttSel.value)).sort();
      let keep = getSettings().lang;
      // Die neue Spracherkennung kennt die gewählte Sprache nicht (z. B. de-DE bei Whisper): zurück auf "wie das Gerät"
      if (keep && !langs.includes(keep)) { keep = null; ctx.save({ lang: '' }); }
      lang.replaceChildren(option('', t('settings.langAuto'), !keep), ...langs.map((l) => option(l, l, l === keep)));
    } catch { /* Sprachen nicht abrufbar, "wie Gerät" bleibt */ }
  };
  sttSel.addEventListener('change', () => { if (sttSel.value) { ctx.save({ stt: sttSel.value }); loadLangs(); } });
  lang.addEventListener('change', () => ctx.save({ lang: lang.value }));
  loadLangs();
  return h('div', { class: 'stack' }, offlineNote(ctx), field(t('settings.stt'), sttSel), field(t('settings.lang'), lang));
}

/* ---------- Darstellung (nur dieses Gerät) ---------- */

function lookPage(ctx) {
  const btns = ['auto', 'light', 'dark'].map((value) => h('button', {
    class: 'btn', type: 'button', 'data-theme': value, 'aria-pressed': String(ctx.getTheme() === value),
    onclick: () => { ctx.setTheme(value); for (const b of btns) b.setAttribute('aria-pressed', String(b.dataset.theme === value)); },
  }, t(`theme.${value}`)));
  return h('div', { class: 'stack' },
    field(t('settings.theme'), h('div', { class: 'seg', role: 'group', 'aria-label': t('settings.theme') }, btns), t('settings.themeHint')));
}

/* ---------- Sicherung ---------- */

function backupPage(ctx) {
  const file = h('input', { type: 'file', id: 'backupFile', accept: '.json,application/json', hidden: true });
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (f) await ctx.importFile(f);
  });
  return h('div', { class: 'stack' },
    h('p', { class: 'field-hint' }, t('backup.hint', { title: backupTitle(ctx.ha.user?.name) })),
    h('div', { class: 'menu-group' },
      menuRow({ id: 'backupDownload', iconName: 'sichern', title: t('backup.download'), summary: t('backup.downloadHint'), action: true, onclick: ctx.downloadBackup }),
      menuRow({ id: 'backupImport', iconName: 'upload', title: t('backup.import'), summary: t('backup.importHint'), action: true, onclick: () => file.click() })),
    file);
}

const PAGES = { liste: listPage, empfaenger: channelsPage, sprache: sttPage, darstellung: lookPage, sichern: backupPage };
