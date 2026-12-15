// Tests ohne Browser für app/pipeline.js: Stücke während der Aufnahme, Wiederholen, Offline, Speichern.
import assert from 'node:assert/strict';
import { Pipeline } from '../app/pipeline.js';
import { RATE } from '../app/audio.js';

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const talk = (sec, rate) => Float32Array.from({ length: Math.round(sec * rate) }, (_, i) => 0.3 * Math.sin(i / 7) + 0.05 * rnd());
const quiet = (sec, rate) => Float32Array.from({ length: Math.round(sec * rate) }, () => 0.002 * rnd());
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await wait(10); }
  throw new Error('Zeitüberschreitung');
}

function make(over = {}) {
  const log = { transcribed: [], saved: [] };
  const state = { online: true, fail: 0, delay: 0 };
  const p = new Pipeline({
    chunk: { minSec: 1, forceSec: 5 },
    canWork: () => state.online,
    transcribe: async (blob) => {
      if (state.delay) await wait(state.delay);
      if (state.fail > 0) { state.fail--; throw new Error('HTTP 502'); }
      const sec = (blob.size - 44) / 32000;
      log.transcribed.push(sec);
      return `Text ${sec.toFixed(0)}`;
    },
    save: async (note) => { if (!state.online) throw new Error('offline'); log.saved.push(note); },
    ...over,
  });
  return { p, log, state };
}

// Aufnahme aus Sprache und Pausen mit 48 kHz in kleinen Blöcken einspielen
function feed(session, plan, rate = 48000) {
  for (const [kind, sec] of plan) {
    const pcm = kind === 'talk' ? talk(sec, rate) : quiet(sec, rate);
    for (let i = 0; i < pcm.length; i += 4096) session.feed(pcm.subarray(i, i + 4096));
  }
}

// 1. Zu kurz: nichts bleibt zurück
{
  const { p, log } = make();
  const s = p.startSession(Date.now(), 48000);
  feed(s, [['talk', 0.5]]);
  assert.equal(await s.end(), null);
  assert.equal(p.list().length, 0);
  assert.equal(log.transcribed.length, 0);
  console.log('OK   unter 1 s wird verworfen');
}

// 2. Lange Aufnahme: Stücke werden schon beim Sprechen umgewandelt, am Ende ist eine Notiz in HA
{
  const { p, log } = make();
  const t0 = Date.parse('2026-12-14T09:15:42.700Z');
  const s = p.startSession(t0, 48000);
  feed(s, [['talk', 4], ['pause', 0.6], ['talk', 4], ['pause', 0.6], ['talk', 4]]);
  await until(() => log.transcribed.length >= 1);
  assert.ok(log.transcribed.length >= 1, 'erstes Stück läuft schon vor dem Ende der Aufnahme');
  const id = await s.end();
  assert.ok(id);
  await until(() => log.saved.length === 1);
  const note = log.saved[0];
  assert.equal(note.startedAt, Math.floor(t0 / 1000) * 1000);
  assert.ok(Math.abs(note.duration - 13.2) < 0.1, `Dauer ${note.duration}`);
  assert.match(note.text, /^Text \d+( Text \d+)+$/);
  assert.equal(p.list().length, 0);
  const { store } = await import('../app/db.js');
  assert.equal(await store.audioCount(), 0, 'Audio ist nach dem Text gelöscht');
  console.log(`OK   13 s: ${log.transcribed.length} Stücke, eine Notiz, Audio gelöscht`);
}

// 3. Fehler: wiederholt, nach dem Erfolg kommt der Text
{
  const { p, log, state } = make();
  state.fail = 1;
  const s = p.startSession(Date.now(), 44100);
  feed(s, [['talk', 3]], 44100);
  await s.end();
  await until(() => p.list()[0]?.status === 'transcribing');
  await until(() => log.saved.length === 1, 6000);
  assert.equal(log.saved[0].text, 'Text 3');
  console.log('OK   Fehler beim ersten Versuch, zweiter klappt');
}

// 4. Offline: bleibt liegen, wartet, geht raus sobald wieder Netz da ist
{
  const { p, log, state } = make();
  state.online = false;
  const s = p.startSession(Date.now(), 48000);
  feed(s, [['talk', 2]]);
  await s.end();
  await wait(100);
  assert.equal(log.transcribed.length, 0);
  assert.equal(p.list()[0].status, 'waiting');
  state.online = true;
  p.kick();
  await until(() => log.saved.length === 1);
  console.log('OK   offline gespeichert, später umgewandelt und abgelegt');
}

// 5. Dauerhafter Fehler: Notiz bekommt Fehlerstatus, "Erneut versuchen" klappt, "Verwerfen" löscht
{
  const { p, log, state } = make({ backoff: [5, 5, 5, 5] });
  state.fail = 99;
  const s = p.startSession(Date.now(), 48000);
  feed(s, [['talk', 2]]);
  const id = await s.end();
  await until(() => p.list()[0]?.status === 'error');
  assert.equal(log.saved.length, 0);
  state.fail = 0;
  p.retry(id);
  await until(() => log.saved.length === 1);
  assert.equal(p.list().length, 0);

  state.fail = 99;
  const s2 = p.startSession(Date.now() + 5000, 48000);
  feed(s2, [['talk', 2]]);
  const id2 = await s2.end();
  await until(() => p.list()[0]?.status === 'error');
  await p.discard(id2);
  assert.equal(p.list().length, 0);
  const { store } = await import('../app/db.js');
  assert.equal(await store.audioCount(), 0);
  console.log('OK   Fehlerstatus nach 4 Versuchen, Erneut versuchen, Verwerfen');
}

// 6. Speichern scheitert, dann klappt es: Notiz bleibt, nichts doppelt
{
  let calls = 0;
  const { p, log } = make({
    backoff: [5, 5, 5, 5],
    save: async (note) => { calls++; if (calls === 1) throw new Error('Verbindung weg'); log2.push(note); },
  });
  const log2 = [];
  const s = p.startSession(Date.now(), 48000);
  feed(s, [['talk', 2]]);
  await s.end();
  await until(() => log2.length === 1);
  assert.equal(calls, 2);
  assert.equal(p.list().length, 0);
  void log;
  console.log('OK   Speichern scheitert einmal, zweiter Versuch legt genau eine Notiz an');
}

// 7. Stille Aufnahme: nichts erkannt, Notiz verschwindet und meldet "empty"
{
  const { p } = make({ transcribe: async () => '' });
  let empty = 0;
  p.addEventListener('empty', () => empty++);
  const s = p.startSession(Date.now(), 48000);
  feed(s, [['pause', 2]]);
  await s.end();
  await until(() => empty === 1);
  assert.equal(p.list().length, 0);
  console.log('OK   Nichts erkannt: keine Notiz');
}

// 8. Neustart mitten in der Aufnahme: vorhandene Stücke werden noch umgewandelt
{
  const { store } = await import('../app/db.js');
  const pcm = new Int16Array(16000 * 3).fill(100);
  await store.putAudio('alt1', 0, pcm.buffer);
  await store.putNote({ id: 'alt1', startedAt: 1765700000000, duration: 0, state: 'recording', chunks: 1, texts: {}, error: false });
  await store.putNote({ id: 'alt2', startedAt: 1765700001000, duration: 0, state: 'recording', chunks: 0, texts: {}, error: false });
  const { p, log } = make();
  await p.init();
  await until(() => log.saved.length === 1);
  assert.equal(log.saved[0].id, 'alt1');
  assert.equal((await store.allNotes()).length, 0);
  console.log('OK   Neustart: angefangene Aufnahme wird fertig verarbeitet, leere verworfen');
}
// 9. Stücke sind schon fertig, bevor die Aufnahme endet (Spracherkennung schneller als der Sprecher)
{
  const { p, log } = make({ chunk: { minSec: 1, forceSec: 3 } });
  const s = p.startSession(Date.now(), 48000);
  feed(s, [['talk', 2.5], ['pause', 0.6], ['talk', 2.5], ['pause', 0.6]]);
  await until(() => log.transcribed.length >= 2);
  feed(s, [['talk', 0.3]]);
  await wait(50);
  await s.end();
  await until(() => log.saved.length === 1);
  assert.equal(log.saved.length, 1);
  assert.equal(p.list().length, 0);
  console.log('OK   Stücke vor dem Ende fertig: Notiz wird trotzdem abgeschlossen');
}
// 10. Verworfen oder abgebrochen, während ein Stück umgewandelt wird: die Notiz kommt nicht zurück
for (const how of ['discard', 'cancel']) {
  const { store } = await import('../app/db.js');
  let release;
  const gate = new Promise((r) => { release = r; });
  let started = 0;
  const { p, log } = make({ chunk: { minSec: 1, forceSec: 3 }, transcribe: async () => { started++; await gate; return 'Text'; } });
  const s = p.startSession(Date.now(), 48000);
  feed(s, [['talk', 2.5], ['pause', 0.6], ['talk', 2.5]]);
  await until(() => started >= 1);
  let id;
  if (how === 'discard') { id = await s.end(); await p.discard(id); } else { id = s.note.id; await s.cancel(); }
  release();
  await wait(100);
  const left = (await store.allNotes()).filter((n) => n.id === id);
  assert.equal(left.length, 0, `${how}: Notiz liegt wieder im Speicher`);
  assert.equal(log.saved.length, 0);
  assert.equal(p.list().length, 0);
}
console.log('OK   Verwerfen und Abbrechen während der Umwandlung: nichts kommt zurück');

// 11. Der Text eines Stücks ist gespeichert, bevor sein Audio gelöscht wird
{
  const { store } = await import('../app/db.js');
  const orig = store.delAudio;
  const problems = [];
  store.delAudio = async (id, idx) => {
    const note = (await store.allNotes()).find((n) => n.id === id);
    if (note && !(idx in note.texts)) problems.push(`${id}:${idx}`);
    return orig.call(store, id, idx);
  };
  try {
    const { p, log } = make({ chunk: { minSec: 1, forceSec: 3 } });
    const s = p.startSession(Date.now(), 48000);
    feed(s, [['talk', 2.5], ['pause', 0.6], ['talk', 2.5], ['pause', 0.6], ['talk', 2]]);
    await s.end();
    await until(() => log.saved.length === 1);
    assert.deepEqual(problems, []);
  } finally {
    store.delAudio = orig;
  }
  console.log('OK   Text gesichert, bevor das Audio gelöscht wird');
}

// 12. Speichern scheitert dauernd: Wiederholung mit Pause, auch wenn ständig angestoßen wird
{
  let calls = 0;
  const { p } = make({ backoff: [200, 400, 800, 1600], save: async () => { calls++; throw new Error('weg'); } });
  const s = p.startSession(Date.now(), 48000);
  feed(s, [['talk', 1.5]]);
  await s.end();
  await until(() => calls === 1);
  for (let i = 0; i < 20; i++) { p.kick(); await wait(5); }
  assert.equal(calls, 1, `Speichern ${calls} mal statt 1 mal in 100 ms`);
  await until(() => calls === 2, 1000);
  console.log('OK   Speichern wiederholt mit Pause, nicht bei jedem Anstoß');
}

// 13. Eine Notiz mit Fehler zählt nicht als "wird noch umgewandelt"
{
  const { p, state } = make({ backoff: [1, 1, 1, 1] });
  state.fail = 99;
  const s = p.startSession(Date.now(), 48000);
  feed(s, [['talk', 1.5]]);
  await s.end();
  await until(() => p.list()[0]?.status === 'error');
  assert.equal(p.busy(), 0);
  assert.equal(p.list().length, 1);
  await p.discard(p.list()[0].id);
  console.log('OK   Notiz mit Fehler sperrt das Senden nicht');
}
console.log('Alle Schritte grün');
process.exit(0);
