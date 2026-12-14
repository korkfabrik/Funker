// Audio für Funker: Puffer zusammenfügen, auf 16 kHz bringen, als WAV verpacken, in Stücke teilen.
// Ohne Abhängigkeit vom Browser, damit es auch unter Node getestet werden kann.
export const RATE = 16000;
export const PAUSE_MAX_SEC = 45;
export const PAUSE_MIN_SEC = 15;

export function concat(list) {
  const out = new Float32Array(list.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of list) { out.set(c, o); o += c.length; }
  return out;
}

export function resample(input, from, to) {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

export function wav(pcm) {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// Grenze zwischen leise und laut nach Otsu auf dem Pegel in dB. Klappt, egal ob Pausen selten oder häufig sind.
export function quietThreshold(rms) {
  const db = Array.from(rms, (v) => 20 * Math.log10(v + 1e-6));
  const lo = Math.min(...db);
  const hi = Math.max(...db);
  if (hi - lo < 12) return 0; // kein Unterschied zwischen Sprache und Pause: dann leiseste Stelle nehmen
  const bins = 64;
  const hist = new Array(bins).fill(0);
  for (const d of db) hist[Math.min(bins - 1, Math.floor(((d - lo) / (hi - lo)) * bins))]++;
  const total = db.length;
  let sumAll = 0;
  for (let i = 0; i < bins; i++) sumAll += i * hist[i];
  let wB = 0, sumB = 0, best = 0, bestVar = -1;
  for (let i = 0; i < bins; i++) {
    wB += hist[i];
    if (!wB || wB === total) continue;
    sumB += i * hist[i];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / (total - wB);
    const v = wB * (total - wB) * (mB - mF) ** 2;
    if (v > bestVar) { bestVar = v; best = i; }
  }
  return 10 ** ((lo + ((best + 1) / bins) * (hi - lo)) / 20);
}

// Schneidet an Sprechpausen: sucht im Fenster 15 bis 45 s die längste leise Stelle, bei Gleichstand die späteste.
export function splitAtPauses(pcm) {
  const frame = RATE / 50;
  const n = Math.floor(pcm.length / frame);
  const rms = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let s = 0;
    for (let i = f * frame; i < (f + 1) * frame; i++) s += pcm[i] * pcm[i];
    rms[f] = Math.sqrt(s / frame);
  }
  const quiet = quietThreshold(rms);
  const cuts = [0];
  let start = 0;
  const fps = 50;
  while (n - start > PAUSE_MAX_SEC * fps) {
    const lo = start + PAUSE_MIN_SEC * fps;
    const hi = start + PAUSE_MAX_SEC * fps;
    let best = -1;
    let bestLen = 0;
    let run = 0;
    for (let f = lo; f < hi; f++) {
      run = rms[f] < quiet ? run + 1 : 0;
      if (run && run >= bestLen) { bestLen = run; best = f - Math.floor(run / 2); }
    }
    if (best < 0) {
      best = lo;
      for (let f = lo; f < hi; f++) if (rms[f] <= rms[best]) best = f;
    }
    cuts.push(best);
    start = best;
  }
  cuts.push(n);
  const parts = [];
  for (let i = 0; i < cuts.length - 1; i++) parts.push(pcm.subarray(cuts[i] * frame, i === cuts.length - 2 ? pcm.length : cuts[i + 1] * frame));
  return parts;
}

export function splitFixed(pcm, sec) {
  const parts = [];
  for (let i = 0; i < pcm.length; i += sec * RATE) parts.push(pcm.subarray(i, i + sec * RATE));
  return parts;
}
