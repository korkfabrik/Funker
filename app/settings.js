// Einstellungen: liegen im HA-Benutzer (gelten auf allen Geräten), eine Kopie auf dem Gerät für den Start ohne Netz.
const KEY = 'funker.settings';
const USER_KEY = 'funker_settings';
const FIELDS = ['list', 'stt', 'lang'];
export const MAX_CHANNELS = 3;
let current = read();
const listeners = new Set();

function read() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    return clean(raw);
  } catch {
    return clean(null);
  }
}

// Empfänger: bis zu drei notify-Entitäten, jede mit eigenem Namen. Früher gab es nur "notify", das wird übernommen.
function cleanChannels(raw) {
  const list = Array.isArray(raw?.channels) ? raw.channels : typeof raw?.notify === 'string' && raw.notify ? [{ entity: raw.notify, name: '' }] : [];
  const out = [];
  for (const c of list) {
    if (typeof c?.entity !== 'string' || !c.entity.startsWith('notify.') || out.some((o) => o.entity === c.entity)) continue;
    out.push({ entity: c.entity, name: typeof c.name === 'string' ? c.name.trim().slice(0, 24) : '' });
    if (out.length === MAX_CHANNELS) break;
  }
  return out;
}

export function clean(raw) {
  const out = {};
  for (const f of FIELDS) out[f] = typeof raw?.[f] === 'string' && raw[f] ? raw[f] : null;
  out.channels = cleanChannels(raw);
  return out;
}

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* Speicher gesperrt */ }
  for (const l of listeners) l(current);
}

export const getSettings = () => current;
export const isConfigured = (s = current) => Boolean(s.list && s.channels.length && s.stt);

// Welcher Empfänger auf der Startseite gewählt ist, merkt sich nur dieses Gerät
const CHANNEL_KEY = 'funker.channel';
export function currentChannel(s = current) {
  let chosen = null;
  try { chosen = localStorage.getItem(CHANNEL_KEY); } catch { /* egal */ }
  return s.channels.find((c) => c.entity === chosen) ?? s.channels[0] ?? null;
}
export function chooseChannel(entity) {
  try { localStorage.setItem(CHANNEL_KEY, entity); } catch { /* egal */ }
  for (const l of listeners) l(current);
}
export const onSettings = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export function setSettings(patch) {
  current = clean({ ...current, ...patch });
  persist();
  return current;
}

// Stand aus Home Assistant übernehmen (gewinnt gegenüber der Kopie auf dem Gerät)
export async function loadRemote(ha) {
  try {
    const remote = await ha.getUserData(USER_KEY);
    if (remote && typeof remote === 'object') {
      current = clean(remote);
      persist();
    } else if (isConfigured()) {
      await ha.setUserData(USER_KEY, current);
    }
  } catch { /* ohne Verbindung gilt die Kopie auf dem Gerät */ }
}

export async function saveRemote(ha) {
  await ha.setUserData(USER_KEY, current);
}

/* Sicherung: dieselben Einstellungen als JSON, als erledigter Eintrag in der Liste und als Datei zum Herunterladen */
export const BACKUP_TITLE = 'Funker Einstellungen';

export const isBackupItem = (item) => item?.summary === BACKUP_TITLE && /^\s*\{/.test(item.description ?? '');

export function backupData(s = current) {
  const { list, channels, stt, lang } = clean(s);
  return { app: 'funker', saved: new Date().toISOString(), settings: { list, channels, stt, lang } };
}

// Liefert die Einstellungen aus einer Sicherung oder null, wenn es keine brauchbare ist
export function parseBackup(text) {
  try {
    const data = JSON.parse(text);
    if (data?.app !== 'funker' || typeof data.settings !== 'object') return null;
    const s = clean(data.settings);
    return isConfigured(s) ? s : null;
  } catch {
    return null;
  }
}

export const sameSettings = (a, b) => JSON.stringify(clean(a)) === JSON.stringify(clean(b));
