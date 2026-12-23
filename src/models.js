// Which models to offer, and which to pre-select. The list comes live from the
// provider, so a new or retired model needs no release. The catalog is only a
// fallback for keys saved before lists were stored.

/** @typedef {import('./storage.js').Model} Model */

/** @type {Record<string, { label: string, models: Model[] }>} */
export const CATALOG = {
  openai: { label: 'OpenAI', models: [{ id: 'gpt-4.1', label: 'gpt-4.1' }, { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini' }] },
  anthropic: {
    label: 'Anthropic (Claude)',
    models: [
      { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', effort: true },
      { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', effort: true },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', effort: true },
    ],
  },
  gemini: { label: 'Google Gemini', models: [{ id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' }, { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' }] },
};
export const PROVIDER_IDS = Object.keys(CATALOG);
export const isProvider = (id) => Object.hasOwn(CATALOG, id ?? '');

/** @returns {Model[]} */
export function modelsFor(provider, settings) {
  const live = settings.available?.[provider];
  const list = live?.length ? live : CATALOG[provider].models;
  const chosen = settings.models?.[provider];
  // Keep showing a model the person picked even if the list no longer has it.
  return chosen && !list.some((m) => m.id === chosen) ? [{ id: chosen, label: chosen }, ...list] : list;
}

const version = (id) => {
  const [, major, minor] = id.match(/(\d+)(?:[.-](\d{1,2})(?!\d))?/) || [];
  return Number(major || 0) * 100 + Number(minor || 0);
};
const newestFirst = (a, b) => version(b.id) - version(a.id) || a.id.length - b.id.length;

/** The newest general-purpose model in the family that writes well. */
const PREFERRED = {
  openai: [/^gpt-\d+(\.\d+)?$/, /^gpt-\d/],
  anthropic: [/^claude-opus-/, /^claude-sonnet-/, /^claude-/],
  gemini: [/^gemini-[\d.]+-flash$/, /^gemini-[\d.]+-pro$/, /^gemini-/],
};

/** @param {string} provider @param {Model[]} models */
export function recommendedModel(provider, models) {
  for (const re of PREFERRED[provider] || []) {
    const [best] = models.filter((m) => re.test(m.id)).sort(newestFirst);
    if (best) return best.id;
  }
  return models[0]?.id || null;
}

// ---- parsing each provider's list ------------------------------------------

export function parseOpenAIModels(body) {
  return (body?.data || [])
    .map((m) => m?.id)
    .filter((id) => typeof id === 'string' && /^(gpt-\d|o\d)/.test(id))
    .filter((id) => !/audio|realtime|image|transcribe|tts|search|instruct|codex|embedding|deep-research|-pro|\d{4}-\d{2}-\d{2}|-\d{4}$|gpt-3|16k|32k/.test(id))
    .map((id) => ({ id, label: id }))
    .sort(newestFirst);
}

export function parseAnthropicModels(body) {
  return (body?.data || [])
    .filter((m) => typeof m?.id === 'string' && (m.lifecycle ?? 'active') !== 'retired')
    .map((m) => ({ id: m.id, label: m.display_name || m.id, effort: !!m.capabilities?.effort?.supported }));
}

export function parseGeminiModels(body) {
  return (body?.models || [])
    .filter((m) => m?.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => ({ id: String(m.name || '').replace('models/', ''), label: m.displayName || m.name }))
    .filter((m) => /^gemini-\d/.test(m.id) && !/tts|image|embedding|live|audio|robotics|computer|exp|-\d{3}$|\d{2}-\d{2}$|\d{2}-\d{4}$/.test(m.id))
    .sort(newestFirst);
}

/** Guess the provider from a pasted key. Null when the prefix is not telling. */
export function providerFromKey(key) {
  if (/^sk-ant-/.test(key)) return 'anthropic';
  if (/^sk-/.test(key)) return 'openai';
  if (/^AIza/.test(key)) return 'gemini';
  return null;
}
