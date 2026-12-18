// Nachbau der Home-Assistant-Schnittstellen, die Funker nutzt (nur für Tests).
// Anmeldung, WebSocket (Zustände, Benutzer, Benutzerdaten, To-do, Dienste), REST (Einrichtung einer Liste, Spracherkennung).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer } from 'ws';

const ROOT = process.env.FUNKER_DIR || new URL('../app', import.meta.url).pathname;
const PORT = Number(process.env.PORT || 8123);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const STT = 'stt.home_assistant_cloud';
const MAX_SEC = Number(process.env.MOCK_STT_MAX_SEC || 60); // wie Azure: längere Stücke werden abgeschnitten

let fakeVersion = null;
let lists, userData, user, calls, sttCalls, sttFail, sttDelay, failNext, failService, notAdmin, seq, flows, refuseUntil;
function reset({ withList = true } = {}) {
  lists = withList ? { 'todo.funker': { name: 'Funker', items: [] } } : {};
  // Benutzerdaten je Benutzer, wie in HA
  user = { id: 'u1', name: 'Stephan' };
  userData = { u1: withList ? { funker_settings: { list: 'todo.funker', notify: 'notify.sharkx_work', stt: STT, lang: null } } : {} };
  fakeVersion = null;
  calls = []; sttCalls = []; sttFail = 0; sttDelay = 0; failNext = false; failService = {}; notAdmin = false; seq = 0; flows = {}; refuseUntil = 0;
}
reset();

const sockets = new Set();
const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));
const json = (res, code, body) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
const open = (l) => String(l.items.filter((i) => i.status === 'needs_action').length);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

function states() {
  return [
    ...Object.entries(lists).map(([id, l]) => ({ entity_id: id, state: open(l), attributes: { friendly_name: l.name, supported_features: 127 } })),
    { entity_id: STT, state: 'unknown', attributes: { friendly_name: 'Home Assistant Cloud' } },
    { entity_id: 'stt.faster_whisper', state: 'unknown', attributes: { friendly_name: 'faster-whisper' } },
    { entity_id: 'notify.sharkx_work', state: 'unknown', attributes: { friendly_name: 'SharkX Work' } },
    { entity_id: 'notify.mobile_app_pixel', state: 'unknown', attributes: { friendly_name: 'Pixel' } },
  ];
}

function pushItems(id) {
  for (const s of sockets) for (const [subId, entity] of s.itemSubs) if (entity === id) send(s.ws, { id: subId, type: 'event', event: { items: lists[id].items } });
}

const readBody = (req) => new Promise((resolve) => { const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => resolve(Buffer.concat(parts))); });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  if (p === '/auth/authorize') {
    const redirect = new URL(url.searchParams.get('redirect_uri'));
    redirect.searchParams.set('code', 'mockcode');
    redirect.searchParams.set('state', url.searchParams.get('state'));
    return res.writeHead(302, { Location: redirect.toString() }).end();
  }
  if (p === '/auth/token' && req.method === 'POST') {
    await readBody(req);
    return json(res, 200, { access_token: 'tok', refresh_token: 'ref', expires_in: 1800, token_type: 'Bearer' });
  }
  if (p === '/auth/revoke') { await readBody(req); return res.writeHead(200).end(); }

  // Testhilfen
  if (p === '/__mock/reset') { reset({ withList: url.searchParams.get('list') !== '0' }); return json(res, 200, {}); }
  if (p === '/__mock/calls') return json(res, 200, calls);
  if (p === '/__mock/stt-calls') return json(res, 200, sttCalls);
  // Notizen ohne die Sicherung der Einstellungen. Mit all=1 alles.
  if (p === '/__mock/items') {
    const items = lists[url.searchParams.get('entity') ?? 'todo.funker']?.items ?? [];
    return json(res, 200, url.searchParams.get('all') ? items : items.filter((i) => !i.summary?.startsWith('Funker Einstellungen')));
  }
  if (p === '/__mock/userdata-clear') { userData[user.id] = {}; return json(res, 200, {}); }
  if (p === '/__mock/user') { user = { id: url.searchParams.get('id'), name: url.searchParams.get('name') }; userData[user.id] ??= {}; return json(res, 200, {}); }
  if (p === '/__mock/stt-fail') { sttFail = Number(url.searchParams.get('n') ?? 1); return json(res, 200, {}); }
  if (p === '/__mock/stt-delay') { sttDelay = Number(url.searchParams.get('ms') ?? 0); return json(res, 200, {}); }
  if (p === '/__mock/fail-service') { failService[url.searchParams.get('service')] = Number(url.searchParams.get('n') ?? 1); return json(res, 200, {}); }
  if (p === '/__mock/version') { fakeVersion = url.searchParams.get('v') || null; return json(res, 200, {}); }
  if (p === '/__mock/push') { pushItems(url.searchParams.get('entity') ?? 'todo.funker'); return json(res, 200, {}); }
  if (p === '/__mock/fail-next') { failNext = true; return json(res, 200, {}); }
  if (p === '/__mock/not-admin') { notAdmin = true; return json(res, 200, {}); }
  if (p === '/__mock/add-item') {
    const l = lists[url.searchParams.get('entity') ?? 'todo.funker'];
    l.items.push({ uid: `x${++seq}`, summary: url.searchParams.get('summary'), status: url.searchParams.get('status') ?? 'needs_action', due: url.searchParams.get('due'), description: url.searchParams.get('description') });
    pushItems(url.searchParams.get('entity') ?? 'todo.funker');
    return json(res, 200, {});
  }
  if (p === '/__mock/drop') { // Verbindung kappen und eine Zeit lang keine neue annehmen
    refuseUntil = Date.now() + Number(url.searchParams.get('ms') ?? 1500);
    for (const s of sockets) s.ws.terminate();
    return json(res, 200, {});
  }

  if (p.startsWith('/api/config/config_entries/flow') && req.method === 'POST') {
    const body = JSON.parse((await readBody(req)).toString() || '{}');
    if (notAdmin) return json(res, 403, { message: 'Unauthorized' });
    if (p.endsWith('/flow')) {
      flows.f1 = true;
      return json(res, 200, { type: 'form', flow_id: 'f1', step_id: 'user', data_schema: [{ name: 'todo_list_name', required: true, type: 'string' }] });
    }
    const name = body.todo_list_name;
    if (!name) return json(res, 200, { type: 'form', errors: { base: 'name_missing' } });
    lists[`todo.${slug(name)}`] = { name, items: [] };
    return json(res, 200, { type: 'create_entry', title: name });
  }

  if (p === `/api/stt/${STT}` || p === '/api/stt/stt.faster_whisper') {
    if (req.headers.authorization !== 'Bearer tok') return res.writeHead(401).end();
    // Wie in echt: Whisper meldet Kürzel, die Cloud Sprache mit Land
    if (req.method === 'GET') return json(res, 200, { languages: p.includes('faster_whisper') ? ['de', 'en'] : ['de-DE', 'en-US', 'en-GB'], formats: ['wav', 'ogg'], codecs: ['pcm', 'opus'], sample_rates: [16000], bit_rates: [16], channels: [1] });
    const body = await readBody(req);
    const sec = (body.length - 44) / 32000;
    const riff = body.subarray(0, 4).toString() === 'RIFF';
    sttCalls.push({ header: req.headers['x-speech-content'] || '', bytes: body.length, sec, riff });
    if (sttDelay) await new Promise((r) => setTimeout(r, sttDelay));
    if (sttFail > 0) { sttFail--; return res.writeHead(502).end('bad gateway'); }
    if (!riff) return json(res, 200, { text: null, result: 'error' });
    if (sec > MAX_SEC) return json(res, 200, { text: null, result: 'error' });
    // Stille liefert keinen Text, sonst eine Zeile mit der Länge
    const view = new Int16Array(body.buffer, body.byteOffset + 44, Math.floor((body.length - 44) / 2));
    let peak = 0;
    for (let i = 0; i < view.length; i += 16) peak = Math.max(peak, Math.abs(view[i]));
    return json(res, 200, { text: peak < 600 ? '' : `Erkannt ${sec.toFixed(1)} Sekunden.`, result: 'success' });
  }

  if (p.startsWith('/local/funker')) {
    const rel = p.replace('/local/funker', '') || '/';
    // Wie HA: Ordner sind verboten, Dateien kommen mit einem Monat Browser-Cache
    if (rel.endsWith('/')) return res.writeHead(403).end('403: Forbidden');
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) return res.writeHead(404).end('nicht gefunden');
    const head = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=2678400' };
    // Für den Update-Test: eine neuere Version auf dem Server vortäuschen
    if (fakeVersion && (rel === '/version.js' || rel === '/sw.js')) {
      const text = fs.readFileSync(file, 'utf8').replace(/'\d+\.\d+\.\d+'/, `'${fakeVersion}'`);
      return res.writeHead(200, head).end(text);
    }
    res.writeHead(200, head);
    return fs.createReadStream(file).pipe(res);
  }
  res.writeHead(404).end('nicht gefunden');
});

const wss = new WebSocketServer({ server, path: '/api/websocket' });
wss.on('connection', (ws) => {
  if (Date.now() < refuseUntil) return ws.terminate();
  const s = { ws, itemSubs: new Map() };
  sockets.add(s);
  ws.on('close', () => sockets.delete(s));
  send(ws, { type: 'auth_required', ha_version: '2026.12.2' });
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    if (msg.type === 'auth') return send(ws, msg.access_token === 'tok' ? { type: 'auth_ok', ha_version: '2026.12.2' } : { type: 'auth_invalid', message: 'x' });
    const ok = (result = null) => send(ws, { id: msg.id, type: 'result', success: true, result });
    const fail = (code, message) => send(ws, { id: msg.id, type: 'result', success: false, error: { code, message } });
    switch (msg.type) {
      case 'supported_features': return ok();
      case 'unsubscribe_events': return ok();
      case 'auth/current_user': return ok({ ...user, is_owner: true, is_admin: !notAdmin });
      case 'get_states': return ok(states());
      case 'frontend/get_user_data': return ok({ value: userData[user.id]?.[msg.key] ?? null });
      case 'frontend/set_user_data': (userData[user.id] ??= {})[msg.key] = msg.value; calls.push({ domain: 'frontend', service: 'set_user_data', user: user.id, data: { key: msg.key, value: msg.value } }); return ok();
      case 'ping': return send(ws, { id: msg.id, type: 'pong' });
      case 'todo/item/list':
        if (!lists[msg.entity_id]) return fail('invalid_entity_id', 'x');
        return ok({ items: lists[msg.entity_id].items });
      case 'todo/item/subscribe':
        if (!lists[msg.entity_id]) return fail('invalid_entity_id', 'x');
        s.itemSubs.set(msg.id, msg.entity_id);
        ok();
        return send(ws, { id: msg.id, type: 'event', event: { items: lists[msg.entity_id].items } });
      case 'call_service': {
        const d = msg.service_data ?? {};
        const entity = [].concat(msg.target?.entity_id ?? [])[0];
        calls.push({ domain: msg.domain, service: msg.service, data: d, entity });
        if (failNext) { failNext = false; return fail('home_assistant_error', 'Speichern nicht möglich'); }
        if (failService[msg.service] > 0) { failService[msg.service]--; return fail('home_assistant_error', 'Dienst nicht möglich'); }
        if (msg.domain === 'notify' && msg.service === 'send_message') return ok({ context: { id: 'c' } });
        const list = lists[entity];
        if (!list || msg.domain !== 'todo') return fail('not_found', 'unbekannt');
        const find = (key) => list.items.find((i) => i.uid === key) ?? list.items.find((i) => i.summary === key);
        if (msg.service === 'add_item') {
          list.items.push({ uid: `n${++seq}`, summary: d.item, status: 'needs_action', due: d.due_datetime ?? d.due_date ?? null, description: d.description ?? null });
        } else if (msg.service === 'update_item') {
          const item = find(d.item);
          if (!item) return fail('service_validation_error', 'Eintrag nicht gefunden');
          if ('rename' in d) item.summary = d.rename;
          if ('status' in d) item.status = d.status;
          if ('description' in d) item.description = d.description;
        } else if (msg.service === 'remove_item') {
          for (const key of [].concat(d.item)) {
            const item = find(key);
            if (!item) return fail('service_validation_error', 'Eintrag nicht gefunden');
            list.items.splice(list.items.indexOf(item), 1);
          }
        } else return fail('not_found', 'Dienst unbekannt');
        pushItems(entity);
        return ok({ context: { id: 'c' } });
      }
      default: return fail('unknown_command', msg.type);
    }
  });
});

server.listen(PORT, () => console.log(`Mock-HA auf ${PORT}`));
