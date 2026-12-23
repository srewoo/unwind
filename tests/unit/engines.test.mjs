import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { respond, stripSignal } from '../../src/router.js';
import { getAdapter } from '../../src/providers.js';
import { recommendedModel, parseOpenAIModels, parseAnthropicModels, parseGeminiModels, providerFromKey, modelsFor } from '../../src/models.js';
import { kindFromStatus } from '../../src/errors.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; delete globalThis.LanguageModel; });

const sse = (...events) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { status: 200 });
const fail = (status, message) => new Response(JSON.stringify({ error: { message } }), { status });
const collect = async (gen) => { let s = ''; for await (const d of gen) s += d; return s; };
const chunks = async function* (...parts) { yield* parts; };
const settings = (provider, model, extra = {}) => ({ activeProvider: provider, keys: { [provider]: 'k' }, models: { [provider]: model }, available: {}, ...extra });
const ask = (s, over = {}) => {
  const seen = { engines: [], signals: 0 };
  const gen = respond({ history: [{ role: 'user', content: 'hi' }], personalization: '', settings: s, signal: new AbortController().signal, onEngine: (e) => seen.engines.push(e), onSupportSignal: () => seen.signals++, ...over });
  return { gen, seen };
};
const claude = (text) => ({ type: 'content_block_delta', delta: { type: 'text_delta', text } });
const nano = (text) => { globalThis.LanguageModel = { availability: async () => 'available', create: async () => ({ async *promptStreaming() { yield text; }, destroy() { nano.destroyed = true; } }) }; };

test('the support signal is stripped wherever chunks split it, and reported once', async () => {
  let n = 0;
  assert.equal(await collect(stripSignal(chunks('[[sup', 'port]]', ' Hey.'), () => n++)), 'Hey.');
  assert.equal(n, 1);
  assert.equal(await collect(stripSignal(chunks('a [', '[b]] c'), () => n++)), 'a [[b]] c');
  assert.equal(await collect(stripSignal(chunks('ends with ['), () => n++)), 'ends with [');
  assert.equal(n, 1);
});

test('Claude: streams text, caches the persona, leaves room for thinking', async () => {
  let body;
  globalThis.fetch = async (_url, init) => { body = JSON.parse(init.body); return sse(claude('[[support]] Hel'), claude('lo')); };
  const { gen, seen } = ask(settings('anthropic', 'claude-opus-5-6'), { brief: true });
  assert.equal(await collect(gen), 'Hello');
  assert.deepEqual(seen, { engines: [{ id: 'anthropic' }], signals: 1 });
  assert.equal(body.system[0].cache_control.type, 'ephemeral');
  assert.equal(body.output_config.effort, 'low');
  assert.ok(body.max_tokens >= 4000);
});

test('a rejected optional parameter is retried without it', async () => {
  const bodies = [];
  globalThis.fetch = async (_url, init) => { bodies.push(JSON.parse(init.body)); return bodies.length === 1 ? fail(400, 'Unsupported parameter: reasoning_effort') : sse({ choices: [{ delta: { content: 'ok' } }] }); };
  assert.equal(await collect(ask(settings('openai', 'gpt-5.2')).gen), 'ok');
  assert.ok('reasoning_effort' in bodies[0] && !('reasoning_effort' in bodies[1]));
});

test('Gemini: the key travels in a header, never the URL', async () => {
  let url, headers;
  globalThis.fetch = async (u, init) => { url = u; headers = init.headers; return sse({ candidates: [{ content: { parts: [{ text: 'hidden', thought: true }, { text: 'yo' }] } }] }); };
  assert.equal(await collect(ask(settings('gemini', 'gemini-2.5-flash')).gen), 'yo');
  assert.doesNotMatch(url, /key=/);
  assert.equal(headers['x-goog-api-key'], 'k');
});

test('a rejected key falls back to on-device and says why', async () => {
  globalThis.fetch = async () => fail(401, 'invalid x-api-key');
  nano('local');
  const { gen, seen } = ask(settings('anthropic', 'claude-opus-5-6'));
  assert.equal(await collect(gen), 'local');
  assert.deepEqual(seen.engines, [{ id: 'nano', failed: 'auth' }]);
  assert.equal(nano.destroyed, true);
});
test('with nothing to fall back to, the reason is thrown, not written as a reply', async () => {
  globalThis.fetch = async () => fail(429, 'slow down');
  await assert.rejects(collect(ask(settings('openai', 'gpt-4.1')).gen), { kind: 'rate' });
  await assert.rejects(collect(ask({ activeProvider: null, keys: {}, models: {}, available: {} }).gen), { kind: 'none' });
});
test('a refusal is reported, and stopping is silent', async () => {
  globalThis.fetch = async () => sse({ type: 'message_delta', delta: { stop_reason: 'refusal' } });
  await assert.rejects(collect(ask(settings('anthropic', 'claude-opus-5-6')).gen), { kind: 'refusal' });
  const abort = new AbortController();
  abort.abort();
  globalThis.fetch = async (_u, i) => { i.signal.throwIfAborted(); };
  assert.equal(await collect(ask(settings('openai', 'gpt-4.1'), { signal: abort.signal }).gen), '');
});
test('error kinds', () => {
  assert.equal(kindFromStatus(429, 'You exceeded your current quota'), 'quota');
  assert.equal(kindFromStatus(400, 'API key not valid. Please pass a valid API key.'), 'auth');
  assert.equal(kindFromStatus(404), 'model');
  assert.equal(kindFromStatus(503), 'server');
});

test('model lists: chat models only, newest recommended', () => {
  const openai = parseOpenAIModels({ data: ['gpt-4.1', 'gpt-5.2', 'gpt-5.2-mini', 'gpt-5.2-2026-01-01', 'gpt-4o-audio-preview', 'text-embedding-3-large', 'whisper-1', 'gpt-3.5-turbo'].map((id) => ({ id })) });
  assert.deepEqual(openai.map((m) => m.id), ['gpt-5.2', 'gpt-5.2-mini', 'gpt-4.1']);
  assert.equal(recommendedModel('openai', openai), 'gpt-5.2');
  const claudes = parseAnthropicModels({ data: [
    { id: 'claude-fable-5-2', display_name: 'Claude Fable 5.2' }, { id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', capabilities: { effort: { supported: true } } },
    { id: 'claude-opus-4-8' }, { id: 'claude-opus-4', lifecycle: 'retired' }] });
  assert.equal(recommendedModel('anthropic', claudes), 'claude-opus-5-6');
  assert.equal(claudes.find((m) => m.id === 'claude-opus-5-6').effort, true);
  assert.ok(!claudes.some((m) => m.id === 'claude-opus-4'));
  const gem = parseGeminiModels({ models: ['gemini-2.5-flash', 'gemini-3.1-flash', 'gemini-3.1-flash-lite', 'gemini-3.1-pro', 'gemini-2.5-flash-image', 'embedding-001'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) });
  assert.equal(recommendedModel('gemini', gem), 'gemini-3.1-flash');
});
test('key prefixes and a chosen model that left the list', () => {
  assert.equal(providerFromKey('sk-ant-x'), 'anthropic');
  assert.equal(providerFromKey('sk-proj-x'), 'openai');
  assert.equal(providerFromKey('AIzaX'), 'gemini');
  assert.equal(providerFromKey('hello'), null);
  assert.equal(modelsFor('openai', settings('openai', 'gpt-old'))[0].id, 'gpt-old');
});
test('every adapter can list models', () => { for (const p of ['openai', 'anthropic', 'gemini']) assert.equal(typeof getAdapter(p).listModels, 'function'); });
