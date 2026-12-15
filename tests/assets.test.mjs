// Prüft: Dateien im Service Worker existieren, Versionen stimmen, Übersetzungen sind vollständig.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const app = path.resolve(import.meta.dirname, '../app');
const sw = fs.readFileSync(path.join(app, 'sw.js'), 'utf8');
const version = fs.readFileSync(path.join(app, 'version.js'), 'utf8').match(/'([\d.]+)'/)[1];

assert.equal(sw.match(/CACHE_VERSION\s*=\s*'([\d.]+)'/)[1], version, 'CACHE_VERSION passt nicht zu version.js');
const assets = [...sw.match(/ASSETS\s*=\s*\[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
for (const a of assets) {
  const f = a === './' ? 'index.html' : a.replace(/^\.\//, '');
  assert.ok(fs.existsSync(path.join(app, f)), `fehlt: ${a}`);
}
console.log('OK   Service Worker: Dateien und Version');

const de = JSON.parse(fs.readFileSync(path.join(app, 'locales/de.json'), 'utf8'));
const en = JSON.parse(fs.readFileSync(path.join(app, 'locales/en.json'), 'utf8'));
assert.deepEqual(Object.keys(de).sort(), Object.keys(en).sort(), 'de und en haben verschiedene Schlüssel');
const src = fs.readdirSync(app).filter((f) => f.endsWith('.js') && !['test.js', 'sw.js'].includes(f))
  .map((f) => fs.readFileSync(path.join(app, f), 'utf8')).join('\n');
const base = (k) => k.replace(/_(one|other)$/, '');
const keys = new Set(Object.keys(de).map(base));
for (const m of src.matchAll(/\bt\('([a-z_]+\.[A-Za-z_.]+)'/g)) {
  if (!keys.has(m[1]) && !m[1].endsWith('.')) assert.fail(`Schlüssel fehlt: ${m[1]}`);
}
for (const [k, v] of Object.entries(de)) {
  assert.ok(!/[–—;]/.test(v), `Gedankenstrich oder Semikolon in ${k}`);
}
console.log('OK   Übersetzungen: gleiche Schlüssel, alle benutzten vorhanden, keine Strich-Zeichen');

// Android: dvh ist manchmal zu groß, die untere Leiste wäre dann abgeschnitten
const css = fs.readFileSync(path.join(app, 'style.css'), 'utf8');
const appRule = css.match(/^\.app \{[^}]*\}/m)?.[0] ?? '';
assert.ok(appRule && !/\d+[sdl]?vh/.test(appRule), `.app hängt an vh: ${appRule}`);
console.log('OK   Höhe der App folgt dem sichtbaren Bereich, nicht vh');

// Android färbt die untere Leiste aus dem Manifest: dunkle Farbe wie der dunkle Hintergrund
const manifest = JSON.parse(fs.readFileSync(path.join(app, 'manifest.json'), 'utf8'));
const darkBg = css.match(/--bg:\s*(#[0-9A-Fa-f]{6})[^}]*?\}/g)?.map((m) => m.match(/#[0-9A-Fa-f]{6}/)[0].toUpperCase()) ?? [];
assert.ok(darkBg.includes(manifest.user_preferences?.color_scheme_dark?.theme_color), `dunkle Manifest-Farbe passt nicht zu --bg: ${darkBg}`);
assert.ok(fs.readFileSync(path.join(app, 'index.html'), 'utf8').includes(`content="${manifest.user_preferences.color_scheme_dark.theme_color}" media="(prefers-color-scheme: dark)"`));
console.log('OK   Manifest: dunkle Farbe für Android passt zum Dunkelmodus');
