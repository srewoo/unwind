// Provider fallback router (PRD §5.5, §13).
//
//   active BYOK provider -> (on error/timeout/no key) -> Gemini Nano
//     -> (if unavailable) -> graceful degraded guidance
//
// Fallback is always transparent: the caller is told which engine answered
// (FR-3.4, FR-5.2), and we never silently downgrade privacy expectations.

import { assemble } from './prompt.js';
import { getAdapter, NANO } from './providers.js';

/**
 * Non-streaming utility completion using the same fallback chain, but with a
 * caller-supplied system prompt (used for memory distillation — never the
 * persona). Returns the full text, or null if no engine could answer.
 * Runs quietly in the background; failures are swallowed.
 */
export async function complete({ system, messages, settings, timeoutMs = 20000 }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const collect = async (gen) => {
    let out = '';
    for await (const d of gen) out += d;
    return out;
  };
  try {
    const provider = settings.activeProvider;
    const key = provider ? settings.keys?.[provider] : null;
    const model = provider ? settings.models?.[provider] : null;
    if (provider && key && model) {
      try {
        const text = await collect(
          getAdapter(provider).stream({ system, messages, model, apiKey: key, signal: ctrl.signal }),
        );
        if (text.trim()) return text;
      } catch {
        /* fall through to Nano */
      }
    }
    if (settings.nanoEnabled !== false) {
      const state = await NANO.availability();
      if (state === 'available') {
        try {
          const text = await collect(NANO.stream({ system, messages, signal: ctrl.signal }));
          if (text.trim()) return text;
        } catch {
          /* give up quietly */
        }
      }
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const HOSTED_LABELS = {
  openai: (m) => `via OpenAI ${m}`,
  anthropic: (m) => `via Anthropic ${m}`,
  gemini: (m) => `via Google ${m}`,
};

/**
 * Stream a reply, resolving the engine per the fallback chain.
 *
 * @returns async generator of text deltas. Engine transparency is reported
 *          through opts.onEngine({ id, label, private: bool }).
 */
export async function* respond({ history, personalization, settings, onEngine, signal, brief = false }) {
  const provider = settings.activeProvider;
  const key = provider ? settings.keys?.[provider] : null;
  const model = provider ? settings.models?.[provider] : null;
  // Tighter cap for acute-overwhelm turns so the reply stays short and steadying;
  // roomy default otherwise (also lets a normal supportive reply breathe).
  const maxTokens = brief ? 220 : 1024;

  // 1. Try the active BYOK provider, if configured.
  if (provider && key && model) {
    const adapter = getAdapter(provider);
    const { system, messages } = assemble({ history, personalization, engine: 'hosted', brief });
    let produced = false;
    try {
      const stream = adapter.stream({ system, messages, model, apiKey: key, signal, maxTokens });
      for await (const delta of stream) {
        if (!produced) {
          produced = true;
          onEngine?.({ id: provider, label: HOSTED_LABELS[provider](model), private: false });
        }
        yield delta;
      }
      if (produced) return;
      // Empty response — fall through to Nano.
    } catch (err) {
      if (signal?.aborted) return;
      if (produced) {
        // Failed mid-stream: surface a gentle, non-alarming note (FR-5.3).
        yield '\n\n(Something interrupted that response. If you send again, I\'m still here.)';
        return;
      }
      // Failed before any output: fall through to the on-device engine.
    }
  }

  // 2. Fall back to on-device Gemini Nano.
  if (settings.nanoEnabled !== false) {
    const state = await NANO.availability();
    if (state === 'available' || state === 'downloadable' || state === 'downloading') {
      const { system, messages } = assemble({ history, personalization, engine: 'nano', brief });
      let produced = false;
      try {
        for await (const delta of NANO.stream({ system, messages, signal, maxTokens })) {
          if (!produced) {
            produced = true;
            onEngine?.({ id: 'nano', label: 'Answered on-device', private: true });
          }
          yield delta;
        }
        if (produced) return;
      } catch (err) {
        if (signal?.aborted) return;
        /* fall through to degraded guidance */
      }
    }
  }

  // 3. No engine available — graceful, honest guidance (FR-5.1).
  onEngine?.({ id: 'none', label: 'No engine available', private: true });
  yield [
    "I want to be here for you, but I can't reach a thinking engine right now.",
    '',
    'To get a response you can either:',
    '• Add your own AI key in Settings (best quality), or',
    "• Enable Chrome's built-in on-device AI (fully private, no setup) —",
    '  it may need a one-time download and a supported desktop device.',
    '',
    "Whatever you were about to share, it still matters. I'll be ready as soon as an engine is.",
  ].join('\n');
}
