// Settings, profile, check-ins and reply feedback, in chrome.storage.local.
// Everything personal, and the API keys, is sealed by the vault.

import * as vault from './vault.js';
import * as db from './db.js';

/** @typedef {{ name: string, tone: string, support: string, about: string, focus: string[], avoid: string[] }} Profile */
/** @typedef {{ id: string, at: string, mood: string, factors: string[], note: string }} Mood */
/** @typedef {{ at: string, kind: string }} Feedback */
/** @typedef {{ id: string, label: string, effort?: boolean }} Model */
/**
 * @typedef {object} Settings
 * @property {string|null} activeProvider  openai | anthropic | gemini | null (on-device)
 * @property {Record<string, string>} keys       plaintext in memory only
 * @property {Record<string, string>} models     chosen model per provider
 * @property {Record<string, Model[]>} available models each key can use
 * @property {boolean} sttEnabled
 * @property {string} region     '' = detect
 * @property {number} autoLock   minutes; 0 = only when the browser closes
 */

const DEFAULT_SETTINGS = {
  activeProvider: null, keys: {}, models: {}, available: {},
  sttEnabled: true, region: '', autoLock: 15,
};
/** @type {Profile} */
export const DEFAULT_PROFILE = { name: '', tone: 'Gentle & warm', support: 'auto', about: '', focus: [], avoid: [] };

const SEALED = ['profile', 'moods', 'feedback'];
const PLAIN = ['onboarded', 'settings', 'memoryEnabled', 'sttHintShown', 'activeConvId', 'schema'];
const SCHEMA = 2;

/** Stored values are untyped until read through getAll(). */
/** @param {string|string[]} keys @returns {Promise<Record<string, any>>} */
const read = (keys) => chrome.storage.local.get(keys);
const local = () => chrome.storage.local;

/** Auto-lock is needed before the vault opens, so it is readable while locked. */
export async function autoLockMinutes() {
  const { settings } = await read('settings');
  return settings?.autoLock ?? DEFAULT_SETTINGS.autoLock;
}
/** Helplines must be reachable from the lock screen. */
export async function regionSetting() {
  const { settings } = await read('settings');
  return settings?.region || '';
}

export async function getAll() {
  const raw = await read([...PLAIN, ...SEALED]);
  const [profile, moods, feedback] = await Promise.all(SEALED.map((k) => vault.unseal(raw[k])));
  const { keysSealed, ...rest } = raw.settings || {};
  /** @type {Settings} */
  const settings = { ...DEFAULT_SETTINGS, ...rest };
  settings.keys = keysSealed ? await vault.unseal(keysSealed) : await legacyKeys(rest.keys);
  return {
    onboarded: !!raw.onboarded,
    memoryEnabled: raw.memoryEnabled !== false,
    sttHintShown: !!raw.sttHintShown,
    activeConvId: raw.activeConvId || null,
    settings,
    profile: /** @type {Profile} */ ({ ...DEFAULT_PROFILE, ...(profile || {}) }),
    moods: /** @type {Mood[]} */ (moods || []),
    feedback: /** @type {Feedback[]} */ (feedback || []),
  };
}

async function legacyKeys(keys = {}) {
  const out = {};
  for (const [p, v] of Object.entries(keys)) {
    const plain = await vault.decryptLegacySecret(v);
    if (plain) out[p] = plain;
  }
  return out;
}

/** @param {Record<string, unknown>} patch */
export async function set(patch) {
  const out = {};
  for (const [k, v] of Object.entries(patch)) out[k] = SEALED.includes(k) ? await vault.seal(v) : v;
  await local().set(out);
}

/** @param {Partial<Settings>} patch */
export async function updateSettings(patch) {
  const { keys, ...rest } = { ...(await getAll()).settings, ...patch };
  await local().set({ settings: { ...rest, keysSealed: await vault.seal(keys) } });
}

export async function setKey(provider, key, model, available) {
  const { settings } = await getAll();
  await updateSettings({
    activeProvider: provider,
    keys: { ...settings.keys, [provider]: key },
    models: { ...settings.models, [provider]: model },
    available: { ...settings.available, [provider]: available },
  });
}

export async function removeKey(provider) {
  const { settings } = await getAll();
  const without = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== provider));
  const keys = without(settings.keys);
  await updateSettings({
    keys,
    models: without(settings.models),
    available: without(settings.available),
    activeProvider: settings.activeProvider === provider ? Object.keys(keys)[0] || null : settings.activeProvider,
  });
}

export async function addMood(entry) {
  const { moods } = await getAll();
  const record = { id: crypto.randomUUID(), at: new Date().toISOString(), ...entry };
  await set({ moods: [record, ...moods].slice(0, 730) });
  return record;
}
export async function deleteMood(id) {
  const { moods } = await getAll();
  await set({ moods: moods.filter((m) => m.id !== id) });
}

export async function addFeedback(kind) {
  const { feedback } = await getAll();
  await set({ feedback: [{ at: new Date().toISOString(), kind }, ...feedback].slice(0, 40) });
}

/** Bring v1 data (plaintext chats, legacy-encrypted keys) under the vault. */
export async function migrate() {
  const raw = await read(['schema', ...SEALED]);
  if ((raw.schema || 0) >= SCHEMA) return;
  await db.sealPlaintext();
  for (const k of SEALED) if (raw[k] && !vault.isSealed(raw[k])) await set({ [k]: raw[k] });
  await updateSettings({}); // reseals the API keys under the new data key
  await local().remove('scroll');
  await local().set({ schema: SCHEMA });
  await vault.dropLegacyKey(); // last: everything above can be retried without loss
}

/** Delete everything: data, keys, provider access and the cached voice model. */
export async function wipeAll() {
  await db.wipeAll();
  await vault.destroy();
  await local().clear();
  if (typeof caches !== 'undefined') await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
}

/** "sk-••••1234" */
export function maskKey(key) {
  if (!key) return '';
  return key.length <= 12 ? '••••' : `${key.slice(0, 3)}••••${key.slice(-4)}`;
}
