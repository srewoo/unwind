// Everything Unwind knows about the person, turned into (a) a compact brief for
// the model and (b) the greeting and openers on the empty screen. Pure.

import { insights } from './mood-insights.js';

const DAY = 86_400_000;
const estTokens = (s) => Math.ceil(s.length / 4);
const truncate = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** How the person wants to be met. `auto` lets the persona read the moment. */
export const MODES = {
  auto: { label: 'Read the moment', directive: '' },
  listen: {
    label: 'Just listen',
    directive: 'They have asked you to just listen. Reflect and keep them company. Do not give advice, suggestions, reframes or solutions, even gently, unless this very message asks for one.',
  },
  think: {
    label: 'Help me think',
    directive: 'They want help thinking this through. Acknowledge briefly, then help them untangle it: name what seems to be in tension, offer one angle they may not have considered, and ask one question that moves the thinking forward.',
  },
  ideas: {
    label: 'Give me ideas',
    directive: 'They want something practical. Acknowledge in a sentence, then offer one to three small, concrete things they could try, fitted to what you know about them. Offer, never instruct.',
  },
};

export const FEEDBACK = {
  helped: { label: 'This helped' },
  long: { label: 'Too long', note: 'Recent replies felt too long to them. Keep it noticeably shorter.' },
  advice: { label: 'Too much advice', note: 'Recent replies gave more advice than they wanted. Hold back on suggestions.' },
  shallow: { label: 'Wanted more', note: 'Recent replies held back too much. When they bring a problem, offer a real thought or suggestion.' },
  generic: { label: 'Felt generic', note: 'Recent replies felt generic. Use their own words and specifics, and skip stock phrases.' },
  missed: { label: 'Missed the point', note: 'Recent replies misread them. If you are unsure what they mean, ask before interpreting.' },
};

/** What the last few reactions say about how to reply. Newest reactions only. */
export function styleNotes(feedback = []) {
  const counts = {};
  for (const f of feedback.slice(0, 8)) counts[f.kind] = (counts[f.kind] || 0) + 1;
  // "Too much advice" and "Wanted more" contradict; the most recent wins.
  const conflict = feedback.find((f) => f.kind === 'advice' || f.kind === 'shallow')?.kind;
  return Object.entries(counts)
    .filter(([k]) => FEEDBACK[k]?.note && !((k === 'advice' || k === 'shallow') && k !== conflict))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([k]) => FEEDBACK[k].note);
}

const STOP = new Set('about after again also and are been because been being but can could did does doing dont down even feel feeling feels for from get getting going had has have her here him his how into its just know like make more much not now off one only other our out over really she should some still than that the their them then there these they thing things think this those through today too very want was way week were what when where which who why will with would you your'.split(' '));
/** Content words, crudely stemmed so "meetings" finds "meeting". */
function terms(text) {
  const words = (text || '').toLowerCase().match(/[\p{L}\p{M}]{3,}/gu) || [];
  return new Set(words.filter((w) => !STOP.has(w)).map((w) => w.replace(/(ings?|ed|es|s|ly)$/, '')));
}

/**
 * Order memories by how much they bear on what is being said now, then recency.
 * @param {import('./db.js').Memory[]} memories
 */
export function rankMemories(memories, message, now = Date.now()) {
  const m = terms(message);
  return memories
    .map((mem) => {
      const overlap = [...terms(mem.fact)].filter((w) => m.has(w)).length;
      const age = Math.max(0, now - Date.parse(mem.at || '')) / DAY || 0;
      return { mem, score: overlap * 2 + 1 / (1 + age / 30) + (mem.source ? 0 : 0.5) }; // notes they wrote matter more
    })
    .sort((a, b) => b.score - a.score)
    .map((x) => x.mem);
}

function relativeDay(iso, now) {
  const start = (t) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((start(now) - start(Date.parse(iso))) / DAY);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return days < 7 ? `${days} days ago` : new Date(iso).toLocaleDateString();
}

export function daypart(now = Date.now()) {
  const h = new Date(now).getHours();
  if (h < 5) return 'night';
  if (h < 12) return 'morning';
  return h < 17 ? 'afternoon' : 'evening';
}

/**
 * The private brief placed in the system prompt.
 *
 * `memoryEnabled: false` drops what Unwind learned (themes, check-ins) but keeps
 * what the person deliberately set: a stated "please avoid" is an instruction,
 * not a memory.
 * @param {{ profile?: Partial<import('./storage.js').Profile>, memories?: any[], moods?: any[], feedback?: any[], message?: string, memoryEnabled?: boolean, now?: number }} input
 */
export function buildPersonalization(input, budgetTokens = 600) {
  const { profile = {}, memories = [], moods = [], feedback = [], message = '', memoryEnabled = true, now = Date.now() } = input;
  const lines = [];
  if (profile.name) lines.push(`Preferred name: ${profile.name}`);
  if (profile.tone) lines.push(`Tone they like: ${profile.tone}`);
  if (profile.about) lines.push(`In their own words: "${truncate(profile.about, 400)}"`);
  if (profile.focus?.length) lines.push(`Working on: ${profile.focus.join(', ')}`);
  if (profile.avoid?.length) lines.push(`Please avoid: ${profile.avoid.join(', ')}`);
  lines.push(...styleNotes(feedback));

  if (memoryEnabled) {
    const last = moods[0];
    if (last && now - Date.parse(last.at) < 14 * DAY) {
      const why = last.factors?.length ? `, linked to ${last.factors.join(' and ').toLowerCase()}` : '';
      const note = last.note ? ` — "${truncate(last.note, 160)}"` : '';
      lines.push(`Recent check-in (${relativeDay(last.at, now)}): feeling ${last.mood}${why}${note}`);
      const patterns = insights(moods, now);
      if (patterns.length) lines.push(`Patterns in their check-ins (written to them): ${patterns.join(' ')}`);
    }
    if (memories.length) {
      lines.push('Remembered themes:');
      for (const m of rankMemories(memories, message, now)) {
        const line = `  • ${m.fact}`;
        if (estTokens(`${lines.join('\n')}\n${line}`) > budgetTokens) break;
        lines.push(line);
      }
    }
  }
  if (!lines.length) return '';
  const when = new Date(now).toLocaleDateString('en-US', { weekday: 'long' });
  return [
    'What you know about the person you are talking with (weave it in naturally, only when it fits, never recite it):',
    ...lines,
    `For them it is ${when} ${daypart(now)}.`,
  ].join('\n');
}

/**
 * Greeting and conversation openers for the empty screen.
 * @param {{ profile?: Partial<import('./storage.js').Profile>, moods?: import('./storage.js').Mood[], conversations?: import('./db.js').Conversation[], memoryEnabled?: boolean, now?: number }} input
 * @returns {{ title: string, line: string, openers: string[] }}
 */
export function welcome({ profile, moods = [], conversations = [], memoryEnabled = true, now = Date.now() }) {
  const name = profile?.name?.trim();
  const part = daypart(now);
  const hello = part === 'night' ? 'Still up' : `Good ${part}`;
  const title = `${hello}${name ? `, ${name}` : ''}${part === 'night' ? '?' : '.'}`;

  const mood = memoryEnabled ? moods[0] : null;
  const age = mood ? now - Date.parse(mood.at) : Infinity;
  const day = mood ? relativeDay(mood.at, now) : '';
  let line = "What's on your mind?";
  if (mood && age < 3 * DAY) {
    const hard = ['Overwhelmed', 'Low', 'Stretched'].includes(mood.mood);
    line = day === 'today'
      ? `You checked in as ${mood.mood.toLowerCase()} earlier. ${hard ? 'Want to talk about it?' : "What's on your mind?"}`
      : `${day[0].toUpperCase()}${day.slice(1)} you were feeling ${mood.mood.toLowerCase()}. How is it now?`;
  }

  const openers = [];
  const last = conversations[0];
  if (memoryEnabled && last && now - Date.parse(last.updatedAt) < 14 * DAY && last.title !== 'New conversation') {
    openers.push(`I want to pick up on “${truncate(last.title, 36)}”`);
  }
  for (const f of (profile?.focus || []).slice(0, 2)) openers.push(`I want to talk about ${f.toLowerCase()}`);
  openers.push(part === 'night' ? "I can't switch my mind off" : 'Something happened today', 'I just need to vent', "I'm trying to make a decision");
  return { title, line, openers: openers.slice(0, 4) };
}
