// Von der Aufnahme zur Notiz in Home Assistant.
// Eine Aufnahme wird schon beim Sprechen an Sprechpausen in Stücke geteilt. Jedes Stück wandert sofort ins Gerät
// (IndexedDB) und wird umgewandelt, sobald es geht. Ist der Text da, wird das Audio gelöscht. Sind alle Stücke
// umgewandelt, speichert `save` die Notiz in Home Assistant. Ohne Netz bleibt alles liegen und geht später raus.
import { RATE, createResampler, createChunker, toInt16, wavFromInt16 } from './audio.js';
import { store } from './db.js';

export const MIN_SEC = 1;
const BACKOFF = [2000, 5000, 15000, 30000];
const MAX_ATTEMPTS = 4;
const CONCURRENCY = 2;

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export class Pipeline extends EventTarget {
  #notes = new Map();
  #inflight = new Set();
  #saving = new Set();
  #retry = new Map();
  #completing = new Set();
  #saveRetry = new Map();
  #timer = null;
  #timerAt = 0;
  #opts;

  // transcribe(wavBlob) liefert den Text oder wirft. save(note) legt die Notiz in HA ab oder wirft.
  // canWork() sagt, ob Netz und Einstellungen reichen (sonst bleibt alles liegen, ohne Fehler zu zählen).
  constructor({ transcribe, save, canWork = () => true, chunk = {}, backoff = BACKOFF }) {
    super();
    this.#opts = { transcribe, save, canWork, chunk, backoff };
  }

  async init() {
    for (const note of await store.allNotes()) {
      if (note.state === 'recording') {
        // App wurde mitten in der Aufnahme beendet: was schon in Stücken liegt, wird noch umgewandelt
        if (note.chunks > 0) { note.state = 'transcribing'; await store.putNote(note); } else { await store.delNote(note.id); continue; }
      }
      this.#notes.set(note.id, note);
    }
    this.#changed();
    this.kick();
  }

  // Notizen, die noch nicht in HA liegen, älteste zuerst, mit Status für die Anzeige
  list() {
    return [...this.#notes.values()]
      .filter((n) => n.state !== 'recording')
      .sort((a, b) => a.startedAt - b.startedAt)
      .map((n) => ({
        id: n.id, startedAt: n.startedAt, duration: n.duration, text: n.text ?? '',
        status: n.error ? 'error' : !this.#opts.canWork() ? 'waiting' : n.state === 'saving' ? 'saving' : 'transcribing',
      }));
  }


  // Notizen, die noch in Arbeit sind (ohne Fehler)
  busy() {
    return [...this.#notes.values()].filter((n) => n.state !== 'recording' && !n.error).length;
  }

  startSession(startedAt, sampleRate) {
    return new Session(this, startedAt, sampleRate, this.#opts.chunk);
  }

  _adopt(note) {
    this.#notes.set(note.id, note);
    this.#changed();
  }

  _drop(id) {
    this.#notes.delete(id);
    this.#changed();
  }

  retry(id) {
    const note = this.#notes.get(id);
    if (!note) return;
    note.error = false;
    this.#saveRetry.delete(id);
    for (const key of [...this.#retry.keys()]) if (key.startsWith(`${id}:`)) this.#retry.delete(key);
    store.putNote(note);
    this.#changed();
    this.kick();
  }

  async discard(id) {
    const note = this.#notes.get(id);
    if (!note) return;
    this.#notes.delete(id);
    this.#saveRetry.delete(id);
    for (let i = 0; i < note.chunks; i++) await store.delAudio(id, i);
    await store.delNote(id);
    this.#changed();
  }

  #changed() { this.dispatchEvent(new Event('change')); }

  // Nach Abbrechen oder Verwerfen ist die Notiz nicht mehr in der Liste. Was danach noch fertig wird, zählt nicht mehr.
  #alive(note) { return this.#notes.get(note.id) === note; }

  // Notiz ins Gerät schreiben, aber nur, solange sie nicht verworfen ist
  async #persist(note) {
    if (!this.#alive(note)) return false;
    await store.putNote(note);
    if (this.#alive(note)) return true;
    await store.delNote(note.id);
    return false;
  }

  kick() {
    queueMicrotask(() => this.#pump());
  }

  // Einen Weckruf planen. Ein früherer, schon geplanter bleibt stehen.
  #later(ms) {
    const at = Date.now() + ms;
    if (this.#timer && this.#timerAt <= at) return;
    clearTimeout(this.#timer);
    this.#timerAt = at;
    this.#timer = setTimeout(() => { this.#timer = null; this.kick(); }, ms);
  }

  #pump() {
    if (!this.#opts.canWork()) { this.#changed(); return; }
    const now = Date.now();
    let wake = Infinity;
    const notes = [...this.#notes.values()].sort((a, b) => a.startedAt - b.startedAt);
    for (const note of notes) {
      if (note.state === 'saving') {
        const wait = (this.#saveRetry.get(note.id)?.next ?? 0) - now;
        if (wait > 0) wake = Math.min(wake, wait); else this.#trySave(note);
        continue;
      }
      // Alle Stücke waren schon fertig, bevor die Aufnahme zu Ende war: jetzt abschließen
      if (note.state === 'transcribing' && !note.error && this.#allTexts(note) && !this.#completing.has(note.id)) {
        this.#complete(note).then(() => { this.#changed(); this.kick(); });
        continue;
      }
      if (note.error) continue;
      for (let idx = 0; idx < note.chunks; idx++) {
        if (idx in note.texts || this.#inflight.has(`${note.id}:${idx}`)) continue;
        if (this.#inflight.size >= CONCURRENCY) return;
        const wait = (this.#retry.get(`${note.id}:${idx}`)?.next ?? 0) - now;
        if (wait > 0) { wake = Math.min(wake, wait); continue; }
        this.#runChunk(note, idx);
      }
    }
    if (wake < Infinity) this.#later(wake);
  }

  async #runChunk(note, idx) {
    const key = `${note.id}:${idx}`;
    this.#inflight.add(key);
    try {
      const pcm = await store.getAudio(note.id, idx);
      const text = pcm ? await this.#opts.transcribe(wavFromInt16(new Int16Array(pcm))) : '';
      if (!this.#alive(note)) return;
      note.texts[idx] = text;
      this.#retry.delete(key);
      // Erst den Text sichern, dann das Audio löschen. So geht beim Beenden der App nichts verloren.
      if (!(await this.#persist(note))) return;
      await store.delAudio(note.id, idx);
      await this.#complete(note);
    } catch (err) {
      const r = this.#retry.get(key) ?? { n: 0, next: 0 };
      r.n++;
      const steps = this.#opts.backoff;
      r.next = Date.now() + steps[Math.min(r.n, steps.length) - 1];
      this.#retry.set(key, r);
      if (r.n >= MAX_ATTEMPTS) { note.error = true; await this.#persist(note); }
      console.warn('Umwandlung fehlgeschlagen', key, err);
    } finally {
      this.#inflight.delete(key);
      this.#changed();
      this.kick();
    }
  }

  #allTexts(note) {
    return Array.from({ length: note.chunks }, (_, i) => i in note.texts).every(Boolean);
  }

  async #complete(note) {
    if (this.#completing.has(note.id)) return;
    this.#completing.add(note.id);
    try {
      await this.#finish(note);
    } finally {
      this.#completing.delete(note.id);
    }
  }

  async #finish(note) {
    if (!this.#alive(note)) return;
    if (note.state === 'transcribing' && this.#allTexts(note)) {
      const text = Array.from({ length: note.chunks }, (_, i) => note.texts[i]).filter(Boolean).join(' ').trim();
      if (!text) {
        this.#notes.delete(note.id);
        await store.delNote(note.id);
        this.dispatchEvent(new CustomEvent('empty'));
        return;
      }
      note.text = text;
      note.state = 'saving';
    }
    await this.#persist(note);
  }

  async #trySave(note) {
    if (this.#saving.has(note.id)) return;
    this.#saving.add(note.id);
    try {
      await this.#opts.save({ ...note });
      this.#saveRetry.delete(note.id);
      this.#notes.delete(note.id);
      await store.delNote(note.id);
      this.dispatchEvent(new CustomEvent('saved', { detail: { ...note } }));
    } catch (err) {
      console.warn('Speichern fehlgeschlagen', err);
      const r = this.#saveRetry.get(note.id) ?? { n: 0, next: 0 };
      r.n++;
      const steps = this.#opts.backoff;
      const ms = steps[Math.min(r.n, steps.length) - 1];
      r.next = Date.now() + ms;
      this.#saveRetry.set(note.id, r);
      this.#later(ms);
    } finally {
      this.#saving.delete(note.id);
      this.#changed();
    }
  }
}

class Session {
  #p; #rs; #ch; #chain = Promise.resolve(); #n = 0; #total = 0;
  constructor(pipeline, startedAt, sampleRate, chunkOpts) {
    this.#p = pipeline;
    this.#rs = createResampler(sampleRate, RATE);
    this.#ch = createChunker(chunkOpts);
    this.note = { id: newId(), startedAt: Math.floor(startedAt / 1000) * 1000, duration: 0, state: 'recording', chunks: 0, texts: {}, error: false };
  }

  get seconds() { return this.#total / RATE; }

  feed(block) {
    const pcm = this.#rs.push(block);
    this.#total += pcm.length;
    for (const chunk of this.#ch.push(pcm)) this.#emit(chunk);
  }

  #emit(chunk) {
    const idx = this.#n++;
    const buffer = toInt16(chunk).buffer;
    this.#chain = this.#chain.then(async () => {
      await store.putAudio(this.note.id, idx, buffer);
      this.note.chunks = idx + 1;
      await store.putNote(this.note);
      this.#p._adopt(this.note);
      this.#p.kick();
    });
  }

  // Aufnahme beenden. Liefert die Notiz-ID oder null, wenn sie zu kurz war
  async end() {
    const rest = this.#ch.finish();
    const duration = this.#total / RATE;
    if (rest && duration >= MIN_SEC) this.#emit(rest);
    await this.#chain;
    if (duration < MIN_SEC || this.#n === 0) { await this.#wipe(); return null; }
    this.note.duration = duration;
    this.note.state = 'transcribing';
    this.note.chunks = this.#n;
    await store.putNote(this.note);
    this.#p._adopt(this.note);
    this.#p.kick();
    return this.note.id;
  }

  async cancel() {
    this.#ch.finish();
    await this.#chain;
    await this.#wipe();
  }

  async #wipe() {
    for (let i = 0; i < this.#n; i++) await store.delAudio(this.note.id, i);
    await store.delNote(this.note.id);
    this.#p._drop(this.note.id);
  }
}
