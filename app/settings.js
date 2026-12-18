// Einstellungen: liegen im HA-Benutzer (gelten auf allen Geräten), eine Kopie auf dem Gerät für den Start ohne Netz.
const KEY = 'funker.settings';
const OWNER_KEY = 'funker.settingsUser'; // HA-Benutzer, dem die Kopie auf dem Gerät gehört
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

let owner = null;
try { owner = localStorage.getItem(OWNER_KEY); } catch { /* Speicher gesperrt */ }

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
    if (owner) localStorage.setItem(OWNER_KEY, owner); else localStorage.removeItem(OWNER_KEY);
  } catch { /* Speicher gesperrt */ }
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
// Abmelden: Einstellungen und Wahl des Empfängers auf diesem Gerät vergessen. In HA bleiben sie.
export function forgetDevice() {
  try { for (const k of [KEY, OWNER_KEY, CHANNEL_KEY]) localStorage.removeItem(k); } catch { /* egal */ }
  current = clean(null);
  owner = null;
}

export const onSettings = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export function setSettings(patch) {
  current = clean({ ...current, ...patch });
  persist();
  return current;
}

// Stand aus Home Assistant übernehmen (gewinnt gegenüber der Kopie auf dem Gerät).
// Die Einstellungen gehören dem angemeldeten Benutzer. Die Kopie eines anderen Benutzers wird verworfen, nie hochgeladen.
export async function loadRemote(ha) {
  try {
    const remote = await ha.getUserData(USER_KEY);
    const me = ha.user?.id ?? null;
    if (remote && typeof remote === 'object') {
      current = clean(remote);
      owner = me ?? owner;
      persist();
    } else if (me && owner && owner !== me) {
      current = clean(null);
      owner = me;
      persist();
    } else if (me && isConfigured()) {
      // Nur hochladen, wenn klar ist, wem die Kopie gehört
      owner = me;
      persist();
      await ha.setUserData(USER_KEY, current);
    }
  } catch { /* ohne Verbindung gilt die Kopie auf dem Gerät */ }
}

export async function saveRemote(ha) {
  await ha.setUserData(USER_KEY, current);
}

/* Sicherung: dieselben Einstellungen als JSON, als erledigter Eintrag in der Liste und als Datei zum Herunterladen */
export const BACKUP_TITLE = 'Funker Einstellungen';

// Je Benutzer ein Eintrag: "Funker Einstellungen · Stephan". Ältere Sicherungen haben keinen Namen.
export const backupTitle = (name) => (name ? `${BACKUP_TITLE} · ${name}` : BACKUP_TITLE);

export const isBackupItem = (item) => (item?.summary === BACKUP_TITLE || item?.summary?.startsWith(`${BACKUP_TITLE} · `))
  && /^\s*\{/.test(item.description ?? '');

export function backupData(s = current, user = null) {
  const { list, channels, stt, lang } = clean(s);
  const data = { app: 'funker', saved: new Date().toISOString(), settings: { list, channels, stt, lang } };
  if (user?.id) data.user = { id: user.id, name: user.name ?? '' };
  return data;
}

// Wem gehört die Sicherung? null bei älteren Sicherungen ohne Benutzer
export function backupOwner(text) {
  try {
    const u = JSON.parse(text)?.user;
    return typeof u?.id === 'string' ? { id: u.id, name: typeof u.name === 'string' ? u.name : '' } : null;
  } catch {
    return null;
  }
}

// Eigene Sicherung zuerst, sonst eine ältere ohne Benutzer. Die anderer Benutzer nie.
export function ownBackup(items, user) {
  const backups = items.filter(isBackupItem);
  return backups.find((i) => user?.id && backupOwner(i.description)?.id === user.id)
    ?? backups.find((i) => !backupOwner(i.description))
    ?? null;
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
