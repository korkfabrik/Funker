// Einstellungen ohne Browser: Übernahme alter Werte und Sicherung
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { clean, backupData, parseBackup, isBackupItem, sameSettings, BACKUP_TITLE, backupTitle, backupOwner, ownBackup } = await import('../app/settings.js');

const s = { list: 'todo.funker', channels: [{ entity: 'notify.a', name: 'Arbeit' }], stt: 'stt.cloud', lang: null };
assert.deepEqual(clean({ list: 'todo.x', notify: 'notify.alt', stt: 'stt.y' }).channels, [{ entity: 'notify.alt', name: '' }]);
console.log('OK   Alter Empfänger wird übernommen');

const data = backupData(s);
assert.equal(data.app, 'funker');
assert.deepEqual(parseBackup(JSON.stringify(data)), s);
assert.equal(parseBackup('kein json'), null);
assert.equal(parseBackup(JSON.stringify({ app: 'merker', settings: s })), null);
assert.equal(parseBackup(JSON.stringify({ app: 'funker', settings: { list: 'todo.funker' } })), null, 'unvollständig');
assert.equal(parseBackup(JSON.stringify({ app: 'funker', settings: { ...s, channels: [{ entity: 'light.x', name: 'x' }] } })), null, 'nur notify');
console.log('OK   Sicherung: lesen, fremde und unvollständige Dateien abgelehnt');

assert.ok(isBackupItem({ summary: BACKUP_TITLE, description: JSON.stringify(data) }));
assert.ok(!isBackupItem({ summary: BACKUP_TITLE, description: 'Eine Notiz\n\n🎙 3s' }));
assert.ok(!isBackupItem({ summary: '14.12. 09:15 · Funker Einstellungen', description: '{}' }));
assert.ok(sameSettings(s, { ...s }));
assert.ok(!sameSettings(s, { ...s, channels: [{ entity: 'notify.a', name: 'Privat' }] }));
console.log('OK   Sicherung in der Liste erkannt, Notizen nicht');

// Je Benutzer eine Sicherung
const stephan = { id: 'u1', name: 'Stephan' };
const anna = { id: 'u2', name: 'Anna' };
const item = (u, title) => ({ uid: title, summary: title, description: JSON.stringify(backupData(s, u)) });
const mine = item(stephan, backupTitle('Stephan'));
const hers = item(anna, backupTitle('Anna'));
const old = item(null, BACKUP_TITLE);
assert.equal(backupTitle('Stephan'), 'Funker Einstellungen · Stephan');
assert.deepEqual(backupOwner(mine.description), stephan);
assert.equal(backupOwner(old.description), null);
assert.ok(isBackupItem(mine) && isBackupItem(hers) && isBackupItem(old));
assert.equal(ownBackup([hers, old, mine], stephan), mine, 'eigene zuerst');
assert.equal(ownBackup([hers, old], stephan), old, 'sonst die ältere ohne Benutzer');
assert.equal(ownBackup([hers], stephan), null, 'nie die eines anderen');
console.log('OK   Sicherung je Benutzer: eigene, sonst ältere, nie fremde');

// Kopie auf dem Gerät gehört einem Benutzer: für einen anderen nicht hochladen
const settingsMod = await import('../app/settings.js');
settingsMod.setSettings(s);
const uploads = [];
const fakeHa = (user, remote = null) => ({ user, getUserData: async () => remote, setUserData: async (k, v) => uploads.push([user.id, v]) });
await settingsMod.loadRemote(fakeHa(stephan));
assert.equal(uploads.length, 1, 'eigene Kopie wird hochgeladen, wenn HA nichts hat');
await settingsMod.loadRemote(fakeHa(anna));
assert.equal(uploads.length, 1, 'für Anna nichts hochgeladen');
assert.equal(settingsMod.isConfigured(), false, 'Anna startet ohne Stephans Einstellungen');
console.log('OK   Kopie auf dem Gerät: nie für einen anderen Benutzer hochgeladen');

// Benutzer unbekannt (Abfrage gescheitert): die Kopie auf dem Gerät nicht hochladen
{
  const m = await import('../app/settings.js');
  m.setSettings(s);
  const ups = [];
  await m.loadRemote({ user: null, getUserData: async () => null, setUserData: async (k, v) => ups.push(v) });
  assert.equal(ups.length, 0, 'ohne bekannten Benutzer nichts hochgeladen');
  m.forgetDevice();
  assert.equal(m.isConfigured(), false);
  assert.equal(globalThis.localStorage.getItem('funker.settings'), null);
  console.log('OK   Ohne bekannten Benutzer kein Hochladen, Abmelden vergisst die Kopie');
}
