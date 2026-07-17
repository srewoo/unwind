// Provider adapter layer (PRD §6.3). Every adapter normalizes to the same shape:
//
//   async *stream({ system, messages, model, apiKey, signal }) -> yields text deltas
//   async validate(apiKey) -> { ok, models?, error? }
//
// so the router and UI stay provider-agnostic. All network calls go
// browser -> chosen provider directly. Nothing is proxied; no key is bundled.

import { catalogModels } from './models.js';

// --- shared SSE reader -------------------------------------------------------
async function* sseLines(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n');
    buffer = parts.pop();
    for (const line of parts) {
      const trimmed = line.trim();
      if (trimmed) yield trimmed;
    }
  }
  if (buffer.trim()) yield buffer.trim();
}

function dataPayload(line) {
  return line.startsWith('data:') ? line.slice(5).trim() : null;
}

async function assertOk(res, provider) {
  if (res.ok) return;
  let detail = '';
  try {
    const body = await res.json();
    detail = body?.error?.message || body?.error?.type || '';
  } catch {
    /* ignore parse errors — never leak raw body */
  }
  const msg = detail ? `${provider}: ${detail}` : `${provider}: request failed (${res.status})`;
  throw new ProviderError(msg, res.status);
}

export class ProviderError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
  }
}

// --- OpenAI ------------------------------------------------------------------
const openai = {
  id: 'openai',
  async *stream({ system, messages, model, apiKey, signal, maxTokens = 1024 }) {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        stream: true,
        max_completion_tokens: maxTokens,
        messages: [{ role: 'system', content: system }, ...messages],
      }),
    });
    await assertOk(res, 'OpenAI');
    for await (const line of sseLines(res)) {
      const data = dataPayload(line);
      if (!data || data === '[DONE]') continue;
      try {
        const delta = JSON.parse(data)?.choices?.[0]?.delta?.content;
        if (delta) yield delta;
      } catch {
        /* skip malformed chunk */
      }
    }
  },
  async validate(apiKey) {
    try {
      const res = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) {
        await assertOk(res, 'OpenAI');
      }
      const body = await res.json();
      const ids = new Set((body.data || []).map((m) => m.id));
      const models = catalogModels('openai').filter((m) => ids.has(m.id));
      return { ok: true, models: models.length ? models : catalogModels('openai') };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },
};

// --- Anthropic ---------------------------------------------------------------
const anthropic = {
  id: 'anthropic',
  headers(apiKey) {
    return {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      // Required for direct browser-to-Anthropic calls.
      'anthropic-dangerous-direct-browser-access': 'true',
    };
  },
  async *stream({ system, messages, model, apiKey, signal, maxTokens = 1024 }) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal,
      headers: this.headers(apiKey),
      body: JSON.stringify({
        model,
        system,
        max_tokens: maxTokens,
        stream: true,
        // No temperature: sampling params are rejected on current Claude models.
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
      }),
    });
    await assertOk(res, 'Anthropic');
    for await (const line of sseLines(res)) {
      const data = dataPayload(line);
      if (!data) continue;
      try {
        const evt = JSON.parse(data);
        if (evt.type === 'content_block_delta' && evt.delta?.type === 'text_delta') {
          yield evt.delta.text;
        }
      } catch {
        /* skip malformed chunk */
      }
    }
  },
  async validate(apiKey) {
    try {
      // No public list endpoint from the browser; do a minimal message call.
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: this.headers(apiKey),
        body: JSON.stringify({
          model: 'claude-haiku-4-5',
          max_tokens: 1,
          messages: [{ role: 'user', content: 'hi' }],
        }),
      });
      if (!res.ok) await assertOk(res, 'Anthropic');
      return { ok: true, models: catalogModels('anthropic') };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },
};

// --- Google Gemini -----------------------------------------------------------
const gemini = {
  id: 'gemini',
  async *stream({ system, messages, model, apiKey, signal, maxTokens = 1024 }) {
    const url =
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent` +
      `?alt=sse&key=${encodeURIComponent(apiKey)}`;
    const contents = messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
    const res = await fetch(url, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { maxOutputTokens: maxTokens },
      }),
    });
    await assertOk(res, 'Gemini');
    for await (const line of sseLines(res)) {
      const data = dataPayload(line);
      if (!data) continue;
      try {
        const parts = JSON.parse(data)?.candidates?.[0]?.content?.parts || [];
        for (const p of parts) if (p.text) yield p.text;
      } catch {
        /* skip malformed chunk */
      }
    }
  },
  async validate(apiKey) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
      );
      if (!res.ok) await assertOk(res, 'Gemini');
      const body = await res.json();
      const available = new Set(
        (body.models || []).map((m) => (m.name || '').replace('models/', '')),
      );
      const models = catalogModels('gemini').filter((m) => available.has(m.id));
      return { ok: true, models: models.length ? models : catalogModels('gemini') };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },
};

// --- Gemini Nano (on-device) -------------------------------------------------
// The Prompt API asks callers to declare the languages they will use so it can
// attest output safety; without it Chrome logs a quality/safety warning. We are
// an English-only persona today, so declare English in and out. (Widen this list
// if/when the persona is localized — the API supports de/en/es/fr/ja.)
const NANO_LANGS = ['en'];
const NANO_LANG_OPTS = {
  expectedInputs: [{ type: 'text', languages: NANO_LANGS }],
  expectedOutputs: [{ type: 'text', languages: NANO_LANGS }],
};

const nano = {
  id: 'nano',
  // Chrome's built-in Prompt API. States: available|downloadable|downloading|unavailable.
  async availability() {
    if (typeof LanguageModel === 'undefined') return 'unsupported';
    try {
      // Declare languages here too — availability() is itself a LanguageModel
      // request, and Chrome warns about an unspecified output language otherwise.
      return await LanguageModel.availability(NANO_LANG_OPTS);
    } catch {
      // Older builds may not accept options on availability(); fall back cleanly.
      try {
        return await LanguageModel.availability();
      } catch {
        return 'unsupported';
      }
    }
  },
  // Trigger the one-time on-device model download, reporting progress (0..1).
  async download(onProgress) {
    if (typeof LanguageModel === 'undefined') {
      throw new ProviderError('On-device AI is not supported in this browser.', 0);
    }
    const session = await LanguageModel.create({
      ...NANO_LANG_OPTS,
      monitor(m) {
        m.addEventListener('downloadprogress', (e) => onProgress?.(e.loaded));
      },
    });
    session.destroy?.();
    return true;
  },
  async *stream({ system, messages, signal }) {
    if (typeof LanguageModel === 'undefined') {
      throw new ProviderError('On-device AI is not available on this device.', 0);
    }
    // Nano takes a single system prompt + turn history via initialPrompts.
    const initialPrompts = [{ role: 'system', content: system }];
    const history = messages.slice(0, -1);
    for (const m of history) {
      initialPrompts.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content });
    }
    const last = messages[messages.length - 1];
    const session = await LanguageModel.create({ ...NANO_LANG_OPTS, initialPrompts });
    const stream = session.promptStreaming(last?.content ?? '', { signal });
    let prev = '';
    for await (const chunk of stream) {
      // Some Chrome builds stream cumulative text, others deltas — normalize.
      if (chunk.startsWith(prev)) {
        const delta = chunk.slice(prev.length);
        prev = chunk;
        if (delta) yield delta;
      } else {
        prev += chunk;
        yield chunk;
      }
    }
  },
};

export const PROVIDERS = { openai, anthropic, gemini };
export const NANO = nano;

export function getAdapter(id) {
  return PROVIDERS[id] || null;
}
