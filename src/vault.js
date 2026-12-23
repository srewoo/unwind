// The vault: encrypts everything personal at rest, and the optional passcode.
//
// One random AES-GCM data key encrypts conversations, memory, check-ins, profile
// and API keys.
//   No passcode: the data key sits in IndexedDB. This stops casual reading of
//                the profile folder, not someone who can run code as Unwind.
//   Passcode:    the data key is stored only wrapped by a PBKDF2 key derived
//                from the passcode. Without it the data cannot be read, by
//                anyone. There is no recovery; the UI says so.
//
// While unlocked, the key lives in chrome.storage.session: memory only, cleared
// when the browser closes, and shared by the side panel and the window.

import * as idb from './idb.js';

const PBKDF2_ITERATIONS = 600_000; // OWASP guidance for PBKDF2-HMAC-SHA256
const KEY_ID = 'dek';
const LEGACY_KEY_ID = 'aesKey';
export const MIN_PASSCODE = 6;

export class LockedError extends Error {
  constructor() {
    super('Unwind is locked');
    this.name = 'LockedError';
  }
}

/** @type {CryptoKey|null} */
let dataKey = null;

export const b64 = (bytes) => {
  let s = '';
  // Chunked: spreading a large array into fromCharCode overflows the stack.
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const importDataKey = (raw) =>
  crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);

async function encryptWith(key, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  return { iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}
const decryptWith = (key, box) =>
  crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, key, fromB64(box.ct));

async function deriveWrappingKey(passcode, salt, iterations) {
  const base = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(passcode.normalize('NFKC')), 'PBKDF2', false, ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

// ---- state ------------------------------------------------------------------

/** @returns {Promise<{ key: string, at: number }|null>} */
async function readSession() {
  const { vault } = /** @type {Record<string, any>} */ (await chrome.storage.session.get('vault'));
  return vault || null;
}
async function writeSession(raw) {
  await chrome.storage.session.set({ vault: { key: b64(raw), at: Date.now() } });
}

export async function hasPasscode() {
  return !!(await idb.get('crypto', KEY_ID))?.wrapped;
}

/**
 * Open the vault if possible. Creates the data key on first run.
 * @param {number} autoLockMinutes  0 = only when the browser closes
 * @returns {Promise<'open'|'locked'>}
 */
export async function init(autoLockMinutes = 15) {
  dataKey = null;
  let rec = await idb.get('crypto', KEY_ID);
  if (!rec) {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    // Two surfaces can race here on first run: add() keeps the first key, and
    // both then read back the same one.
    await idb.tx('crypto', 'readwrite', (t) => {
      const req = t.objectStore('crypto').add({ id: KEY_ID, key });
      req.onerror = (e) => { e.preventDefault(); e.stopPropagation(); };
    });
    rec = await idb.get('crypto', KEY_ID);
  }
  if (rec.key) {
    dataKey = rec.key;
    return 'open';
  }
  const session = await readSession();
  if (!session?.key || isIdle(session.at, autoLockMinutes)) {
    await chrome.storage.session.remove('vault');
    return 'locked';
  }
  dataKey = await importDataKey(fromB64(session.key));
  return 'open';
}

export function isIdle(lastActiveAt, autoLockMinutes, now = Date.now()) {
  return autoLockMinutes > 0 && now - (lastActiveAt || 0) > autoLockMinutes * 60_000;
}

/** Record activity, so both surfaces share one idle clock. */
export async function touch() {
  const session = await readSession();
  if (session?.key) await chrome.storage.session.set({ vault: { ...session, at: Date.now() } });
}

/** True when the passcode is on and the vault has been idle, or locked elsewhere. */
export async function shouldLock(autoLockMinutes) {
  if (!(await hasPasscode())) return false;
  const session = await readSession();
  return !session?.key || isIdle(session.at, autoLockMinutes);
}

export async function unlock(passcode) {
  const rec = await idb.get('crypto', KEY_ID);
  if (!rec?.wrapped) return true;
  const { salt, iterations, ...box } = rec.wrapped;
  try {
    const raw = new Uint8Array(await decryptWith(await deriveWrappingKey(passcode, fromB64(salt), iterations), box));
    dataKey = await importDataKey(raw);
    await writeSession(raw);
    return true;
  } catch {
    return false; // AES-GCM authentication failed: wrong passcode
  }
}

export async function lock() {
  dataKey = null;
  await chrome.storage.session.remove('vault');
}

export async function setPasscode(passcode) {
  if (!dataKey) throw new LockedError();
  if (!passcode || passcode.length < MIN_PASSCODE) throw new Error(`Use at least ${MIN_PASSCODE} characters.`);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', dataKey));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const box = await encryptWith(await deriveWrappingKey(passcode, salt, PBKDF2_ITERATIONS), raw);
  await writeSession(raw); // before the swap, so the other surface stays open
  await idb.put('crypto', { id: KEY_ID, wrapped: { ...box, salt: b64(salt), iterations: PBKDF2_ITERATIONS } });
}

export async function removePasscode(passcode) {
  if (!(await unlock(passcode))) return false;
  await idb.put('crypto', { id: KEY_ID, key: dataKey });
  await chrome.storage.session.remove('vault');
  return true;
}

/** Forget every key. Whatever was encrypted is unreadable from here on. */
export async function destroy() {
  dataKey = null;
  await chrome.storage.session.remove('vault');
  await idb.clear(['crypto']);
}

// ---- sealing ----------------------------------------------------------------

export const isSealed = (v) => !!v && typeof v === 'object' && v.sealed === 1;

export async function seal(value) {
  if (!dataKey) throw new LockedError();
  const box = await encryptWith(dataKey, new TextEncoder().encode(JSON.stringify(value)));
  return { sealed: 1, ...box };
}

export async function unseal(env) {
  if (!isSealed(env)) return env;
  if (!dataKey) throw new LockedError();
  return JSON.parse(new TextDecoder().decode(await decryptWith(dataKey, env)));
}

// ---- v1 API keys ------------------------------------------------------------

export async function decryptLegacySecret(value) {
  if (!value?.__enc) return typeof value === 'string' ? value : '';
  const rec = await idb.get('crypto', LEGACY_KEY_ID);
  if (!rec?.key) return '';
  try {
    return new TextDecoder().decode(await decryptWith(rec.key, value));
  } catch {
    return '';
  }
}
export const dropLegacyKey = () => idb.del('crypto', LEGACY_KEY_ID);
