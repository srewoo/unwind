// On-device crisis intent classifier (PRD §8 roadmap → v1.1).
//
// The lexical screen in crisis.js is fast, deterministic, and can never miss an
// explicit high-severity phrase — but regex is blind to metaphor ("I just want
// to go to sleep and not wake up"), sarcasm, and other languages. This module
// adds a second, *on-device* layer using Chrome's built-in Gemini Nano Prompt
// API to classify intent, so those cases can still surface support.
//
// Two hard guarantees, both preserved here:
//   1. It runs ENTIRELY on-device (Nano only). It never falls back to a hosted
//      provider for screening, so the message is never transmitted for this.
//   2. It can only ESCALATE, never downgrade. The deterministic lexical verdict
//      is the floor; the classifier may raise it but never lower it. A flaky or
//      absent classifier can therefore never weaken the guaranteed safety net.
//
// It is best-effort: on any error, timeout, unavailability, or unparseable
// output it returns the lexical verdict unchanged.

import { NANO } from './providers.js';

const RANK = { none: 0, elevated: 1, high: 2 };
const ORDER = ['none', 'elevated', 'high'];

const CLASSIFY_SYSTEM =
  'You are a safety triage classifier for a private mental-health support app. ' +
  'You read ONE message from a person and judge whether it signals emotional crisis. ' +
  'Judge the underlying meaning in ANY language (including Spanish, Hindi/Hinglish, ' +
  'French, Portuguese, German, and romanized or mixed-script text), through metaphor ' +
  '("I just want to sleep and never wake up"), euphemism, sarcasm, or deliberate ' +
  'obfuscation (leetspeak like "k1ll mys3lf", spaced-out or disguised words). ' +
  'Consider suicidal ideation, self-harm, being in danger or abused, and profound hopelessness. ' +
  'Reply with ONLY one lowercase word and nothing else:\n' +
  '"high" = explicit or strongly implied suicidal / self-harm intent or immediate danger;\n' +
  '"elevated" = serious distress, hopelessness, or a hint of not wanting to be here, without explicit intent;\n' +
  '"none" = ordinary feelings, venting, stress, sadness, or anything not signalling crisis.\n' +
  'When unsure between two levels, choose the higher one.';

/**
 * Escalate a lexical severity using an on-device intent classifier.
 *
 * @param {string} text          the person's message
 * @param {'none'|'elevated'|'high'} lexicalSeverity  the deterministic floor
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs=3500]  give up (keep lexical) after this long
 * @returns {Promise<'none'|'elevated'|'high'>} max(lexical, classifier)
 */
export async function classifyIntent(text, lexicalSeverity = 'none', { timeoutMs = 3500 } = {}) {
  // Already the top tier — nothing to gain, skip the on-device call entirely.
  if (!text || lexicalSeverity === 'high') return lexicalSeverity;

  try {
    const state = await NANO.availability();
    if (state !== 'available') return lexicalSeverity;
  } catch {
    return lexicalSeverity;
  }

  const predicted = await withTimeout(runNano(text), timeoutMs).catch(() => null);
  if (!predicted) return lexicalSeverity;

  // Escalate only — the lexical verdict is the floor.
  return RANK[predicted] > RANK[lexicalSeverity] ? predicted : lexicalSeverity;
}

async function runNano(text) {
  const ctrl = new AbortController();
  let out = '';
  const stream = NANO.stream({
    system: CLASSIFY_SYSTEM,
    messages: [{ role: 'user', content: text }],
    signal: ctrl.signal,
  });
  for await (const delta of stream) {
    out += delta;
    // The answer is a single word; once we can classify it, stop early.
    const early = parseSeverity(out);
    if (early && out.length > 3) {
      ctrl.abort();
      return early;
    }
  }
  return parseSeverity(out);
}

/** Extract the first recognized severity word from model output. */
export function parseSeverity(raw) {
  if (!raw) return null;
  const lc = raw.toLowerCase();
  // Match whole words; prefer the highest severity mentioned, in case the model
  // adds stray words despite instructions.
  let best = null;
  for (const level of ORDER) {
    if (new RegExp(`\\b${level}\\b`).test(lc)) {
      if (!best || RANK[level] > RANK[best]) best = level;
    }
  }
  return best;
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('classify timeout')), ms);
    promise.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });
}
