import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPersonalization, rankMemories, styleNotes, welcome } from '../../src/personalize.js';
import { insights, dailySeries } from '../../src/mood-insights.js';
import { assemble, SUPPORT_SIGNAL } from '../../src/prompt.js';
import { markdown } from '../../src/markdown.js';

const NOW = new Date(2026, 5, 17, 20, 0).getTime(); // a Wednesday evening
const DAY = 86_400_000;
const ago = (d) => new Date(NOW - d * DAY).toISOString();
const user = (content) => ({ role: 'user', content });

test('turning memory off drops what was learned but keeps what was asked for', () => {
  const input = {
    profile: { name: 'Sam', avoid: ['toxic positivity'] }, memories: [{ fact: 'Walks help.', at: ago(1) }],
    moods: [{ at: ago(0), mood: 'Low', factors: ['Work'], note: 'long day' }], now: NOW,
  };
  const off = buildPersonalization({ ...input, memoryEnabled: false });
  assert.match(off, /toxic positivity/);
  assert.doesNotMatch(off, /Walks help|long day/);
  const on = buildPersonalization(input);
  assert.match(on, /feeling Low, linked to work — "long day"/);
  assert.match(on, /Wednesday evening/);
});

test('memories relevant to the message come before newer ones', () => {
  const memories = [
    { fact: 'Enjoys cooking on Sundays.', at: ago(1), source: 'x' },
    { fact: 'Finds meetings with their manager draining.', at: ago(90), source: 'x' },
  ];
  assert.match(rankMemories(memories, 'another meeting with my manager today', NOW)[0].fact, /manager/);
  assert.match(rankMemories(memories, 'hello', NOW)[0].fact, /cooking/);
});

test('feedback becomes instructions, and the latest wins a contradiction', () => {
  assert.match(styleNotes([{ kind: 'long' }])[0], /shorter/);
  const notes = styleNotes([{ kind: 'shallow' }, { kind: 'advice' }, { kind: 'advice' }]).join(' ');
  assert.match(notes, /held back/);
  assert.doesNotMatch(notes, /more advice than/);
  assert.deepEqual(styleNotes([{ kind: 'helped' }]), []);
});

test('welcome uses name, last check-in, last conversation and goals', () => {
  const w = welcome({
    profile: { name: 'Sam', focus: ['Sleeping better'] }, moods: [{ at: ago(1), mood: 'Low' }],
    conversations: [{ title: 'The move', updatedAt: ago(1) }], now: NOW,
  });
  assert.equal(w.title, 'Good evening, Sam.');
  assert.equal(w.line, 'Yesterday you were feeling low. How is it now?');
  assert.match(w.openers[0], /The move/);
  assert.ok(w.openers.includes('I want to talk about sleeping better'));
  assert.doesNotMatch(JSON.stringify(welcome({ profile: {}, moods: [{ at: ago(1), mood: 'Low' }], conversations: [{ title: 'The move', updatedAt: ago(1) }], memoryEnabled: false, now: NOW })), /low|move/);
});

test('insights stay silent without enough data and find a real contrast', () => {
  const entry = (d, mood, factors = []) => ({ id: String(d), at: ago(d), mood, factors, note: '' });
  assert.deepEqual(insights([entry(1, 'Low', ['Work']), entry(2, 'Good')], NOW), []);
  const moods = [1, 2, 3].map((d) => entry(d, 'Low', ['Work'])).concat([4, 5, 6].map((d) => entry(d, 'Good')));
  assert.ok(insights(moods, NOW).some((i) => /tag Work.*heavier/.test(i)));
  assert.ok(!insights([1, 2, 3, 4, 5, 6].map((d) => entry(d, 'Okay', d % 2 ? ['Work'] : [])), NOW).some((i) => /Work/.test(i)));
  const series = dailySeries(moods, 14, NOW);
  assert.equal(series.length, 14);
  assert.equal(series[13].score, null);
  assert.equal(series[12].score, 2);
});

test('assemble: mode, summary, and safety taking precedence over mode', () => {
  const base = { history: [user('hi')], mode: 'listen', summary: 'They moved cities.' };
  assert.match(assemble(base).system, /just listen/);
  assert.match(assemble(base).system, /They moved cities/);
  const crisis = assemble({ ...base, cardShown: true }).system;
  assert.match(crisis, /card with real helplines/);
  assert.doesNotMatch(crisis, /asked you to just listen/);
});
test('assemble: only hosted models get the support signal; the persona prefix is stable', () => {
  const a = assemble({ history: [user('hi')] });
  const b = assemble({ history: [user("I'm 13")], brief: true });
  assert.equal(a.persona, b.persona);
  assert.ok(a.system.includes(SUPPORT_SIGNAL));
  assert.ok(!assemble({ history: [user('hi')], engine: 'nano' }).system.includes(SUPPORT_SIGNAL));
});
test('assemble: turns start with the user and strictly alternate', () => {
  const { messages } = assemble({ history: [{ role: 'assistant', content: 'x' }, user('a'), user('b'), { role: 'assistant', content: 'c' }, user('d')] });
  assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.equal(messages[0].content, 'a\n\nb');
});

test('markdown renders the subset', () => {
  assert.equal(markdown('Hi **there**\nyou'), '<p>Hi <strong>there</strong><br>you</p>');
  assert.equal(markdown('- a\n- *b*\n\n1. c'), '<ul><li>a</li><li><em>b</em></li></ul><ol><li>c</li></ol>');
  assert.equal(markdown('2 * 3 * 4 and snake_case_name'), '<p>2 * 3 * 4 and snake_case_name</p>');
});
test('markdown cannot emit anything a model or person injects', () => {
  const out = markdown('<img src=x onerror=alert(1)> [click](javascript:alert(1)) **<script>x</script>** `"><b>`');
  assert.doesNotMatch(out, /<(img|script|a|b)\b/);
});
