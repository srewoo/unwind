// Conversations, messages and memory, encrypted at rest through the vault.
// Only ids and timestamps are stored in the clear, for lookup and ordering.

import * as idb from './idb.js';
import { seal, unseal, isSealed, LockedError } from './vault.js';

/** @typedef {{ id: string, title: string, createdAt: string, updatedAt: string, summary?: string, summaryThrough?: string, mode?: string }} Conversation */
/** @typedef {{ id: string, convId: string, at: string, role: string, content: string, engine?: string|null, severity?: import('./crisis.js').Severity, interrupted?: boolean, feedback?: string }} Message */
/** @typedef {{ id: string, at: string, sourceConvId?: string|null, fact: string, source?: string }} Memory */

const CLEAR_FIELDS = ['id', 'convId', 'at', 'createdAt', 'updatedAt', 'sourceConvId'];
const UNREADABLE = { content: '(This message could not be read.)', title: '(Unreadable)', fact: '(Unreadable)', role: 'assistant', damaged: true };

async function pack(record) {
  const clear = {};
  const secret = {};
  for (const [k, v] of Object.entries(record)) (CLEAR_FIELDS.includes(k) ? clear : secret)[k] = v;
  return { ...clear, enc: await seal(secret) };
}

async function unpack(row) {
  if (!row) return undefined;
  if (!isSealed(row.enc)) return row; // v1 plaintext, until migrate() reaches it
  const { enc, ...clear } = row;
  try {
    return { ...clear, ...(await unseal(enc)) };
  } catch (e) {
    if (e instanceof LockedError) throw e;
    return { ...clear, ...UNREADABLE }; // one bad row must not hide the rest
  }
}
const unpackAll = (rows) => Promise.all(rows.map(unpack));

async function patchRow(store, id, patch) {
  const row = await unpack(await idb.get(store, id));
  if (!row || row.damaged) return undefined;
  const next = { ...row, ...patch };
  await idb.put(store, await pack(next));
  return next;
}

// Strictly increasing, so a message and the card after it never tie.
let lastStamp = 0;
function stamp() {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return new Date(lastStamp).toISOString();
}
const byAt = (a, b) => (a.at || '').localeCompare(b.at || '');

// ---- conversations ----------------------------------------------------------

/** @returns {Promise<Conversation>} */
export async function createConversation(title = 'New conversation') {
  const now = stamp();
  const conv = { id: crypto.randomUUID(), title, createdAt: now, updatedAt: now };
  await idb.put('conversations', await pack(conv));
  return conv;
}

/** @returns {Promise<Conversation[]>} */
export async function listConversations() {
  const rows = await unpackAll(await idb.all('conversations'));
  return rows.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export const updateConversation = (id, patch) => patchRow('conversations', id, patch);

export async function deleteConversation(id) {
  const ids = (await idb.byIndex('messages', 'convId', id)).map((m) => m.id);
  await idb.tx(['messages', 'conversations'], 'readwrite', (t) => {
    ids.forEach((m) => t.objectStore('messages').delete(m));
    t.objectStore('conversations').delete(id);
  });
}

// ---- messages ---------------------------------------------------------------

/** @returns {Promise<Message>} */
export async function addMessage(convId, role, content, extra = {}) {
  const msg = { id: crypto.randomUUID(), convId, at: stamp(), role, content, ...extra };
  await idb.put('messages', await pack(msg));
  await updateConversation(convId, { updatedAt: msg.at });
  return msg;
}

export const updateMessage = (id, patch) => patchRow('messages', id, patch);
export const deleteMessages = (ids) => idb.delMany('messages', ids);

/** @returns {Promise<Message[]>} */
export async function getMessages(convId) {
  return (await unpackAll(await idb.byIndex('messages', 'convId', convId))).sort(byAt);
}

/**
 * Conversations whose title or messages contain every word of the query.
 * Everything is encrypted, so this decrypts and scans in memory.
 * @returns {Promise<Map<string, string>>} conversation id → matching snippet
 */
export async function search(query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = new Map();
  if (!words.length) return found;
  const has = (s) => words.every((w) => (s || '').toLowerCase().includes(w));
  for (const c of await listConversations()) if (has(c.title)) found.set(c.id, '');
  for (const m of await unpackAll(await idb.all('messages'))) {
    if (m.role !== 'crisis' && has(m.content) && !found.get(m.convId)) found.set(m.convId, snippet(m.content, words[0]));
  }
  return found;
}

function snippet(text, word) {
  const at = Math.max(0, text.toLowerCase().indexOf(word) - 24);
  return (at ? '…' : '') + text.slice(at, at + 80).replace(/\s+/g, ' ').trim() + (at + 80 < text.length ? '…' : '');
}

// ---- memory -----------------------------------------------------------------

/** @returns {Promise<Memory>} */
export async function addMemory(fact, { source = '', sourceConvId = null } = {}) {
  const item = { id: crypto.randomUUID(), at: stamp(), sourceConvId, fact, source };
  await idb.put('memory', await pack(item));
  return item;
}
/** @returns {Promise<Memory[]>} newest first */
export async function listMemory() {
  return (await unpackAll(await idb.all('memory'))).sort((a, b) => byAt(b, a));
}
export const updateMemory = (id, patch) => patchRow('memory', id, patch);
export const deleteMemory = (id) => idb.del('memory', id);

// ---- whole-database operations ----------------------------------------------

const DATA_STORES = ['conversations', 'messages', 'memory'];

export async function dump() {
  const [conversations, messages, memory] = await Promise.all(
    DATA_STORES.map(async (s) => unpackAll(await idb.all(s))),
  );
  return { conversations, messages: messages.sort(byAt), memory };
}

/** Add rows whose ids are not already present. Returns how many were added. */
export async function restore(store, rows) {
  const existing = new Set((await idb.all(store)).map((r) => r.id));
  const fresh = rows.filter((r) => !existing.has(r.id));
  await idb.putMany(store, await Promise.all(fresh.map(pack)));
  return fresh.length;
}

/** Encrypt any rows v1 left in plaintext. Safe to run twice or be interrupted. */
export async function sealPlaintext() {
  for (const store of DATA_STORES) {
    const plain = (await idb.all(store)).filter((r) => !isSealed(r.enc));
    if (plain.length) await idb.putMany(store, await Promise.all(plain.map(pack)));
  }
}

export const wipeAll = () => idb.clear(DATA_STORES);
