// Läuft vor allem anderen als klassisches Skript, unabhängig von den Modulen. Übernommen von Merker.
// 1. Gewähltes Erscheinungsbild sofort setzen, damit nichts aufblitzt.
// 2. Als installierte App nicht zoomen (Safari beachtet user-scalable=no nicht).
// 3. Startschutz: Startet die App nicht, räumt es Service Worker und Cache von Funker auf und lädt einmal neu.
//    Klappt auch das nicht, steht eine Meldung mit Knopf da statt einer leeren Seite.

(function () {
  try {
    var theme = localStorage.getItem('funker.theme');
    if (theme === 'light' || theme === 'dark') {
      document.documentElement.setAttribute('data-theme', theme);
      var color = theme === 'dark' ? '#14121D' : '#F6F4FC';
      var metas = document.querySelectorAll('meta[name=theme-color]');
      for (var i = 0; i < metas.length; i++) metas[i].setAttribute('content', color);
    }
  } catch (e) {
    // ignorieren
  }
})();

(function () {
  var standalone = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  if (!standalone) return;
  document.documentElement.classList.add('no-zoom');
  var viewport = document.querySelector('meta[name=viewport]');
  if (viewport && !/maximum-scale/.test(viewport.getAttribute('content'))) {
    viewport.setAttribute('content', viewport.getAttribute('content') + ', maximum-scale=1');
  }
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (type) {
    document.addEventListener(type, function (event) { event.preventDefault(); }, { passive: false });
  });
  document.addEventListener('touchmove', function (event) { if (event.touches && event.touches.length > 1) event.preventDefault(); }, { passive: false });
})();

(function () {
  var FLAG = 'funker.recovered';
  var shown = false;
  // Die Sprachdateien sind hier noch nicht geladen. Darum die wenigen Texte direkt.
  var TEXTS = {
    de: { failed: 'Funker konnte nicht starten. ', version: ' (Version ', reset: 'Zurücksetzen und neu laden', timeout: 'Keine Antwort nach 10 Sekunden.' },
    en: { failed: 'Funker could not start. ', version: ' (version ', reset: 'Reset and reload', timeout: 'No response after 10 seconds.' },
  };
  var T = /^en/i.test(navigator.language || '') ? TEXTS.en : TEXTS.de;

  function flag(value) {
    try {
      if (value === undefined) return sessionStorage.getItem(FLAG);
      if (value === null) sessionStorage.removeItem(FLAG);
      else sessionStorage.setItem(FLAG, value);
    } catch (e) {
      return null;
    }
    return null;
  }

  // Nur Funker selbst: HA-Frontend und andere Apps unter derselben Adresse bleiben unberührt
  function clearOwn() {
    if (!('serviceWorker' in navigator) || !window.caches) return Promise.resolve();
    var scope = new URL('./', location.href).href;
    return navigator.serviceWorker.getRegistrations()
      .then(function (list) { return Promise.all(list.filter(function (r) { return r.scope === scope; }).map(function (r) { return r.unregister(); })); })
      .then(function () { return caches.keys(); })
      .then(function (keys) { return Promise.all(keys.filter(function (k) { return k.indexOf('funker-') === 0; }).map(function (k) { return caches.delete(k); })); })
      .catch(function () {});
  }

  function reset() {
    var done = function () { location.reload(); };
    // Ohne Netz nichts löschen, sonst startet die App offline gar nicht mehr
    if (navigator.onLine === false) return done();
    // Danach den Service Worker frisch installieren lassen. Er holt alle Dateien am Browser-Cache vorbei,
    // den Home Assistant für /local einen Monat lang erlaubt.
    clearOwn()
      .then(function () {
        if (!('serviceWorker' in navigator)) return;
        return navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
          var worker = reg.installing || reg.waiting || reg.active;
          if (!worker || worker.state === 'activated') return;
          return new Promise(function (resolve) {
            worker.addEventListener('statechange', function () { if (worker.state === 'activated' || worker.state === 'redundant') resolve(); });
            setTimeout(resolve, 15000);
          });
        });
      })
      .then(done, done);
  }
  window.__funkerClearCache = function () { flag(null); reset(); };

  function showError(text) {
    if (shown) return;
    shown = true;
    var box = document.createElement('div');
    box.id = 'bootError';
    box.style.cssText = 'position:fixed;inset:0;display:grid;place-content:center;gap:16px;padding:32px;text-align:center;font:16px -apple-system,system-ui,sans-serif;background:#14121D;color:#EEEAFB;z-index:99';
    var p = document.createElement('p');
    p.textContent = T.failed + (text || '') + (window.__funkerVersion ? T.version + window.__funkerVersion + ')' : '');
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = T.reset;
    b.style.cssText = 'min-height:48px;padding:12px 20px;border:0;border-radius:10px;background:#D9D2F5;color:#1E1838;font:inherit;font-weight:600';
    b.onclick = function () { flag(null); reset(); };
    box.appendChild(p);
    box.appendChild(b);
    document.body.appendChild(box);
  }

  function failed(text) {
    if (window.__funkerReady || shown) return;
    if (flag() === null) {
      flag('1');
      reset();
    } else {
      showError(text);
    }
  }

  window.addEventListener('error', function (event) { failed(event && event.message); });
  window.addEventListener('unhandledrejection', function (event) { failed(event && event.reason && event.reason.message); });
  setTimeout(function () { failed(T.timeout); }, 10000);
  window.addEventListener('funker-ready', function () { flag(null); });
})();
