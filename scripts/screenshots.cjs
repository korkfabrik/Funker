// Bildschirmfotos für das README: startet den nachgebauten HA-Server, füllt Beispieldaten ein und fotografiert die App.
// Aufruf: npm run screenshots   Ergebnis: docs/screenshots/<sprache>/*.png
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const BASE = 'http://localhost:8123';
const APP = `${BASE}/local/funker/index.html`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mock = (p) => fetch(`${BASE}/__mock/${p}`).then((r) => r.json());

const DEMO = {
  de: {
    locale: 'de-DE',
    channels: [{ entity: 'notify.sharkx_work', name: 'Arbeit' }, { entity: 'notify.mobile_app_pixel', name: 'Privat' }],
    open: [
      ['08:42', 38, 'Angebot Kältetechnik für Halle 3 nochmal mit Herrn Krause abstimmen, Liefertermin Februar prüfen.'],
      ['12:15', 112, 'Idee für das Dashboard: PV-Überschuss oben groß anzeigen, darunter Speicher und Verbrauch.'],
      ['17:03', 11, 'Milch und Batterien AA kaufen.'],
    ],
    sent: [
      ['09:10', 24, 'Wartung der Lüftungsanlage für März anfragen.', 'Arbeit'],
      ['13:30', 9, 'Geburtstagsgeschenk für Oma bestellen.', 'Privat'],
      ['16:45', 31, 'Protokoll vom Baustellentermin an alle Beteiligten verteilen.', 'Arbeit'],
    ],
  },
  en: {
    locale: 'en-GB',
    channels: [{ entity: 'notify.sharkx_work', name: 'Work' }, { entity: 'notify.mobile_app_pixel', name: 'Home' }],
    open: [
      ['08:42', 38, 'Check the cooling quote for hall 3 with Mr Krause again, confirm delivery in February.'],
      ['12:15', 112, 'Dashboard idea: show solar surplus big at the top, battery and usage below.'],
      ['17:03', 11, 'Buy milk and AA batteries.'],
    ],
    sent: [
      ['09:10', 24, 'Ask for the ventilation service date in March.', 'Work'],
      ['13:30', 9, 'Order a birthday present for Grandma.', 'Home'],
      ['16:45', 31, 'Send the site meeting minutes to everyone involved.', 'Work'],
    ],
  },
};

const pad = (n) => String(n).padStart(2, '0');
function at(daysAgo, hhmm) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hhmm}:00`;
}

async function startMock() {
  const proc = spawn('node', [path.join(ROOT, 'tests/mock-ha.mjs')], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => d.toString().includes('Mock-HA') && resolve());
    proc.on('exit', (code) => reject(new Error(`Mock-HA beendet: ${code}`)));
  });
  return proc;
}

async function fill(demo) {
  await mock('reset');
  await mock('user?id=u1&name=Alex');
  await mock('userdata-clear');
  const add = (q) => fetch(`${BASE}/__mock/add-item?${new URLSearchParams(q)}`);
  for (const [time, sec, text] of demo.open) await add({ summary: text.slice(0, 40), due: at(0, time), description: `${text}\n\n🎙 ${sec}s` });
  for (const [time, sec, text, to] of demo.sent) {
    await add({ summary: text.slice(0, 40), status: 'completed', due: at(1, time), description: `${text}\n\n🎙 ${sec}s · ✉ ${at(1, '18:20')} · ${to}` });
  }
}

async function open(browser, demo, scheme) {
  const context = await browser.newContext({
    locale: demo.locale, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: scheme,
    serviceWorkers: 'block', permissions: ['microphone'],
  });
  // Einstellungen wie nach der Einrichtung. HA hat noch keine, also übernimmt die App diese Kopie.
  await context.addInitScript((channels) => {
    if (!localStorage.getItem('funker.settings')) {
      localStorage.setItem('funker.settings', JSON.stringify({ list: 'todo.funker', stt: 'stt.home_assistant_cloud', lang: null, channels }));
    }
  }, demo.channels);
  const page = await context.newPage();
  await page.goto(APP);
  await page.waitForSelector('#status.online');
  await page.waitForSelector('#hold.idle');
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length > 0);
  await sleep(400);
  return { context, page };
}

async function main() {
  const proc = await startMock();
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  try {
    for (const [lang, demo] of Object.entries(DEMO)) {
      const dir = path.join(ROOT, 'docs/screenshots', lang);
      fs.mkdirSync(dir, { recursive: true });
      const shot = (page, name) => page.screenshot({ path: path.join(dir, `${name}.png`) });

      await fill(demo);
      let { context, page } = await open(browser, demo, 'light');
      await shot(page, 'main');
      // Aufnahme läuft: Finger auf dem Knopf
      const box = await page.locator('#hold').boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForSelector('#hold.rec');
      await sleep(3200);
      await shot(page, 'recording');
      await page.mouse.move(box.x + box.width / 2, box.y - 200);
      await page.mouse.up();
      await sleep(300);
      // Archiv mit Empfänger und Detailansicht
      await page.click('#archiveBtn');
      await page.waitForSelector('#notes .sent-to');
      await sleep(300);
      await shot(page, 'archive');
      await page.locator('#notes .card').last().click();
      await page.waitForSelector('.sheet-root.open .sent-line');
      await sleep(400);
      await shot(page, 'note');
      await page.keyboard.press('Escape');
      await sleep(300);
      // Suche mit Filter nach dem ersten Empfänger
      await page.click('#searchBtn');
      await page.click(`#tagFilter .chip[data-tag="${demo.channels[0].name}"]`);
      await page.evaluate(() => document.activeElement.blur());
      await sleep(300);
      await shot(page, 'search');
      await page.click('#searchClose');
      // Einstellungen
      await page.click('#archiveBtn');
      await page.click('#settingsBtn');
      await page.waitForSelector('#userName');
      await sleep(300);
      await shot(page, 'settings');
      await page.click('#menu-empfaenger');
      await page.waitForSelector('#setNotify1');
      await sleep(300);
      await shot(page, 'recipients');
      await context.close();

      await fill(demo);
      ({ context, page } = await open(browser, demo, 'dark'));
      await page.click('#archiveBtn');
      await page.waitForSelector('#notes .sent-to');
      await sleep(300);
      await shot(page, 'archive-dark');
      await context.close();
      console.log(`Bilder für ${lang} in ${path.relative(ROOT, dir)}`);
    }
  } finally {
    await browser.close();
    proc.kill();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
