// Service Worker anmelden und melden, wenn eine neue Version bereitsteht.
export function initUpdate(onAvailable) {
  if (!('serviceWorker' in navigator)) return;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloading) location.reload(); });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
    if (!reg) return;
    // Die wartende Version nach ihrer Nummer fragen, damit der Hinweis sie nennen kann
    const askVersion = (worker) => new Promise((resolve) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => resolve(null), 1500);
      channel.port1.onmessage = (e) => { clearTimeout(timer); resolve(e.data?.version ?? null); };
      worker.postMessage({ type: 'VERSION' }, [channel.port2]);
    });
    let shown = null;
    const check = () => {
      const worker = reg.waiting;
      if (!worker || !navigator.serviceWorker.controller || shown === worker) return;
      shown = worker;
      askVersion(worker).then((version) => {
        onAvailable(() => { reloading = true; worker.postMessage('SKIP_WAITING'); }, version);
      }).catch(() => {});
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
