// Tests ohne Browser für app/notes.js und app/mail.js
import assert from 'node:assert/strict';
import { encode, decode, dueString, parseDue, sameNote, isExpired, title, sec } from '../app/notes.js';
import { buildMail } from '../app/mail.js';

const t0 = new Date(2026, 11, 14, 9, 15, 42).getTime();

// Kodieren und Dekodieren
const enc = encode({ startedAt: t0, duration: 37.6, text: 'Angebot Kältetechnik\nnochmal abstimmen.' });
assert.equal(enc.due_datetime, '2026-12-14 09:15:42');
assert.equal(enc.item, '14.12. 09:15 · Angebot Kältetechnik nochmal abstimmen.');
assert.equal(enc.description, 'Angebot Kältetechnik\nnochmal abstimmen.\n\n🎙 38s');
const dec = decode({ uid: 'u1', summary: enc.item, description: enc.description, due: '2026-12-14T09:15:42+01:00', status: 'needs_action' });
assert.equal(dec.text, 'Angebot Kältetechnik\nnochmal abstimmen.');
assert.equal(dec.duration, 38);
assert.equal(dec.sent, false);
assert.equal(decode({ uid: 'u2', description: 'Nur Text', due: '2026-12-14 09:15:42', status: 'completed' }).sent, true);
assert.equal(decode({ uid: 'u3' }).text, '');
console.log('OK   Eintrag kodieren und lesen, auch ohne Dauerzeile');

// Zeit: HA liefert mit Zeitzone oder ohne, beides muss zur lokalen Aufnahmezeit passen (Zeitzone des Rechners)
assert.equal(parseDue(dueString(t0)), t0);
assert.equal(sec(parseDue('2026-12-14 09:15:42')), sec(t0));
assert.ok(sameNote({ startedAt: t0 }, { startedAt: t0 + 400 }));
assert.ok(!sameNote({ startedAt: t0 }, { startedAt: t0 + 1000 }));
assert.equal(parseDue(null), null);
console.log('OK   Aufnahmezeit sekundengenau vergleichbar');

// Lange Titel werden gekürzt
assert.ok(title(t0, 'wort '.repeat(40)).length < 80);
// Archiv: 30 Tage
const day = 86400000;
assert.ok(isExpired({ sent: true, startedAt: t0 - 31 * day }, t0));
assert.ok(!isExpired({ sent: true, startedAt: t0 - 29 * day }, t0));
assert.ok(!isExpired({ sent: false, startedAt: t0 - 99 * day }, t0));
assert.ok(!isExpired({ sent: true, startedAt: 0 }, t0));
console.log('OK   Archiv räumt nur Gesendetes nach 30 Tagen');

// Mail
const fmt = {
  title: ({ n }) => `Sprachnotizen (${n})`,
  footer: ({ n, duration }) => `Gesendet von Funker · ${n} Notizen · ${duration} Min.`,
  formatDateTime: (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' '),
  formatDuration: (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`,
};
const mail = buildMail([
  { startedAt: 2000000, duration: 112, text: ' Zweite Notiz ' },
  { startedAt: 1000000, duration: 38, text: 'Erste Notiz' },
  { startedAt: 3000000, duration: 5, text: '   ' },
], fmt);
assert.equal(mail.count, 2);
assert.equal(mail.title, 'Sprachnotizen (2)');
assert.equal(mail.message, '1970-01-01 00:16 (0:38)\nErste Notiz\n\n1970-01-01 00:33 (1:52)\nZweite Notiz\n\nGesendet von Funker · 2 Notizen · 2:30 Min.');
console.log('OK   Mail: älteste zuerst, Leeres übersprungen, Fußzeile mit Summe');
// Archiv: 30 Tage ab dem Senden, nicht ab der Aufnahme
{
  const { markSent, decode: dec, isExpired: exp, describe: desc } = await import('../app/notes.js');
  const day = 86400000;
  const now = Date.parse('2026-12-15T12:00:00');
  const rec = now - 40 * day;
  const raw = { uid: 'x', description: desc({ text: 'Alt', duration: 5 }), due: '2026-11-05 12:00:00', status: 'needs_action' };
  const sent = markSent(dec(raw), now - day);
  const note = dec({ ...raw, description: sent.description, status: sent.status });
  assert.equal(note.text, 'Alt');
  assert.equal(note.duration, 5);
  assert.equal(note.sentAt, now - day);
  assert.equal(exp(note, now), false, 'gestern gesendet, vor 40 Tagen aufgenommen: bleibt');
  assert.equal(exp(note, now + 30 * day), true);
  assert.equal(exp({ sent: true, startedAt: rec, sentAt: null }, now), true, 'ohne Sendezeit zählt die Aufnahme');
  console.log('OK   Archiv zählt ab dem Senden');
}

// Empfänger in der Fußzeile: mit Namen, ältere Notizen ohne
{
  const { markSent, decode: dec, describe: desc } = await import('../app/notes.js');
  const raw = { uid: 'y', description: desc({ text: 'Text · mit Punkt', duration: 7 }), due: '2026-12-16 09:00:00', status: 'needs_action' };
  const at = Date.parse('2026-12-16T09:15:00');
  const sent = markSent(dec(raw), at, 'Arbeit');
  assert.match(sent.description, /\n\n🎙 7s · ✉ 2026-12-16 09:15:00 · Arbeit$/);
  const note = dec({ ...raw, ...sent });
  assert.equal(note.text, 'Text · mit Punkt');
  assert.equal(note.sentTo, 'Arbeit');
  assert.equal(note.sentAt, at);
  assert.equal(dec({ ...raw, description: 'Alt\n\n🎙 3s · ✉ 2026-12-01 10:00:00' }).sentTo, null, 'ältere Notiz ohne Empfänger');
  assert.match(markSent(dec(raw), at, 'Zwei\nZeilen').description, / · Zwei Zeilen$/, 'Name einzeilig');
  console.log('OK   Empfänger in der Fußzeile gespeichert und gelesen');
}

// Dauer: erst runden, dann teilen
{
  globalThis.fetch = async () => ({ json: async () => ({}) });
  const { formatDuration } = await import('../app/i18n.js');
  assert.equal(formatDuration(119.7), '2:00');
  assert.equal(formatDuration(59.5), '1:00');
  assert.equal(formatDuration(59.4), '0:59');
  assert.equal(formatDuration(150), '2:30');
  console.log('OK   Dauer knapp unter einer Minute richtig');
}
console.log('Alle Schritte grün');
