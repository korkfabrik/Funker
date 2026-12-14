// Nachbau der Home-Assistant-Schnittstellen, die Funker nutzt (nur für Tests).
// Anmeldung, WebSocket (get_states, auth/current_user), Spracherkennung /api/stt/<entity>.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer } from 'ws';

const ROOT = process.env.FUNKER_DIR || new URL('../app', import.meta.url).pathname;
const PORT = Number(process.env.PORT || 8123);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
const STT = 'stt.home_assistant_cloud';
const MAX_SEC = Number(process.env.MOCK_STT_MAX_SEC || 60); // wie Azure: längere Stücke schlagen fehl
const sttCalls = [];

const json = (res, code, body) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/auth/authorize') {
    const redirect = new URL(url.searchParams.get('redirect_uri'));
    redirect.searchParams.set('code', 'mockcode');
    redirect.searchParams.set('state', url.searchParams.get('state'));
    return res.writeHead(302, { Location: redirect.toString() }).end();
  }
  if (url.pathname === '/auth/token' && req.method === 'POST') {
    req.resume();
    req.on('end', () => json(res, 200, { access_token: 'tok', refresh_token: 'ref', expires_in: 1800, token_type: 'Bearer' }));
    return;
  }
  if (url.pathname === '/auth/revoke') { req.resume(); return res.writeHead(200).end(); }
  if (url.pathname === '/__mock/stt-calls') return json(res, 200, sttCalls);
  if (url.pathname === `/api/stt/${STT}`) {
    if (req.headers.authorization !== 'Bearer tok') return res.writeHead(401).end();
    if (req.method === 'GET') {
      return json(res, 200, { languages: ['de-DE', 'en-US', 'en-GB'], formats: ['wav', 'ogg'], codecs: ['pcm', 'opus'], sample_rates: [16000], bit_rates: [16], channels: [1] });
    }
    const parts = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => {
      const body = Buffer.concat(parts);
      const header = req.headers['x-speech-content'] || '';
      const sec = (body.length - 44) / 32000;
      const riff = body.subarray(0, 4).toString() === 'RIFF';
      sttCalls.push({ header, bytes: body.length, sec, riff });
      if (!riff) return json(res, 200, { text: null, result: 'error' });
      if (sec > MAX_SEC) return json(res, 200, { text: null, result: 'error' });
      json(res, 200, { text: `Erkannt ${sec.toFixed(1)} Sekunden.`, result: 'success' });
    });
    return;
  }
  if (url.pathname.startsWith('/local/funker')) {
    const rel = url.pathname.replace('/local/funker', '') || '/';
    if (rel.endsWith('/')) return res.writeHead(404).end('nicht gefunden');
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) return res.writeHead(404).end('nicht gefunden');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    return fs.createReadStream(file).pipe(res);
  }
  res.writeHead(404).end('nicht gefunden');
});

const wss = new WebSocketServer({ server, path: '/api/websocket' });
wss.on('connection', (ws) => {
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  send({ type: 'auth_required', ha_version: '2026.12.2' });
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    if (msg.type === 'auth') return send(msg.access_token === 'tok' ? { type: 'auth_ok', ha_version: '2026.12.2' } : { type: 'auth_invalid', message: 'x' });
    const ok = (result = null) => send({ id: msg.id, type: 'result', success: true, result });
    switch (msg.type) {
      case 'supported_features': return ok();
      case 'auth/current_user': return ok({ id: 'u1', name: 'Stephan', is_owner: true, is_admin: true });
      case 'get_states':
        return ok([
          { entity_id: STT, state: 'unknown', attributes: { friendly_name: 'Home Assistant Cloud' } },
          { entity_id: 'stt.faster_whisper', state: 'unknown', attributes: { friendly_name: 'faster-whisper' } },
          { entity_id: 'notify.sharkx_work', state: 'unknown', attributes: { friendly_name: 'SharkX Work' } },
        ]);
      case 'ping': return send({ id: msg.id, type: 'pong' });
      default: return send({ id: msg.id, type: 'result', success: false, error: { code: 'unknown_command', message: msg.type } });
    }
  });
});

server.listen(PORT, () => console.log(`Mock-HA auf ${PORT}`));
