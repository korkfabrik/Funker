// Service Worker: legt die App ins Gerät, damit sie auch ohne Netz startet.
// Eine neue Version wartet, bis man im Hinweis "Neu laden" tippt. Nur eigene Caches anfassen,
// unter derselben Adresse läuft das HA-Frontend.
const CACHE_VERSION = '0.4.0';
const CACHE = `funker-${CACHE_VERSION}`;
const ASSETS = [
  './',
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
  './version.js',
  './style.css',
  './manifest.json',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './locales/de.json',
  './locales/en.json',
  './vendor/haws.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('funker-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (!url.pathname.startsWith(new URL('./', self.registration.scope).pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      return await fetch(req);
    } catch (err) {
      if (req.mode === 'navigate') return (await cache.match('./index.html')) ?? Response.error();
      throw err;
    }
  })());
});
