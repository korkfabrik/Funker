// Tests ohne Browser für app/audio.js: Umrechnen, WAV-Kopf, Aufteilen an Sprechpausen.
import assert from 'node:assert/strict';
import { RATE, PAUSE_MAX_SEC, concat, resample, wav, splitAtPauses, splitFixed, createChunker, createResampler, toInt16, wavFromInt16 } from '../app/audio.js';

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

// 7. Laufendes Umrechnen: egal in welchen Blöcken geliefert wird, gleiche Länge und Werte
for (const from of [48000, 44100]) {
  const input = new Float32Array(from * 2).map((_, i) => Math.sin(i / 50));
  const whole = createResampler(from).push(input);
  const rs = createResampler(from);
  const parts = [];
  for (let i = 0; i < input.length; i += 4096) parts.push(rs.push(input.subarray(i, i + 4096)));
  const blocks = concat(parts);
  assert.equal(blocks.length, whole.length);
  assert.ok(whole.every((v, i) => Math.abs(v - blocks[i]) < 1e-6));
  assert.ok(Math.abs(whole.length - 2 * RATE) <= 1, `${from}: ${whole.length}`);
}
const dc = createResampler(44100).push(new Float32Array(44100).fill(0.25));
assert.ok(dc.every((v) => Math.abs(v - 0.25) < 1e-6));
console.log('OK   Laufendes Umrechnen 48000 und 44100 Hz auf 16 kHz');

// 8. Int16 und WAV daraus
const i16 = toInt16(new Float32Array([0, 1, -1, 2, -2, 0.5]));
assert.deepEqual(Array.from(i16), [0, 32767, -32768, 32767, -32768, 16383]);
assert.equal(wavFromInt16(i16).size, 44 + 12);
console.log('OK   Int16 und WAV');

// 9. Laufendes Aufteilen: 2:50 Sprache mit Pausen in kleinen Blöcken geliefert
function chunkRun(plan, block = 1365, opts) {
  const pcm = synth(plan);
  const ch = createChunker(opts);
  const out = [];
  for (let i = 0; i < pcm.length; i += block) out.push(...ch.push(pcm.subarray(i, i + block)));
  const rest = ch.finish();
  if (rest) out.push(rest);
  return { pcm, out };
}
const plan2 = [];
let tt = 0;
while (tt < 170) {
  const t = 5 + Math.abs(rnd()) * 8;
  plan2.push(['talk', t], ['pause', 0.7]);
  tt += t + 0.7;
}
const run = chunkRun(plan2);
assert.equal(run.out.reduce((n, p) => n + p.length, 0), run.pcm.length, 'nichts geht verloren');
assert.deepEqual(concat(run.out), run.pcm, 'Stücke ergeben wieder die Aufnahme');
assert.ok(run.out.length >= 4, `Stücke: ${run.out.length}`);
let at = 0;
for (const c of run.out.slice(0, -1)) {
  assert.ok(c.length / RATE <= 40.05, `Stück ${c.length / RATE} s`);
  assert.ok(c.length / RATE >= 15, `Stück ${c.length / RATE} s zu kurz`);
  at += c.length;
  assert.ok(rmsAt(run.pcm, at) < 0.01, `Schnitt bei ${(at / RATE).toFixed(1)} s nicht in einer Pause`);
}
console.log(`OK   Laufendes Aufteilen: ${run.out.length} Stücke (${run.out.map((p) => (p.length / RATE).toFixed(1)).join(', ')} s)`);

// 10. Kurze Aufnahme: kein Schnitt, Rest kommt bei finish
const short = chunkRun([['talk', 12], ['pause', 1], ['talk', 5]]);
assert.equal(short.out.length, 1);
assert.equal(short.out[0].length, short.pcm.length);
const empty = createChunker();
assert.equal(empty.finish(), null);
console.log('OK   Kurze Aufnahme bleibt ein Stück, leere Aufnahme liefert nichts');

// 11. Ohne Pause durchgehend gesprochen und mit großen Blöcken
const big = chunkRun([['talk', 130]], 48000);
assert.deepEqual(concat(big.out), big.pcm);
assert.ok(big.out.slice(0, -1).every((c) => c.length / RATE <= 45.05));
console.log(`OK   130 s ohne Pause in großen Blöcken: ${big.out.length} Stücke`);

// 12. Eigene Grenzen (für Tests der App)
const small = chunkRun([['talk', 4], ['pause', 0.6], ['talk', 4], ['pause', 0.6], ['talk', 4]], 800, { minSec: 1, forceSec: 5 });
assert.ok(small.out.length >= 2);
assert.deepEqual(concat(small.out), small.pcm);
console.log(`OK   Eigene Grenzen 1 bis 5 s: ${small.out.length} Stücke`);
// Weniger als 16 kHz: hochrechnen, Länge und Ton bleiben
{
  const sine = (rate, sec) => Float32Array.from({ length: rate * sec }, (_, i) => Math.sin((2 * Math.PI * 200 * i) / rate));
  const rs = createResampler(8000, RATE);
  const input = sine(8000, 1);
  const out = concat([rs.push(input.subarray(0, 3000)), rs.push(input.subarray(3000))]);
  assert.ok(Math.abs(out.length - RATE) <= 2, `Länge ${out.length}`);
  const ref = sine(RATE, 1);
  let err = 0;
  for (let i = 0; i < out.length - 2; i++) err = Math.max(err, Math.abs(out[i] - ref[i]));
  assert.ok(err < 0.05, `Abweichung ${err}`);
  assert.ok(Math.abs(resample(input, 8000, RATE).length - RATE) <= 2);
  console.log('OK   8 kHz wird auf 16 kHz hochgerechnet');
}
console.log('Alle Schritte grün');
