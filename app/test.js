// Funker Testseite: Anmeldung, Mikrofon, Aufnahme per Gedrückthalten, Spracherkennung in HA.
// Drei Wege zur Spracherkennung werden verglichen: am Stück, feste Stücke, Stücke an Sprechpausen.
import { getAuth, createConnection, getStates, getUser, ERR_INVALID_AUTH } from './vendor/haws.js';
import { APP_VERSION } from './version.js';
import { RATE, concat, resample, wav, splitAtPauses, splitFixed } from './audio.js';

const TOKEN_KEY = 'funker.tokens';
const MAX_SEC = 300;
const WARN_SEC = 270;
const MIN_SEC = 1;
const FIXED_SEC = 50;

const $ = (id) => document.getElementById(id);
const report = [];
const log = (line) => {
  report.push(line);
  $('report').value = report.join('\n');
};
const dd = (dl, label, value, cls = '') => {
  const dt = document.createElement('dt');
  dt.textContent = label;
  const d = document.createElement('dd');
  d.textContent = value;
  if (cls) d.className = cls;
  dl.append(dt, d);
};
const fmt = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/* ---------- Anmeldung ---------- */

function loadTokens() {
  try { return JSON.parse(localStorage.getItem(TOKEN_KEY)) ?? undefined; } catch { return undefined; }
}
function saveTokens(t) {
  try { t ? localStorage.setItem(TOKEN_KEY, JSON.stringify(t)) : localStorage.removeItem(TOKEN_KEY); } catch { /* Speicher gesperrt */ }
}
function cleanCallbackUrl() {
  const url = new URL(location.href);
  if (!url.searchParams.has('auth_callback')) return;
  for (const k of ['auth_callback', 'code', 'state']) url.searchParams.delete(k);
  history.replaceState(null, '', url.pathname + url.search + url.hash);
}

let auth;
let conn;

async function token() {
  if (auth.expired) await auth.refreshAccessToken();
  return auth.accessToken;
}

async function connect() {
  const info = $('info');
  try {
    auth = await getAuth({ hassUrl: location.origin, saveTokens, loadTokens, limitHassInstance: true });
    cleanCallbackUrl();
    conn = await createConnection({ auth });
  } catch (err) {
    if (err === ERR_INVALID_AUTH) { saveTokens(null); location.reload(); return; }
    info.innerHTML = '';
    dd(info, 'Status', `Fehler bei der Anmeldung: ${err}`, 'err');
    log(`Anmeldung: Fehler ${err}`);
    return;
  }
  const user = await getUser(conn);
  const states = await getStates(conn);
  info.innerHTML = '';
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  dd(info, 'Status', 'verbunden', 'ok');
  dd(info, 'HA', conn.haVersion);
  dd(info, 'Benutzer', `${user.name}${user.is_admin ? ' (Admin)' : ' (kein Admin)'}`, user.is_admin ? '' : 'warn');
  dd(info, 'Modus', standalone ? 'App vom Home-Bildschirm' : 'Browser');
  dd(info, 'Testseite', APP_VERSION);
  log(`Funker Test ${APP_VERSION}`);
  log(`Zeit: ${new Date().toLocaleString('de-DE')}`);
  log(`HA ${conn.haVersion}, Admin: ${user.is_admin}, Modus: ${standalone ? 'Home-Bildschirm' : 'Browser'}`);
  log(`Gerät: ${navigator.userAgent}`);

  const stts = states.filter((s) => s.entity_id.startsWith('stt.'));
  const sel = $('stt');
  for (const s of stts) {
    const o = document.createElement('option');
    o.value = s.entity_id;
    o.textContent = s.attributes.friendly_name ? `${s.attributes.friendly_name} (${s.entity_id})` : s.entity_id;
    sel.append(o);
  }
  const cloud = stts.find((s) => s.entity_id.includes('cloud'));
  if (cloud) sel.value = cloud.entity_id;
  log(`Spracherkennung vorhanden: ${stts.map((s) => s.entity_id).join(', ') || 'keine'}`);
  sel.addEventListener('change', loadSttInfo);
  await loadSttInfo();
}

async function loadSttInfo() {
  const id = $('stt').value;
  const info = $('sttinfo');
  const langSel = $('lang');
  langSel.innerHTML = '';
  if (!id) { info.textContent = 'Keine Spracherkennung in HA gefunden.'; return; }
  try {
    const r = await fetch(`/api/stt/${id}`, { headers: { Authorization: `Bearer ${await token()}` } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    const want = navigator.language.toLowerCase().startsWith('de') ? 'de-DE' : 'en-US';
    const langs = [...d.languages].sort();
    for (const l of langs) {
      const o = document.createElement('option');
      o.value = l;
      o.textContent = l;
      langSel.append(o);
    }
    langSel.value = langs.includes(want) ? want : (langs.find((l) => l.startsWith(want.slice(0, 2))) ?? langs[0]);
    info.textContent = `Formate ${d.formats.join(', ')}, Abtastrate ${d.sample_rates.join(', ')}, ${langs.length} Sprachen`;
    log(`STT ${id}: Formate ${d.formats}, Codecs ${d.codecs}, Raten ${d.sample_rates}`);
  } catch (err) {
    info.textContent = `Abfrage fehlgeschlagen: ${err.message}`;
    log(`STT ${id}: Abfrage fehlgeschlagen ${err.message}`);
  }
}

/* ---------- Mikrofon ---------- */

let ctx;
let stream;
let node;
let source;
let chunks = [];
let recording = false;
let cancelled = false;
let recStart = 0;
let tick;

async function micState() {
  try { return (await navigator.permissions.query({ name: 'microphone' })).state; } catch { return 'unbekannt'; }
}

async function openMic() {
  const info = $('micinfo');
  info.innerHTML = '';
  const before = await micState();
  const t0 = performance.now();
  try {
    ctx = ctx ?? new AudioContext();
    await ctx.resume();
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  } catch (err) {
    dd(info, 'Fehler', `${err.name}: ${err.message}`, 'err');
    log(`Mikrofon: Fehler ${err.name} ${err.message}`);
    return;
  }
  const ms = Math.round(performance.now() - t0);
  stream.getAudioTracks()[0].addEventListener('ended', () => {
    log('Mikrofon vom System beendet');
    if (recording) stopRec('Mikrofon vom System beendet');
    closeMic();
  });
  source = ctx.createMediaStreamSource(stream);
  node = ctx.createScriptProcessor(4096, 1, 1);
  node.onaudioprocess = (e) => {
    if (recording) chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  };
  source.connect(node);
  node.connect(ctx.destination);
  const after = await micState();
  dd(info, 'Freigabe vorher', before);
  dd(info, 'Freigabe nachher', after, after === 'granted' ? 'ok' : '');
  dd(info, 'Dauer bis bereit', `${ms} ms`);
  dd(info, 'Abtastrate Gerät', `${ctx.sampleRate} Hz`);
  log(`Mikrofon: vorher ${before}, nachher ${after}, bereit nach ${ms} ms, ${ctx.sampleRate} Hz`);
  $('micOpen').disabled = true;
  $('micClose').disabled = false;
  $('hold').disabled = false;
  $('holdHint').textContent = 'Gedrückt halten und sprechen';
}

function closeMic() {
  stream?.getTracks().forEach((t) => t.stop());
  source?.disconnect();
  node?.disconnect();
  stream = source = node = undefined;
  $('micOpen').disabled = false;
  $('micClose').disabled = true;
  $('hold').disabled = true;
  $('holdHint').textContent = 'Erst Mikrofon öffnen';
  log('Mikrofon geschlossen');
}

/* ---------- Aufnahme per Gedrückthalten ---------- */

const hold = $('hold');

function startRec(e) {
  if (hold.disabled || recording) return;
  e.preventDefault();
  hold.setPointerCapture?.(e.pointerId);
  ctx.resume();
  chunks = [];
  cancelled = false;
  recording = true;
  recStart = performance.now();
  hold.classList.add('rec');
  $('holdHint').textContent = 'Loslassen zum Beenden, wegziehen zum Abbrechen';
  tick = setInterval(() => {
    const sec = (performance.now() - recStart) / 1000;
    $('timer').textContent = sec >= WARN_SEC ? `noch ${Math.ceil(MAX_SEC - sec)} s` : fmt(sec);
    if (sec >= MAX_SEC) stopRec('Höchstdauer erreicht');
  }, 200);
}

function moveRec(e) {
  if (!recording) return;
  const r = hold.getBoundingClientRect();
  const out = e.clientX < r.left - 60 || e.clientX > r.right + 60 || e.clientY < r.top - 60 || e.clientY > r.bottom + 60;
  if (out !== cancelled) {
    cancelled = out;
    hold.classList.toggle('cancel', out);
    $('holdHint').textContent = out ? 'Loslassen bricht ab' : 'Loslassen zum Beenden, wegziehen zum Abbrechen';
  }
}

function stopRec(reason) {
  if (!recording) return;
  recording = false;
  clearInterval(tick);
  hold.classList.remove('rec', 'cancel');
  $('holdHint').textContent = 'Gedrückt halten und sprechen';
  const sec = (performance.now() - recStart) / 1000;
  $('timer').textContent = fmt(sec);
  if (cancelled) { log('Aufnahme abgebrochen (weggezogen)'); return; }
  if (sec < MIN_SEC) { log(`Aufnahme verworfen, nur ${sec.toFixed(1)} s`); return; }
  const raw = concat(chunks);
  chunks = [];
  const pcm = resample(raw, ctx.sampleRate, RATE);
  showRecording(pcm, reason);
}

hold.addEventListener('pointerdown', startRec);
hold.addEventListener('pointermove', moveRec);
hold.addEventListener('pointerup', () => stopRec('losgelassen'));
hold.addEventListener('pointercancel', () => stopRec('vom System beendet'));
hold.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('visibilitychange', () => {
  if (document.hidden && recording) stopRec('App in den Hintergrund');
});

/* ---------- Spracherkennung ---------- */

async function recognize(pcm) {
  const id = $('stt').value;
  const lang = $('lang').value;
  const t0 = performance.now();
  const r = await fetch(`/api/stt/${id}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await token()}`,
      'X-Speech-Content': `format=wav; codec=pcm; sample_rate=16000; bit_rate=16; channel=1; language=${lang}`,
    },
    body: wav(pcm),
  });
  const ms = Math.round(performance.now() - t0);
  if (!r.ok) return { ok: false, ms, text: '', error: `HTTP ${r.status} ${await r.text()}` };
  const d = await r.json();
  return { ok: d.result === 'success', ms, text: d.text ?? '', error: d.result === 'success' ? '' : `Ergebnis ${d.result}` };
}

let current;

function showRecording(pcm, reason) {
  current = pcm;
  const sec = pcm.length / RATE;
  $('result').hidden = false;
  $('modes').innerHTML = '';
  $('recinfo').textContent = `Aufnahme ${fmt(sec)} (${sec.toFixed(1)} s), beendet: ${reason}`;
  const old = $('play').src;
  $('play').src = URL.createObjectURL(wav(pcm));
  if (old) URL.revokeObjectURL(old);
  log('');
  log(`Aufnahme ${sec.toFixed(1)} s, beendet: ${reason}`);
  $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function runMode(title, parts) {
  const box = document.createElement('div');
  box.className = 'mode';
  box.innerHTML = `<h2></h2><p class="muted"></p>`;
  box.querySelector('h2').textContent = title;
  const head = box.querySelector('p');
  head.textContent = `${parts.length} Teil(e), läuft …`;
  $('modes').append(box);
  const texts = [];
  let total = 0;
  let fails = 0;
  for (const [i, p] of parts.entries()) {
    const sec = p.length / RATE;
    let res;
    try { res = await recognize(p); } catch (err) { res = { ok: false, ms: 0, text: '', error: err.message }; }
    total += res.ms;
    if (!res.ok) fails++;
    texts.push(res.text);
    const seg = document.createElement('div');
    seg.className = 'seg';
    seg.innerHTML = `<span class="h"></span><div class="t"></div>`;
    seg.querySelector('.h').textContent = `Teil ${i + 1}: ${sec.toFixed(1)} s, ${res.ms} ms, ${res.text.split(/\s+/).filter(Boolean).length} Wörter `;
    seg.querySelector('.h').className = res.ok ? 'ok' : 'err';
    seg.querySelector('.t').textContent = res.ok ? res.text : res.error;
    box.append(seg);
    log(`  ${title} Teil ${i + 1}: ${sec.toFixed(1)} s, ${res.ms} ms, ${res.ok ? 'ok' : 'FEHLER ' + res.error}, ${res.text.split(/\s+/).filter(Boolean).length} Wörter`);
  }
  const words = texts.join(' ').split(/\s+/).filter(Boolean).length;
  head.textContent = `${parts.length} Teil(e), ${fails ? fails + ' Fehler, ' : ''}${words} Wörter, ${(total / 1000).toFixed(1)} s Wartezeit`;
  log(`  ${title}: ${words} Wörter gesamt, ${fails} Fehler, ${(total / 1000).toFixed(1)} s`);
  log(`  Text: ${texts.join(' ')}`);
}

$('runAll').addEventListener('click', async () => {
  if (!current) return;
  $('runAll').disabled = true;
  $('modes').innerHTML = '';
  try {
    await runMode('A: am Stück', [current]);
    await runMode(`B: feste Stücke je ${FIXED_SEC} s`, splitFixed(current, FIXED_SEC));
    await runMode('C: Stücke an Sprechpausen', splitAtPauses(current));
  } finally {
    $('runAll').disabled = false;
  }
});

/* ---------- Sonstiges ---------- */

$('micOpen').addEventListener('click', openMic);
$('micClose').addEventListener('click', closeMic);
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('report').value);
    $('copy').textContent = 'Kopiert';
  } catch {
    $('report').select();
    $('copy').textContent = 'Markiert, bitte kopieren';
  }
  setTimeout(() => { $('copy').textContent = 'Bericht kopieren'; }, 2000);
});
$('logout').addEventListener('click', async () => {
  try { await auth?.revoke(); } catch { /* egal */ }
  saveTokens(null);
  location.reload();
});

connect();
