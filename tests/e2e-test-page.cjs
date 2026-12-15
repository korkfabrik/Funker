// Testseite: Anmeldung, Mikrofon (simuliert), Gedrückthalten, Abbrechen, drei Wege zur Spracherkennung.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const BASE = 'http://localhost:8123';
const APP = `${BASE}/local/funker/test.html`;
const SHOTS = path.join(__dirname, '.shots');
fs.mkdirSync(SHOTS, { recursive: true });
const ok = (name) => console.log('OK  ', name);

(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 844 }, permissions: ['microphone'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

  await page.goto(APP);
  await page.waitForFunction(() => document.getElementById('info').textContent.includes('verbunden'));
  assert.ok(!page.url().includes('auth_callback'), 'Adresse muss nach dem Login bereinigt sein');
  assert.ok((await page.textContent('#info')).includes('2026.12.2'));
  assert.equal(await page.inputValue('#stt'), 'stt.home_assistant_cloud');
  await page.waitForFunction(() => document.getElementById('lang').value === 'de-DE');
  assert.equal(await page.getAttribute('#toApp', 'href'), 'index.html');
  ok('Anmeldung, HA-Version, Cloud-Spracherkennung vorausgewählt, Sprache de-DE');

  await page.click('#micOpen');
  await page.waitForFunction(() => !document.getElementById('hold').disabled);
  ok('Mikrofon geöffnet, Halteknopf aktiv');

  await page.locator('#hold').scrollIntoViewIfNeeded();
  const box = await page.locator('#hold').boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  // Zu kurz: wird verworfen
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.waitForTimeout(400);
  await page.mouse.up();
  await page.waitForFunction(() => document.getElementById('report').value.includes('verworfen'));
  assert.ok(await page.locator('#result').isHidden());
  ok('Aufnahme unter 1 s wird verworfen');

  // Wegziehen: Abbruch
  await page.mouse.down();
  await page.waitForTimeout(1300);
  await page.mouse.move(cx, box.y - 200);
  assert.ok(await page.locator('#hold.cancel').count() === 1);
  await page.mouse.up();
  await page.waitForFunction(() => document.getElementById('report').value.includes('abgebrochen'));
  assert.ok(await page.locator('#result').isHidden());
  ok('Wegziehen bricht ab');

  // Richtige Aufnahme von gut 3 s
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.waitForFunction(() => document.getElementById('hold').classList.contains('rec'));
  await page.waitForTimeout(3200);
  await page.mouse.up();
  await page.waitForSelector('#result:not([hidden])');
  const recinfo = await page.textContent('#recinfo');
  const sec = Number(recinfo.match(/\(([\d.]+) s\)/)[1]);
  assert.ok(sec > 2.5 && sec < 4.5, recinfo);
  ok(`Aufnahme ${sec} s`);

  await page.click('#runAll');
  await page.waitForFunction(() => document.querySelectorAll('#modes .mode').length === 3 && !document.getElementById('runAll').disabled, null, { timeout: 15000 });
  const report = await page.inputValue('#report');
  assert.match(report, /A: am Stück: \d+ Wörter gesamt, 0 Fehler/);
  assert.match(report, /C: Stücke an Sprechpausen: \d+ Wörter gesamt, 0 Fehler/);
  const calls = await (await fetch(`${BASE}/__mock/stt-calls`)).json();
  assert.equal(calls.length, 3);
  for (const c of calls) {
    assert.ok(c.riff, 'WAV mit RIFF-Kopf');
    assert.equal(c.header, 'format=wav; codec=pcm; sample_rate=16000; bit_rate=16; channel=1; language=de-DE');
    assert.ok(Math.abs(c.sec - sec) < 0.3, `Länge ${c.sec} statt ${sec}`);
  }
  ok('Drei Wege, je ein Aufruf, WAV 16 kHz mit richtigem Kopf');
  await page.screenshot({ path: `${SHOTS}/test-page.png`, fullPage: true });

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('Alle Schritte grün');
})().catch((e) => { console.error('FEHLER', e); process.exit(1); });
