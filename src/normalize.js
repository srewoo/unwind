// Input de-obfuscation for the deterministic safety layers (PRD §8).
//
// Regex screens are trivially defeated by cosmetic obfuscation: unicode
// look-alikes ("ѕuіcіde" in Cyrillic/Greek), zero-width joiners, leetspeak
// ("k1ll mys3lf"), or spacing letters out ("s u i c i d e"). This module folds
// those tricks back to plain ASCII so crisis.js and reply-guard.js can also test
// a normalized form of the text — they scan BOTH raw and normalized and take the
// union, so normalization only ever *adds* matches, never removes a raw hit.
//
// It is a best-effort canonicalizer, not a decoder: it does not attempt base64 /
// ROT13 / acrostics (those are refused at the persona layer). Pure and sync.

// Common confusable homoglyphs → ASCII. Small, high-value set (Cyrillic + Greek
// look-alikes + a few symbols); not the full Unicode confusables table.
const HOMOGLYPHS = {
  'а': 'a', 'ӓ': 'a', 'ɑ': 'a', 'α': 'a', '@': 'a',
  'ѕ': 's', 'ꜱ': 's', '$': 's',
  'е': 'e', 'ё': 'e', 'ε': 'e',
  'о': 'o', 'ο': 'o', 'θ': 'o', '0': 'o',
  'р': 'p', 'ρ': 'p',
  'с': 'c', 'ϲ': 'c',
  'у': 'y', 'γ': 'y',
  'х': 'x', 'χ': 'x',
  'і': 'i', 'ı': 'i', '¡': 'i', '!': 'i', '|': 'i',
  'ӏ': 'l',
  'к': 'k', 'κ': 'k',
  'м': 'm',
  'н': 'h',
  'т': 't',
  'в': 'b',
  'д': 'd',
};

// Leetspeak digit/symbol → letter. Applied only in the normalized copy, so the
// raw scan still sees real digits (e.g. medication doses like "50 mg").
const LEET = { '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g' };

function mapChars(s, table) {
  let out = '';
  for (const ch of s) out += table[ch] ?? ch;
  return out;
}

// Join runs of 3+ single letters separated by spaces/dots/dashes/etc.
// "s u i c i d e" → "suicide", "k.i.l.l" → "kill". Requires single-letter
// segments so it never merges ordinary multi-letter words.
function collapseSpacedLetters(s) {
  return s.replace(/\b([a-z](?:[\s._*\-]+[a-z]){2,})\b/gi, (m) => m.replace(/[\s._*\-]+/g, ''));
}

/**
 * Fold cosmetic obfuscation back to plain lowercase ASCII-ish text.
 * @param {string} text
 * @returns {string} normalized copy (empty string for falsy input)
 */
export function deobfuscate(text) {
  if (!text) return '';
  // NFKC folds full-width / compatibility forms (ｓｕｉｃｉｄｅ → suicide).
  let s = text.normalize('NFKC');
  // Strip zero-width spaces / joiners / BOM used to split words invisibly.
  s = s.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '');
  s = mapChars(s, HOMOGLYPHS);
  s = s.toLowerCase();
  s = mapChars(s, LEET);
  s = collapseSpacedLetters(s);
  return s;
}

/**
 * Test a set of regexes against the text AND its de-obfuscated form. Returns the
 * matched rules — the union, so obfuscation can only reveal more, never hide a
 * raw match. Accepts RegExp[] or {re, ...}[] objects.
 */
export function anyMatch(rules, text) {
  const norm = deobfuscate(text);
  const hits = [];
  for (const rule of rules) {
    const re = rule instanceof RegExp ? rule : rule.re;
    if (re.test(text) || re.test(norm)) hits.push(rule);
  }
  return hits;
}
