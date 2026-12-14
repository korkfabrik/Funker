// Tests ohne Browser für app/audio.js: Umrechnen, WAV-Kopf, Aufteilen an Sprechpausen.
import assert from 'node:assert/strict';
import { RATE, PAUSE_MAX_SEC, concat, resample, wav, splitAtPauses, splitFixed } from '../app/audio.js';

let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

// Sprache: Ton mit Rauschen, Pause: leises Rauschen
function synth(plan) {
  const out = [];
  for (const [kind, sec] of plan) {
    const n = Math.round(sec * RATE);
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = kind === 'talk' ? 0.3 * Math.sin(i / 7) + 0.05 * rnd() : 0.002 * rnd();
    out.push(a);
  }
  return concat(out);
}
const rmsAt = (pcm, i) => {
  let s = 0;
  const from = Math.max(0, i - 160), to = Math.min(pcm.length, i + 160);
  for (let j = from; j < to; j++) s += pcm[j] * pcm[j];
  return Math.sqrt(s / (to - from));
};

// 1. Umrechnen 48 kHz auf 16 kHz
const r = resample(new Float32Array(48000).fill(0.5), 48000, RATE);
assert.equal(r.length, 16000);
assert.ok(Math.abs(r[100] - 0.5) < 1e-6);
assert.equal(resample(r, RATE, RATE), r);
console.log('OK   Umrechnen auf 16 kHz');

// 2. WAV-Kopf
const blob = wav(new Float32Array(RATE));
const buf = Buffer.from(await blob.arrayBuffer());
assert.equal(buf.length, 44 + RATE * 2);
assert.equal(buf.subarray(0, 4).toString(), 'RIFF');
assert.equal(buf.subarray(8, 12).toString(), 'WAVE');
assert.equal(buf.readUInt32LE(24), 16000);
assert.equal(buf.readUInt16LE(22), 1);
assert.equal(buf.readUInt16LE(34), 16);
console.log('OK   WAV 16 kHz, mono, 16 bit');

// 3. Kurze Aufnahme bleibt ein Stück
assert.equal(splitAtPauses(synth([['talk', 30]])).length, 1);
console.log('OK   30 s bleiben ein Stück');

// 4. 2:10 mit Pausen: alle Stücke höchstens 45 s, Schnitte in Pausen, nichts geht verloren
const plan = [];
let total = 0;
while (total < 130) {
  const t = 6 + Math.abs(rnd()) * 6;
  plan.push(['talk', t], ['pause', 0.8]);
  total += t + 0.8;
}
const pcm = synth(plan);
const parts = splitAtPauses(pcm);
assert.ok(parts.length >= 3, `Teile: ${parts.length}`);
assert.equal(parts.reduce((n, p) => n + p.length, 0), pcm.length);
let pos = 0;
for (const p of parts.slice(0, -1)) {
  assert.ok(p.length / RATE <= PAUSE_MAX_SEC + 0.05, `Stück ${p.length / RATE} s`);
  pos += p.length;
  assert.ok(rmsAt(pcm, pos) < 0.01, `Schnitt bei ${(pos / RATE).toFixed(1)} s nicht in einer Pause`);
}
console.log(`OK   2:10 mit Pausen: ${parts.length} Stücke (${parts.map((p) => (p.length / RATE).toFixed(1)).join(', ')} s), Schnitte in Pausen`);

// 5. Durchgehend gesprochen ohne Pause: trotzdem höchstens 45 s
const nonstop = splitAtPauses(synth([['talk', 100]]));
assert.equal(nonstop.reduce((n, p) => n + p.length, 0), 100 * RATE);
assert.ok(nonstop.every((p) => p.length / RATE <= PAUSE_MAX_SEC + 0.05));
console.log(`OK   100 s ohne Pause: ${nonstop.length} Stücke`);

// 6. Feste Stücke
assert.deepEqual(splitFixed(new Float32Array(RATE * 120), 50).map((p) => p.length / RATE), [50, 50, 20]);
console.log('OK   Feste Stücke 50, 50, 20 s');
console.log('Alle Schritte grün');
