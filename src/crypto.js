// Encrypt API keys at rest in chrome.storage.local (PRD §7.3, defense-in-depth).
//
// A random AES-GCM key is generated once and stored in IndexedDB as a
// NON-EXTRACTABLE CryptoKey — it cannot be read back as raw bytes, so a dump of
// storage.local (ciphertext) can't be decrypted without running inside this
// extension's origin. This is meaningful hardening, not a hardware enclave:
// anything running as the extension can still use the key, as it must to reach
// the provider the user chose.

import * as db from './db.js';

let cached = null;

async function getKey() {
  if (cached) return cached;
  const rec = await db.getCryptoKey();
  if (rec?.key) {
    cached = rec.key;
    return cached;
  }
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  await db.setCryptoKey(key);
  cached = key;
  return key;
}

const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function encryptSecret(plain) {
  if (!plain || typeof plain !== 'string') return plain;
  const key = await getKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain));
  return { __enc: 1, iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}

export async function decryptSecret(value) {
  if (!value || !value.__enc) return value; // plaintext or empty — pass through
  try {
    const key = await getKey();
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(value.iv) }, key, fromB64(value.ct));
    return new TextDecoder().decode(pt);
  } catch {
    return ''; // key rotated/lost — treat as no key rather than crash
  }
}
