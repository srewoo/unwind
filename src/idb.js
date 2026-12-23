// Raw IndexedDB access. db.js layers encryption and domain logic on top.

const DB_NAME = 'unwind';
const DB_VERSION = 2;

/** @type {Promise<IDBDatabase>|null} */
let dbPromise = null;

/** @returns {Promise<IDBDatabase>} */
function connect() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of ['conversations', 'messages', 'memory', 'crypto']) {
        if (db.objectStoreNames.contains(name)) continue;
        const store = db.createObjectStore(name, { keyPath: 'id' });
        if (name === 'messages') store.createIndex('convId', 'convId', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Let another page upgrade or delete the database, then reconnect.
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

/**
 * Run `fn` in one transaction. Resolves after commit with the result of the
 * request `fn` returns, if any.
 * @param {string|string[]} stores
 * @param {'readonly'|'readwrite'} mode
 * @param {(tx: IDBTransaction) => (IDBRequest|void)} fn
 * @returns {Promise<any>}
 */
export async function tx(stores, mode, fn) {
  const db = await connect();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    const req = fn(t);
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const get = (store, id) => tx(store, 'readonly', (t) => t.objectStore(store).get(id));
export const put = (store, value) => tx(store, 'readwrite', (t) => t.objectStore(store).put(value));
export const del = (store, id) => tx(store, 'readwrite', (t) => t.objectStore(store).delete(id));
export const all = (store) => tx(store, 'readonly', (t) => t.objectStore(store).getAll());
export const byIndex = (store, index, key) =>
  tx(store, 'readonly', (t) => t.objectStore(store).index(index).getAll(key));

export const putMany = (store, values) =>
  tx(store, 'readwrite', (t) => { values.forEach((v) => t.objectStore(store).put(v)); });
export const delMany = (store, ids) =>
  tx(store, 'readwrite', (t) => { ids.forEach((id) => t.objectStore(store).delete(id)); });
export const clear = (stores) =>
  tx(stores, 'readwrite', (t) => { stores.forEach((s) => t.objectStore(s).clear()); });
