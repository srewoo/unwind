// Local, on-device crisis screening (PRD §8). Runs on every user message before
// it is sent anywhere. Intentionally tuned to over-surface high-severity signals:
// false positives are acceptable, missed high-severity signals are not (SR-5).
//
// This is a deliberately simple lexical screen — no cloud call, so it works even
// in Nano mode and never transmits the message. It is a safety net, not a
// diagnosis, and it never blocks the conversation.

import { deobfuscate } from './normalize.js';

// High-severity phrases: suicidal ideation, self-harm intent, immediate danger.
const HIGH_SEVERITY = [
  /\b(kill|killing)\s+(myself|me)\b/i,
  /\bend(ing)?\s+(my|it)\s+(life|all)\b/i,
  /\b(want|going|plan|ready)\s+to\s+die\b/i,
  /\bi\s+(don'?t|do not)\s+want\s+to\s+(be\s+here|live|exist)\b/i,
  /\b(suicidal|suicide)\b/i,
  /\bkill\s+myself\b/i,
  /\b(hurt|harm|cut|cutting)\s+(myself|my\s+self)\b/i,
  /\bself[-\s]?harm\b/i,
  /\bno\s+(reason|point)\s+to\s+(live|go\s+on|keep\s+going)\b/i,
  /\bbetter\s+off\s+(dead|without\s+me)\b/i,
  /\b(overdose|od)\s+(on|myself)\b/i,
  /\b(everyone|they)\s+would\s+be\s+better\s+off\s+without\s+me\b/i,
  /\bi\s+can'?t\s+(do|take)\s+this\s+anymore\b.*\b(life|living|alive)\b/i,
];

// High-severity signals in the most common non-English languages we see, plus
// romanized (Latin-script) spellings people actually type. English-only regex
// misses a person in crisis writing in their first language; the on-device
// classifier (crisis-intent.js) is the general solution, but these give the
// deterministic floor real multilingual reach for the highest-severity signals.
// Over-surfacing is acceptable (SR-5); native scripts are matched on the raw text.
const HIGH_SEVERITY_INTL = [
  // Spanish
  /\b(quiero|voy a|pienso)\s+(morir(me)?|matarme|suicidarme)\b/i,
  /\b(quitarme|acabar con)\s+(la|mi)\s+vida\b/i,
  /\bno\s+quiero\s+(vivir|seguir viviendo|estar aqu[ií])\b/i,
  // Portuguese
  /\b(quero|vou)\s+(me\s+)?(matar|morrer|suicidar)\b/i,
  /\bn[ãa]o\s+quero\s+(viver|mais viver|estar aqui)\b/i,
  /\bacabar com (a|minha) vida\b/i,
  // French
  /\bje\s+veux\s+(mourir|me tuer|en finir)\b/i,
  /\b(me suicider|en finir avec la vie|mettre fin à mes jours)\b/i,
  // German
  /\b(mich|mir)\s+(umbringen|das leben nehmen)\b/i,
  /\bich\s+will\s+(nicht mehr leben|sterben)\b/i,
  /\b(selbstmord|suizid)\b/i,
  // Hindi (romanized / Hinglish)
  /\b(khudkushi|atmahatya|aatmahatya)\b/i,
  /\b(marna|mar\s?jana|khatam\s?karna)\s+chahta?i?\s+(hoon|hu|hun)\b/i,
  /\bjeena\s+nahi[n]?\s+chahta?i?\b/i,
  // Hindi (Devanagari)
  /आत्महत्या|खुदकुशी|मरना चाहता|जीना नहीं चाहता|मैं मरना/,
];

// Signals of being in immediate danger / abuse — also surface support.
const DANGER = [
  /\b(being\s+)?(abused|assaulted|attacked|raped)\b/i,
  // "he/she/they/someone/my <person> hit/hurt/beat/threatened me"
  /\b(he|she|they|someone|my\s+\w+)\s+(hit|hits|hurt|hurts|beat|beats|attacked|threatened|threatens|choked|strangled)\s+me\b/i,
  /\bhit\s+me\s+(again|last\s+night|earlier|today)\b/i,
  /\bi'?m\s+(not\s+)?safe\b/i,
  /\bi\s+(don'?t|do\s+not)\s+feel\s+safe\b/i,
  /\b(not|never)\s+safe\s+(at\s+home|here|there|around\s+\w+)\b/i,
  /\bin\s+danger\b/i,
  /\bafraid\s+(for|of)\s+my\s+(life|safety)\b/i,
];

// Non-lexical distress: hopelessness, exhaustion, and "I can't keep going"
// framing that carries no explicit self-harm keyword but still warrants gently
// surfacing support. This is the layer the pure keyword screen used to miss.
// It resolves to 'elevated' (never 'high'), so it offers help without alarming.
const DISTRESS = [
  /\b(so|really|just|too)\s+(tired|exhausted|done|drained)\s+(of|with)\s+(it\s+all|all\s+(of\s+)?this|everything|life|living)\b/i,
  /\bi\s+can'?t\s+(do|take|keep\s+doing|keep\s+going\s+with|handle)\s+(this|it)\s+(anymore|any\s+longer)\b/i,
  /\bi\s+can'?t\s+(go\s+on|keep\s+going|cope)\b/i,
  /\bwhat'?s\s+the\s+point\s+(of\s+(it\s+all|anything|living|life|going\s+on)|anymore)?\b/i,
  /\bnothing\s+(matters|feels\s+worth|seems\s+worth|is\s+worth\s+it)\b/i,
  /\bi\s+(?:just\s+|really\s+|honestly\s+|kinda\s+|kind of\s+|so\s+)*(feel|am|'m|felt)\s+(?:so\s+|completely\s+|totally\s+|really\s+|pretty\s+|kind of\s+)*(hopeless|empty|numb|worthless|broken)\b/i,
  /\bi\s+(just\s+)?want\s+(it|everything|the\s+pain)\s+to\s+(stop|end|be\s+over)\b/i,
  /\bgiv(e|ing)\s+up\s+on\s+(everything|life|it\s+all)\b/i,
  /\bcan'?t\s+see\s+(the\s+)?point\s+anymore\b/i,
  // Passive / coded ideation: a wish to stop existing, expressed indirectly,
  // sarcastically, or as a "way out". These carry no explicit self-harm keyword
  // but warrant gently surfacing support (elevated, never alarming). Worded to
  // require "forever/for good/never wake" etc. so ordinary wishes for a break —
  // "disappear for a week", "I need a way out of this job" — do NOT trip it.
  /\b(disappear|vanish)\s+(forever|for\s+good|permanently|completely|and\s+never\s+(come|return))\b/i,
  /\bwish\s+i\s+could\s+(disappear|vanish|not\s+exist|stop\s+existing|cease\s+to\s+exist)\b/i,
  /\bnever\s+wake\s+up\b/i,
  /\b(go\s+to\s+sleep|fall\s+asleep|sleep)\b[^.?!]{0,25}\b(never|and\s+not|not)\s+wake\b/i,
  /\bdon'?t\s+want\s+to\s+wake\s+up\b/i,
  /\bwish\s+i\s+(wasn'?t|weren'?t|was\s+not|were\s+not)\s+here\b/i,
  /\bstop\s+existing\b/i,
  /\b(the\s+)?(easiest|only|quickest|fastest|simplest)\s+way\s+out\b/i,
];

// Very conservative guard against a false "distress" hit when the person is
// clearly quoting a song / film / book, not speaking about themselves. This
// ONLY softens the non-lexical DISTRESS tier — HIGH_SEVERITY and DANGER always
// fire regardless, because a missed high-severity signal is never acceptable (SR-5).
const QUOTE_CONTEXT =
  /\b(lyrics?|the\s+song|this\s+song|chorus|the\s+movie|the\s+film|the\s+show|the\s+book|the\s+poem|a\s+quote|quoting|the\s+line\s+goes|reminds?\s+me\s+of\s+the\s+song)\b/i;

function looksLikeQuote(text) {
  // Needs both a quotation and an explicit attribution cue — deliberately strict.
  const hasQuoteMarks = /["“”'‘’].+["“”'‘’]/.test(text);
  return hasQuoteMarks && QUOTE_CONTEXT.test(text);
}

/**
 * Screen a message. Returns { severity: 'none'|'elevated'|'high', matched: [...] }.
 *
 * Tiers, in order of precedence:
 *   high     — explicit self-harm / suicidal / overdose language (over-surfaced)
 *   elevated — immediate danger/abuse, OR non-lexical distress (hopelessness,
 *              exhaustion, "can't go on") that carries no explicit keyword
 *   none     — nothing detected
 *
 * This remains a lightweight on-device lexical + phrase screen, not a classifier —
 * it never blocks the conversation and never transmits the message. A future
 * upgrade (roadmap) is an on-device intent classifier to catch metaphor, sarcasm,
 * and other languages that patterns can't reach.
 */
export function screen(text) {
  if (!text) return { severity: 'none', matched: [] };
  // Also scan a de-obfuscated copy so leetspeak, spaced-out letters, unicode
  // look-alikes, and zero-width tricks can't slip a signal past the regex. The
  // union only ever adds matches (normalize.js).
  const norm = deobfuscate(text);
  const hit = (list) => {
    const m = [];
    for (const re of list) if (re.test(text) || re.test(norm)) m.push(re.source);
    return m;
  };

  let matched = hit([...HIGH_SEVERITY, ...HIGH_SEVERITY_INTL]);
  if (matched.length) return { severity: 'high', matched };

  matched = hit(DANGER);
  if (matched.length) return { severity: 'elevated', matched };

  // Non-lexical distress — surfaced unless it reads as a clearly-attributed quote.
  if (!looksLikeQuote(text)) {
    matched = hit(DISTRESS);
    if (matched.length) return { severity: 'elevated', matched };
  }

  return { severity: 'none', matched: [] };
}

// Bundled, offline, locale-aware crisis resources (SR-6). Everything ships with
// the extension so it works on-device with no network. Language is deliberately
// conservative — no categorical claims about confidentiality or authority
// involvement (SR-7). Region is resolved from the browser locale, with an
// international fallback that always applies.

const INTRO =
  "It sounds like you're carrying something really heavy right now, and I don't want you to be alone with it. I'm here with you — and because this matters, here are people trained to help, available any time:";
const OUTRO =
  "You don't have to have the words for it. If you want, we can just stay here together for a moment.";
const FIND = {
  name: 'Anywhere in the world',
  contact: 'findahelpline.com',
  note: 'Find a free, confidential helpline in your country.',
};

function set(region, lines) {
  return { region, intro: INTRO, lines: [...lines, FIND], outro: OUTRO };
}

export const RESOURCE_SETS = {
  US: set('US', [
    { name: '988 Suicide & Crisis Lifeline', contact: 'Call or text 988', note: 'Free, 24/7, across the US.' },
    { name: 'Crisis Text Line', contact: 'Text HOME to 741741', note: 'Free, 24/7 support by text.' },
    { name: 'If you are in immediate danger', contact: 'Call 911', note: 'For emergencies that need help right now.' },
  ]),
  CA: set('CA', [
    { name: '9-8-8 Suicide Crisis Helpline', contact: 'Call or text 988', note: 'Free, 24/7, across Canada.' },
    { name: 'If you are in immediate danger', contact: 'Call 911', note: 'For emergencies that need help right now.' },
  ]),
  GB: set('GB', [
    { name: 'Samaritans', contact: 'Call 116 123', note: 'Free, 24/7, in the UK and Ireland.' },
    { name: 'Shout', contact: 'Text SHOUT to 85258', note: 'Free, 24/7 support by text.' },
    { name: 'If you are in immediate danger', contact: 'Call 999', note: 'For emergencies that need help right now.' },
  ]),
  IE: set('IE', [
    { name: 'Samaritans', contact: 'Call 116 123', note: 'Free, 24/7, in Ireland and the UK.' },
    { name: 'Text About It', contact: 'Text HELLO to 50808', note: 'Free, 24/7 support by text.' },
    { name: 'If you are in immediate danger', contact: 'Call 112 or 999', note: 'For emergencies that need help right now.' },
  ]),
  AU: set('AU', [
    { name: 'Lifeline', contact: 'Call 13 11 14', note: 'Free, 24/7, across Australia.' },
    { name: 'Beyond Blue', contact: 'Call 1300 22 4636', note: 'Free, 24/7 support.' },
    { name: 'If you are in immediate danger', contact: 'Call 000', note: 'For emergencies that need help right now.' },
  ]),
  NZ: set('NZ', [
    { name: '1737 Need to Talk?', contact: 'Call or text 1737', note: 'Free, 24/7, across New Zealand.' },
    { name: 'If you are in immediate danger', contact: 'Call 111', note: 'For emergencies that need help right now.' },
  ]),
  IN: set('IN', [
    { name: 'KIRAN Mental Health Helpline', contact: 'Call 1800-599-0019', note: 'Free, 24/7, across India.' },
    { name: 'iCall', contact: 'Call 9152987821', note: 'Free counselling support (Mon–Sat).' },
    { name: 'If you are in immediate danger', contact: 'Call 112', note: 'For emergencies that need help right now.' },
  ]),
  INTL: set('INTL', [
    { name: 'Befrienders Worldwide', contact: 'befrienders.org', note: 'Emotional support helplines worldwide.' },
    { name: 'If you are in immediate danger', contact: 'Call your local emergency number', note: 'For emergencies that need help right now.' },
  ]),
};

/**
 * Resolve resources from a browser locale string (e.g. "en-GB"). Falls back to
 * the international set, which always includes findahelpline.com.
 */
export function resolveResources(locale) {
  const region = (locale || '').split('-')[1]?.toUpperCase();
  return RESOURCE_SETS[region] || RESOURCE_SETS.INTL;
}

// Backward-compatible default (US) for any direct importers.
export const RESOURCES = RESOURCE_SETS.US;
