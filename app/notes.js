// Notizen in einer To-do-Liste von Home Assistant.
// Titel: Datum, Uhrzeit und erste Worte. Beschreibung: der Text und als letzte Zeile die Dauer. Fälligkeit: Aufnahmezeitpunkt.
// Offen = noch nicht gesendet, erledigt = Archiv.
export const ARCHIVE_DAYS = 30;
const TRAILER = /\n\n🎙 (\d+)s$/;

const pad = (n) => String(n).padStart(2, '0');

// "2026-12-14 09:15:00" in Ortszeit, so nimmt HA die Fälligkeit an
export function dueString(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function parseDue(due) {
  if (!due) return null;
  const ms = Date.parse(String(due).replace(' ', 'T'));
  return Number.isNaN(ms) ? null : ms;
}

// Sekundengenau, damit Zeitangaben aus HA und von hier gleich sind
export const sec = (ms) => Math.floor(ms / 1000);

export function title(startedAt, text) {
  const d = new Date(startedAt);
  const words = text.replace(/\s+/g, ' ').trim();
  const head = words.length > 60 ? `${words.slice(0, 59).trimEnd()}…` : words;
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}. ${pad(d.getHours())}:${pad(d.getMinutes())} · ${head}`;
}

export function encode({ startedAt, duration, text }) {
  return {
    item: title(startedAt, text),
    description: `${text}\n\n🎙 ${Math.max(1, Math.round(duration))}s`,
    due_datetime: dueString(startedAt),
  };
}

export function decode(raw) {
  const description = raw.description ?? '';
  const m = description.match(TRAILER);
  return {
    uid: raw.uid,
    text: m ? description.slice(0, m.index) : description,
    duration: m ? Number(m[1]) : 0,
    startedAt: parseDue(raw.due) ?? 0,
    sent: raw.status === 'completed',
  };
}

export const byTime = (a, b) => a.startedAt - b.startedAt;

// Lokale Notiz (noch nicht in HA) und HA-Eintrag gelten als dieselbe Notiz, wenn der Aufnahmezeitpunkt auf die Sekunde stimmt
export const sameNote = (a, b) => sec(a.startedAt) === sec(b.startedAt);

export function isExpired(note, now = Date.now(), days = ARCHIVE_DAYS) {
  return note.sent && note.startedAt > 0 && note.startedAt < now - days * 86400000;
}
