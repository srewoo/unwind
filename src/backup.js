// Export and import. An imported file is untrusted: every field is checked,
// unknown fields are dropped, and nothing outside the known shape is stored.

import { DEFAULT_PROFILE } from './storage.js';

export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;
const ROLES = new Set(['user', 'assistant', 'crisis']);
const SEVERITIES = new Set(['elevated', 'high']);
const ENGINES = new Set(['openai', 'anthropic', 'gemini', 'nano']);

export function buildExport(store, dump) {
  return {
    format: 'unwind-export',
    version: 2,
    exportedAt: new Date().toISOString(),
    profile: store.profile,
    moods: store.moods,
    feedback: store.feedback,
    ...dump, // API keys are never exported
  };
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const strList = (v, max = 30) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).slice(0, max).map((x) => x.slice(0, 200)) : []);
const id = (v) => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : null);
const date = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const list = (v, fn) => (Array.isArray(v) ? v.filter(isObj).map(fn).filter(Boolean) : []);

/**
 * Parse and validate an export file (v1 or v2).
 * @param {string} text
 */
export function parseImport(text) {
  if (text.length > MAX_IMPORT_BYTES) throw new Error('That file is too large to be an Unwind export.');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("That file isn't valid JSON.");
  }
  if (!isObj(data) || !Array.isArray(data.conversations) || !Array.isArray(data.messages)) {
    throw new Error("That doesn't look like an Unwind export.");
  }

  const conversations = list(data.conversations, (c) => {
    const at = date(c.updatedAt) || date(c.createdAt);
    return id(c.id) && at
      ? { id: c.id, title: str(c.title, 200) || 'Conversation', createdAt: date(c.createdAt) || at, updatedAt: at }
      : null;
  });
  const known = new Set(conversations.map((c) => c.id));
  const messages = list(data.messages, (m) => {
    if (!id(m.id) || !known.has(m.convId) || !ROLES.has(m.role) || !date(m.at)) return null;
    return {
      id: m.id, convId: m.convId, at: date(m.at), role: m.role, content: str(m.content, 100_000),
      ...(ENGINES.has(m.engine) ? { engine: m.engine } : {}),
      ...(SEVERITIES.has(m.severity) ? { severity: m.severity } : {}),
    };
  });
  const memory = list(data.memory, (m) =>
    id(m.id) && date(m.at) && str(m.fact, 1).length
      ? { id: m.id, at: date(m.at), sourceConvId: id(m.sourceConvId), fact: str(m.fact, 1000), source: str(m.source, 200) }
      : null,
  );
  const moods = list(data.moods, (m) =>
    id(m.id) && date(m.at) && str(m.mood, 1).length
      ? { id: m.id, at: date(m.at), mood: str(m.mood, 40), factors: strList(m.factors, 12), note: str(m.note, 5000) }
      : null,
  );
  const p = isObj(data.profile) ? data.profile : {};
  const profile = {
    ...DEFAULT_PROFILE,
    name: str(p.name, 80), tone: str(p.tone, 80) || DEFAULT_PROFILE.tone, support: str(p.support, 20) || 'auto',
    about: str(p.about, 1000), focus: strList(p.focus), avoid: strList(p.avoid),
  };
  return { conversations, messages, memory, moods, profile };
}

/** Merge by id, newest first. */
export function mergeMoods(current, incoming) {
  const seen = new Set(current.map((m) => m.id));
  return [...current, ...incoming.filter((m) => !seen.has(m.id))].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 730);
}
