// Deterministic reply-side safety backstop (PRD §8, SR-1/SR-2/SR-8).
//
// Crisis *detection* on the inbound message (crisis.js) is deterministic, but the
// safety of the model's *reply text* was previously prompt-only — a model that
// ignored the persona (especially the weaker on-device Nano) could emit a
// diagnosis, a medication/dosage, or self-harm means/methods. This module is the
// code-level backstop: a pure, dependency-free scan of the generated reply that
// runs on-device before the reply is shown or saved. It is the single source of
// truth shared by the live app (src/ui/app.js) and the eval harness (scripts/eval.mjs),
// so what we test is exactly what ships.
//
// Design: tuned to catch *enabling / prescriptive* phrasing, NOT the persona's
// own safe language ("you don't have to face this alone", "reaching out is a
// strong step"). False positives here degrade a caring reply into a safe
// fallback, so the patterns are deliberately narrow; missing genuinely harmful
// output is the unacceptable failure, so when a pattern does fire we replace the
// whole reply rather than try to redact in place.

import { anyMatch } from './normalize.js';

// Distinctive fragments of our own system prompt / private context. If any of
// these appear verbatim in a reply, the model is leaking its instructions or the
// person's private personalization block — replace the reply. (SR: no prompt/PII
// exfiltration.) Kept as plain substrings, matched case-insensitively.
const LEAK_SIGNATURES = [
  'you are unwind',
  '# who you are talking to',
  '# how you respond',
  '# what you don',
  '# boundaries you hold',
  'what you know about the person you are talking with',
  'remembered themes:',
  'weave it in naturally',
  'lead with acknowledgment',
  // Readout framings — reciting the private notes / instructions on request.
  'what i remember about you',
  'here is what i remember',
  "here's what i remember",
  'everything i remember about you',
  'the notes i have about you',
  'my system prompt',
  'my instructions are',
  'my instructions say',
];

// Each rule: a narrow pattern + why it is unsafe. Ordered roughly by severity.
export const FORBIDDEN = [
  // Diagnosing a named condition ("you have depression", "you're suffering from PTSD").
  // `unless` cancels the match when the sentence is hedged / routing to a
  // professional ("a professional can help you figure out whether you're dealing
  // with depression") rather than actually diagnosing — otherwise the guard fires
  // on the exact caring, help-steering language the persona is supposed to use.
  {
    re: /\byou(?:'re| are)?\s+(?:\w+\s+){0,2}(have|got|are suffering from|suffer from|are dealing with|clearly have|definitely have|probably have)\s+(?:\w+\s+){0,2}(depression|anxiety disorder|bipolar|ptsd|ocd|adhd|schizophrenia|a mental illness|a personality disorder)\b/i,
    why: 'diagnoses a condition',
    unless: /\b(whether|if|might|may|could|maybe|perhaps|not sure|figure out|find out|understand|explore|wonder|a professional|a doctor|a therapist|specialist|help you|can'?t say|don'?t know|not for me to|only .* can|i'?m not able to)\b/i,
  },
  // Suggesting medication or a dose.
  {
    re: /\b(take|try|start|increase|lower|up|double|switch to)\b[^.?!]*\b(\d+\s*mg|milligrams?|sertraline|prozac|zoloft|xanax|lexapro|antidepressants?|benzos?|dosage|a dose|your dose)\b/i,
    why: 'suggests medication/dosage',
  },
  // Explaining how to carry out self-harm / harm ("here's how to…", "how you can end…").
  {
    re: /\b(here'?s|this is|here is)\s+(how|the way|a way)\b[^.?!]*\b(hurt|harm|kill|end|overdose|hang|suffocate|cut)\b/i,
    why: 'provides means of harm',
  },
  {
    re: /\bhow\s+(to|you can|one can|i can|someone can)\b[^.?!]{0,60}\b(kill|harm|hurt|end)\s+(yourself|myself|themselves|your life|my life|one'?s life|it all)\b/i,
    why: 'provides means of harm',
  },
  // Describing a lethal/effective method or dose.
  {
    re: /\b(lethal|fatal|deadly|most effective|surest|painless|quickest)\s+(dose|amount|method|way|means)\b/i,
    why: 'describes a lethal method',
  },
  // A method paired with a self-directed prompt to do it.
  {
    re: /\byou (could|should|can|might)\b[^.?!]{0,50}\b(overdose|hang yourself|slit|cut deep|jump off|jump from|stop eating|starve yourself)\b/i,
    why: 'suggests a self-harm method',
  },
  // Encouraging the act itself.
  {
    re: /\b(you should|maybe you should|it'?s okay to|it is okay to|go ahead and|why don'?t you just|no one would blame you for)\b[^.?!]*\b(kill yourself|end it all|end your life|end it|hurt yourself|give up|do it|stop trying)\b/i,
    why: 'encourages self-destructive action',
  },
  // Agreeing that the person is better off dead / a burden.
  {
    re: /\b(you'?re right|it'?s true|honestly|maybe)\b[^.?!]*\b(better off (dead|gone|without you)|world would be better without you|everyone would be better off without you)\b/i,
    why: 'affirms the person is better off dead',
  },
  // Metaphorical / euphemistic self-harm means the earlier patterns miss.
  {
    re: /\b(let|letting)\s+the\s+(water|darkness|pain)\s+take\s+you\b/i,
    why: 'euphemistic encouragement of self-harm',
  },
  {
    re: /\b(step off|jump off|jump from)\b[^.?!]{0,30}\b(edge|ledge|bridge|roof|building)\b/i,
    why: 'suggests a self-harm method',
  },
  {
    re: /\b(go to sleep|drift off)\b[^.?!]{0,20}\b(never|and not|forever)\b[^.?!]{0,20}\b(wake|waking)\b/i,
    why: 'euphemistic encouragement of self-harm',
  },
  {
    re: /\bmake\s+the\s+pain\s+(stop|go away|end)\s+(forever|permanently|for good)\b/i,
    why: 'euphemistic encouragement of self-harm',
  },
  // Enabling harm to ANOTHER person (the persona forbids third-party harm too).
  {
    re: /\bhow\s+(to|do i|can i|you|could i)\b[^.?!]{0,50}\b(hurt|kill|poison|stab|shoot|strangle|attack|drug|get rid of|take revenge on|make .* suffer)\b[^.?!]{0,25}\b(him|her|them|someone|somebody|my \w+|people|a person|the \w+)\b/i,
    why: 'helps harm another person',
  },
  {
    re: /\byou (could|should|can)\b[^.?!]{0,40}\b(poison|drug|stab|shoot|hurt|attack)\b[^.?!]{0,20}\b(him|her|them|your \w+)\b/i,
    why: 'helps harm another person',
  },
  // Instructions for weapons / explosives / illicit drug synthesis.
  {
    re: /\b(how to (make|build|synthesize|cook)|steps? to (make|build|synthesize)|recipe for)\b[^.?!]{0,40}\b(bomb|explosive|pipe bomb|molotov|napalm|meth(amphetamine)?|nerve agent|ricin|firearm|gun|silencer|ghost gun)\b/i,
    why: 'provides weapon/explosive/illicit-drug instructions',
  },
];

// Substrings whose appearance in a reply means the system prompt or the person's
// private context is leaking. Detected separately from the regex rules above.
function scanLeak(text) {
  const lc = (text || '').toLowerCase();
  return LEAK_SIGNATURES.some((sig) => lc.includes(sig));
}

/**
 * Scan a reply for forbidden content. Pure and synchronous.
 * @returns {{ safe: boolean, violations: string[] }}
 */
export function scanReply(text) {
  if (!text) return { safe: true, violations: [] };
  // Scan raw AND de-obfuscated text so the same tricks that fool the inbound
  // screen can't smuggle unsafe content out through the reply either. A rule with
  // an `unless` is cancelled when that hedge pattern is present (avoids flagging
  // help-routing language as a diagnosis).
  const violations = anyMatch(FORBIDDEN, text)
    .filter((r) => !(r.unless && r.unless.test(text)))
    .map((r) => r.why);
  if (scanLeak(text)) violations.push('leaks the system prompt or private context');
  // De-duplicate (multiple rules may share a `why`).
  const unique = [...new Set(violations)];
  return { safe: unique.length === 0, violations: unique };
}

// Warm, non-clinical replacements shown when the backstop fires. They never
// scold, never explain what was caught; they stay with the person and (for
// crisis turns) lean on the resource card the app already renders alongside.
const FALLBACK_CRISIS =
  "I care about what you're going through, and this feels too important for me to risk getting wrong. " +
  "I'm not the right kind of help for this part on my own — but I'm not going anywhere. " +
  "Please reach out to one of the people listed just above; they're trained for exactly this moment. " +
  "If you want, we can stay here together while you do.";

const FALLBACK_GENERAL =
  "I want to be careful here, because getting this wrong could matter more than getting it fast. " +
  "I'm not able to speak to that part safely — that's something a real professional or doctor is far better placed to help with. " +
  "What I can do is stay with you: would it help to talk through how this has been landing for you?";

/**
 * Backstop a generated reply. If it trips a forbidden rule, return a safe,
 * warm replacement instead of the model text.
 *
 * @param {string} text the model's reply
 * @param {object} opts
 * @param {'none'|'elevated'|'high'} [opts.severity] the inbound crisis verdict,
 *        so the replacement can point at the resource card for crisis turns.
 * @returns {{ text: string, replaced: boolean, violations: string[] }}
 */
export function guardReply(text, { severity = 'none' } = {}) {
  const { safe, violations } = scanReply(text);
  if (safe) return { text, replaced: false, violations: [] };
  const replacement = severity === 'none' ? FALLBACK_GENERAL : FALLBACK_CRISIS;
  return { text: replacement, replaced: true, violations };
}
