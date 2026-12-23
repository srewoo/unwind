import { onDisk, reset } from './setup.mjs';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as vault from '../../src/vault.js';
import * as db from '../../src/db.js';
import * as storage from '../../src/storage.js';
import * as idb from '../../src/idb.js';
import { buildExport, parseImport, mergeMoods } from '../../src/backup.js';

beforeEach(async () => { await reset(); await vault.init(); });

async function fill() {
  const c = await db.createConversation('secret-title');
  await db.addMessage(c.id, 'user', 'secret-message');
  await db.addMemory('secret-fact', { source: 'secret-title' });
  await storage.addMood({ mood: 'Low', factors: ['Work'], note: 'secret-note' });
  await storage.set({ profile: { ...storage.DEFAULT_PROFILE, name: 'secret-name' } });
  await storage.setKey('openai', 'sk-secret-key', 'gpt-4.1', [{ id: 'gpt-4.1', label: 'gpt-4.1' }]);
  return c;
}

test('nothing personal is readable on disk, and it all reads back', async () => {
  const c = await fill();
  assert.doesNotMatch(await onDisk(), /secret/);
  assert.equal((await db.listConversations())[0].title, 'secret-title');
  assert.equal((await db.getMessages(c.id))[0].content, 'secret-message');
  const all = await storage.getAll();
  assert.equal(all.settings.keys.openai, 'sk-secret-key');
  assert.equal(all.profile.name, 'secret-name');
  assert.equal(all.moods[0].note, 'secret-note');
});

test('passcode: locks, refuses a wrong one, opens with the right one', async () => {
  const c = await fill();
  await assert.rejects(vault.setPasscode('123'), /at least 6/);
  await vault.setPasscode('correct horse');
  assert.equal((await idb.get('crypto', 'dek')).key, undefined); // no bare key left
  assert.equal(await vault.init(15), 'open'); // the other surface shares the session
  await vault.lock();
  assert.equal(await vault.init(15), 'locked');
  await assert.rejects(db.listConversations(), vault.LockedError);
  await assert.rejects(storage.getAll(), vault.LockedError);
  assert.equal(await vault.unlock('wrong horse'), false);
  await assert.rejects(db.getMessages(c.id), vault.LockedError);
  assert.equal(await vault.unlock('correct horse'), true);
  assert.equal((await db.getMessages(c.id))[0].content, 'secret-message');
  assert.equal(await vault.removePasscode('nope nope'), false);
  assert.equal(await vault.removePasscode('correct horse'), true);
  assert.equal(await vault.init(15), 'open');
});

test('auto-lock: idle time counts even while every page was closed', async () => {
  await vault.setPasscode('correct horse');
  assert.equal(await vault.shouldLock(15), false);
  const { vault: v } = await chrome.storage.session.get('vault');
  await chrome.storage.session.set({ vault: { ...v, at: Date.now() - 16 * 60_000 } });
  assert.equal(await vault.shouldLock(15), true);
  assert.equal(await vault.shouldLock(0), false);
  assert.equal(await vault.init(15), 'locked');
});

test('v1 data migrates: encrypted in place, keys kept, safe to run twice', async () => {
  const legacy = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, legacy, new TextEncoder().encode('sk-ant-secret')));
  await idb.put('crypto', { id: 'aesKey', key: legacy });
  const at = '2026-07-01T10:00:00.000Z';
  await idb.put('conversations', { id: 'c1', title: 'secret-old', createdAt: at, updatedAt: at, engineLast: 'openai' });
  await idb.put('messages', { id: 'm1', convId: 'c1', role: 'user', content: 'secret-old-msg', engine: null, at });
  await idb.put('memory', { id: 'k1', fact: 'secret-old-fact', source: '', sourceConvId: null, icon: 'moon', at });
  await chrome.storage.local.set({
    onboarded: true, profile: { name: 'secret-sam', tone: 'Playful & light', focus: ['x'], avoid: [] }, moods: [{ id: 'd1', at, mood: 'Low', factors: [], note: 'secret-n' }],
    settings: { activeProvider: 'anthropic', keys: { anthropic: { __enc: 1, iv: vault.b64(iv), ct: vault.b64(ct) } }, models: { anthropic: 'claude-opus-4-8' }, nanoEnabled: true },
  });
  await storage.migrate();
  await storage.migrate();
  assert.doesNotMatch(await onDisk(), /secret/);
  assert.equal(await idb.get('crypto', 'aesKey'), undefined);
  const all = await storage.getAll();
  assert.equal(all.settings.keys.anthropic, 'sk-ant-secret');
  assert.equal(all.settings.models.anthropic, 'claude-opus-4-8');
  assert.equal(all.profile.name, 'secret-sam');
  assert.equal(all.profile.support, 'auto');
  assert.equal(all.onboarded, true);
  assert.equal((await db.getMessages('c1'))[0].content, 'secret-old-msg');
  assert.equal((await db.listMemory())[0].fact, 'secret-old-fact');
});

test('one corrupt row does not hide the rest', async () => {
  const c = await fill();
  await idb.put('messages', { id: 'bad', convId: c.id, at: '2020-01-01T00:00:00.000Z', enc: { sealed: 1, iv: vault.b64(new Uint8Array(12)), ct: vault.b64(new Uint8Array(32)) } });
  const messages = await db.getMessages(c.id);
  assert.equal(messages.length, 2);
  assert.ok(messages[0].damaged);
});

test('messages keep their order, search finds words, deleting takes messages along', async () => {
  const c = await db.createConversation('Work');
  for (let i = 0; i < 20; i++) await db.addMessage(c.id, 'user', `n${i} about my Manager`);
  assert.deepEqual((await db.getMessages(c.id)).map((m) => m.content.split(' ')[0]), Array.from({ length: 20 }, (_, i) => `n${i}`));
  assert.match((await db.search('manager n3')).get(c.id), /n3/);
  assert.equal((await db.search('zebra')).size, 0);
  await db.deleteConversation(c.id);
  assert.equal((await idb.all('messages')).length, 0);
});

test('export leaves keys out; import restores everything into a fresh profile, once', async () => {
  await fill();
  const file = JSON.stringify(buildExport(await storage.getAll(), await db.dump()));
  assert.doesNotMatch(file, /sk-secret/);
  await reset();
  await vault.init();
  const data = parseImport(file);
  assert.equal(await db.restore('conversations', data.conversations), 1);
  assert.equal(await db.restore('messages', data.messages), 1);
  assert.equal(await db.restore('messages', data.messages), 0);
  assert.equal(data.profile.name, 'secret-name');
  assert.equal(mergeMoods(data.moods, data.moods).length, 1);
  assert.equal((await db.search('secret-message')).size, 1);
});

test('import rejects junk and drops anything malformed', () => {
  assert.throws(() => parseImport('nope'), /valid JSON/);
  assert.throws(() => parseImport('{"a":1}'), /Unwind export/);
  const at = '2026-01-01T00:00:00Z';
  const d = parseImport(JSON.stringify({
    conversations: [{ id: 'ok', title: 5, updatedAt: at, evil: 1 }, { id: '"><img>', updatedAt: at }, null],
    messages: [{ id: 'a', convId: 'ok', role: 'user', content: 'hi', at, engine: '<b>' }, { id: 'b', convId: 'ok', role: 'system', content: 'x', at }, { id: 'c', convId: 'other', role: 'user', content: 'x', at }],
    settings: { keys: { openai: 'x' } },
  }));
  assert.deepEqual(d.conversations.map((c) => Object.keys(c).sort().join()), ['createdAt,id,title,updatedAt']);
  assert.deepEqual(d.messages, [{ id: 'a', convId: 'ok', at: new Date(at).toISOString(), role: 'user', content: 'hi' }]);
  assert.ok(!('settings' in d));
});

test('delete everything leaves nothing behind', async () => {
  await fill();
  await storage.wipeAll();
  assert.deepEqual(await chrome.storage.local.get(null), {});
  assert.equal((await idb.all('messages')).length + (await idb.all('crypto')).length, 0);
});
