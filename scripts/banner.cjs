// Banner für die README aus design/banner.html: docs/banner-de.png und docs/banner-en.png.
// Vorher npm run screenshots, denn das Banner zeigt die Bilder aus docs/screenshots.
const path = require('path');
const { chromium } = require('playwright');

(async () => {
  const root = path.join(__dirname, '..');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1.5 });
  for (const lang of ['de', 'en']) {
    await page.goto('file://' + path.join(root, 'design', 'banner.html') + '?lang=' + lang);
    await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
    const file = path.join(root, 'docs', `banner-${lang}.png`);
    await page.screenshot({ path: file });
    console.log('Banner', file);
  }
  await browser.close();
})();
