// Ablage auf dem Gerät (IndexedDB): Notizen, die noch nicht in Home Assistant liegen, und ihr Audio bis zum Text.
// Ohne IndexedDB (zum Beispiel privater Modus) bleibt alles im Speicher der Seite.
const NAME = 'funker';

function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) return reject(new Error('kein IndexedDB'));
    const req = indexedDB.open(NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('notes', { keyPath: 'id' });
      req.result.createObjectStore('audio', { keyPath: ['noteId', 'idx'] });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const memory = { notes: new Map(), audio: new Map() };
let dbPromise;
const getDb = () => (dbPromise ??= openDb().catch(() => null));

async function run(store, mode, fn) {
  const db = await getDb();
  if (!db) return null;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req?.result ?? null);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const audioKey = (noteId, idx) => `${noteId}:${idx}`;

export const store = {
  async putNote(note) {
    const copy = structuredClone(note);
    memory.notes.set(note.id, copy);
    if (await getDb()) await run('notes', 'readwrite', (s) => s.put(copy));
  },
  async allNotes() {
    if (await getDb()) return (await run('notes', 'readonly', (s) => s.getAll())) ?? [];
    return [...memory.notes.values()].map((n) => structuredClone(n));
  },
  async delNote(id) {
    memory.notes.delete(id);
    if (await getDb()) await run('notes', 'readwrite', (s) => s.delete(id));
  },
  async putAudio(noteId, idx, pcm) {
    memory.audio.set(audioKey(noteId, idx), pcm);
    if (await getDb()) await run('audio', 'readwrite', (s) => s.put({ noteId, idx, pcm }));
  },
  async getAudio(noteId, idx) {
    if (await getDb()) return (await run('audio', 'readonly', (s) => s.get([noteId, idx])))?.pcm ?? null;
    return memory.audio.get(audioKey(noteId, idx)) ?? null;
  },
  async delAudio(noteId, idx) {
    memory.audio.delete(audioKey(noteId, idx));
    if (await getDb()) await run('audio', 'readwrite', (s) => s.delete([noteId, idx]));
  },
  async audioCount() {
    if (await getDb()) return (await run('audio', 'readonly', (s) => s.count())) ?? 0;
    return memory.audio.size;
  },
};
