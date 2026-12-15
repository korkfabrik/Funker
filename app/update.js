// Service Worker anmelden und melden, wenn eine neue Version bereitsteht.
export function initUpdate(onAvailable) {
  if (!('serviceWorker' in navigator)) return;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloading) location.reload(); });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
    const check = () => {
      if (reg.waiting && navigator.serviceWorker.controller) {
        onAvailable(() => { reloading = true; reg.waiting.postMessage('SKIP_WAITING'); });
      }
    };
    check();
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker?.addEventListener('statechange', () => { if (worker.state === 'installed') check(); });
    });
    const poll = () => reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
    setInterval(poll, 3600000);
  }).catch(() => {});
}
