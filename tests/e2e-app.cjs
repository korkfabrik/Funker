// Funker im Browser gegen den nachgebauten HA-Server: Aufnahme, Karten, Bearbeiten, Löschen, Senden, Archiv.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const BASE = 'http://localhost:8123';
const APP = `${BASE}/local/funker/index.html`;
const SHOTS = path.join(__dirname, '.shots');
fs.mkdirSync(SHOTS, { recursive: true });
const ok = (name) => console.log('OK  ', name);
const mock = async (p) => (await fetch(`${BASE}/__mock/${p}`)).json();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let browser;
const errors = [];
const warns = [];
async function open(query = '', { locale = 'de-DE', sw = 'block', permissions = ['microphone'], colorScheme = 'light' } = {}) {
  const context = await browser.newContext({ locale, viewport: { width: 390, height: 844 }, permissions, serviceWorkers: sw, colorScheme });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'warning' && /fehlgeschlagen/.test(m.text())) warns.push(m.text()); });
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(APP + query);
  return { page, context };
}
async function ready(page) {
  await page.waitForSelector('#status.online');
  await page.waitForSelector('#hold.idle');
}
async function holdFor(page, ms, move) {
  const box = await page.locator('#hold').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.waitForSelector('#hold.rec');
  await wait(ms);
  if (move) await page.mouse.move(cx, box.y - 200);
  await page.mouse.up();
}
// Auf den Mock warten, in Node gepollt. Achtung: page.waitForFunction mit einer async-Funktion wartet nicht,
// das zurückgegebene Promise gilt dort sofort als erfüllt.
async function until(check, timeout = 10000, what = 'Bedingung') {
  const end = Date.now() + timeout;
  for (;;) {
    try { if (await check()) return; } catch { /* weiter versuchen */ }
    if (Date.now() > end) throw new Error(`Zeit abgelaufen: ${what}`);
    await wait(100);
  }
}
const cards = (page) => page.locator('#notes .card:not(.setup)');
const texts = async (page) => (await cards(page).locator('.card-text').allInnerTexts());

(async () => {
  browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });

  // 1. Start mit eingerichteter Liste, Aufnahme, Karte, Eintrag in HA
  await mock('reset');
  let { page, context } = await open();
  await ready(page);
  assert.ok(!page.url().includes('auth_callback'));
  assert.match(await page.textContent('#notes'), /Noch keine Notizen/);
  assert.equal((await page.textContent('#sendBtn')).trim(), 'Senden');
  assert.ok(await page.locator('#sendBtn').isDisabled());
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).overflow), 'hidden', 'Seite scrollt nicht');
  assert.ok(await page.evaluate(() => document.querySelector('.dock').getBoundingClientRect().bottom <= innerHeight + 0.5), 'untere Leiste ganz sichtbar');
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('notes')).overflowY), 'auto', 'Liste scrollt');
  assert.equal(await page.evaluate(() => document.querySelector('.top .logo').tagName), 'svg', 'Logo als SVG');
  assert.ok(await page.evaluate(() => document.querySelector('.top .logo').getBoundingClientRect().top >= 30), 'Kopfzeile unter der Kante der Statusleiste');
  ok('Start: verbunden, Mikrofon offen, leere Liste, Senden gesperrt');

  await holdFor(page, 2500);
  await page.waitForFunction(() => document.querySelector('#notes .card')?.textContent.includes('Erkannt'));
  const items = await mock('items');
  assert.equal(items.length, 1);
  assert.match(items[0].description, /^Erkannt \d\.\d Sekunden\.\n\n🎙 \d+s$/);
  assert.match(items[0].due, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.match(items[0].summary, /^\d\d\.\d\d\. \d\d:\d\d · Erkannt/);
  assert.equal(await cards(page).count(), 1);
  assert.equal((await page.textContent('#sendBtn')).trim(), '1 Notiz senden');
  const stt = await mock('stt-calls');
  assert.equal(stt.length, 1, JSON.stringify(stt) + JSON.stringify(warns));
  assert.equal(stt[0].header, 'format=wav; codec=pcm; sample_rate=16000; bit_rate=16; channel=1; language=de-DE');
  ok('Aufnahme 2,5 s wird Text, Karte, Eintrag in HA mit Dauer und Zeit, Spracherkennung mit de-DE');
  await page.screenshot({ path: `${SHOTS}/app-1.png` });

  // 2. Zu kurz und Abbrechen: nichts passiert
  await holdFor(page, 400);
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('Zu kurz'));
  await holdFor(page, 1500, true);
  await wait(400);
  assert.equal((await mock('stt-calls')).length, 1, 'keine weitere Anfrage');
  assert.equal(await cards(page).count(), 1);
  ok('Unter 1 s und Wegziehen: verworfen, keine Anfrage');

  // 3. Bearbeiten
  await cards(page).first().click();
  const area = page.locator('textarea.note-edit');
  await area.waitFor();
  await area.fill('Angebot Kältetechnik prüfen.');
  await page.click('.sheet .btn.primary');
  await page.waitForFunction(() => document.querySelector('#notes .card-text')?.textContent === 'Angebot Kältetechnik prüfen.');
  await until(async () => (await (await fetch(`${BASE}/__mock/items`)).json())[0].description.startsWith('Angebot Kältetechnik prüfen.'), 10000);
  const edited = (await mock('items'))[0];
  assert.match(edited.summary, /· Angebot Kältetechnik prüfen\.$/);
  assert.match(edited.description, /\n\n🎙 \d+s$/, 'Dauerzeile bleibt');
  ok('Bearbeiten: Text und Titel in HA geändert, Dauer bleibt');

  // 4. Zweite Notiz, Senden mit Rückfrage
  await holdFor(page, 2200);
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 2 && !document.querySelector('#notes .card.pending'));
  assert.equal((await page.textContent('#sendBtn')).trim(), 'Alle 2 senden');
  const order = await texts(page);
  assert.match(order[0], /Angebot/, 'Zeitleiste: älteste oben');
  assert.equal(await page.locator('#notes .tl-item .tl-time').count(), 2);
  await page.click('#sendBtn');
  await page.waitForSelector('#confirmSend');
  assert.match(await page.textContent('.sheet'), /2 Notizen an Work Mail senden\?/);
  await page.click('#confirmSend');
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('2 Notizen an Work Mail gesendet'));
  const calls = await mock('calls');
  const mail = calls.find((c) => c.domain === 'notify');
  assert.equal(mail.service, 'send_message');
  assert.equal(mail.entity, 'notify.work_mail');
  assert.equal(mail.data.title, 'Sprachnotizen (2)');
  const lines = mail.data.message.split('\n\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /\(0:0\d\)\nAngebot Kältetechnik prüfen\.$/, 'älteste zuerst');
  assert.match(lines[1], /\nErkannt \d\.\d Sekunden\.$/);
  assert.match(lines[2], /^Gesendet von Funker · 2 Notizen · 0:0\d Min\.$/);
  await until(async () => (await (await fetch(`${BASE}/__mock/items`)).json()).every((i) => i.status === 'completed'), 10000);
  for (const i of await mock('items')) assert.match(i.description, /\n\n🎙 \d+s · ✉ \d{4}-\d\d-\d\d \d\d:\d\d:\d\d · Work Mail$/, 'Sendezeit und Empfänger im Eintrag');
  assert.equal((await page.textContent('#sendBtn')).trim(), 'Senden');
  assert.equal(await page.getAttribute('#archiveBtn', 'aria-label'), 'Gesendet (2)');
  assert.equal((await page.textContent('#archiveBtn')).trim(), '2');
  ok('Senden: Rückfrage, eine Mail, älteste zuerst, Fußzeile, Einträge erledigt');

  // 5. Archiv
  await page.click('#archiveBtn');
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 2);
  assert.match(await page.textContent('#notes'), /Gesendete Notizen der letzten 30 Tage/);
  // Badge unten rechts: an wen gesendet, auch in HA festgehalten
  assert.deepEqual(await page.$$eval('#notes .card .sent-to', (els) => els.map((e) => [e.textContent, e.className])), [['Work Mail', 'sent-to c1'], ['Work Mail', 'sent-to c1']]);
  assert.ok((await mock('items')).every((i) => / · ✉ [\d-]+ [\d:]+ · Work Mail$/.test(i.description)), 'Empfänger in HA');
  assert.equal(await page.getAttribute('#archiveBtn', 'aria-label'), 'Zurück');
  await page.screenshot({ path: `${SHOTS}/app-archive.png` });
  assert.match(page.url(), /#\/archiv$/);
  // Detailansicht zeigt dasselbe Badge
  await page.click('#notes .card');
  await page.waitForSelector('.sheet-root.open .sent-line .sent-to');
  assert.equal(await page.textContent('.sheet-root.open .sent-to'), 'Work Mail');
  assert.match(await page.textContent('.sheet-root.open .sent-line'), /^Gesendet \d\d:\d\d/);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.sheet-root'));
  // Zurück-Taste des Geräts: zu den Notizen, nicht aus der App
  await page.goBack();
  await page.waitForFunction(() => /Noch keine Notizen/.test(document.getElementById('notes').textContent));
  assert.ok(page.url().endsWith('/local/funker/index.html'), page.url());
  await page.goForward();
  await page.waitForFunction(() => /Gesendete Notizen/.test(document.getElementById('notes').textContent));
  await page.click('#archiveBtn');
  await page.waitForFunction(() => /Noch keine Notizen/.test(document.getElementById('notes').textContent));
  ok('Archiv zeigt die zwei gesendeten Notizen, Zurück leert die Hauptansicht');
  await context.close();

  // 6. Wischen zum Löschen: erst Rückgängig, dann endgültig
  await mock('reset');
  for (const [n, s] of [['x1', 'Eins'], ['x2', 'Zwei']]) {
    await fetch(`${BASE}/__mock/add-item?summary=${s}&due=2026-12-14%2009:0${n[1]}:00&description=${encodeURIComponent(`Text ${s}\n\n🎙 5s`)}`);
  }
  ({ page, context } = await open());
  await ready(page);
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 2);
  const swipe = async (idx) => {
    const box = await cards(page).nth(idx).boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + 20, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, y, { steps: 6 });
    await page.mouse.move(box.x + box.width - 5, y, { steps: 6 });
    await page.mouse.up();
  };
  await swipe(0);
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 1);
  await page.click('.toast-action');
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 2);
  assert.equal((await mock('items')).length, 2, 'nach Rückgängig noch in HA');
  await swipe(0);
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 1);
  await until(async () => (await (await fetch(`${BASE}/__mock/items`)).json()).length === 1, 8000);
  ok('Wischen: löscht, Rückgängig holt zurück, sonst nach 5 s in HA gelöscht');
  await context.close();

  // 7. Aufräumen: Gesendetes älter als 30 Tage wird beim Start gelöscht
  await mock('reset');
  await fetch(`${BASE}/__mock/add-item?summary=alt&status=completed&due=2026-01-01%2008:00:00&description=Alt`);
  await fetch(`${BASE}/__mock/add-item?summary=neu&status=completed&due=${encodeURIComponent(new Date(Date.now() - 86400000).toISOString().slice(0, 19).replace('T', ' '))}&description=Neu`);
  ({ page, context } = await open());
  await ready(page);
  await until(async () => (await (await fetch(`${BASE}/__mock/items`)).json()).length === 1, 10000);
  assert.equal((await mock('items'))[0].summary, 'neu');
  ok('Aufräumen: 30 Tage alte gesendete Notiz gelöscht, gestrige bleibt');
  await context.close();

  // 8. Schon während der Aufnahme wird umgewandelt, Stücke ergeben einen Text
  await mock('reset');
  ({ page, context } = await open('?chunk=1,4'));
  await ready(page);
  const box = await page.locator('#hold').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForSelector('#hold.rec');
  await wait(6500);
  const during = (await mock('stt-calls')).length;
  assert.ok(during >= 1, `Anfragen vor dem Loslassen: ${during}`);
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('#notes .card')?.textContent.includes('Erkannt') && !document.querySelector('#notes .card.pending'));
  const joined = (await mock('items'))[0].description;
  assert.ok((joined.match(/Erkannt/g) ?? []).length >= 2, joined);
  ok(`Lange Aufnahme: ${during} Anfrage(n) schon vor dem Loslassen, Stücke zu einem Text zusammengefügt`);
  await context.close();

  // 9. Höchstdauer: stoppt von selbst
  await mock('reset');
  ({ page, context } = await open('?maxsec=4&warnsec=2'));
  await ready(page);
  const b2 = await page.locator('#hold').boundingBox();
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2);
  await page.mouse.down();
  await page.waitForSelector('#hold.rec.warn');
  assert.match(await page.textContent('#holdTime'), /^noch \d s$/);
  await page.waitForFunction(() => !document.querySelector('#hold.rec'), null, { timeout: 5000 });
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('Höchstdauer'));
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('#notes .card')?.textContent.includes('Erkannt'));
  ok('Höchstdauer: Countdown, stoppt von selbst, Aufnahme gespeichert');
  await context.close();

  // 10. Spracherkennung fällt aus: Notiz bleibt, wird wiederholt, kommt durch
  await mock('reset');
  ({ page, context } = await open());
  await ready(page);
  await fetch(`${BASE}/__mock/stt-fail?n=1`);
  await holdFor(page, 2000);
  await page.waitForSelector('#notes .card.pending');
  await page.waitForFunction(() => document.querySelector('#notes .card')?.textContent.includes('Erkannt') && !document.querySelector('#notes .card.pending'), null, { timeout: 10000 });
  assert.equal((await mock('items')).length, 1);
  assert.equal((await mock('stt-calls')).length, 2);
  ok('Fehler der Spracherkennung: zweiter Versuch klappt, genau eine Notiz');

  // 11. Verbindung weg: Aufnahme wartet auf Netz und geht danach raus
  await fetch(`${BASE}/__mock/drop?ms=2500`);
  await page.waitForSelector('#status.offline, #status.connecting');
  await holdFor(page, 2000);
  await page.waitForSelector('#notes .card.pending.waiting');
  assert.equal((await mock('items')).length, 1);
  assert.match(await page.textContent('#hint'), /1 Notiz wird noch umgewandelt/);
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 2 && !document.querySelector('#notes .card.pending'), null, { timeout: 20000 });
  assert.equal((await mock('items')).length, 2);
  ok('Verbindung weg: Karte "Wartet auf Netz", nach dem Wiederverbinden Text und Eintrag');
  await context.close();

  // 12. Englisch
  await mock('reset');
  ({ page, context } = await open('', { locale: 'en-GB' }));
  await page.waitForSelector('#hold.idle');
  assert.match(await page.textContent('#holdLabel'), /Hold and speak/);
  assert.equal((await page.textContent('#sendBtn')).trim(), 'Send');
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
  assert.equal(await page.getAttribute('#settingsBtn', 'aria-label'), 'Settings');
  await context.close();
  ok('Englisches Gerät: englische Texte, auch Sprache der Seite und Vorlesetext');

  // 13. Mail raus, Abhaken scheitert, Verbindung bricht ab: nach dem Wiederverbinden wird abgehakt, nichts doppelt
  await mock('reset');
  const due = (min) => { const d = new Date(Date.now() - min * 60000); const p2 = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:00`; };
  for (const [m, text] of [[10, 'Erste'], [5, 'Zweite']]) {
    await fetch(`${BASE}/__mock/add-item?summary=${encodeURIComponent(text)}&due=${encodeURIComponent(due(m))}&description=${encodeURIComponent(`${text}\n\n🎙 4s`)}`);
  }
  ({ page, context } = await open());
  await ready(page);
  await page.waitForFunction(() => document.getElementById('sendBtn').textContent.trim() === 'Alle 2 senden');
  await fetch(`${BASE}/__mock/fail-service?service=update_item&n=2`);
  await page.click('#sendBtn');
  await page.click('#confirmSend');
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('beim nächsten Verbinden'));
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('funker.done')).length), 2);
  assert.equal((await page.textContent('#sendBtn')).trim(), 'Senden');
  await fetch(`${BASE}/__mock/drop?ms=800`);
  await page.waitForSelector('#status.offline, #status.connecting');
  await page.waitForSelector('#status.online', { timeout: 15000 });
  await until(async () => (await (await fetch(`${BASE}/__mock/items`)).json()).every((i) => i.status === 'completed'), 10000);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('funker.done') ?? '[]').length === 0);
  assert.equal((await page.textContent('#sendBtn')).trim(), 'Senden');
  for (const i of await mock('items')) assert.match(i.description, / · ✉ \d{4}-/);
  assert.equal((await mock('calls')).filter((c) => c.domain === 'notify').length, 1);
  await context.close();
  ok('Abhaken scheitert und Verbindung bricht ab: später abgehakt, Notizen bleiben gesendet');

  // 14. Eine Notiz scheitert dauerhaft: die anderen lassen sich trotzdem senden
  await mock('reset');
  await fetch(`${BASE}/__mock/add-item?summary=Fertig&due=${encodeURIComponent(due(3))}&description=${encodeURIComponent('Fertig\n\n🎙 4s')}`);
  await fetch(`${BASE}/__mock/stt-fail?n=99`);
  ({ page, context } = await open('?backoff=100,100,100,100'));
  await ready(page);
  await holdFor(page, 1800);
  await page.waitForSelector('#notes .card.pending.error', { timeout: 15000 });
  assert.equal(await page.isVisible('#hint'), false, 'kein Hinweis "wird noch umgewandelt"');
  await page.click('#sendBtn');
  await page.waitForSelector('#confirmSend');
  assert.match(await page.textContent('.sheet'), /1 Notiz an .* senden\?/);
  assert.match(await page.textContent('.sheet'), /1 Notiz konnte nicht umgewandelt werden und bleibt hier\./);
  await page.click('#confirmSend');
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('1 Notiz an Work Mail gesendet'));
  assert.equal(await cards(page).count(), 1, 'die gescheiterte Karte bleibt');
  await context.close();
  ok('Gescheiterte Notiz sperrt das Senden nicht und bleibt stehen');

  // 15. Aus Merker: Speicherschutz, kein Neuzeichnen bei gleichem Stand, Einstellungen oben, Erscheinungsbild, Cache leeren
  await mock('reset');
  await fetch(`${BASE}/__mock/add-item?summary=Eins&due=${encodeURIComponent(due(4))}&description=${encodeURIComponent('Eins\n\n🎙 3s')}`);
  {
    const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 844 }, permissions: ['microphone'], serviceWorkers: 'block' });
    await context.addInitScript(() => {
      window.__persist = 0;
      if (navigator.storage) navigator.storage.persist = async () => { window.__persist++; return true; };
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await page.goto(APP);
    await ready(page);
    await page.waitForSelector('#notes .tl-item');
    assert.equal(await page.evaluate(() => window.__persist), 1, 'Speicherschutz angefragt');
    assert.equal(await page.evaluate(() => window.__funkerReady), true);
    // Gleicher Stand aus HA: dieselbe Zeile bleibt im DOM
    const row = await page.$('#notes .tl-item');
    await fetch(`${BASE}/__mock/push`);
    await wait(300);
    assert.equal(await row.evaluate((e) => e.isConnected), true, 'kein Neuzeichnen bei gleichem Stand');
    await fetch(`${BASE}/__mock/add-item?summary=Zwei&due=${encodeURIComponent(due(2))}&description=${encodeURIComponent('Zwei\n\n🎙 3s')}`);
    await page.waitForFunction(() => document.querySelectorAll('#notes .tl-item').length === 2);
    // Einstellungen: Verbindung, Adresse, Version oben
    await page.click('#settingsBtn');
    await page.waitForSelector('#settingsView .info');
    assert.match(page.url(), /#\/einstellungen$/);
    assert.equal(await page.isHidden('#notes'), true, 'eigene Seite statt Fenster');
    assert.equal(await page.textContent('#viewTitle'), 'Einstellungen');
    assert.deepEqual(await page.$$eval('.menu-row .menu-title', (els) => els.map((e) => e.textContent)),
      ['Notizen', 'Empfänger', 'Spracherkennung', 'Darstellung', 'Sicherung', 'Cache leeren', 'Abmelden']);
    assert.match(await page.textContent('#menu-liste'), /Funker/);
    assert.match(await page.textContent('#menu-sprache'), /Home Assistant Cloud/);
    const info = await page.textContent('#settingsView .info');
    assert.match(info, /Verbindung\s*Verbunden/);
    assert.match(info, /Home Assistant\s*localhost:8123/);
    const version = (await (await fetch(`${BASE}/local/funker/version.js`)).text()).match(/'([\d.]+)'/)[1];
    assert.match(info, new RegExp(`Version\\s*${version.replace(/\./g, '\\.')}`));
    // Erscheinungsbild: Dunkel fest, bleibt nach Neuladen, Gerät hebt es auf
    await page.click('#menu-darstellung');
    assert.equal(await page.textContent('#viewTitle'), 'Darstellung');
    assert.equal(await page.getAttribute('.seg [data-theme=auto]', 'aria-pressed'), 'true');
    await page.click('.seg [data-theme=dark]');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(20, 18, 29)');
    // Zurück wie die Taste des Geräts: erst Übersicht, dann Notizen
    await page.goBack();
    await page.waitForSelector('#menu-darstellung');
    assert.match(await page.textContent('#menu-darstellung'), /Dunkel/);
    await page.click('#backBtn');
    await page.waitForSelector('#notes', { state: 'visible' });
    await page.reload();
    await ready(page);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark', 'boot.js setzt es vor dem Start');
    assert.equal(await page.getAttribute('meta[name=theme-color][media*=light]', 'content'), '#14121D');
    await page.click('#settingsBtn');
    await page.click('#menu-darstellung');
    await page.click('.seg [data-theme=auto]');
    assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-theme')), false);
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(246, 244, 252)');
    // Cache leeren: nur Funkers Caches, dann neu laden
    await page.evaluate(async () => { await caches.open('funker-alt'); await caches.open('fremd'); });
    await page.click('#backBtn');
    await Promise.all([page.waitForEvent('load'), page.click('#clearCache')]);
    await page.waitForFunction(() => window.__funkerReady);
    await page.waitForSelector('#settingsView .info');
    assert.deepEqual((await page.evaluate(() => caches.keys())).sort(), ['fremd']);
    await context.close();
  }
  ok('Aus Merker: Speicherschutz, kein Neuzeichnen, Einstellungen mit Verbindung und Version, Erscheinungsbild, Cache leeren');

  // 16. Startschutz: App startet nicht, einmal aufräumen und neu laden, dann Meldung mit Knopf
  {
    const context = await browser.newContext({ locale: 'de-DE', serviceWorkers: 'block' });
    let loads = 0;
    await context.route('**/local/funker/app.js', (r) => { loads++; r.fulfill({ contentType: 'text/javascript', body: 'throw new Error("kaputt")' }); });
    const page = await context.newPage();
    await page.goto(APP);
    await page.waitForSelector('#bootError', { timeout: 15000 });
    assert.equal(loads, 2, 'genau ein neuer Versuch');
    assert.match(await page.textContent('#bootError'), /Funker konnte nicht starten\. .*kaputt/);
    assert.match(await page.textContent('#bootError button'), /Zurücksetzen und neu laden/);
    await context.close();
  }
  ok('Startschutz: ein neuer Versuch, dann Meldung mit Knopf statt leerer Seite');

  // 17. Als installierte App: Zoom gesperrt
  {
    const context = await browser.newContext({ locale: 'de-DE', serviceWorkers: 'block', permissions: ['microphone'] });
    await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    const page = await context.newPage();
    await page.goto(APP);
    await page.waitForSelector('#hold');
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('no-zoom')), true);
    assert.match(await page.getAttribute('meta[name=viewport]', 'content'), /maximum-scale=1/);
    assert.equal(await page.evaluate(() => { const e = new Event('gesturestart', { cancelable: true }); document.dispatchEvent(e); return e.defaultPrevented; }), true);
    await context.close();
  }
  ok('Installierte App: kein Zoomen mit zwei Fingern');

  // 18. Update wie in HA: Dateien mit einem Monat Browser-Cache, Ordner verboten.
  // Der Service Worker muss sich trotzdem installieren und die neue Version wirklich frisch holen.
  await mock('reset');
  {
    const context = await browser.newContext({ locale: 'de-DE', serviceWorkers: 'allow', permissions: ['microphone'] });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await page.goto(APP);
    await ready(page);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 }).catch(() => {});
    assert.ok(await page.evaluate(() => navigator.serviceWorker.controller !== null), 'Service Worker installiert und aktiv');
    const before = await page.evaluate(async () => (await import('./version.js')).APP_VERSION);
    await mock('version?v=9.9.9');
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await page.waitForFunction(() => document.getElementById('toast').textContent.includes('Version 9.9.9 verfügbar'), null, { timeout: 15000 });
    await Promise.all([page.waitForEvent('load'), page.click('.toast-action')]);
    await ready(page);
    await page.click('#settingsBtn');
    await page.waitForSelector('#settingsView .info');
    assert.match(await page.textContent('#settingsView .info'), /Version\s*9\.9\.9/, `nach dem Update noch ${before}`);
    await page.click('#backBtn');
    // Ohne Netz startet die App aus dem Service Worker
    await context.setOffline(true);
    await page.reload();
    await page.waitForSelector('#hold');
    await context.setOffline(false);
    await context.close();
    await mock('version?v=');
  }
  ok('Update trotz Browser-Cache von HA: Hinweis, Neu laden, neue Version läuft, auch ohne Netz');

  // 19. Bis zu drei Empfänger mit eigenem Namen, Schnellwahl über Senden. Rot und Rückfrage bei Abmelden und Verwerfen.
  await mock('reset');
  await fetch(`${BASE}/__mock/add-item?summary=Eins&due=${encodeURIComponent(due(4))}&description=${encodeURIComponent('Eins\n\n🎙 3s')}`);
  ({ page, context } = await open('?backoff=100,100,100,100'));
  await ready(page);
  assert.equal(await page.isHidden('#channels'), true, 'mit einem Empfänger keine Auswahl');
  await page.click('#settingsBtn');
  // Abmelden ist rot und fragt nach
  assert.match(await page.getAttribute('#logoutBtn', 'class'), /is-danger/);
  await page.click('#menu-empfaenger');
  await page.waitForSelector('#setNotify0');
  assert.match(page.url(), /#\/einstellungen\/empfaenger$/);
  assert.equal(await page.inputValue('#setNotify0'), 'notify.work_mail', 'alter Empfänger übernommen');
  assert.equal(await page.locator('#setSave').count(), 0, 'speichert sofort, ohne Knopf');
  await page.fill('#setNotifyName0', 'Arbeit');
  await page.selectOption('#setNotify1', 'notify.mobile_app_pixel');
  await page.fill('#setNotifyName1', 'Privat');
  await page.locator('#setNotifyName1').blur();
  await until(async () => {
    const calls = await (await fetch(`${BASE}/__mock/calls`)).json();
    return calls.filter((c) => c.service === 'set_user_data').at(-1)?.data.value.channels?.length === 2;
  }, 10000);
  await page.click('#backBtn');
  assert.match(await page.textContent('#menu-empfaenger'), /Arbeit · Privat/);
  await page.click('#backBtn');
  await page.waitForSelector('#channels:not([hidden])');
  const saved = (await mock('calls')).filter((c) => c.service === 'set_user_data').at(-1).data.value;
  assert.deepEqual(saved.channels, [{ entity: 'notify.work_mail', name: 'Arbeit' }, { entity: 'notify.mobile_app_pixel', name: 'Privat' }]);
  assert.deepEqual(await page.$$eval('#channels .chip', (els) => els.map((e) => [e.textContent, e.getAttribute('aria-pressed')])), [['Arbeit', 'true'], ['Privat', 'false']]);
  await page.click('#channels .chip[data-entity="notify.mobile_app_pixel"]');
  assert.equal(await page.getAttribute('#channels .chip[data-entity="notify.mobile_app_pixel"]', 'aria-pressed'), 'true');
  await page.click('#sendBtn');
  await page.waitForSelector('#confirmSend');
  assert.match(await page.textContent('.sheet-root.open'), /1 Notiz an Privat senden\?/);
  await page.click('#confirmSend');
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('1 Notiz an Privat gesendet'));
  assert.equal((await mock('calls')).find((c) => c.domain === 'notify').entity, 'notify.mobile_app_pixel');
  await page.reload();
  await ready(page);
  await page.waitForSelector('#channels:not([hidden])');
  assert.equal(await page.getAttribute('#channels .chip[data-entity="notify.mobile_app_pixel"]', 'aria-pressed'), 'true', 'Wahl bleibt auf dem Gerät');
  // Reihenfolge ändern: Privat nach oben
  await page.click('#settingsBtn');
  await page.click('#menu-empfaenger');
  await page.waitForSelector('#moveChannel1Up');
  assert.equal(await page.isDisabled('#moveChannel0Up'), true);
  assert.equal(await page.isDisabled('#moveChannel2Down'), true);
  await page.click('#moveChannel1Up');
  assert.equal(await page.inputValue('#setNotifyName0'), 'Privat');
  assert.equal(await page.inputValue('#setNotify0'), 'notify.mobile_app_pixel');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'moveChannel0Down', 'Fokus wandert mit');
  await page.goBack();
  await page.goBack();
  await page.waitForFunction(() => [...document.querySelectorAll('#channels .chip')].map((e) => e.textContent).join() === 'Privat,Arbeit');
  assert.deepEqual((await mock('calls')).filter((c) => c.service === 'set_user_data').at(-1).data.value.channels.map((c) => c.name), ['Privat', 'Arbeit']);
  await wait(300);
  // Abmelden: Rückfrage mit rotem Knopf, Abbrechen meldet nicht ab
  await page.click('#settingsBtn');
  await page.click('#logoutBtn');
  await page.waitForSelector('#confirmOk.danger-fill');
  await page.click('#confirmCancel');
  await wait(300);
  assert.ok(await page.isVisible('#logoutBtn'), 'Abbrechen bleibt auf der Seite');
  await page.click('#backBtn');
  assert.ok(await page.isVisible('#status.online'), 'nicht abgemeldet');
  // Verwerfen einer Aufnahme: Rückfrage, erst dann weg
  await fetch(`${BASE}/__mock/stt-fail?n=99`);
  await holdFor(page, 1800);
  await page.waitForSelector('#notes .card.pending.error', { timeout: 15000 });
  await page.click('#notes .card.pending.error');
  await page.click('#discardBtn');
  await page.waitForSelector('#confirmOk.danger-fill');
  assert.match(await page.textContent('.sheet-root.open'), /nicht rückgängig/);
  await page.click('#confirmCancel');
  await wait(300);
  assert.equal(await page.locator('#notes .card.pending.error').count(), 1, 'Abbrechen behält die Aufnahme');
  await page.click('#notes .card.pending.error');
  await page.click('#discardBtn');
  await page.click('#confirmOk');
  await page.waitForFunction(() => !document.querySelector('#notes .card.pending'));
  await context.close();
  ok('Empfänger: bis zu drei mit Namen, Schnellwahl über Senden, Wahl bleibt. Abmelden und Verwerfen rot mit Rückfrage');

  // 20. Ohne Netz aufnehmen und später senden. Einstellungen als Eintrag in der Liste und als Datei sichern.
  await mock('reset');
  ({ page, context } = await open('?backoff=100,100,100,100'));
  await ready(page);
  // Sicherung liegt als erledigter Eintrag in der Liste und ist keine Notiz
  await until(async () => (await (await fetch(`${BASE}/__mock/items?all=1`)).json()).some((i) => i.summary === 'Funker Einstellungen · Max' && i.status === 'completed'), 10000);
  const backupItem = (await mock('items?all=1')).find((i) => i.summary === 'Funker Einstellungen · Max');
  assert.deepEqual(JSON.parse(backupItem.description).settings.channels, [{ entity: 'notify.work_mail', name: '' }]);
  assert.match(await page.textContent('#notes'), /Noch keine Notizen/);
  assert.equal(await page.textContent('#archiveCount'), '');
  // Ohne Verbindung: aufnehmen, Senden planen
  await fetch(`${BASE}/__mock/drop?ms=5000`);
  await page.waitForSelector('#status.offline, #status.connecting');
  await holdFor(page, 1800);
  await page.waitForSelector('#notes .card.pending.waiting');
  assert.equal(await page.isDisabled('#sendBtn'), false, 'Senden geht auch ohne Netz');
  await page.click('#sendBtn');
  await page.waitForSelector('#confirmOk');
  assert.match(await page.textContent('.sheet-root.open'), /1 Notiz an Work Mail senden, sobald sie umgewandelt ist/);
  await page.click('#confirmOk');
  await page.waitForFunction(() => document.getElementById('sendLabel').textContent === 'Senden geplant');
  assert.equal((await mock('calls')).filter((c) => c.domain === 'notify').length, 0);
  // Nach dem Wiederverbinden: umwandeln, speichern, senden, abhaken
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('1 Notiz an Work Mail gesendet'), null, { timeout: 25000 });
  const sentMails = (await mock('calls')).filter((c) => c.domain === 'notify');
  assert.equal(sentMails.length, 1);
  assert.match(sentMails[0].data.message, /Erkannt/);
  await until(async () => (await (await fetch(`${BASE}/__mock/items`)).json()).every((i) => i.status === 'completed'), 10000);
  assert.notEqual(await page.textContent('#sendLabel'), 'Senden geplant');
  // Geplantes Senden lässt sich aufheben
  await fetch(`${BASE}/__mock/drop?ms=3000`);
  await page.waitForSelector('#status.offline, #status.connecting');
  await holdFor(page, 1500);
  await page.waitForSelector('#notes .card.pending.waiting');
  await page.click('#sendBtn');
  await page.click('#confirmOk');
  await page.waitForFunction(() => document.getElementById('sendLabel').textContent === 'Senden geplant');
  await page.click('#sendBtn');
  await page.waitForSelector('#confirmOk');
  assert.match(await page.textContent('.sheet-root.open'), /Neue Aufnahmen bleiben für später/);
  await page.click('#confirmOk');
  await page.waitForFunction(() => document.getElementById('sendLabel').textContent !== 'Senden geplant');
  await page.waitForSelector('#status.online', { timeout: 15000 });
  await page.waitForFunction(() => !document.querySelector('#notes .card.pending'), null, { timeout: 15000 });
  await wait(800);
  assert.equal((await mock('calls')).filter((c) => c.domain === 'notify').length, 1, 'aufgehoben, also keine zweite Mail');
  ok('Ohne Netz: aufnehmen, Senden planen, nach dem Verbinden umgewandelt und gesendet. Plan lässt sich aufheben');

  // Sicherung als Datei herunterladen und wieder laden
  await page.click('#settingsBtn');
  assert.match(await page.textContent('#menu-sichern'), /In der Liste und als Datei/);
  await page.click('#menu-sichern');
  await page.waitForSelector('#backupDownload');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#backupDownload')]);
  assert.match(download.suggestedFilename(), /^funker-einstellungen-\d{4}-\d\d-\d\d\.json$/);
  const fileData = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  assert.equal(fileData.app, 'funker');
  assert.equal(fileData.settings.list, 'todo.funker');
  fileData.settings.channels = [{ entity: 'notify.mobile_app_pixel', name: 'Handy' }];
  await page.setInputFiles('#backupFile', { name: 'sicherung.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fileData)) });
  await page.waitForSelector('.sheet-root.open #confirmOk');
  assert.match(await page.locator('.sheet-root.open').last().textContent(), /ersetzen die jetzigen/);
  await page.click('#confirmOk');
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('Einstellungen übernommen'));
  const savedNow = (await mock('calls')).filter((c) => c.service === 'set_user_data').at(-1).data.value;
  assert.deepEqual(savedNow.channels, [{ entity: 'notify.mobile_app_pixel', name: 'Handy' }]);
  await until(async () => (await (await fetch(`${BASE}/__mock/items?all=1`)).json()).some((i) => i.summary === 'Funker Einstellungen · Max' && i.description.includes('Handy')), 10000);
  // Falsche Datei wird abgelehnt
  await page.setInputFiles('#backupFile', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"foo":1}') });
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('keine Sicherung'));
  await context.close();

  // Einstellungen in HA weg: die App bietet die Sicherung aus der Liste an
  await fetch(`${BASE}/__mock/userdata-clear`);
  ({ page, context } = await open());
  await page.waitForSelector('#confirmOk', { timeout: 15000 });
  assert.match(await page.textContent('.sheet-root.open'), /In der Liste Funker liegen gesicherte Einstellungen/);
  await page.click('#confirmOk');
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('Einstellungen übernommen'));
  assert.deepEqual((await mock('calls')).filter((c) => c.service === 'set_user_data').at(-1).data.value.channels, [{ entity: 'notify.mobile_app_pixel', name: 'Handy' }]);
  assert.equal(await page.locator('#notes .card.setup').count(), 0, 'eingerichtet, kein Hinweis zum Einrichten');
  await context.close();
  ok('Sicherung: als erledigter Eintrag in der Liste, als Datei laden und wiederherstellen, Rückfrage beim Wiederherstellen aus der Liste');

  // 21. Einstellungen gehören dem Benutzer: Name in den Einstellungen, Sicherung je Benutzer, fremde Kopie auf dem Gerät nie hochladen
  await mock('reset');
  const legacy = JSON.stringify({ app: 'funker', saved: '2026-12-01T10:00:00Z', settings: { list: 'todo.funker', channels: [{ entity: 'notify.work_mail', name: '' }], stt: 'stt.home_assistant_cloud', lang: null } });
  await fetch(`${BASE}/__mock/add-item?summary=${encodeURIComponent('Funker Einstellungen')}&description=${encodeURIComponent(legacy)}`);
  ({ page, context } = await open());
  await ready(page);
  // Ältere Sicherung ohne Benutzer wird zur eigenen, kein zweiter Eintrag
  await until(async () => {
    const b = (await (await fetch(`${BASE}/__mock/items?all=1`)).json()).filter((i) => i.summary.startsWith('Funker Einstellungen'));
    return b.length === 1 && b[0].summary === 'Funker Einstellungen · Max' && b[0].status === 'completed';
  }, 10000);
  assert.deepEqual(JSON.parse((await mock('items?all=1'))[0].description).user, { id: 'u1', name: 'Max' });
  await page.click('#settingsBtn');
  await page.waitForSelector('#userName');
  assert.equal(await page.textContent('#userName'), 'Max');
  await page.click('#menu-sichern');
  assert.match(await page.textContent('#settingsView'), /Funker Einstellungen · Max/);
  await page.click('#backBtn');
  await page.click('#backBtn');
  await page.waitForSelector('#notes', { state: 'visible' });
  // Anderer Benutzer auf demselben Gerät, noch ohne Einstellungen
  await fetch(`${BASE}/__mock/user?id=u2&name=Anna`);
  const before = (await mock('calls')).length;
  await page.reload();
  await page.waitForSelector('#status.online');
  await page.waitForSelector('.sheet-root.open #setSave', { timeout: 15000 });
  assert.match(await page.locator('.sheet-root.open').last().textContent(), /^Einrichten/, 'Anna richtet selbst ein');
  assert.doesNotMatch(await page.textContent('body'), /Sicherung gefunden/, 'Maxs Sicherung wird Anna nicht angeboten');
  const annaCalls = (await mock('calls')).slice(before).filter((c) => c.service === 'set_user_data');
  assert.deepEqual(annaCalls, [], 'Maxs Kopie wird nicht für Anna hochgeladen');
  await context.close();
  ok('Benutzer: Name in den Einstellungen, Sicherung je Benutzer, ältere übernommen, fremde Kopie auf dem Gerät nie hochgeladen');

  // 22. Unterseiten speichern sofort: Spracherkennung wechseln, neue Liste anlegen (mit Rückfrage bei offenen Notizen)
  await mock('reset');
  await fetch(`${BASE}/__mock/add-item?summary=Eins&due=${encodeURIComponent(due(4))}&description=${encodeURIComponent('Eins\n\n🎙 3s')}`);
  ({ page, context } = await open());
  await ready(page);
  await page.click('#settingsBtn');
  await page.click('#menu-sprache');
  assert.equal(await page.textContent('#viewTitle'), 'Spracherkennung');
  await page.waitForSelector('#setLang option[value="de-DE"]', { state: 'attached' });
  await page.selectOption('#setLang', 'de-DE');
  await until(async () => (await (await fetch(`${BASE}/__mock/calls`)).json()).filter((c) => c.service === 'set_user_data').at(-1)?.data.value.lang === 'de-DE', 10000);
  // Whisper kennt de-DE nicht: Sprache zurück auf "wie das Gerät", sonst schlägt jede Umwandlung fehl
  await page.selectOption('#setStt', 'stt.faster_whisper');
  await until(async () => {
    const v = (await (await fetch(`${BASE}/__mock/calls`)).json()).filter((c) => c.service === 'set_user_data').at(-1)?.data.value;
    return v?.stt === 'stt.faster_whisper' && v.lang === null;
  }, 10000);
  await page.waitForSelector('#setLang option[value="de"]', { state: 'attached' });
  assert.equal(await page.inputValue('#setLang'), '');
  await page.click('#backBtn');
  assert.match(await page.textContent('#menu-sprache'), /faster-whisper/);
  await page.click('#menu-liste');
  assert.equal(await page.isHidden('#setListCreate'), true);
  await page.selectOption('#setList', '__new__');
  await page.fill('#setListName', 'Zweite');
  await page.click('#setListCreate');
  await page.waitForSelector('.sheet-root.open #confirmOk');
  assert.match(await page.locator('.sheet-root.open').last().textContent(), /1 offene Notiz/);
  await page.click('#confirmOk');
  await until(async () => (await (await fetch(`${BASE}/__mock/calls`)).json()).filter((c) => c.service === 'set_user_data').at(-1)?.data.value.list === 'todo.zweite', 10000);
  await page.waitForFunction(() => document.getElementById('setList').value === 'todo.zweite');
  await page.click('#backBtn');
  assert.match(await page.textContent('#menu-liste'), /Zweite/);
  await page.click('#backBtn');
  await page.waitForFunction(() => /Noch keine Notizen/.test(document.getElementById('notes').textContent), null, { timeout: 10000 });
  await page.click('#settingsBtn');
  // Derselbe Empfänger zweimal: Hinweis, nichts gespeichert
  await page.click('#menu-empfaenger');
  const savesBefore = (await mock('calls')).filter((c) => c.service === 'set_user_data').length;
  await page.selectOption('#setNotify1', 'notify.work_mail');
  await page.waitForSelector('#settingsView .form-error:not([hidden])');
  assert.match(await page.textContent('#settingsView .form-error'), /nur einmal/);
  assert.equal((await mock('calls')).filter((c) => c.service === 'set_user_data').length, savesBefore);
  await page.selectOption('#setNotify1', '');
  await page.waitForSelector('#settingsView .form-error', { state: 'hidden' });
  await page.click('#backBtn');
  // Abmelden vergisst, was dem Benutzer gehört. Erscheinungsbild bleibt.
  await page.evaluate(() => { localStorage.setItem('funker.sendLater', JSON.stringify({ entity: 'notify.work_mail', at: 1 })); localStorage.setItem('funker.channel', 'notify.work_mail'); localStorage.setItem('funker.theme', 'dark'); });
  await page.click('#logoutBtn');
  await page.waitForSelector('#confirmOk.danger-fill');
  await Promise.all([page.waitForEvent('load'), page.click('#confirmOk')]);
  const left = await page.evaluate(() => ['funker.sendLater', 'funker.channel', 'funker.settingsUser', 'funker.theme'].map((k) => localStorage.getItem(k)));
  assert.deepEqual(left.slice(0, 3), [null, null, null], 'Plan, Empfängerwahl und Besitzer weg');
  assert.equal(left[3], 'dark', 'Erscheinungsbild bleibt');
  await context.close();
  ok('Einstellungsseiten: Spracherkennung und neue Liste sofort gespeichert, Sprache passend zur Spracherkennung, Empfänger nur einmal, Abmelden räumt auf');

  // 23. Archiv durchsuchen: Knopf oben oder nach unten ziehen, Filter nach Empfänger
  await mock('reset');
  {
    const day = (h) => { const d = new Date(); d.setHours(h, 0, 0, 0); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(h)}:00:00`; };
    const sent = [['Angebot Kältetechnik prüfen', 'Arbeit', 8], ['Milch kaufen', 'Privat', 9], ['Angebot Fenster einholen', 'Privat', 10], ['Wartung Lüftung anfragen', 'Arbeit', 11]];
    for (const [text, to, hour] of sent) {
      await fetch(`${BASE}/__mock/add-item?${new URLSearchParams({ summary: text, status: 'completed', due: day(hour).replace(' ', 'T'), description: `${text}\n\n🎙 5s · ✉ ${day(hour)} · ${to}` })}`);
    }
  }
  ({ page, context } = await open());
  await ready(page);
  assert.equal(await page.isHidden('#searchBtn'), true, 'Suchknopf nur im Archiv');
  await page.click('#archiveBtn');
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 4);
  assert.equal(await page.isHidden('#search'), true);
  await page.click('#searchBtn');
  await page.waitForSelector('#search:not([hidden])');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'searchInput', 'Feld hat den Fokus');
  await page.fill('#searchInput', 'angebot');
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 2);
  assert.match(await page.textContent('#notes .hint-top'), /2 von 4 Notizen/);
  // Filter: Empfänger in der Reihenfolge, Privat schränkt weiter ein
  assert.deepEqual(await page.$$eval('#tagFilter .chip', (b) => b.map((x) => x.textContent)), ['Alle', 'Arbeit', 'Privat']);
  await page.click('#tagFilter .chip[data-tag="Privat"]');
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 1);
  assert.match(await page.textContent('#notes'), /Angebot Fenster/);
  await page.fill('#searchInput', 'angebot kälte');
  await page.waitForSelector('#notes .empty');
  assert.match(await page.textContent('#notes'), /Keine Treffer/);
  await page.fill('#searchInput', '');
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 2);
  await page.click('#tagFilter .chip[data-tag=""]');
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 4);
  // Schließen setzt alles zurück
  await page.click('#tagFilter .chip[data-tag="Arbeit"]');
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 2);
  await page.click('#searchClose');
  await page.waitForSelector('#search', { state: 'hidden' });
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 4);
  // Nach unten ziehen öffnet die Suche, auch mit dem Finger
  const notesBox = await page.locator("#notes").boundingBox();
  await page.mouse.move(notesBox.x + 200, notesBox.y + 60);
  await page.mouse.down();
  await page.mouse.move(notesBox.x + 200, notesBox.y + 160, { steps: 6 });
  await page.mouse.up();
  await page.waitForSelector('#search:not([hidden])');
  assert.equal(await page.isHidden('.sheet-root.open'), true, 'Ziehen öffnet keine Notiz');
  await page.click('#searchClose');
  await page.waitForSelector('#search', { state: 'hidden' });
  // Ziehen und wieder zurückschieben öffnet nichts
  await page.mouse.move(notesBox.x + 200, notesBox.y + 60);
  await page.mouse.down();
  await page.mouse.move(notesBox.x + 200, notesBox.y + 160, { steps: 6 });
  await page.mouse.move(notesBox.x + 200, notesBox.y + 65, { steps: 6 });
  await page.mouse.up();
  assert.equal(await page.isHidden('#search'), true, 'Zurückgenommenes Ziehen öffnet die Suche nicht');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.sheet-root.open'));
  await page.evaluate(() => {
    const el = document.getElementById('notes');
    const touch = (y) => new Touch({ identifier: 1, target: el, clientX: 200, clientY: y });
    el.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(150)], bubbles: true }));
    el.dispatchEvent(new TouchEvent('touchmove', { touches: [touch(240)], bubbles: true }));
    el.dispatchEvent(new TouchEvent('touchend', { touches: [], bubbles: true }));
  });
  await page.waitForSelector('#search:not([hidden])');
  // Zurück zu den Notizen: Suche zu, Suchknopf weg
  await page.fill('#searchInput', 'milch');
  await page.click('#archiveBtn');
  await page.waitForFunction(() => !/#\/archiv$/.test(location.href));
  assert.equal(await page.isHidden('#search'), true);
  assert.equal(await page.isHidden('#searchBtn'), true);
  await page.click('#archiveBtn');
  await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 4);
  assert.equal(await page.inputValue('#searchInput'), '');
  await context.close();
  ok('Archiv: Suche über Knopf und Ziehen, mehrere Wörter, Filter nach Empfänger, Schließen setzt zurück');

  // 24. Mikrofon nur beim Drücken, ohne Echounterdrückung (sonst Telefonie-Modus auf Android, Musik springt vom Kopfhörer auf den Lautsprecher)
  await mock('reset');
  {
    const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 844 }, permissions: ['microphone'], serviceWorkers: 'block' });
    await context.addInitScript(() => {
      window.__mics = [];
      const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (c) => { const st = await orig(c); window.__mics.push({ c, st }); return st; };
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await page.goto(APP);
    await ready(page);
    await wait(800);
    assert.equal(await page.evaluate(() => window.__mics.length), 0, 'Start öffnet kein Mikrofon');
    assert.equal(await page.textContent('#holdLabel'), 'Gedrückt halten und sprechen');
    await holdFor(page, 1500);
    await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 1, null, { timeout: 15000 });
    const mic = await page.evaluate(() => ({ n: window.__mics.length, ec: window.__mics[0].c.audio.echoCancellation, live: window.__mics[0].st.getAudioTracks()[0].readyState }));
    assert.deepEqual(mic, { n: 1, ec: false, live: 'live' }, 'beim Drücken geöffnet, ohne Echounterdrückung, kurz offen für die nächste Aufnahme');
    // Zweite Aufnahme direkt danach nutzt dasselbe Mikrofon
    await holdFor(page, 1500);
    await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 2, null, { timeout: 15000 });
    assert.equal(await page.evaluate(() => window.__mics.length), 1);
    // Nach der Pause wieder zu
    await page.waitForFunction(() => window.__mics[0].st.getAudioTracks()[0].readyState === 'ended', null, { timeout: 20000 });
    await page.waitForSelector('#hold.idle');
    assert.equal(await page.textContent('#holdLabel'), 'Gedrückt halten und sprechen');
    // Kurz tippen: Mikrofon geht auf, aber keine Aufnahme
    const box = await page.locator('#hold').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await wait(1200);
    assert.equal(await page.locator('#notes .card').count(), 2, 'Tippen nimmt nichts auf');
    assert.equal(await page.isVisible('#hold.rec'), false);
    await context.close();
  }
  ok('Mikrofon: erst beim Drücken, ohne Echounterdrückung, nach 15 s Pause wieder zu');

  // 25. Mikrofon geht langsam auf oder wird abgelehnt
  await mock('reset');
  {
    const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 844 }, permissions: ['microphone'], serviceWorkers: 'block' });
    await context.addInitScript(() => {
      window.__mics = [];
      window.__calls = 0;
      window.__delay = 0;
      window.__deny = false;
      const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (c) => {
        window.__calls++;
        const { __delay: delay, __deny: deny } = window;
        await new Promise((r) => setTimeout(r, delay));
        if (deny) throw new DOMException('nein', 'NotAllowedError');
        const st = await orig(c);
        window.__mics.push(st.getAudioTracks()[0]);
        return st;
      };
      window.__hide = (hidden) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
        document.dispatchEvent(new Event('visibilitychange'));
      };
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await page.goto(APP);
    await ready(page);
    const b = await page.locator('#hold').boundingBox();
    const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    const press = async () => { await page.mouse.move(cx, cy); await page.mouse.down(); };
    const live = () => page.evaluate(() => window.__mics.filter((x) => x.readyState === 'live').length);
    // Abgelehnt: der nächste Druck versucht es wieder
    await page.evaluate(() => { window.__deny = true; });
    await press();
    await page.waitForSelector('#hold.denied');
    await page.mouse.up();
    await page.evaluate(() => { window.__deny = false; });
    await holdFor(page, 1500);
    await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 1, null, { timeout: 15000 });
    // Abgelehnt, in den Einstellungen erlaubt, zurück in die App: Hinweis weg
    await page.evaluate(() => { window.__hide(true); window.__hide(false); window.__deny = true; });
    await press();
    await page.waitForSelector('#hold.denied');
    await page.mouse.up();
    await page.evaluate(() => { window.__deny = false; window.__hide(true); window.__hide(false); });
    await page.waitForSelector('#hold.idle:not(.denied)');
    // App gewechselt, während das Mikrofon aufgeht: es bleibt zu, auch wenn danach neu gedrückt wird
    await page.evaluate(() => { window.__delay = 600; });
    await press();
    await page.evaluate(() => window.__hide(true));
    await page.mouse.up();
    await wait(1000);
    assert.equal(await live(), 0, 'im Hintergrund geht kein Mikrofon auf');
    await page.evaluate(() => window.__hide(false));
    await press();
    await page.evaluate(() => { window.__hide(true); window.__hide(false); });
    await page.mouse.up();
    await holdFor(page, 1200);
    assert.equal(await live(), 1, 'nur ein Mikrofon offen');
    await page.waitForFunction(() => document.querySelectorAll('#notes .card').length === 2, null, { timeout: 15000 });
    // Weggezogen, während das Mikrofon aufgeht: Loslassen verwirft
    await page.evaluate(() => { window.__hide(true); window.__hide(false); });
    await press();
    await page.mouse.move(cx, b.y - 200);
    await page.waitForSelector('#hold.rec.cancel');
    await wait(1300);
    await page.mouse.up();
    await wait(1000);
    assert.equal(await page.locator('#notes .card').count(), 2, 'Weggezogen heißt verworfen');
    await context.close();
  }
  ok('Mikrofon: nach Ablehnung neu versuchen, App-Wechsel beim Öffnen lässt nichts offen, Wegziehen beim Öffnen verwirft');

  // 26. Präparierte Links beim Login: fremder Server, unlesbar, ungültiger Code. Dazu die Content-Security-Policy.
  {
    const EVIL = 'http://localhost:8124';
    const hits = [];
    const evil = require('node:http').createServer((req, res) => {
      hits.push(`${req.method} ${req.url}`);
      req.resume();
      res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'fremd', refresh_token: 'fremd', expires_in: 1800 }));
    });
    await new Promise((resolve) => evil.listen(8124, resolve));
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64');
    const callback = (state) => `?auth_callback=1&code=abc&state=${encodeURIComponent(state)}`;
    await mock('reset');
    ({ page, context } = await open());
    await ready(page);
    const tokens = () => page.evaluate(() => JSON.parse(localStorage.getItem('funker.tokens')));
    const logins = [];
    page.on('request', (r) => { if (r.url().includes('/auth/authorize')) logins.push(r.url()); });
    for (const state of [encode({ hassUrl: EVIL, clientId: `${BASE}/` }), '%%%', Buffer.from('kein json').toString('base64')]) {
      await page.goto(APP + callback(state));
      await ready(page);
      assert.equal((await tokens()).hassUrl, BASE);
      assert.equal((await tokens()).access_token, 'tok');
      assert.ok(!page.url().includes('auth_callback'));
    }
    await page.route('**/auth/token', (route) => route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"invalid_request"}' }), { times: 1 });
    await page.goto(APP + callback(encode({ hassUrl: BASE, clientId: `${BASE}/` })));
    await ready(page);
    assert.equal((await tokens()).access_token, 'tok', 'ungültiger Code meldet nicht ab');
    assert.deepEqual(logins, [], 'kein neuer Login nötig');
    const before = errors.length;
    const blocked = await page.evaluate(async (url) => {
      const script = document.createElement('script');
      script.textContent = 'window.__eingeschleust = true';
      document.body.append(script);
      const reached = await fetch(url).then(() => true, () => false);
      return { inline: window.__eingeschleust === true, reached };
    }, `${EVIL}/daten`);
    await wait(200);
    errors.splice(before); // die beiden gewollten Meldungen der Content-Security-Policy
    assert.deepEqual(blocked, { inline: false, reached: false });
    assert.deepEqual(hits, [], 'der fremde Server wurde gefragt');
    await context.close();
    evil.close();
  }
  ok('Präparierte Links ändern die Anmeldung nicht, die Content-Security-Policy sperrt fremde Skripte und Server');

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('Alle Schritte grün');
})().catch(async (e) => { console.error('FEHLER', e); await browser?.close(); process.exit(1); });
