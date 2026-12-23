// Patterns from mood check-ins, computed on the device. Pure functions.
//
// Honesty rule: say nothing until there is enough data, and describe what was
// logged ("on days you tagged Work…"), never a cause.

export const MOODS = [
  { key: 'Overwhelmed', ic: 'cloud-storm', score: 1 },
  { key: 'Low', ic: 'cloud', score: 2 },
  { key: 'Stretched', ic: 'cloud-fog', score: 3 },
  { key: 'Okay', ic: 'sun-low', score: 4 },
  { key: 'Good', ic: 'sun', score: 5 },
];
export const FACTORS = ['Work', 'Sleep', 'People', 'Family', 'Health', 'Money'];

const MIN_ENTRIES = 5;
const MIN_PER_GROUP = 3;
const NOTICEABLE = 0.8; // on the 1–5 scale
const DAY = 86_400_000;

export const scoreOf = (mood) => MOODS.find((m) => m.key === mood)?.score ?? null;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

const scored = (moods) => moods.map((m) => ({ ...m, score: scoreOf(m.mood), t: Date.parse(m.at) })).filter((m) => m.score);

const partOfDay = (t) => {
  const h = new Date(t).getHours();
  if (h < 5) return 'late at night';
  if (h < 12) return 'in the morning';
  if (h < 17) return 'in the afternoon';
  return h < 22 ? 'in the evening' : 'late at night';
};

/** Average score with a tag vs. without it, strongest difference first. */
function contrasts(entries, groups, has) {
  return groups
    .map((g) => {
      const inside = entries.filter((e) => has(e, g));
      const outside = entries.filter((e) => !has(e, g));
      if (inside.length < MIN_PER_GROUP || outside.length < MIN_PER_GROUP) return null;
      return { group: g, count: inside.length, diff: mean(inside.map((e) => e.score)) - mean(outside.map((e) => e.score)) };
    })
    .filter((c) => c && Math.abs(c.diff) >= NOTICEABLE)
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
}

/**
 * Up to three plain-language observations from the last 60 days.
 * @param {import('./storage.js').Mood[]} moods
 * @returns {string[]}
 */
export function insights(moods, now = Date.now()) {
  const recent = scored(moods).filter((m) => now - m.t < 60 * DAY);
  if (recent.length < MIN_ENTRIES) return [];
  const out = [];

  const week = recent.filter((m) => now - m.t < 7 * DAY);
  const before = recent.filter((m) => now - m.t >= 7 * DAY && now - m.t < 28 * DAY);
  if (week.length >= MIN_PER_GROUP && before.length >= MIN_PER_GROUP) {
    const diff = mean(week.map((m) => m.score)) - mean(before.map((m) => m.score));
    if (diff <= -NOTICEABLE) out.push('This past week has been heavier than the weeks before it.');
    if (diff >= NOTICEABLE) out.push('This past week has been lighter than the weeks before it.');
  }

  const [factor] = contrasts(recent, FACTORS, (e, g) => (e.factors || []).includes(g));
  if (factor) out.push(`When you tag ${factor.group}, you tend to feel ${factor.diff < 0 ? 'heavier' : 'lighter'} than when you don't (${factor.count} check-ins).`);

  const [time] = contrasts(recent, ['in the morning', 'in the afternoon', 'in the evening', 'late at night'], (e, g) => partOfDay(e.t) === g);
  if (time) out.push(`Check-ins ${time.group} tend to be ${time.diff < 0 ? 'heavier' : 'lighter'} than at other times.`);

  return out.slice(0, 3);
}

/** One entry per day for the last `days` days, oldest first; score null = none. */
export function dailySeries(moods, days = 14, now = Date.now()) {
  const entries = scored(moods);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(start);
    day.setDate(start.getDate() - (days - 1 - i));
    const next = new Date(day);
    next.setDate(day.getDate() + 1);
    const inDay = entries.filter((e) => e.t >= day.getTime() && e.t < next.getTime());
    return { date: day, score: inDay.length ? mean(inDay.map((e) => e.score)) : null };
  });
}
