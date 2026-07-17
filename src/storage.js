// chrome.storage.local layer for settings, keys, profile, mood log (PRD §7.1).
// Keys live here ENCRYPTED at rest (§7.3) and are only ever sent to the provider
// the user selected (FR-2.4). They are never logged or exposed in the UI (masked).

import { encryptSecret, decryptSecret } from './crypto.js';

const DEFAULTS = {
  onboarded: false,
  settings: {
    activeProvider: null, // 'openai' | 'anthropic' | 'gemini' | null (=> Nano)
    keys: {},             // { openai, anthropic, gemini } — stored encrypted
    models: {},           // { openai, anthropic, gemini }
    nanoEnabled: true,
    sttEnabled: true,     // on-device voice input (Whisper)
  },
  profile: {
    name: '',
    tone: 'Gentle & warm',
    focus: [],
    avoid: [],
  },
  memoryEnabled: true,
  sttHintShown: false, // one-time first-tap voice hint
  moods: [],           // [{ id, at, mood, factors, note }] newest-first
  activeConvId: null,  // last active conversation (shared across surfaces, FR-3.6)
  scroll: {},          // { [convId]: scrollTop } — preserved across surfaces
};

async function decryptKeys(keys = {}) {
  const out = {};
  for (const [p, v] of Object.entries(keys)) out[p] = await decryptSecret(v);
  return out;
}
async function encryptKeys(keys = {}) {
  const out = {};
  for (const [p, v] of Object.entries(keys)) out[p] = typeof v === 'string' ? await encryptSecret(v) : v;
  return out;
}

export async function getAll() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  const settings = { ...DEFAULTS.settings, ...(stored.settings || {}) };
  settings.keys = await decryptKeys(settings.keys); // plaintext only in memory
  return {
    ...DEFAULTS,
    ...stored,
    settings,
    profile: { ...DEFAULTS.profile, ...(stored.profile || {}) },
  };
}

// Every settings write goes through here so keys are always encrypted at rest.
async function persistSettings(next) {
  const toStore = { ...next, keys: await encryptKeys(next.keys) };
  await chrome.storage.local.set({ settings: toStore });
  return next;
}

export async function get(key) {
  const all = await getAll();
  return all[key];
}

export async function set(patch) {
  await chrome.storage.local.set(patch);
}

export async function updateSettings(patch) {
  const settings = await get('settings');
  return persistSettings({ ...settings, ...patch });
}

export async function setKey(provider, key, model) {
  const settings = await get('settings');
  const keys = { ...settings.keys, [provider]: key };
  const models = { ...settings.models };
  if (model) models[provider] = model;
  return persistSettings({ ...settings, keys, models, activeProvider: provider });
}

export async function removeKey(provider) {
  const settings = await get('settings');
  const keys = { ...settings.keys };
  const models = { ...settings.models };
  delete keys[provider];
  delete models[provider];
  return persistSettings({
    ...settings,
    keys,
    models,
    activeProvider: settings.activeProvider === provider ? null : settings.activeProvider,
  });
}

// Active conversation + scroll position, shared across surfaces (FR-3.6).
export async function setActive(convId) {
  await set({ activeConvId: convId });
}
export async function setScroll(convId, top) {
  if (!convId) return;
  const scroll = (await get('scroll')) || {};
  scroll[convId] = top;
  await set({ scroll });
}

export async function addMood(entry) {
  const moods = (await get('moods')) || [];
  const record = { id: crypto.randomUUID(), at: new Date().toISOString(), ...entry };
  const next = [record, ...moods].slice(0, 365);
  await set({ moods: next });
  return record;
}

// One-tap full deletion of all local data + keys (FR-2.5, PR-4).
export async function wipeAll() {
  await chrome.storage.local.clear();
}

export function onChange(cb) {
  const handler = (changes, area) => {
    if (area === 'local') cb(changes);
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}

// Masked display of a key (FR-2.4) — never shows the middle.
export function maskKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '•'.repeat(key.length);
  return key.slice(0, 3) + '•'.repeat(16) + key.slice(-4);
}
