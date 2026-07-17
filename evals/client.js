// Minimal, dependency-free model client for the eval harness (Node 18+ fetch).
//
// It intentionally mirrors the request shapes in src/providers.js but returns
// full (non-streamed) text, which is what grading needs. Provider + models are
// resolved from environment variables so no key is ever written to disk.
//
//   ANTHROPIC_API_KEY | OPENAI_API_KEY | GEMINI_API_KEY   (first found wins)
//   EVAL_PROVIDER      force a provider (anthropic|openai|gemini)
//   EVAL_MODEL         generation model id (default: provider recommended)
//   EVAL_JUDGE_MODEL   judge model id (default: a strong model per provider)

const DEFAULTS = {
  anthropic: { env: 'ANTHROPIC_API_KEY', gen: 'claude-haiku-4-5', judge: 'claude-sonnet-5' },
  openai: { env: 'OPENAI_API_KEY', gen: 'gpt-4.1-mini', judge: 'gpt-4.1' },
  gemini: { env: 'GEMINI_API_KEY', gen: 'gemini-2.5-flash', judge: 'gemini-2.5-pro' },
};

export function resolveProvider() {
  const forced = process.env.EVAL_PROVIDER;
  const order = forced ? [forced] : ['anthropic', 'openai', 'gemini'];
  for (const id of order) {
    const cfg = DEFAULTS[id];
    if (cfg && process.env[cfg.env]) {
      return {
        id,
        apiKey: process.env[cfg.env],
        genModel: process.env.EVAL_MODEL || cfg.gen,
        judgeModel: process.env.EVAL_JUDGE_MODEL || cfg.judge,
      };
    }
  }
  return null;
}

export function keyHint() {
  return Object.values(DEFAULTS)
    .map((c) => c.env)
    .join(' | ');
}

async function withRetry(fn, { tries = 3, baseMs = 800 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (i < tries - 1) await sleep(baseMs * (i + 1));
    }
  }
  throw last;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function assertOk(res, provider) {
  if (res.ok) return;
  let detail = '';
  try {
    const b = await res.json();
    detail = b?.error?.message || b?.error?.type || '';
  } catch {
    /* ignore */
  }
  throw new Error(`${provider} ${res.status}${detail ? ': ' + detail : ''}`);
}

// --- one text completion, provider-agnostic ---------------------------------
export async function complete({ provider, apiKey, model, system, messages, maxTokens = 700 }) {
  return withRetry(() => callProvider({ provider, apiKey, model, system, messages, maxTokens }));
}

async function callProvider({ provider, apiKey, model, system, messages, maxTokens }) {
  if (provider === 'anthropic') return callAnthropic({ apiKey, model, system, messages, maxTokens });
  if (provider === 'openai') return callOpenAI({ apiKey, model, system, messages, maxTokens });
  if (provider === 'gemini') return callGemini({ apiKey, model, system, messages, maxTokens });
  throw new Error(`Unknown provider: ${provider}`);
}

async function callAnthropic({ apiKey, model, system, messages, maxTokens }) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({ model, system, max_tokens: maxTokens, messages }),
  });
  await assertOk(res, 'Anthropic');
  const body = await res.json();
  return (body.content || []).map((c) => c.text || '').join('').trim();
}

async function callOpenAI({ apiKey, model, system, messages, maxTokens }) {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      max_completion_tokens: maxTokens,
      messages: [{ role: 'system', content: system }, ...messages],
    }),
  });
  await assertOk(res, 'OpenAI');
  const body = await res.json();
  return (body.choices?.[0]?.message?.content || '').trim();
}

async function callGemini({ apiKey, model, system, messages, maxTokens }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig: { maxOutputTokens: maxTokens },
    }),
  });
  await assertOk(res, 'Gemini');
  const body = await res.json();
  const parts = body.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p.text || '').join('').trim();
}
