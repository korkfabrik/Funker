// Symbole in app/ aus design/icon.svg und design/icon-maskable.svg, pixelgenau mit Chromium gerendert.
// Das iPad nimmt 152 oder 167 px, das iPhone 180 px, große Symbole und der App-Wechsler mehr.
// Jede Größe direkt aus dem SVG, damit iOS nichts umrechnen muss und die Streifen scharf bleiben.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const ICONS = [
  ['icon.svg', 'apple-touch-icon.png', 180],
  ['icon.svg', 'apple-touch-icon-152.png', 152],
  ['icon.svg', 'apple-touch-icon-167.png', 167],
  ['icon.svg', 'apple-touch-icon-1024.png', 1024],
  ['icon.svg', 'icon-192.png', 192],
  ['icon.svg', 'icon-512.png', 512],
  ['icon-maskable.svg', 'icon-maskable-512.png', 512],
];

(async () => {
  const browser = await chromium.launch();
  for (const [src, out, size] of ICONS) {
    const svg = fs.readFileSync(path.join(root, 'design', src), 'utf8');
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    await page.screenshot({ path: path.join(root, 'app', out), omitBackground: false });
    await page.close();
    console.log(out, size);
  }
  await browser.close();
})();
