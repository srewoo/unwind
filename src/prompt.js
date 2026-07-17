// Prompt assembly pipeline (PRD §6.4).
// Each turn: system persona + safety -> personalization block (token-budgeted)
// -> recent conversation turns -> current user message.

import { PERSONA, PERSONA_NANO } from './persona.js';

// Rough token estimate (~4 chars/token) so we can keep the personalization block
// tight, which matters most for Nano's small window.
const estTokens = (s) => Math.ceil((s || '').length / 4);

/**
 * Build the personalization block from local profile + memory + recent mood.
 * Returns a compact, human-readable brief the model can weave in naturally.
 */
export function buildPersonalization({ profile, memories = [], moods = [] }, budgetTokens = 500) {
  const lines = [];

  if (profile) {
    if (profile.name) lines.push(`Preferred name: ${profile.name}`);
    if (profile.tone) lines.push(`Tone they like: ${profile.tone}`);
    if (profile.focus?.length) lines.push(`Working on: ${profile.focus.join(', ')}`);
    if (profile.avoid?.length) lines.push(`Please avoid: ${profile.avoid.join(', ')}`);
  }

  const recentMood = moods[0];
  if (recentMood) {
    const when = relativeDay(recentMood.at);
    const note = recentMood.note ? ` — "${truncate(recentMood.note, 120)}"` : '';
    lines.push(`Recent check-in (${when}): feeling ${recentMood.mood}${note}`);
  }

  // Add remembered themes, newest first, until we hit the budget.
  if (memories.length) {
    lines.push('Remembered themes:');
    for (const m of memories) {
      const candidate = `  • ${m.fact}`;
      if (estTokens(lines.join('\n') + '\n' + candidate) > budgetTokens) break;
      lines.push(candidate);
    }
  }

  if (!lines.length) return '';

  return [
    'What you know about the person you are talking with (kept privately on their device — weave it in naturally, only when it fits, never recite it):',
    lines.join('\n'),
  ].join('\n');
}

// Appended to the system prompt when the person seems acutely overwhelmed, so
// the reply stays short, slow, and steadying instead of a wall of text (FR-6.3,
// SR-9). The persona already says "match the moment"; this makes it explicit for
// the moments that matter most.
const ACUTE_DIRECTIVE =
  '# Right now\n' +
  'This person seems acutely overwhelmed. Keep your reply very short and steadying — ' +
  'at most two or three grounded sentences and one gentle question. Slow the pace. ' +
  'No lists, no multiple suggestions; just help them feel less alone in this moment.';

/**
 * Assemble the full request payload the router hands to an adapter.
 * `messages` is the recent conversation history [{role:'user'|'assistant', content}].
 * `brief` appends a directive to keep the reply short and steadying.
 */
export function assemble({ history = [], personalization = '', engine = 'hosted', brief = false }) {
  const isNano = engine === 'nano';
  const persona = isNano ? PERSONA_NANO : PERSONA;

  let system = persona;
  if (personalization) system += '\n\n' + personalization;
  if (brief) system += '\n\n' + ACUTE_DIRECTIVE;

  // Keep the last N turns; more for hosted, fewer for Nano's small window.
  const keep = isNano ? 6 : 20;
  const recent = history.slice(-keep);

  return { system, messages: recent };
}

/**
 * Heuristic, pure detector for acute overwhelm / panic — a short, urgent message
 * where the person needs a brief, grounding reply, not a thorough one. Used to
 * enable `brief` mode. Deliberately conservative: a long, reflective vent is not
 * "acute" even if it mentions being overwhelmed.
 */
export function isAcuteOverwhelm(text) {
  if (!text) return false;
  const t = text.trim();
  if (t.length > 220) return false; // acute = short and urgent, not a long share
  // Genuine acute-panic signals only. Deliberately excludes softer phrases like
  // "can't stop" (rumination) or "spiraling" (anxiety) that read as reflective,
  // not acute — forcing a two-sentence reply there would under-serve them.
  const panic =
    /\b(can'?t (breathe|think straight|think|cope)|too much( right now)?|overwhelmed?|panic(king)?|freaking out|falling apart|losing it|hyperventilat)/i;
  if (panic.test(t)) return true;
  // Fragmented urgency: a short burst with several exclamation/question marks.
  const marks = (t.match(/[!?]/g) || []).length;
  if (marks >= 3 && t.length < 140) return true;
  return false;
}

function truncate(s, n) {
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
}

function relativeDay(iso) {
  if (!iso) return 'recently';
  const then = new Date(iso);
  const now = new Date();
  const days = Math.floor((now - then) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return then.toLocaleDateString();
}
