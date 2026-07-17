// Per-provider model catalog + recommended defaults (PRD FR-2.2a, FR-2.2b).
// Single updatable config so new model releases can be tracked without touching
// adapter code. The "recommended" id is auto-selected the moment a key validates.
//
// For providers that expose a models endpoint (OpenAI, Gemini) we query it live
// and intersect with this catalog for friendly labels; Anthropic has no public
// list endpoint from the browser, so we rely on this catalog.

export const CATALOG = {
  openai: {
    label: 'OpenAI',
    recommended: 'gpt-4.1',
    models: [
      { id: 'gpt-4.1', label: 'gpt-4.1' },
      { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini' },
      { id: 'gpt-4o', label: 'gpt-4o' },
      { id: 'gpt-4o-mini', label: 'gpt-4o-mini' },
      { id: 'o4-mini', label: 'o4-mini' },
      { id: 'o3', label: 'o3' },
    ],
  },
  anthropic: {
    label: 'Anthropic (Claude)',
    // Warm, high-quality writing matters most for this product, so the most
    // capable current Claude is the recommended default.
    recommended: 'claude-opus-4-8',
    models: [
      { id: 'claude-opus-4-8', label: 'Claude Opus 4.8' },
      { id: 'claude-sonnet-5', label: 'Claude Sonnet 5' },
      { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' },
    ],
  },
  gemini: {
    label: 'Google Gemini',
    recommended: 'gemini-2.5-flash',
    models: [
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
      { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite' },
      { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
    ],
  },
};

export function recommendedModel(provider) {
  return CATALOG[provider]?.recommended || null;
}

export function catalogModels(provider) {
  return CATALOG[provider]?.models || [];
}
