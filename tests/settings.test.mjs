// Einstellungen ohne Browser: Übernahme alter Werte und Sicherung
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { clean, backupData, parseBackup, isBackupItem, sameSettings, BACKUP_TITLE } = await import('../app/settings.js');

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
