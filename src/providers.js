// Provider adapters. All share one shape:
//   async *stream({ system, persona, context, messages, model, apiKey, signal, effort }) → text
//   async listModels(apiKey) → Model[]   (throws EngineError; doubles as key check)
// Calls go straight from the browser to the provider. Nothing is proxied.

import { parseOpenAIModels, parseAnthropicModels, parseGeminiModels } from './models.js';
import { EngineError } from './errors.js';
import { streamEvents, request, httpError } from './sse.js';

// A ceiling, not a target: length is set by the prompt. It must leave room for
// hidden reasoning, which every provider counts against it. A tight cap here
// makes reasoning models return nothing at all.
const MAX_TOKENS = 8000;

async function getJson(url, headers) {
  const res = await request(url, { headers });
  if (!res.ok) throw await httpError(res);
  return res.json();
}

const openai = {
  async *stream({ system, messages, model, apiKey, signal }) {
    const body = {
      model, stream: true, store: false, max_completion_tokens: MAX_TOKENS,
      messages: [{ role: 'system', content: system }, ...messages],
    };
    const reasoning = /^(o\d|gpt-([5-9]|\d\d))/.test(model);
    const events = streamEvents('https://api.openai.com/v1/chat/completions', {
      headers: { Authorization: `Bearer ${apiKey}` },
      body: reasoning ? { ...body, reasoning_effort: 'low' } : body,
      fallbackBody: reasoning ? body : undefined,
      signal,
    });
    for await (const e of events) {
      if (e.error) throw new EngineError('server', e.error.message);
      const choice = e.choices?.[0];
      if (choice?.delta?.content) yield choice.delta.content;
      if (choice?.finish_reason === 'content_filter') throw new EngineError('refusal');
    }
  },
  async listModels(apiKey) {
    return parseOpenAIModels(await getJson('https://api.openai.com/v1/models', { Authorization: `Bearer ${apiKey}` }));
  },
};

const anthropicHeaders = (apiKey) => ({
  'x-api-key': apiKey,
  'anthropic-version': '2023-06-01',
  'anthropic-dangerous-direct-browser-access': 'true', // required for browser calls
});
const anthropic = {
  async *stream({ system, persona, context, messages, model, apiKey, signal, effort }) {
    // The persona is identical every turn, so it is cached; the rest changes.
    const blocks = persona
      ? [{ type: 'text', text: persona, cache_control: { type: 'ephemeral' } }, ...(context ? [{ type: 'text', text: context }] : [])]
      : system;
    const body = { model, max_tokens: MAX_TOKENS, stream: true, system: blocks, messages };
    const events = streamEvents('https://api.anthropic.com/v1/messages', {
      headers: anthropicHeaders(apiKey),
      body: effort ? { ...body, output_config: { effort } } : body,
      fallbackBody: effort ? body : undefined,
      signal,
    });
    for await (const e of events) {
      if (e.type === 'error') throw new EngineError('server', e.error?.message);
      if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') yield e.delta.text;
      if (e.type === 'message_delta' && e.delta?.stop_reason === 'refusal') throw new EngineError('refusal');
    }
  },
  async listModels(apiKey) {
    return parseAnthropicModels(await getJson('https://api.anthropic.com/v1/models?limit=100', anthropicHeaders(apiKey)));
  },
};

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models';
const gemini = {
  async *stream({ system, messages, model, apiKey, signal }) {
    const events = streamEvents(`${GEMINI}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      headers: { 'x-goog-api-key': apiKey }, // a header, so the key never lands in a URL
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        generationConfig: { maxOutputTokens: MAX_TOKENS },
      },
      signal,
    });
    for await (const e of events) {
      if (e.error) throw new EngineError('server', e.error.message);
      if (e.promptFeedback?.blockReason) throw new EngineError('refusal');
      const c = e.candidates?.[0];
      for (const p of c?.content?.parts || []) if (p.text && !p.thought) yield p.text;
      if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST'].includes(c?.finishReason)) throw new EngineError('refusal');
    }
  },
  async listModels(apiKey) {
    return parseGeminiModels(await getJson(`${GEMINI}?pageSize=200`, { 'x-goog-api-key': apiKey }));
  },
};

// ---- Chrome's on-device model ----------------------------------------------

const NANO_SUPPORTED = ['en', 'es', 'ja', 'de', 'fr'];
function nanoOptions() {
  const own = (globalThis.navigator?.language || 'en').slice(0, 2);
  const languages = [...new Set(['en', ...(NANO_SUPPORTED.includes(own) ? [own] : [])])];
  return { expectedInputs: [{ type: 'text', languages }], expectedOutputs: [{ type: 'text', languages }] };
}
/** The Prompt API is a browser global that type libraries do not know yet. */
const api = () => /** @type {any} */ (globalThis).LanguageModel;

export const NANO = {
  /** @returns {Promise<'available'|'downloadable'|'downloading'|'unavailable'|'unsupported'>} */
  async availability() {
    if (!api()) return 'unsupported';
    try {
      return await api().availability(nanoOptions());
    } catch {
      return 'unavailable';
    }
  },
  /** One-time model download. Needs a click. @param {(fraction: number) => void} onProgress */
  async download(onProgress) {
    const session = await api().create({
      ...nanoOptions(),
      monitor: (m) => m.addEventListener('downloadprogress', (e) => onProgress(e.loaded)),
    });
    session.destroy();
  },
  async *stream({ system, messages, signal }) {
    const session = await api().create({
      ...nanoOptions(), signal,
      initialPrompts: [{ role: 'system', content: system }, ...messages.slice(0, -1)],
    });
    try {
      for await (const chunk of session.promptStreaming(messages[messages.length - 1]?.content ?? '', { signal })) yield chunk;
    } finally {
      session.destroy(); // each session holds model memory until destroyed
    }
  },
};

const PROVIDERS = { openai, anthropic, gemini };
export const getAdapter = (id) => (Object.hasOwn(PROVIDERS, id ?? '') ? PROVIDERS[id] : null);
