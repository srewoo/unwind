// IndexedDB layer for conversations, messages, and long-term memory (PRD §7.1).
// Larger, structured, on-device data. Nothing here is ever transmitted.

const DB_NAME = 'unwind';
const DB_VERSION = 2;

let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('conversations')) {
        db.createObjectStore('conversations', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('messages')) {
        const s = db.createObjectStore('messages', { keyPath: 'id' });
        s.createIndex('convId', 'convId', { unique: false });
      }
      if (!db.objectStoreNames.contains('memory')) {
        db.createObjectStore('memory', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('crypto')) {
        db.createObjectStore('crypto', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const os = t.objectStore(store);
        const out = fn(os);
        t.oncomplete = () => resolve(out.result ?? out);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

function getAllFrom(store, indexName, key) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, 'readonly');
        const src = indexName ? t.objectStore(store).index(indexName) : t.objectStore(store);
        const req = key !== undefined ? src.getAll(key) : src.getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

// --- conversations -----------------------------------------------------------
export async function createConversation(title = 'New conversation') {
  const now = new Date().toISOString();
  const conv = { id: crypto.randomUUID(), title, createdAt: now, updatedAt: now };
  await tx('conversations', 'readwrite', (os) => os.put(conv));
  return conv;
}

export async function listConversations() {
  const all = await getAllFrom('conversations');
  return all.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export async function getConversation(id) {
  return tx('conversations', 'readonly', (os) => os.get(id));
}

export async function renameConversation(id, title) {
  const conv = await getConversation(id);
  if (!conv) return;
  conv.title = title;
  conv.updatedAt = new Date().toISOString();
  await tx('conversations', 'readwrite', (os) => os.put(conv));
}

export async function touchConversation(id, patch = {}) {
  const conv = await getConversation(id);
  if (!conv) return;
  Object.assign(conv, patch, { updatedAt: new Date().toISOString() });
  await tx('conversations', 'readwrite', (os) => os.put(conv));
}

export async function deleteConversation(id) {
  const msgs = await getMessages(id);
  await tx('messages', 'readwrite', (os) => {
    msgs.forEach((m) => os.delete(m.id));
    return { result: true };
  });
  await tx('conversations', 'readwrite', (os) => os.delete(id));
}

// --- messages ----------------------------------------------------------------
export async function addMessage(convId, role, content, engine) {
  const msg = {
    id: crypto.randomUUID(),
    convId,
    role,
    content,
    engine: engine || null,
    at: new Date().toISOString(),
  };
  await tx('messages', 'readwrite', (os) => os.put(msg));
  await touchConversation(convId, engine ? { engineLast: engine } : {});
  return msg;
}

export async function updateMessage(id, patch) {
  const msg = await tx('messages', 'readonly', (os) => os.get(id));
  if (!msg) return;
  Object.assign(msg, patch);
  await tx('messages', 'readwrite', (os) => os.put(msg));
}

export async function getMessages(convId) {
  const all = await getAllFrom('messages', 'convId', convId);
  return all.sort((a, b) => (a.at || '').localeCompare(b.at || ''));
}

export async function deleteMessage(id) {
  await tx('messages', 'readwrite', (os) => os.delete(id));
}

export async function clearMessages(convId) {
  const msgs = await getMessages(convId);
  await tx('messages', 'readwrite', (os) => {
    msgs.forEach((m) => os.delete(m.id));
    return { result: true };
  });
}

// --- crypto key (for encrypting API keys at rest) ---------------------------
export async function getCryptoKey() {
  return tx('crypto', 'readonly', (os) => os.get('aesKey'));
}
export async function setCryptoKey(key) {
  await tx('crypto', 'readwrite', (os) => os.put({ id: 'aesKey', key }));
}

// --- memory ------------------------------------------------------------------
export async function addMemory(fact, { source, sourceConvId, icon } = {}) {
  const item = {
    id: crypto.randomUUID(),
    fact,
    source: source || '',
    sourceConvId: sourceConvId || null,
    icon: icon || 'briefcase',
    at: new Date().toISOString(),
  };
  await tx('memory', 'readwrite', (os) => os.put(item));
  return item;
}

export async function listMemory() {
  const all = await getAllFrom('memory');
  return all.sort((a, b) => (b.at || '').localeCompare(a.at || ''));
}

export async function updateMemory(id, patch) {
  const item = await tx('memory', 'readonly', (os) => os.get(id));
  if (!item) return;
  Object.assign(item, patch);
  await tx('memory', 'readwrite', (os) => os.put(item));
}

export async function deleteMemory(id) {
  await tx('memory', 'readwrite', (os) => os.delete(id));
}

// --- storage hygiene (NFR-6) -------------------------------------------------
export async function counts() {
  const [convs, msgs, mem] = await Promise.all([
    listConversations(),
    getAllFrom('messages'),
    listMemory(),
  ]);
  return { conversations: convs.length, messages: msgs.length, memory: mem.length };
}

// Keep the most recent `keep` conversations; delete the rest (with their messages).
export async function pruneConversations(keep = 50) {
  const all = await listConversations();
  const remove = all.slice(keep);
  for (const c of remove) await deleteConversation(c.id);
  return remove.length;
}

// --- export / wipe -----------------------------------------------------------
export async function exportAll() {
  return {
    conversations: await listConversations(),
    messages: await getAllFrom('messages'),
    memory: await listMemory(),
  };
}

export async function wipeAll() {
  const db = await open();
  await Promise.all(
    ['conversations', 'messages', 'memory'].map(
      (store) =>
        new Promise((resolve, reject) => {
          const t = db.transaction(store, 'readwrite');
          t.objectStore(store).clear();
          t.oncomplete = resolve;
          t.onerror = () => reject(t.error);
        }),
    ),
  );
}
