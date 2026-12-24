// Funker: Sprachnotizen per Gedrückthalten, Text aus Home Assistant, eine Mail für die ganze Sitzung.
import { HA } from './ha.js';
import { Pipeline } from './pipeline.js';
import { Mic } from './mic.js';
import { LANG, t, formatDateTime, formatDuration, formatTime, formatDay } from './i18n.js';
import { h, toast, openSheet } from './ui.js';
import { getSettings, setSettings, isConfigured, loadRemote, saveRemote, onSettings, currentChannel, chooseChannel, MAX_CHANNELS, forgetDevice, isBackupItem, backupData, parseBackup, sameSettings, backupTitle, ownBackup } from './settings.js';
import { encode, decode, describe, markSent, sameNote, isExpired, ARCHIVE_DAYS } from './notes.js';
import { buildMail } from './mail.js';
import { APP_VERSION } from './version.js';
import { initUpdate } from './update.js';
import { renderSettingsView, pageTitle, SETTINGS_PAGES } from './settings-view.js';

window.__funkerVersion = APP_VERSION;

// Für Tests lassen sich Grenzen über die Adresse verkürzen: ?maxsec=6&warnsec=4&chunk=1,5&backoff=100,100,100,100
const params = new URLSearchParams(location.search);
const MAX_SEC = Math.min(600, Number(params.get('maxsec')) || 180);
const WARN_SEC = Number(params.get('warnsec')) || Math.max(1, MAX_SEC - 30);
const chunk = params.get('chunk') ? (([a, b]) => ({ minSec: Number(a), forceSec: Number(b) }))(params.get('chunk').split(',')) : {};
const backoff = params.get('backoff') ? params.get('backoff').split(',').map(Number) : undefined;
const CANCEL_PX = 60;
const SNAPSHOT_KEY = 'funker.snapshot';
const DONE_KEY = 'funker.done';
const LATER_KEY = 'funker.sendLater';

const $ = (id) => document.getElementById(id);
const ha = new HA();
const mic = new Mic();

const S = {
  raw: readSnapshot(), // Einträge der Liste aus HA (roh), mit gesendeten schon als erledigt
  reported: null, // was HA zuletzt gemeldet hat, ohne eigene Änderungen. null bis zur ersten Meldung nach dem Verbinden
  finishing: false,
  optimistic: [], // gerade angelegt, HA hat es noch nicht gemeldet
  hidden: new Set(), // gelöscht, HA hat es noch nicht bestätigt
  entities: [],
  view: 'main',
  searchOpen: false, // Suche im Archiv
  query: '',
  tag: null, // Filter nach Empfänger
  sending: false,
  subscribed: null,
  unsub: null,
  cleaned: false,
  setupShown: false,
  backup: null, // Sicherung der Einstellungen in der Liste (roher Eintrag)
  backupBusy: false,
};

function readSnapshot() {
  try {
    const snap = JSON.parse(localStorage.getItem(SNAPSHOT_KEY));
    return snap?.list && snap.list === getSettings().list ? snap.items : [];
  } catch { return []; }
}
function writeSnapshot() {
  try { localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ list: getSettings().list, items: S.raw })); } catch { /* Speicher voll */ }
}

const errText = (err) => err?.message ?? err?.code ?? String(err);
const sttLang = () => getSettings().lang || (LANG === 'de' ? 'de-DE' : 'en-GB');
const entityName = (id) => S.entities.find((e) => e.entity_id === id)?.attributes?.friendly_name ?? id ?? '';
const entitiesOf = (domain) => S.entities.filter((e) => e.entity_id.startsWith(`${domain}.`))
  .sort((a, b) => entityName(a.entity_id).localeCompare(entityName(b.entity_id)));

const channelName = (c) => c?.name || entityName(c?.entity);

// Rückfrage als Fenster von unten. danger: der Knopf ist rot (nicht rückgängig zu machen).
function confirmSheet({ title, text, ok, danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    const sheet = openSheet({
      title,
      onClose: () => resolve(answer),
      content: h('div', { class: 'stack' }, h('p', {}, text),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn', type: 'button', id: 'confirmCancel', onclick: () => sheet.close() }, t('common.cancel')),
          h('button', { class: `btn ${danger ? 'danger-fill' : 'primary'}`, type: 'button', id: 'confirmOk', onclick: () => { answer = true; sheet.close(); } }, ok))),
    });
  });
}

/* ---------- Notizen aus HA ---------- */

function haNotes() {
  const real = S.raw.map(decode);
  S.optimistic = S.optimistic.filter((o) => Date.now() - o.at < 20000 && !real.some((r) => sameNote(r, o)));
  return [...real, ...S.optimistic].filter((n) => !S.hidden.has(n.uid));
}
// Wartende Notizen, die HA schon kennt, zeigt nur die echte Karte
const pendingList = () => pipeline.list().filter((p) => !haNotes().some((n) => sameNote(n, p)));
const failedCount = () => pipeline.list().filter((n) => n.status === 'error').length;
const openNotes = () => haNotes().filter((n) => !n.sent);

const pipeline = new Pipeline({
  chunk,
  backoff,
  canWork: () => Boolean(ha.online && getSettings().stt && getSettings().list),
  transcribe: (wav) => ha.transcribe(getSettings().stt, sttLang(), wav),
  save: saveNote,
});

async function saveNote(note) {
  const { list } = getSettings();
  // Kam die Antwort beim letzten Versuch nicht an, liegt die Notiz vielleicht schon in HA
  if (S.raw.map(decode).some((n) => sameNote(n, note))) return;
  await ha.todo('add_item', list, encode(note));
  S.optimistic.push({ uid: `tmp-${note.id}`, text: note.text, duration: note.duration, startedAt: note.startedAt, sent: false, at: Date.now(), tmp: true });
}

async function subscribeList(force = false) {
  const { list } = getSettings();
  if (!ha.conn || !list || (S.subscribed === list && !force)) return;
  S.unsub?.();
  S.unsub = null;
  S.subscribed = list;
  if (!force && S.raw.length && readSnapshot().length === 0) S.raw = [];
  try {
    S.unsub = await ha.subscribeItems(list, (items) => {
      // Schickt HA genau den Stand, den wir schon kennen, nichts neu zeichnen.
      // Sonst wird eine Zeile, die man gerade wischt, unter dem Finger ersetzt.
      S.backup = ownBackup(items, ha.user);
      items = items.filter((i) => !isBackupItem(i));
      if (S.reported && JSON.stringify(items) === JSON.stringify(S.reported)) { syncBackup(); return; }
      S.reported = items;
      S.raw = applyDone(items);
      writeSnapshot();
      cleanupOld();
      finishPendingDone();
      syncBackup();
      render();
    });
  } catch (err) {
    S.subscribed = null;
    toast(t('error.list', { msg: errText(err) }));
  }
}

// Gesendetes nach 30 Tagen löschen, einmal je Start
function cleanupOld() {
  if (S.cleaned) return;
  S.cleaned = true;
  const old = S.raw.map(decode).filter((n) => isExpired(n));
  if (old.length) ha.todo('remove_item', getSettings().list, { item: old.map((n) => n.uid) }).catch(() => {});
}

/* ---------- Sicherung der Einstellungen ---------- */

// Die Einstellungen liegen zusätzlich als erledigter Eintrag in der eigenen Liste. Geschrieben wird nur, wenn sie sich unterscheiden.
async function syncBackup() {
  const { list } = getSettings();
  if (S.backupBusy || !ha.online || !ha.user?.id || !list || S.subscribed !== list || !S.reported || !isConfigured()) return;
  const title = backupTitle(ha.user.name);
  const saved = S.backup ? parseBackup(S.backup.description) : null;
  if (saved && sameSettings(saved, getSettings()) && S.backup.status === 'completed' && S.backup.summary === title) return;
  S.backupBusy = true;
  const description = JSON.stringify(backupData(getSettings(), ha.user));
  try {
    if (S.backup) {
      // Ältere Sicherung ohne Benutzer wird zur eigenen
      await ha.todo('update_item', list, { item: S.backup.uid, rename: title, description, status: 'completed' });
    } else {
      await ha.todo('add_item', list, { item: title, description });
      await ha.todo('update_item', list, { item: title, status: 'completed' });
    }
  } catch { /* klappt beim nächsten Mal */ } finally {
    S.backupBusy = false;
  }
}

function downloadBackup() {
  const blob = new Blob([JSON.stringify(backupData(getSettings(), ha.user), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const a = h('a', { href: url, download: `funker-einstellungen-${day}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Gesicherte Einstellungen übernehmen (aus Datei oder Liste)
async function applyBackup(settings) {
  const listChanged = settings.list !== getSettings().list;
  setSettings(settings);
  await saveRemote(ha).catch(() => {});
  if (listChanged) { S.raw = []; S.reported = null; S.cleaned = false; }
  await subscribeList(true);
  pipeline.kick();
  render();
}

// Neuer Benutzer oder Einstellungen in HA weg: in den Listen nach einer Sicherung suchen
async function findBackup() {
  for (const e of entitiesOf('todo')) {
    const items = await ha.listItems(e.entity_id).catch(() => []);
    const item = ownBackup(items, ha.user);
    const settings = item && parseBackup(item.description);
    if (settings) return { ...settings, list: e.entity_id };
  }
  return null;
}

/* ---------- Senden ---------- */

const mailFormat = {
  title: ({ n }) => t('mail.title', { n }),
  footer: ({ n, duration }) => t('mail.footer', { n, duration }),
  formatDateTime,
  formatDuration,
};

// Gesendet, aber in HA noch nicht abgehakt: [{ uid, at }], at = Sendezeitpunkt
function readDone() {
  try {
    const list = JSON.parse(localStorage.getItem(DONE_KEY)) ?? [];
    return list.map((d) => (typeof d === 'string' ? { uid: d, at: Date.now() } : d));
  } catch { return []; }
}
const writeDone = (done) => { try { localStorage.setItem(DONE_KEY, JSON.stringify(done)); } catch { /* Speicher voll */ } };

// Gesendete Einträge sofort als erledigt zeigen, auch wenn HA sie noch offen meldet
function applyDone(items) {
  const done = readDone();
  return items.map((r) => {
    const d = r.status !== 'completed' && done.find((x) => x.uid === r.uid);
    return d ? { ...r, status: 'completed', description: markSent(decode(r), d.at, d.to).description } : r;
  });
}

async function markDone(entries) {
  const results = await Promise.allSettled(entries.map(({ note, at, to }) => ha.todo('update_item', getSettings().list, markSent(note, at, to))));
  return entries.filter((_, i) => results[i].status === 'rejected');
}

// Die Mail ist raus, aber das Abhaken in HA hat nicht geklappt: beim nächsten Mal nachholen, damit nichts doppelt rausgeht.
// Maßgeblich ist nur, was HA selbst meldet. Ein Eintrag fällt erst aus der Merkliste, wenn HA ihn erledigt meldet oder er weg ist.
async function finishPendingDone() {
  if (!S.reported || S.finishing) return;
  const done = readDone();
  if (!done.length) return;
  const open = done.map((d) => ({ d, r: S.reported.find((r) => r.uid === d.uid) })).filter(({ r }) => r && r.status !== 'completed');
  if (!open.length) { writeDone([]); return; }
  if (open.length < done.length) writeDone(open.map(({ d }) => d));
  if (!ha.online) return;
  S.finishing = true;
  try {
    const failed = await markDone(open.map(({ d, r }) => ({ note: decode(r), at: d.at, to: d.to, d })));
    const ok = open.filter(({ d }) => !failed.some((f) => f.d === d)).map(({ d }) => d.uid);
    writeDone(readDone().filter((d) => !ok.includes(d.uid)));
  } finally {
    S.finishing = false;
  }
}

function askSend() {
  if (S.sending) return;
  const notes = openNotes().filter((n) => !n.tmp);
  if (!isConfigured()) { openSetup(); return; }
  if (readLater()) { askCancelLater(); return; }
  if (pipeline.busy() || !ha.online) { askLater(); return; }
  if (!notes.length) return;
  const sheet = openSheet({
    title: t('send.title'),
    content: h('div', { class: 'stack' },
      h('p', {}, t('send.confirm', { n: notes.length, to: channelName(currentChannel()) })),
      failedCount() ? h('p', { class: 'muted' }, t('send.failedLeft', { n: failedCount() })) : null,
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', type: 'button', id: 'confirmCancel', onclick: () => sheet.close() }, t('common.cancel')),
        h('button', { class: 'btn primary', type: 'button', id: 'confirmSend', onclick: () => { sheet.close(); doSend(notes); } }, t('send.go'))),
    ),
  });
}

/* Später senden: ohne Netz oder solange noch umgewandelt wird.
   Gesendet wird alles, was bis zum Antippen aufgenommen war, sobald es in HA liegt und Verbindung besteht. */
function readLater() {
  try { return JSON.parse(localStorage.getItem(LATER_KEY)); } catch { return null; }
}
function writeLater(v) {
  try { if (v) localStorage.setItem(LATER_KEY, JSON.stringify(v)); else localStorage.removeItem(LATER_KEY); } catch { /* Speicher gesperrt */ }
}
const laterCount = () => openNotes().filter((n) => !n.tmp).length + pendingList().filter((n) => n.status !== 'error').length;

async function askLater() {
  const n = laterCount();
  if (!n) return;
  const channel = currentChannel();
  const yes = await confirmSheet({ title: t('send.laterTitle'), text: t('send.laterConfirm', { n, to: channelName(channel) }), ok: t('send.later') });
  if (!yes) return;
  writeLater({ entity: channel.entity, at: Date.now() });
  render();
}

async function askCancelLater() {
  const later = readLater();
  const c = getSettings().channels.find((x) => x.entity === later?.entity) ?? { entity: later?.entity };
  const stop = await confirmSheet({ title: t('send.laterTitle'), text: t('send.laterInfo', { to: channelName(c) }), ok: t('send.laterStop') });
  if (stop) { writeLater(null); render(); }
}

function sendLaterIfReady() {
  const later = readLater();
  if (!later || S.sending || !ha.online || !S.reported || !isConfigured()) return;
  if (pipeline.busy() || openNotes().some((n) => n.tmp)) return;
  const channel = getSettings().channels.find((c) => c.entity === later.entity) ?? currentChannel();
  const notes = openNotes().filter((n) => n.startedAt <= later.at);
  writeLater(null);
  if (notes.length) doSend(notes, channel);
  else render();
}

async function doSend(notes, channel = currentChannel()) {
  S.sending = true;
  renderDock();
  const mail = buildMail(notes, mailFormat);
  try {
    await ha.call('notify', 'send_message', { title: mail.title, message: mail.message }, channel.entity);
  } catch (err) {
    S.sending = false;
    renderDock();
    toast(t('send.failed', { msg: errText(err) }), { ms: 8000 });
    return;
  }
  // Mail ist raus. Jetzt als gesendet markieren und vorher merken, falls die App dabei endet.
  const at = Date.now();
  const uids = notes.map((n) => n.uid);
  const to = channelName(channel);
  writeDone([...readDone().filter((d) => !uids.includes(d.uid)), ...uids.map((uid) => ({ uid, at, to }))]);
  S.raw = applyDone(S.raw);
  S.sending = false;
  render();
  toast(t('send.ok', { n: mail.count, to }));
  const failed = await markDone(notes.map((note) => ({ note, at, to })));
  const ok = uids.filter((uid) => !failed.some((f) => f.note.uid === uid));
  writeDone(readDone().filter((d) => !ok.includes(d.uid)));
  if (failed.length) toast(t('send.markFailed'), { ms: 8000 });
}

/* ---------- Karten ---------- */

function when(ms) {
  const d = new Date(ms);
  const now = new Date();
  const today = d.toDateString() === now.toDateString();
  return today ? formatTime(ms) : `${formatDay(ms)} · ${formatTime(ms)}`;
}

// Wischen zum Löschen. Senkrechtes Scrollen bleibt beim Browser.
function swipeable(el, onCommit) {
  let x0 = null, y0 = 0, id = 0, dx = 0, drag = false, swiped = false;
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    x0 = e.clientX; y0 = e.clientY; id = e.pointerId; dx = 0; drag = false; swiped = false;
  });
  el.addEventListener('pointermove', (e) => {
    if (x0 === null || e.pointerId !== id) return;
    const mx = e.clientX - x0, my = e.clientY - y0;
    if (!drag) {
      if (Math.abs(mx) > 12 && Math.abs(mx) > Math.abs(my) * 1.5) { drag = true; el.setPointerCapture(id); el.classList.add('dragging'); } else return;
    }
    dx = mx;
    el.style.transform = `translateX(${dx}px)`;
    el.style.opacity = String(1 - Math.min(0.6, Math.abs(dx) / (el.offsetWidth * 1.2)));
  });
  const end = (e) => {
    if (e.pointerId !== id || x0 === null) return;
    x0 = null;
    if (!drag) return;
    swiped = true;
    el.classList.remove('dragging');
    if (Math.abs(dx) > el.offsetWidth * 0.45) {
      el.style.transform = `translateX(${Math.sign(dx) * el.offsetWidth}px)`;
      el.style.opacity = '0';
      setTimeout(onCommit, 150);
    } else {
      el.style.transform = '';
      el.style.opacity = '';
    }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  return { consumed: () => { const was = swiped; swiped = false; return was; } };
}

// Ein Eintrag der Zeitleiste: Uhrzeit, Punkt an der Linie, die Karte mit dem Text
const tlItem = (ms, cls, card) => h('div', { class: `tl-item${cls}` }, h('span', { class: 'tl-time' }, formatTime(ms)), h('span', { class: 'tl-rail', 'aria-hidden': 'true' }), card);
const durText = (sec) => t('card.duration', { d: formatDuration(sec) });

function noteCard(n, { swipe = true } = {}) {
  const card = h('button', { class: `card${n.tmp ? ' tmp' : ''}${n.sent ? ' sent' : ''}`, type: 'button', 'data-uid': n.uid },
    h('span', { class: 'card-text' }, n.text || '…'),
    h('span', { class: 'card-foot' }, h('span', { class: 'card-meta' }, durText(n.duration)), n.sent && n.sentTo ? sentBadge(n.sentTo) : null));
  const item = tlItem(n.startedAt, n.sent ? ' sent' : '', card);
  const sw = swipe && !n.tmp ? swipeable(item, () => removeNote(n)) : null;
  card.addEventListener('click', () => { if (sw?.consumed() || n.tmp) return; openNote(n); });
  return item;
}

// Badge "an Arbeit" unten rechts. Farbe nach der Stelle des Empfängers in den Einstellungen, sonst neutral.
function sentBadge(to) {
  const i = getSettings().channels.findIndex((c) => channelName(c) === to);
  return h('span', { class: `sent-to${i >= 0 ? ` c${i + 1}` : ''}`, title: t('card.sentTo', { to }) }, to);
}

const STATUS_TEXT = { transcribing: 'card.transcribing', waiting: 'card.waiting', saving: 'card.saving', error: 'card.error' };

function pendingCard(n) {
  const card = h('button', { class: `card pending ${n.status}`, type: 'button', 'data-id': n.id },
    n.text ? h('span', { class: 'card-text' }, n.text) : null,
    h('span', { class: 'card-state' }, n.status === 'transcribing' || n.status === 'saving' ? h('span', { class: 'spin', 'aria-hidden': 'true' }) : null, t(STATUS_TEXT[n.status])),
    n.duration ? h('span', { class: 'card-meta' }, durText(n.duration)) : null);
  card.addEventListener('click', () => openPending(n));
  return tlItem(n.startedAt, ` pending ${n.status}`, card);
}

// Nach Tagen gruppieren. Ein Tag bekommt eine Überschrift, außer es ist nur heute.
function byDay(entries, always) {
  const groups = [];
  for (const e of entries) {
    const day = new Date(e.ms).toDateString();
    if (groups.at(-1)?.day !== day) groups.push({ day, ms: e.ms, items: [] });
    groups.at(-1).items.push(e.el);
  }
  const today = new Date().toDateString();
  const heads = always || groups.length > 1 || groups[0]?.day !== today;
  return groups.flatMap((g) => [heads ? h('h2', { class: 'day' }, g.day === today ? t('day.today') : formatDay(g.ms)) : null, h('div', { class: 'tl' }, g.items)].filter(Boolean));
}

function renderNotes() {
  const box = $('notes');
  const all = S.view === 'archive' ? haNotes().filter((n) => n.sent).sort((a, b) => b.startedAt - a.startedAt) : [];
  renderSearch(all);
  if (S.view === 'archive') {
    if (!all.length) { box.replaceChildren(h('p', { class: 'empty' }, t('archive.empty', { d: ARCHIVE_DAYS }))); return; }
    const sent = all.filter(archiveMatch);
    if (!sent.length) { box.replaceChildren(h('p', { class: 'empty' }, t('search.none'))); return; }
    const filtered = sent.length < all.length;
    box.replaceChildren(h('p', { class: 'hint-top' }, filtered ? t('search.count', { n: sent.length, of: all.length }) : t('archive.hint', { d: ARCHIVE_DAYS })),
      ...byDay(sent.map((n) => ({ ms: n.startedAt, el: noteCard(n) })), true));
    return;
  }
  // Älteste oben, die neueste direkt über der Taste
  const cards = [
    ...pendingList().map((n) => ({ ms: n.startedAt, el: pendingCard(n) })),
    ...openNotes().map((n) => ({ ms: n.startedAt, el: noteCard(n) })),
  ].sort((a, b) => a.ms - b.ms);
  const setup = !isConfigured()
    ? h('button', { class: 'card setup', type: 'button', onclick: () => openSetup() }, h('strong', {}, t('setup.title')), h('span', {}, t('setup.hint')))
    : null;
  if (!cards.length) {
    box.replaceChildren(...[setup, h('p', { class: 'empty' }, t('notes.empty'))].filter(Boolean));
    return;
  }
  const grew = cards.length > (S.shown ?? 0);
  S.shown = cards.length;
  box.replaceChildren(...[setup, ...byDay(cards, false)].filter(Boolean));
  if (grew) box.scrollTop = box.scrollHeight;
}

/* ---------- Suche im Archiv ---------- */

// Jedes Wort muss im Text vorkommen, Groß und klein egal. Dazu optional ein Empfänger.
function archiveMatch(n) {
  if (S.tag && n.sentTo !== S.tag) return false;
  const text = (n.text || '').toLocaleLowerCase();
  return (S.query || '').toLocaleLowerCase().split(/\s+/).filter(Boolean).every((w) => text.includes(w));
}

// Empfänger im Archiv: erst in der Reihenfolge der Einstellungen, dann ältere Namen nach dem Alphabet
function archiveTags(all) {
  const seen = new Set(all.map((n) => n.sentTo).filter(Boolean));
  const ordered = getSettings().channels.map(channelName).filter((name) => seen.delete(name));
  return [...ordered, ...[...seen].sort((a, b) => a.localeCompare(b))];
}

function renderSearch(all) {
  const archive = S.view === 'archive';
  const btn = $('searchBtn');
  btn.hidden = !archive || !all.length;
  btn.setAttribute('aria-pressed', String(Boolean(S.searchOpen)));
  $('search').hidden = !archive || !S.searchOpen;
  if ($('search').hidden) return;
  const tags = archiveTags(all);
  if (S.tag && !tags.includes(S.tag)) S.tag = null;
  // Ein Filter lohnt erst, wenn sich die Notizen unterscheiden
  const useful = tags.length > 1 || (tags.length === 1 && all.some((n) => n.sentTo !== tags[0]));
  const box = $('tagFilter');
  box.hidden = !useful;
  if (!useful) return;
  const chip = (label, tag) => h('button', {
    class: 'chip', type: 'button', 'aria-pressed': String(S.tag === tag), 'data-tag': tag ?? '',
    onclick: () => { S.tag = S.tag === tag ? null : tag; renderNotes(); },
  }, label);
  box.replaceChildren(chip(t('search.all'), null), ...tags.map((tag) => chip(tag, tag)));
}

function openSearch() {
  if (S.view !== 'archive') return;
  S.searchOpen = true;
  renderNotes();
  $('notes').scrollTop = 0;
  $('searchInput').focus();
}

function closeSearch() {
  const had = S.query || S.tag;
  S.searchOpen = false;
  S.query = '';
  S.tag = null;
  $('searchInput').value = '';
  if (had || S.view === 'archive') renderNotes();
}

// Ganz oben im Archiv nach unten ziehen öffnet die Suche. Geöffnet wird beim Loslassen, damit iOS die Tastatur zeigt.
function pullToSearch(el) {
  let y0 = null;
  let x0 = 0;
  let pulled = false;
  let skipClick = false;
  const start = (x, y) => { pulled = false; x0 = x; y0 = S.view === 'archive' && !S.searchOpen && el.scrollTop <= 0 ? y : null; };
  // Bei jeder Bewegung neu: wer wieder nach oben schiebt, nimmt es zurück
  const move = (x, y) => { pulled = y0 !== null && y - y0 > 60 && y - y0 > Math.abs(x - x0) * 1.5; };
  const end = () => { y0 = null; if (pulled) { pulled = false; openSearch(); return true; } return false; };
  el.addEventListener('touchstart', (e) => start(e.touches[0].clientX, e.touches[0].clientY), { passive: true });
  el.addEventListener('touchmove', (e) => move(e.touches[0].clientX, e.touches[0].clientY), { passive: true });
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', () => { y0 = null; pulled = false; });
  // Maus am Rechner: dasselbe mit gedrückter Taste
  el.addEventListener('pointerdown', (e) => { skipClick = false; if (e.pointerType === 'mouse') start(e.clientX, e.clientY); });
  el.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' && e.buttons) move(e.clientX, e.clientY); });
  el.addEventListener('pointerup', (e) => { if (e.pointerType === 'mouse' && end()) skipClick = true; });
  el.addEventListener('click', (e) => { if (skipClick) { skipClick = false; e.stopPropagation(); e.preventDefault(); } }, true);
}

function renderDock() {
  const open = openNotes().filter((n) => !n.tmp).length;
  const pending = pendingList().filter((n) => n.status !== 'error').length;
  const { channels } = getSettings();
  const pick = $('channels');
  pick.hidden = channels.length < 2 || S.view === 'archive';
  pick.setAttribute('aria-label', t('send.target'));
  if (!pick.hidden) {
    const cur = currentChannel();
    pick.replaceChildren(...channels.map((c) => h('button', {
      class: 'chip', type: 'button', 'aria-pressed': String(c.entity === cur.entity), 'data-entity': c.entity,
      onclick: () => chooseChannel(c.entity),
    }, channelName(c))));
  }
  const send = $('sendBtn');
  const later = readLater();
  send.classList.toggle('later', Boolean(later));
  $('sendLabel').textContent = S.sending ? t('send.sending') : later ? t('send.planned') : open ? t('send.button', { n: open }) : t('send.go');
  send.disabled = S.sending || (!later && open === 0 && pending === 0);
  const archived = haNotes().filter((n) => n.sent).length;
  const back = S.view === 'archive';
  const arch = $('archiveBtn');
  arch.classList.toggle('back', back);
  arch.setAttribute('aria-label', back ? t('archive.back') : t('archive.button', { n: archived }));
  $('archiveCount').textContent = back || !archived ? '' : String(archived);
  const hint = $('hint');
  hint.hidden = pending === 0;
  hint.textContent = pending ? t('hint.pending', { n: pending }) : '';
}

function renderStatus() {
  const state = !navigator.onLine ? 'offline' : ha.status;
  const el = $('status');
  el.className = `status ${state}`;
  el.textContent = t(`status.${state}`);
}

function render() {
  renderStatus();
  renderNotes();
  renderDock();
  renderHold();
  queueMicrotask(sendLaterIfReady);
}

pipeline.addEventListener('change', () => render());
pipeline.addEventListener('saved', () => render());
pipeline.addEventListener('empty', () => toast(t('rec.empty')));

/* ---------- Karte öffnen, ändern, löschen ---------- */

function openNote(n) {
  const text = h('textarea', { class: 'field-input note-edit', rows: '8', 'aria-label': t('edit.text'), readonly: n.sent ? true : false }, n.text);
  text.value = n.text;
  const save = h('button', { class: 'btn primary', type: 'button', onclick: async () => { sheet.close(); if (text.value.trim() !== n.text.trim()) await saveEdit(n, text.value.trim()); } }, t('edit.save'));
  const copy = h('button', { class: 'btn', type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(text.value); toast(t('edit.copied')); } catch { text.select(); }
  } }, t('edit.copy'));
  const del = h('button', { class: 'btn danger', type: 'button', onclick: () => { sheet.close(); removeNote(n); } }, t('edit.delete'));
  // Gesendet: an wen und wann, mit demselben Badge wie im Archiv
  const sentLine = n.sent && (n.sentTo || n.sentAt)
    ? h('p', { class: 'sent-line' }, h('span', { class: 'muted' }, n.sentAt ? t('edit.sentAt', { at: when(n.sentAt) }) : t('edit.sent')), n.sentTo ? sentBadge(n.sentTo) : null)
    : null;
  const sheet = openSheet({
    title: `${when(n.startedAt)} · ${formatDuration(n.duration)}`,
    content: h('div', { class: 'stack' }, sentLine, text, h('div', { class: 'btn-row' }, n.sent ? null : save, copy, del)),
  });
}

function openPending(n) {
  const buttons = [];
  if (n.status === 'error') buttons.push(h('button', { class: 'btn primary', type: 'button', onclick: () => { sheet.close(); pipeline.retry(n.id); } }, t('card.retry')));
  buttons.push(h('button', { class: 'btn danger', type: 'button', id: 'discardBtn', onclick: async () => {
    sheet.close();
    // Die Aufnahme ist danach weg, ohne Rückgängig
    if (!(await confirmSheet({ title: t('card.discardTitle'), text: t('card.discardConfirm'), ok: t('card.discard'), danger: true }))) return;
    await pipeline.discard(n.id);
    render();
  } }, t('card.discard')));
  const sheet = openSheet({
    title: `${when(n.startedAt)} · ${formatDuration(n.duration)}`,
    content: h('div', { class: 'stack' }, h('p', {}, n.text || t(STATUS_TEXT[n.status])), h('p', { class: 'muted' }, t('card.pendingHint')), h('div', { class: 'btn-row' }, buttons)),
  });
}

async function saveEdit(n, text) {
  if (!text) { removeNote(n); return; }
  const enc = encode({ startedAt: n.startedAt, duration: n.duration, text });
  enc.description = describe({ text, duration: n.duration, sentAt: n.sentAt, sentTo: n.sentTo });
  const prev = S.raw;
  S.raw = S.raw.map((r) => (r.uid === n.uid ? { ...r, summary: enc.item, description: enc.description } : r));
  render();
  try {
    await ha.todo('update_item', getSettings().list, { item: n.uid, rename: enc.item, description: enc.description });
  } catch (err) {
    S.raw = prev;
    render();
    toast(t('error.save', { msg: errText(err) }));
  }
}

function removeNote(n) {
  S.hidden.add(n.uid);
  render();
  let undone = false;
  const timer = setTimeout(async () => {
    if (undone) return;
    try {
      await ha.todo('remove_item', getSettings().list, { item: n.uid });
    } catch (err) {
      S.hidden.delete(n.uid);
      render();
      toast(t('error.delete', { msg: errText(err) }));
    }
  }, 5000);
  toast(t('delete.done'), { action: t('delete.undo'), ms: 5000, onAction: () => { undone = true; clearTimeout(timer); S.hidden.delete(n.uid); render(); } });
}

/* ---------- Aufnahme ---------- */

const hold = $('hold');
let session = null;
let recStart = 0;
let cancelled = false;
let tick = 0;
let ended = null;
// Mikrofon nur bei Bedarf: geht beim Drücken auf, die Aufnahme beginnt, sobald es läuft.
// Nach einer kurzen Pause wieder zu, damit es anderen Apps (Musik über Bluetooth) nicht im Weg ist.
const MIC_IDLE_MS = 15000;
let wantRec = false; // gedrückt, Mikrofon geht gerade auf
let micGranted = false;
let pointer = null; // letzte Stelle des Fingers, auch solange das Mikrofon noch aufgeht
let idleClose = 0;
const micReady = () => mic.state === 'on' || (mic.state === 'off' && micGranted);
function scheduleMicClose() {
  clearTimeout(idleClose);
  idleClose = setTimeout(() => { if (!session && !wantRec) mic.close(); }, MIC_IDLE_MS);
}

function renderHold() {
  const label = $('holdLabel');
  const time = $('holdTime');
  hold.classList.toggle('rec', Boolean(session));
  hold.classList.toggle('cancel', Boolean(session) && cancelled);
  hold.classList.toggle('denied', mic.state === 'denied');
  hold.classList.toggle('idle', micReady() && !session && !wantRec);
  if (session) {
    label.textContent = cancelled ? t('hold.cancel') : t('hold.recording');
    return;
  }
  time.textContent = '';
  label.textContent = wantRec ? t('hold.opening') : micReady() ? t('hold.idle')
    : { opening: t('hold.opening'), denied: t('hold.denied'), off: t('hold.enable') }[mic.state];
}

mic.addEventListener('state', () => {
  if (mic.state !== 'on' && session) stopRecording('mic');
  if (mic.state === 'on') {
    micGranted = true;
    if (wantRec) { wantRec = false; beginRecording(); } else if (!session) scheduleMicClose();
  } else if (mic.state !== 'opening') {
    wantRec = false;
  }
  renderHold();
});

function startRecording(e) {
  if (session || wantRec) return;
  e.preventDefault();
  hold.setPointerCapture?.(e.pointerId);
  clearTimeout(idleClose);
  pointer = { x: e.clientX, y: e.clientY };
  if (mic.state === 'on') { beginRecording(); return; }
  // Auch nach einer Ablehnung neu versuchen, vielleicht ist es inzwischen erlaubt
  wantRec = true;
  renderHold();
  if (mic.state !== 'opening') mic.open();
}

// Losgelassen, bevor das Mikrofon lief: keine Aufnahme
function releaseEarly() {
  if (!wantRec) return false;
  wantRec = false;
  scheduleMicClose();
  renderHold();
  return true;
}

function beginRecording() {
  mic.resume();
  recStart = Date.now();
  cancelled = pointerOutside();
  ended = null;
  session = pipeline.startSession(recStart, mic.sampleRate);
  mic.sink = (block) => session?.feed(block);
  navigator.vibrate?.(12);
  clearInterval(tick);
  tick = setInterval(() => {
    const sec = (Date.now() - recStart) / 1000;
    $('holdTime').textContent = sec >= WARN_SEC ? t('hold.left', { s: Math.max(0, Math.ceil(MAX_SEC - sec)) }) : formatDuration(Math.floor(sec));
    hold.classList.toggle('warn', sec >= WARN_SEC);
    if (sec >= MAX_SEC) stopRecording('max');
  }, 200);
  $('holdTime').textContent = '0:00';
  renderHold();
}

function pointerOutside() {
  const { x, y } = pointer;
  const r = hold.getBoundingClientRect();
  return x < r.left - CANCEL_PX || x > r.right + CANCEL_PX || y < r.top - CANCEL_PX || y > r.bottom + CANCEL_PX;
}

function moveRecording(e) {
  if (!session && !wantRec) return;
  pointer = { x: e.clientX, y: e.clientY };
  if (!session) return;
  const out = pointerOutside();
  if (out !== cancelled) { cancelled = out; renderHold(); }
}

async function stopRecording(reason) {
  if (!session) return;
  const s = session;
  const wasCancelled = cancelled;
  session = null;
  clearInterval(tick);
  mic.sink = null;
  hold.classList.remove('warn');
  navigator.vibrate?.(8);
  renderHold();
  scheduleMicClose();
  if (wasCancelled) { await s.cancel(); render(); return; }
  const id = await s.end();
  if (!id) toast(t('rec.short'));
  else if (reason === 'max') toast(t('rec.max'));
  else if (reason === 'background' || reason === 'mic') toast(t('rec.interrupted'));
  render();
}

hold.addEventListener('pointerdown', startRecording);
hold.addEventListener('pointermove', moveRecording);
hold.addEventListener('pointerup', () => { if (!releaseEarly()) stopRecording('up'); });
hold.addEventListener('pointercancel', () => { if (!releaseEarly()) stopRecording('system'); });
hold.addEventListener('contextmenu', (e) => e.preventDefault());
hold.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat && mic.state !== 'on') mic.open(); });

// Nur nachsehen, ob das Mikrofon erlaubt ist. Geöffnet wird es erst beim Drücken.
async function checkMic() {
  micGranted = (await mic.permission()) === 'granted';
  if (micGranted) mic.clearDenied();
  renderHold();
}

document.addEventListener('visibilitychange', async () => {
  if (document.hidden) {
    // Mikrofon sofort zu, nicht erst nach dem Speichern: sonst träfe es eine schon neu begonnene Aufnahme
    const stopped = session ? stopRecording('background') : null;
    wantRec = false;
    clearTimeout(idleClose);
    mic.close();
    await stopped;
  } else {
    checkMic();
    pipeline.kick();
    render();
  }
});
window.addEventListener('online', () => { pipeline.kick(); render(); });
window.addEventListener('offline', () => render());

/* ---------- Einstellungen ---------- */


function field(label, control, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, hint ? h('span', { class: 'field-hint' }, hint) : null);
}

// Ersteinrichtung als Fenster: Liste, Empfänger und Spracherkennung auf einmal. Alles Weitere auf der Einstellungsseite.
async function openSetup() {
  if (ha.online) S.entities = await ha.states().catch(() => S.entities);
  const cur = getSettings();
  const lists = entitiesOf('todo');
  const cloud = entitiesOf('stt').find((e) => e.entity_id.includes('cloud')) ?? entitiesOf('stt')[0];
  const option = (value, text, selected) => h('option', { value, selected }, text);

  const listValue = cur.list ?? lists.find((e) => entityName(e.entity_id).toLowerCase() === 'funker')?.entity_id ?? '__new__';
  const list = h('select', { class: 'field-input', id: 'setList' },
    lists.map((e) => option(e.entity_id, entityName(e.entity_id), e.entity_id === listValue)),
    option('__new__', t('settings.listNew'), listValue === '__new__'));
  const name = h('input', { class: 'field-input', id: 'setListName', type: 'text', value: 'Funker', autocapitalize: 'sentences' });
  const nameField = field(t('settings.listName'), name);
  const syncName = () => { nameField.hidden = list.value !== '__new__'; };
  list.addEventListener('change', syncName);
  syncName();

  const channel = h('select', { class: 'field-input', id: 'setNotify0' },
    option('', t('settings.choose'), !cur.channels[0]),
    entitiesOf('notify').map((e) => option(e.entity_id, `${entityName(e.entity_id)} (${e.entity_id})`, e.entity_id === cur.channels[0]?.entity)));
  const sttSel = h('select', { class: 'field-input', id: 'setStt' },
    entitiesOf('stt').map((e) => option(e.entity_id, entityName(e.entity_id), e.entity_id === (cur.stt ?? cloud?.entity_id))));

  const error = h('p', { class: 'form-error', hidden: true });
  const fail = (msg) => { error.textContent = msg; error.hidden = false; };
  const save = h('button', { class: 'btn primary', type: 'button', id: 'setSave', disabled: !ha.online, onclick: async () => {
    error.hidden = true;
    if (!channel.value) return fail(t('settings.needNotify'));
    if (!sttSel.value) return fail(t('settings.needStt'));
    save.disabled = true;
    try {
      let listId = list.value;
      if (listId === '__new__') listId = await createList(name.value.trim() || 'Funker');
      const channels = [{ entity: channel.value, name: cur.channels[0]?.entity === channel.value ? cur.channels[0].name : '' }, ...cur.channels.slice(1).filter((c) => c.entity !== channel.value)];
      setSettings({ list: listId, channels, stt: sttSel.value });
      await saveRemote(ha).catch(() => {});
      if (listId !== cur.list) { S.raw = []; S.reported = null; S.cleaned = false; }
      sheet.close();
      await subscribeList(true);
      syncBackup();
      pipeline.kick();
      render();
    } catch (err) {
      fail(errorText(err));
      save.disabled = false;
    }
  } }, t('settings.save'));

  const sheet = openSheet({
    title: t('setup.title'),
    content: h('div', { class: 'stack' },
      h('p', {}, t('setup.intro')),
      ha.online ? null : h('p', { class: 'form-error' }, t('error.offline')),
      field(t('settings.list'), list, t('settings.listHint')), nameField,
      field(t('settings.channel', { n: 1 }), channel, t('setup.channelHint')),
      field(t('settings.stt'), sttSel),
      error,
      save),
  });
}

const errorText = (err) => (err?.status === 401 || err?.status === 403 ? t('settings.adminNeeded') : errText(err));

// Neue Liste über den Einrichtungsablauf von Local To-do anlegen und ihre Entität liefern
async function createList(wanted) {
  await ha.createTodoList(wanted);
  const id = await findNewList(wanted);
  if (!id) throw new Error(t('settings.listMissing'));
  return id;
}

/* ---------- Seiten: Notizen und Einstellungen ---------- */

const SETTINGS_RE = /^#\/einstellungen(?:\/([a-z]+))?$/;
// Archiv mit eigener Adresse, damit die Zurück-Taste von Android zu den Notizen führt statt die App zu schließen
const routeOf = () => {
  if (location.hash === '#/archiv') return { settings: false, page: null, archive: true };
  const m = location.hash.match(SETTINGS_RE);
  return m && (!m[1] || SETTINGS_PAGES.includes(m[1])) ? { settings: true, page: m[1] ?? null } : { settings: false, page: null };
};
const mainUrl = () => location.pathname + location.search;

function navigate(hash) {
  history.pushState({ funkerView: true }, '', hash || mainUrl());
  showRoute();
}

// Zurück wie die Taste des Geräts, wenn wir selbst hierher gekommen sind. Sonst eine Ebene nach oben.
function goUp() {
  if (history.state?.funkerView) { history.back(); return; }
  const { page } = routeOf();
  history.replaceState(null, '', page ? '#/einstellungen' : mainUrl());
  showRoute();
}

function showRoute(force = false) {
  const key = location.hash;
  if (key === S.routeKey && !force) return;
  S.routeKey = key;
  const route = routeOf();
  document.querySelector('.app').classList.toggle('in-settings', route.settings);
  $('settingsView').hidden = !route.settings;
  $('viewTitle').textContent = route.settings ? pageTitle(route.page) : '';
  if (!route.settings) {
    const view = route.archive ? 'archive' : 'main';
    if (view !== S.view) { S.view = view; $('notes').scrollTop = 0; if (S.searchOpen || S.query || S.tag) closeSearch(); }
    render();
    return;
  }
  renderSettingsView($('settingsView'), route.page, settingsCtx);
  // Auswahlfelder brauchen frische Entitäten aus HA
  if (ha.online && !route.page) {
    ha.states().then((list) => {
      S.entities = list;
      if (location.hash === key) renderSettingsView($('settingsView'), route.page, settingsCtx);
    }).catch(() => {});
  }
}
window.addEventListener('popstate', () => showRoute());
const refreshSettings = () => showRoute(true);

async function changeList(id, { confirmed = false } = {}) {
  const openCount = openNotes().filter((n) => !n.tmp).length;
  if (!confirmed && getSettings().list && openCount
    && !(await confirmSheet({ title: t('settings.listChangeTitle'), text: t('settings.listChangeConfirm', { n: openCount }), ok: t('settings.listChangeGo') }))) return false;
  setSettings({ list: id });
  await saveRemote(ha).catch(() => {});
  S.raw = [];
  S.reported = null;
  S.cleaned = false;
  await subscribeList(true);
  pipeline.kick();
  return true;
}

const settingsCtx = {
  ha,
  go: (page) => navigate(`#/einstellungen/${page}`),
  refresh: refreshSettings,
  entitiesOf,
  entityName,
  channelName,
  errorText,
  getTheme: () => getTheme(),
  setTheme: (v) => setTheme(v),
  async save(patch) {
    setSettings(patch);
    await saveRemote(ha).catch(() => {});
    syncBackup();
  },
  changeList,
  async createList(name) {
    const openCount = openNotes().filter((n) => !n.tmp).length;
    if (getSettings().list && openCount
      && !(await confirmSheet({ title: t('settings.listChangeTitle'), text: t('settings.listChangeConfirm', { n: openCount }), ok: t('settings.listChangeGo') }))) return;
    await changeList(await createList(name), { confirmed: true });
  },
  downloadBackup: () => downloadBackup(),
  async importFile(f) {
    const settings = parseBackup(await f.text().catch(() => ''));
    if (!settings) { toast(t('backup.invalid')); return; }
    if (ha.online && !S.entities.some((e) => e.entity_id === settings.list)) { toast(t('backup.noList', { list: settings.list })); return; }
    if (!(await confirmSheet({ title: t('backup.importTitle'), text: t('backup.importConfirm'), ok: t('backup.importGo') }))) return;
    await applyBackup(settings);
    toast(t('backup.imported'));
  },
  async logout() {
    if (!(await confirmSheet({ title: t('settings.logout'), text: t('settings.logoutConfirm'), ok: t('settings.logout'), danger: true }))) return;
    // Was dem Benutzer gehört, bleibt nicht auf dem Gerät. Erscheinungsbild bleibt, Aufnahmen und offenes Abhaken auch.
    forgetDevice();
    for (const k of [SNAPSHOT_KEY, LATER_KEY]) localStorage.removeItem(k);
    ha.logout();
  },
};

// Nach dem Anlegen einer Liste die Entität suchen (HA braucht einen Moment)
async function findNewList(wanted) {
  for (let i = 0; i < 8; i++) {
    S.entities = await ha.states().catch(() => S.entities);
    const hit = entitiesOf('todo').find((e) => entityName(e.entity_id).toLowerCase() === wanted.toLowerCase());
    if (hit) return hit.entity_id;
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}

// Erscheinungsbild nur für dieses Gerät. boot.js setzt es beim Start, bevor etwas zu sehen ist.
const THEME_KEY = 'funker.theme';
const THEME_COLOR = { light: '#F6F4FC', dark: '#14121D' };
function getTheme() {
  const v = localStorage.getItem(THEME_KEY);
  return v === 'light' || v === 'dark' ? v : 'auto';
}
function setTheme(value) {
  const root = document.documentElement;
  if (value === 'auto') { localStorage.removeItem(THEME_KEY); root.removeAttribute('data-theme'); } else { localStorage.setItem(THEME_KEY, value); root.setAttribute('data-theme', value); }
  for (const m of document.querySelectorAll('meta[name=theme-color]')) {
    m.setAttribute('content', value === 'auto' ? THEME_COLOR[/dark/.test(m.media) ? 'dark' : 'light'] : THEME_COLOR[value]);
  }
}

/* ---------- Start ---------- */

async function onOnline() {
  S.entities = await ha.states().catch(() => S.entities);
  await loadRemote(ha);
  if (!isConfigured() && !S.setupShown) {
    S.setupShown = true;
    const found = await findBackup();
    if (found && await confirmSheet({ title: t('backup.foundTitle'), text: t('backup.foundConfirm', { list: entityName(found.list) }), ok: t('backup.importGo') })) {
      await applyBackup(found);
      toast(t('backup.imported'));
    } else if (!getSettings().list) {
      openSetup();
    }
  }
  await subscribeList();
  pipeline.kick();
  finishPendingDone();
  render();
}

$('settingsBtn').addEventListener('click', () => navigate('#/einstellungen'));
$('searchBtn').addEventListener('click', () => { if (S.searchOpen) closeSearch(); else openSearch(); });
$('searchClose').addEventListener('click', closeSearch);
$('searchInput').addEventListener('input', (e) => { S.query = e.target.value; renderNotes(); });
$('searchInput').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.stopPropagation(); closeSearch(); }
  if (e.key === 'Enter') e.target.blur();
});
pullToSearch($('notes'));
$('backBtn').addEventListener('click', goUp);
$('backBtn').setAttribute('aria-label', t('common.back'));
$('settingsBtn').setAttribute('aria-label', t('settings.title'));
$('searchBtn').setAttribute('aria-label', t('search.open'));
$('searchClose').setAttribute('aria-label', t('search.close'));
$('searchInput').setAttribute('placeholder', t('search.placeholder'));
$('searchInput').setAttribute('aria-label', t('search.placeholder'));
$('tagFilter').setAttribute('aria-label', t('search.tags'));
document.documentElement.lang = LANG;
$('sendBtn').addEventListener('click', askSend);
$('archiveBtn').addEventListener('click', () => { if (S.view === 'archive') goUp(); else navigate('#/archiv'); });
onSettings(() => render());

async function start() {
  render();
  showRoute();
  initUpdate((reload, version) => toast(version ? t('update.availableVersion', { v: version }) : t('update.available'), { action: t('update.reload'), onAction: reload, ms: 600000 }));
  await pipeline.init();
  checkMic();
  render();
  // Startschutz in boot.js: die App läuft
  window.__funkerReady = true;
  window.dispatchEvent(new Event('funker-ready'));
  // Aufnahmen ohne Netz liegen nur im Gerät: den Browser bitten, diesen Speicher nicht selbst zu räumen
  navigator.storage?.persist?.().catch(() => {});
  ha.onStatus(() => {
    // Nach dem Verbinden gilt erst wieder, was HA neu meldet
    if (ha.status !== 'online') S.reported = null;
    render();
    if (routeOf().settings && !routeOf().page) refreshSettings();
    if (ha.status === 'online') onOnline();
  });
  try {
    await ha.connect();
  } catch (err) {
    toast(t('error.connect', { msg: errText(err) }), { ms: 10000 });
  }
}

start();
