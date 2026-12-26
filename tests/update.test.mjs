// Update-Skript für Home Assistant: installiert, sichert die vorige Version und lässt die Sicherung in Ruhe, wenn es nichts Neues gibt.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const script = join(dirname(fileURLToPath(import.meta.url)), '../ha/funker_update.sh');
const dir = mkdtempSync(join(tmpdir(), 'update-'));
const path = (name) => join(dir, name);
const env = { ...process.env, UPD_URL: `file://${path('src.tar.gz')}`, UPD_TOKEN_FILE: path('token'), UPD_TARGET: path('www/app'), UPD_BACKUP: path('backup'), UPD_WORK: path('work') };
const run = (...args) => {
  const { status, stdout, stderr } = spawnSync('sh', [script, ...args], { env, encoding: 'utf8' });
  return { status, stdout: stdout.trim(), stderr: stderr.trim() };
};
// Legt einen Stand auf "GitHub" ab
const release = (version, { other = version, text = version } = {}) => {
  rmSync(path('repo'), { recursive: true, force: true });
  mkdirSync(path('repo/app/js'), { recursive: true });
  const files = { 'sw.js': `const CACHE_VERSION = '${version}';\n`, 'index.html': '', 'version.js': `export const APP_VERSION = '${other}';\n` };
  for (const [name, content] of Object.entries(files)) writeFileSync(path(`repo/app/${name}`), content);
  writeFileSync(path('repo/app/inhalt.txt'), text);
  execFileSync('tar', ['-czf', path('src.tar.gz'), '-C', dir, 'repo']);
};
const text = (where) => readFileSync(path(`${where}/inhalt.txt`), 'utf8');

try {
  release('1.0.0');
  assert.deepEqual(run(), { status: 0, stdout: 'Funker 1.0.0 installiert', stderr: '' });
  assert.equal(text('www/app'), '1.0.0');
  assert.ok(!existsSync(path('backup')));

  release('1.1.0');
  assert.equal(run().stdout, 'Funker 1.1.0 installiert');
  assert.equal(text('www/app'), '1.1.0');
  assert.equal(text('backup'), '1.0.0');

  // Zweimal gedrückt: die Sicherung bleibt die vorige Version
  assert.deepEqual(run(), { status: 0, stdout: 'Funker 1.1.0 ist schon installiert', stderr: '' });
  assert.equal(text('backup'), '1.0.0');

  // Gleiche Nummer, anderer Inhalt: installiert, Sicherung bleibt
  release('1.1.0', { text: 'nachgebessert' });
  assert.equal(run().status, 0);
  assert.equal(text('www/app'), 'nachgebessert');
  assert.equal(text('backup'), '1.0.0');

  // Nummern passen nicht zusammen oder Download kaputt: nichts ändert sich
  release('1.2.0', { other: '1.1.0' });
  const wrong = run();
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /Version passt nicht/);
  rmSync(path('src.tar.gz'));
  assert.notEqual(run().status, 0);
  assert.equal(text('www/app'), 'nachgebessert');
  assert.equal(text('backup'), '1.0.0');
  assert.ok(!existsSync(path('www/app.new')));
  console.log('OK   Update-Skript: installiert, sichert, lässt die Sicherung bei nichts Neuem in Ruhe');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
