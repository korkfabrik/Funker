// Einstellungen: liegen im HA-Benutzer (gelten auf allen Geräten), eine Kopie auf dem Gerät für den Start ohne Netz.
const KEY = 'funker.settings';
const USER_KEY = 'funker_settings';
const FIELDS = ['list', 'notify', 'stt', 'lang'];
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

function clean(raw) {
  const out = {};
  for (const f of FIELDS) out[f] = typeof raw?.[f] === 'string' && raw[f] ? raw[f] : null;
  return out;
}

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* Speicher gesperrt */ }
  for (const l of listeners) l(current);
}

export const getSettings = () => current;
export const isConfigured = (s = current) => Boolean(s.list && s.notify && s.stt);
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
