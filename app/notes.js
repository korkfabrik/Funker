// Notizen in einer To-do-Liste von Home Assistant.
// Titel: Datum, Uhrzeit und erste Worte. Beschreibung: der Text und als letzte Zeile die Dauer,
// nach dem Senden auch der Sendezeitpunkt und der Empfänger. Fälligkeit: Aufnahmezeitpunkt.
// Offen = noch nicht gesendet, erledigt = Archiv.
export const ARCHIVE_DAYS = 30;
// 🎙 4s · ✉ 2026-12-16 09:15:00 · Arbeit (Empfänger erst ab 0.10, davor fehlt er)
const TRAILER = /\n\n🎙 (\d+)s(?: · ✉ (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)(?: · ([^\n]+))?)?$/;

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

// Name des Empfängers einzeilig und kurz, damit die Fußzeile lesbar bleibt
const cleanTo = (to) => String(to ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);

export function describe({ text, duration, sentAt = null, sentTo = null }) {
  const to = cleanTo(sentTo);
  const sent = sentAt ? ` · ✉ ${dueString(sentAt)}${to ? ` · ${to}` : ''}` : '';
  return `${text}\n\n🎙 ${Math.max(1, Math.round(duration))}s${sent}`;
}

export function encode({ startedAt, duration, text }) {
  return {
    item: title(startedAt, text),
    description: describe({ text, duration }),
    due_datetime: dueString(startedAt),
  };
}

// Daten für todo.update_item, um eine gesendete Notiz abzuhaken und den Sendezeitpunkt festzuhalten
export const markSent = (note, sentAt, sentTo = null) => ({ item: note.uid, status: 'completed', description: describe({ ...note, sentAt, sentTo }) });

export function decode(raw) {
  const description = raw.description ?? '';
  const m = description.match(TRAILER);
  return {
    uid: raw.uid,
    text: m ? description.slice(0, m.index) : description,
    duration: m ? Number(m[1]) : 0,
    startedAt: parseDue(raw.due) ?? 0,
    sentAt: m?.[2] ? parseDue(m[2]) : null,
    sentTo: m?.[3] ?? null,
    sent: raw.status === 'completed',
  };
}

export const byTime = (a, b) => a.startedAt - b.startedAt;

// Lokale Notiz (noch nicht in HA) und HA-Eintrag gelten als dieselbe Notiz, wenn der Aufnahmezeitpunkt auf die Sekunde stimmt
export const sameNote = (a, b) => sec(a.startedAt) === sec(b.startedAt);

// Die 30 Tage zählen ab dem Senden. Ohne Sendezeitpunkt ab der Aufnahme.
export function isExpired(note, now = Date.now(), days = ARCHIVE_DAYS) {
  const from = note.sentAt ?? note.startedAt;
  return note.sent && from > 0 && from < now - days * 86400000;
}
