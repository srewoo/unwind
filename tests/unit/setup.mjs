// Browser globals for unit tests: IndexedDB and a minimal chrome.storage.
import 'fake-indexeddb/auto';

function area() {
  let data = {};
  const clone = (v) => JSON.parse(JSON.stringify(v)); // chrome.storage is JSON-only
  return {
    get: async (keys) => {
      const list = keys == null ? Object.keys(data) : [].concat(keys);
      return Object.fromEntries(list.filter((k) => k in data).map((k) => [k, clone(data[k])]));
    },
    set: async (patch) => { Object.assign(data, clone(patch)); },
    remove: async (keys) => { for (const k of [].concat(keys)) delete data[k]; },
    clear: async () => { data = {}; },
  };
}
globalThis.chrome = { storage: { local: area(), session: area() } };

/** Raw contents of everything on disk, to prove nothing personal is readable. */
export async function onDisk() {
  const idb = await import('../../src/idb.js');
  const rows = await Promise.all(['conversations', 'messages', 'memory'].map((s) => idb.all(s)));
  return JSON.stringify([rows, await chrome.storage.local.get(null)]);
}
export async function reset() {
  const idb = await import('../../src/idb.js');
  await idb.clear(['conversations', 'messages', 'memory', 'crypto']);
  await chrome.storage.local.clear();
  await chrome.storage.session.clear();
}
