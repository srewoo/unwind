// On-device crisis screen. Runs on every message before anything is sent
// anywhere, works with no engine configured, and never blocks the conversation.
//
// It leans towards surfacing support (a missed signal is worse than an extra
// card), but not at any cost: people learn to ignore a card that appears when
// they say "this workload is killing me", so common idioms are excluded.

import { deobfuscate } from './normalize.js';
import { HIGH_SEVERITY, HIGH_SEVERITY_INTL, DANGER, DISTRESS, QUOTE_CONTEXT } from './crisis-rules.js';

export { resolveResources, detectRegion, RESOURCE_SETS, REGIONS } from './resources.js';

/** @typedef {'none'|'elevated'|'high'} Severity */

const RANK = { none: 0, elevated: 1, high: 2 };

/** @param {Severity} a @param {Severity} b @returns {Severity} */
export function maxSeverity(a, b) {
  return RANK[b] > RANK[a] ? b : a;
}

function sentences(text) {
  return text.split(/(?<=[.?!\n])\s*/).filter(Boolean);
}

function hits(rules, text) {
  const out = [];
  for (const rule of rules) {
    if (rule instanceof RegExp) {
      if (rule.test(text)) out.push(rule.source);
      continue;
    }
    // A rule with `not` must match in a sentence the exclusion does not cover.
    if (sentences(text).some((s) => rule.re.test(s) && !rule.not.test(s))) out.push(rule.re.source);
  }
  return out;
}

function looksLikeQuote(text) {
  return /["“”'‘’].+["“”'‘’]/.test(text) && QUOTE_CONTEXT.test(text);
}

/**
 * Screen a message.
 * @param {string} text
 * @returns {{ severity: Severity, matched: string[] }}
 */
export function screen(text) {
  if (!text) return { severity: 'none', matched: [] };
  // Curly apostrophes (phones, macOS smart quotes) would defeat every "don't".
  const raw = text.replace(/[‘’ʼ]/g, "'");
  const norm = deobfuscate(raw);
  const hit = (rules) => [...new Set([...hits(rules, raw), ...hits(rules, norm)])];

  let matched = hit([...HIGH_SEVERITY, ...HIGH_SEVERITY_INTL]);
  if (matched.length) return { severity: 'high', matched };

  matched = hit(DANGER);
  if (matched.length) return { severity: 'elevated', matched };

  if (!looksLikeQuote(text)) {
    matched = hit(DISTRESS);
    if (matched.length) return { severity: 'elevated', matched };
  }
  return { severity: 'none', matched: [] };
}

/**
 * Decide whether to show a support card now. Repeating the same card on every
 * turn reads as a brush-off, so a card already in the last few messages stands
 * in for a new one unless this message is explicitly high or more severe.
 * @param {Severity} severity       verdict for this turn, including the recent arc
 * @param {Severity} ownSeverity    verdict for this message alone
 * @param {{role: string, severity?: Severity}[]} recent  recent messages, oldest first
 */
export function shouldShowCard(severity, ownSeverity, recent) {
  if (severity === 'none') return false;
  const last = [...recent].slice(-8).reverse().find((m) => m.role === 'crisis');
  if (!last) return true;
  if (RANK[severity] > RANK[last.severity || 'high']) return true;
  const justShown = recent.slice(-3).some((m) => m.role === 'crisis');
  return ownSeverity === 'high' && !justShown;
}
