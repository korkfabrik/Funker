// Service Worker: legt die App ins Gerät, damit sie auch ohne Netz startet.
// Eine neue Version wartet, bis man im Hinweis "Neu laden" tippt. Nur eigene Caches anfassen,
// unter derselben Adresse läuft das HA-Frontend.
// Home Assistant liefert /local mit einem Monat Browser-Cache aus und verbietet Ordner wie "./".
// Darum: alle Dateien mit cache: 'reload' am Browser-Cache vorbei holen, und "./" nie direkt laden.
const CACHE_VERSION = '0.12.1';
const CACHE = `funker-${CACHE_VERSION}`;
const ASSETS = [
  './index.html',
  './app.js',
  './boot.js',
  './audio.js',
  './db.js',
  './ha.js',
  './i18n.js',
  './mail.js',
  './mic.js',
  './notes.js',
  './pipeline.js',
  './settings.js',
  './ui.js',
  './update.js',
  './settings-view.js',
  './version.js',
  './style.css',
  './manifest.json',
  './apple-touch-icon.png',
  './apple-touch-icon-152.png',
  './apple-touch-icon-167.png',
  './apple-touch-icon-1024.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './locales/de.json',
  './locales/en.json',
  './vendor/haws.js',
];

self.addEventListener('install', (event) => {
  // Alles oder nichts: Fehlt eine Datei, schlägt die Installation fehl, die alte Version läuft weiter
  // und beim nächsten Prüfen wird es erneut versucht. So startet nie eine halbe Version.
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    try {
      await Promise.all(ASSETS.map((asset) => cache.add(new Request(asset, { cache: 'reload' }))));
    } catch (err) {
      await caches.delete(CACHE);
      throw err;
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('funker-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
  if (event.data?.type === 'VERSION') event.ports[0]?.postMessage({ version: CACHE_VERSION });
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const base = new URL('./', self.registration.scope).pathname;
  if (!url.pathname.startsWith(base)) return;
  // Die App selbst (auch "./" und mit ?auth_callback=...) kommt immer als index.html aus dem Cache.
  // Andere Seiten wie test.html gehen direkt zum Server.
  const isStart = req.mode === 'navigate' && (url.pathname === base || url.pathname.endsWith('/index.html'));
  if (req.mode === 'navigate' && !isStart) return;
  const key = isStart ? new URL('./index.html', self.registration.scope).href : req;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(key, { ignoreSearch: true });
    if (hit) return hit;
    // Nicht im Cache: frisch vom Server, nie aus dem Browser-Cache
    return fetch(req.url, { cache: 'reload' });
  })());
});
