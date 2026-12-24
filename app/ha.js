// Kapselt home-assistant-js-websocket: Anmeldung, Verbindung, Dienste, Spracherkennung.
// Alle anderen Module sprechen nie direkt mit der Bibliothek.
import { getAuth, createConnection, subscribeEntities, callService, ERR_INVALID_AUTH, ERR_INVALID_AUTH_CALLBACK } from './vendor/haws.js';

const TOKEN_KEY = 'funker.tokens';

function loadTokens() {
  try { return JSON.parse(localStorage.getItem(TOKEN_KEY)) ?? undefined; } catch { return undefined; }
}
function saveTokens(tokens) {
  try { tokens ? localStorage.setItem(TOKEN_KEY, JSON.stringify(tokens)) : localStorage.removeItem(TOKEN_KEY); } catch { /* Speicher gesperrt */ }
}
// Nach dem Login hängt "?auth_callback=1&code=..." an der Adresse. Ein Neuladen damit schlägt fehl.
function cleanCallbackUrl() {
  const url = new URL(location.href);
  if (!url.searchParams.has('auth_callback')) return;
  for (const key of ['auth_callback', 'code', 'state']) url.searchParams.delete(key);
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
}

// Rückkehr vom Login, die nicht zu diesem Home Assistant passt, abgelaufen oder unlesbar ist (alter oder gefälschter Link)
const isBadCallback = (err) => err === ERR_INVALID_AUTH || err === ERR_INVALID_AUTH_CALLBACK || err?.name === 'SyntaxError' || err?.name === 'InvalidCharacterError';

export class HA {
  #listeners = new Set();
  #status = 'connecting';
  auth = null;
  conn = null;
  user = null;

  get status() { return this.#status; }
  onStatus(fn) { this.#listeners.add(fn); return () => this.#listeners.delete(fn); }
  #setStatus(status) {
    if (status === this.#status) return;
    this.#status = status;
    for (const fn of this.#listeners) fn(status);
  }

  async #authenticate() {
    // limitHassInstance: Die Rückkehr vom Login gilt nur für genau diesen Home Assistant. Sonst könnte ein präparierter Link
    // die Anmeldung gegen die eines fremden Servers tauschen.
    const options = { hassUrl: location.origin, saveTokens, loadTokens, limitHassInstance: true };
    try {
      return await getAuth(options);
    } catch (err) {
      if (!isBadCallback(err)) throw err;
      // Nur die Adresse aufräumen. Eine gespeicherte Anmeldung bleibt, ohne sie geht es zum Login.
      cleanCallbackUrl();
      return getAuth(options);
    }
  }

  #forceRelogin() {
    saveTokens(null);
    location.reload();
  }

  async connect() {
    this.#setStatus('connecting');
    this.auth = await this.#authenticate();
    cleanCallbackUrl();
    try {
      this.conn = await createConnection({ auth: this.auth, setupRetry: -1 });
    } catch (err) {
      if (err === ERR_INVALID_AUTH) { this.#forceRelogin(); return new Promise(() => {}); }
      throw err;
    }
    this.conn.addEventListener('ready', () => this.#setStatus('online'));
    this.conn.addEventListener('disconnected', () => this.#setStatus('offline'));
    this.conn.addEventListener('reconnect-error', (_c, err) => { if (err === ERR_INVALID_AUTH) this.#forceRelogin(); });
    // Erst den Benutzer kennen, dann melden: die Einstellungen gehören ihm
    this.user = await this.conn.sendMessagePromise({ type: 'auth/current_user' }).catch(() => null);
    this.#setStatus('online');
  }

  get online() { return this.#status === 'online' && this.conn?.connected; }

  async logout() {
    try { await this.auth?.revoke(); } catch { /* egal */ }
    saveTokens(null);
    location.reload();
  }

  async states() {
    return this.conn.sendMessagePromise({ type: 'get_states' });
  }

  // Live-Abo auf die Einträge einer Liste, liefert die Abmeldefunktion
  subscribeItems(entityId, callback) {
    return this.conn.subscribeMessage((event) => callback(event.items ?? []), { type: 'todo/item/subscribe', entity_id: entityId });
  }

  // Einträge einer Liste einmal abfragen
  async listItems(entityId) {
    const result = await this.conn.sendMessagePromise({ type: 'todo/item/list', entity_id: entityId });
    return result?.items ?? [];
  }

  todo(service, entityId, data) {
    return callService(this.conn, 'todo', service, data, { entity_id: entityId });
  }

  call(domain, service, data, entityId) {
    return callService(this.conn, domain, service, data, { entity_id: entityId });
  }

  async #token() {
    if (this.auth.expired) await this.auth.refreshAccessToken();
    return this.auth.accessToken;
  }

  async #rest(path, body) {
    const response = await fetch(`${this.auth.data.hassUrl}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await this.#token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    let json = null;
    try { json = await response.json(); } catch { /* Antwort ohne JSON */ }
    if (!response.ok) {
      const error = new Error(json?.message ?? `HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return json;
  }

  // Legt eine lokale To-do-Liste an (Einrichtungsablauf von "Local To-do", braucht Administrator-Rechte)
  async createTodoList(name) {
    const start = await this.#rest('/api/config/config_entries/flow', { handler: 'local_todo', show_advanced_options: false });
    if (start.type === 'abort') throw Object.assign(new Error(start.reason), { reason: start.reason });
    const field = (start.data_schema ?? []).find((e) => e.required && e.type === 'string')?.name ?? 'todo_list_name';
    const done = await this.#rest(`/api/config/config_entries/flow/${start.flow_id}`, { [field]: name });
    if (done.type !== 'create_entry') throw new Error(Object.values(done.errors ?? {})[0] ?? 'list_not_created');
    return done;
  }

  async getUserData(key) {
    const result = await this.conn.sendMessagePromise({ type: 'frontend/get_user_data', key });
    return result?.value ?? null;
  }
  setUserData(key, value) {
    return this.conn.sendMessagePromise({ type: 'frontend/set_user_data', key, value });
  }

  async sttLanguages(entityId) {
    const response = await fetch(`${this.auth.data.hassUrl}/api/stt/${entityId}`, { headers: { Authorization: `Bearer ${await this.#token()}` } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()).languages ?? [];
  }

  // Wandelt ein WAV (16 kHz, mono, 16 bit) in Text um. Wirft bei Netz- und Serverfehlern.
  async transcribe(entityId, language, wavBlob) {
    const response = await fetch(`${this.auth.data.hassUrl}/api/stt/${entityId}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${await this.#token()}`,
        'X-Speech-Content': `format=wav; codec=pcm; sample_rate=16000; bit_rate=16; channel=1; language=${language}`,
      },
      body: wavBlob,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.result !== 'success') throw new Error(`stt ${data.result}`);
    return String(data.text ?? '').trim();
  }
}

export { subscribeEntities };
