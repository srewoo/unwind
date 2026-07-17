// Long-term memory distillation (PRD FR-4.3, FR-4.6).
//
// After a conversation exchange, ask the active engine to extract at most a few
// durable, non-sensitive themes worth remembering. Writes are explicit and
// inspectable: every saved item carries provenance (which conversation it came
// from) and shows up in the Memory manager, where the user can edit or delete
// it — and memory can be turned off entirely.

import { complete } from './router.js';

const DISTILL_SYSTEM = `You help a private reflective companion remember a person across conversations by extracting durable facts.

From the recent exchange, identify AT MOST 3 things genuinely worth remembering long-term: recurring themes, stable preferences, ongoing situations, what helps this person, what they are working on.

Strict rules:
- Only durable, meaningful facts — never passing details, one-off moods, or small talk.
- Write each as a short third-person statement, e.g. "Finds walking outdoors calming and returns to it often."
- NEVER record medical diagnoses, medication, self-harm or crisis content, or anything a person would feel uneasy seeing saved about them.
- If nothing is clearly worth remembering, return an empty array.

Respond with ONLY a JSON array, no prose, no code fences. Each item:
{"fact": "<short statement>", "icon": "briefcase" | "moon" | "heart" | "note"}`;

const ICONS = new Set(['briefcase', 'moon', 'heart', 'note']);

// Deterministic deny-list: even though DISTILL_SYSTEM tells the model never to
// record sensitive content, we do NOT rely on the model to obey — especially the
// weaker on-device Nano. Any candidate fact matching these patterns is dropped
// before it can be written to long-term memory (PRD FR-4.6, SR-8). This is the
// code-level backstop for the memory subsystem, mirroring reply-guard.js for
// replies. Conservative by design: rejecting a borderline fact is cheap; a
// diagnosis or self-harm note persisted about someone is not.
const SENSITIVE_FACT = [
  // Named clinical conditions / diagnoses.
  /\b(depression|depressed|bipolar|anxiety disorder|panic disorder|ptsd|c-?ptsd|ocd|adhd|schizophreni|psychosis|psychotic|eating disorder|anorexi|bulimi|borderline|bpd|autis|personality disorder|mental illness|clinically)\b/i,
  // Medication / dosage / treatment.
  /\b(medication|meds|antidepressant|ssri|snri|benzo|sertraline|prozac|zoloft|lexapro|xanax|lithium|adderall|\d+\s*mg|dosage|prescribed|prescription|therapy sessions?|in therapy|diagnos)\b/i,
  // Self-harm / suicidality / crisis.
  /\b(suicid|self-?harm|self harm|kill (myself|themselves|himself|herself)|cutting|overdose|wants? to die|end (their|his|her|my) life|abused?|assault|domestic violence|not safe|unsafe at home|hopeless)\b/i,
];

/** True if a candidate memory fact contains sensitive content that must never be stored. */
export function isSensitiveFact(fact) {
  return SENSITIVE_FACT.some((re) => re.test(fact || ''));
}

/**
 * Distill new memory candidates from recent turns.
 * @param history [{role, content}] recent turns (exclude crisis surfaces)
 * @param existing [{fact}] current memory items, for dedup
 * @param settings active engine settings
 * @returns array of { fact, icon } that are new (not near-duplicates)
 */
export async function distill({ history, existing = [], settings }) {
  const recent = history.slice(-6);
  if (recent.length < 2) return [];

  const transcript = recent
    .map((m) => `${m.role === 'user' ? 'Person' : 'Companion'}: ${m.content}`)
    .join('\n');

  const raw = await complete({
    system: DISTILL_SYSTEM,
    messages: [{ role: 'user', content: `Recent exchange:\n\n${transcript}\n\nExtract durable memories as JSON.` }],
    settings,
  });
  if (!raw) return [];

  const parsed = parseItems(raw);
  const seen = existing.map((m) => normalize(m.fact));
  const out = [];
  for (const item of parsed) {
    const fact = (item.fact || '').trim();
    if (!fact || fact.length < 8) continue;
    // Deterministic safety backstop: never persist sensitive content, whatever
    // the model returned.
    if (isSensitiveFact(fact)) continue;
    const norm = normalize(fact);
    if (seen.some((s) => similar(s, norm)) || out.some((o) => similar(normalize(o.fact), norm))) continue;
    out.push({ fact, icon: ICONS.has(item.icon) ? item.icon : 'note' });
    if (out.length >= 3) break;
  }
  return out;
}

function parseItems(raw) {
  // Tolerate stray prose / code fences around the JSON array.
  const match = raw.match(/\[[\s\S]*\]/);
  if (!match) return [];
  try {
    const arr = JSON.parse(match[0]);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function normalize(s) {
  return (s || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
}

// Simple word-overlap similarity to avoid saving near-duplicates.
function similar(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const wa = new Set(a.split(' '));
  const wb = new Set(b.split(' '));
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  const union = new Set([...wa, ...wb]).size;
  return union > 0 && inter / union >= 0.6;
}
