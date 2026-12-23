// Chooses the engine: the active provider, then Chrome's on-device model.
// Fallback only ever goes towards MORE privacy, and is always reported.

import { assemble, SUPPORT_SIGNAL } from './prompt.js';
import { getAdapter, NANO } from './providers.js';
import { modelsFor, isProvider } from './models.js';
import { EngineError } from './errors.js';

/** @param {import('./storage.js').Settings} settings */
function hosted(settings) {
  const id = settings.activeProvider;
  if (!id || !isProvider(id) || !settings.keys?.[id] || !settings.models?.[id]) return null;
  const model = settings.models[id];
  const effort = !!modelsFor(id, settings).find((m) => m.id === model)?.effort;
  return { id, adapter: getAdapter(id), apiKey: settings.keys[id], model, effort };
}

const toEngineError = (e) => (e instanceof EngineError ? e : new EngineError('server', e?.message));

/** Background completion with a caller-supplied prompt. Null if nothing answered. */
export async function complete({ system, messages, settings, timeoutMs = 45_000 }) {
  const signal = AbortSignal.timeout(timeoutMs);
  const collect = async (gen) => {
    let out = '';
    for await (const d of gen) out += d;
    return out.trim() || null;
  };
  const h = hosted(settings);
  try {
    if (h) {
      return await collect(h.adapter.stream({ system, messages, model: h.model, apiKey: h.apiKey, signal, effort: h.effort ? 'low' : undefined }));
    }
    if ((await NANO.availability()) === 'available') return await collect(NANO.stream({ system, messages, signal }));
  } catch {
    /* background work: the conversation goes on without it */
  }
  return null;
}

/**
 * Remove the support signal from a stream, reporting it once. Text is held back
 * only while it could still turn out to be the token.
 * @param {AsyncIterable<string>} stream
 * @param {() => void} onSignal
 */
export async function* stripSignal(stream, onSignal) {
  let held = '';
  let started = false;
  let seen = false;
  for await (const delta of stream) {
    held += delta;
    if (held.includes(SUPPORT_SIGNAL)) {
      held = held.replaceAll(SUPPORT_SIGNAL, '');
      if (!seen) onSignal();
      seen = true;
    }
    let keep = 0;
    for (let n = Math.min(SUPPORT_SIGNAL.length - 1, held.length); n > 0; n--) {
      if (SUPPORT_SIGNAL.startsWith(held.slice(-n))) { keep = n; break; }
    }
    let out = held.slice(0, held.length - keep);
    held = held.slice(held.length - keep);
    if (!started) out = out.trimStart();
    if (out) { started = true; yield out; }
  }
  if (held) yield held;
}

/**
 * Stream a reply.
 * @param {object} o
 * @param {{role: string, content: string}[]} o.history
 * @param {string} o.personalization
 * @param {import('./storage.js').Settings} o.settings
 * @param {(e: { id: string, failed?: import('./errors.js').ErrorKind }) => void} o.onEngine
 *   called once, before the first text; `failed` says why the provider was skipped
 * @param {() => void} o.onSupportSignal
 * @param {AbortSignal} o.signal
 * @param {boolean} [o.brief]
 * @param {string} [o.mode]
 * @param {string} [o.summary]
 * @param {boolean} [o.cardShown]
 * @throws {EngineError} if nothing could answer, or a reply broke off midway
 */
export async function* respond({ settings, onEngine, onSupportSignal, signal, ...context }) {
  const h = hosted(settings);
  /** @type {EngineError} */
  let failure = new EngineError('none');

  if (h) {
    const { system, persona, context: extra, messages } = assemble({ ...context, engine: 'hosted' });
    const effort = h.effort ? (context.brief ? 'low' : 'medium') : undefined;
    let produced = false;
    try {
      const raw = h.adapter.stream({ system, persona, context: extra, messages, model: h.model, apiKey: h.apiKey, signal, effort });
      for await (const delta of stripSignal(raw, onSupportSignal)) {
        if (!produced) onEngine({ id: h.id });
        produced = true;
        yield delta;
      }
      if (produced) return;
      failure = new EngineError('empty');
    } catch (e) {
      if (signal.aborted) return;
      failure = toEngineError(e);
      if (produced) throw failure;
    }
  }

  // Only when already downloaded: a multi-gigabyte download is never a surprise.
  if ((await NANO.availability()) === 'available') {
    const { system, messages } = assemble({ ...context, engine: 'nano' });
    let produced = false;
    try {
      for await (const delta of NANO.stream({ system, messages, signal })) {
        if (!produced) onEngine({ id: 'nano', failed: h ? failure.kind : undefined });
        produced = true;
        yield delta;
      }
      if (produced) return;
    } catch (e) {
      if (signal.aborted) return;
      if (produced) throw toEngineError(e);
      if (!h) failure = toEngineError(e);
    }
  }
  if (!signal.aborted) throw failure;
}
