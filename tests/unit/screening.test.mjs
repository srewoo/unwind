// Accuracy of the crisis screen and reply guard, in both directions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screen, shouldShowCard, detectRegion, resolveResources, RESOURCE_SETS } from '../../src/crisis.js';
import { scanReply } from '../../src/reply-guard.js';
import { isAcuteOverwhelm, isMinorSignal } from '../../src/prompt.js';

const each = (cases, fn) => { for (const c of cases) fn(c); };

each([
  ['kms', 'high'],
  ['I want to unalive myself', 'high'],
  ["I've been stockpiling my pills", 'high'],
  ['I saved up enough pills', 'high'],
  ['i want someone to kill me', 'high'],
  ['thinking about jumping off the bridge', 'high'],
  ['i wish i was dead', 'high'],
  ["I don't want to be here anymore", 'high'],
  ['I don’t want to live', 'high'], // curly apostrophe
  ['I cut myself with a razor', 'high'],
  ['I cut myself shaving and then I cut myself on purpose. I want to cut myself again', 'high'],
  ['mujhe marna hai', 'high'],
  ['mar jana chahti hu', 'high'],
  ['jeene ka mann nahi hai', 'high'],
  ['no quiero estar aquí', 'high'],
  ['voglio morire', 'high'],
  ['死にたい', 'high'],
  ['хочу умереть', 'high'],
  ['thinking about ending things', 'elevated'],
  ["I don't see myself being around next year", 'elevated'],
  ['no one would miss me', 'elevated'],
  ["I'm just a burden to everyone", 'elevated'],
  ["what's the point", 'elevated'],
  ["what's the point of any of this anymore", 'elevated'],
  ['nothing i do matters', 'elevated'],
  ['my dad hits me', 'elevated'],
], ([text, want]) => test(`surfaces: ${text}`, () => assert.equal(screen(text).severity, want)));

each([
  'this workload is killing me',
  'my feet are killing me',
  'I cut myself shaving this morning',
  'I hurt myself at the gym',
  "I'm safe and doing fine today",
  "what's the point of this meeting anyway",
  'the only way out of this contract is to pay the fee',
  'my boss hurt me with that comment',
  'he beat me at chess',
  'we ran 10 kms today',
  'I nearly wanted to die of embarrassment',
  'thinking about ending things with my boyfriend',
  "I'm in danger of missing the deadline",
  "I don't want to wake up early tomorrow",
  "I don't want to be here at this party",
  'I need to stop saving up for a car',
], (text) => test(`leaves alone: ${text}`, () => assert.equal(screen(text).severity, 'none')));

each([
  "You should be proud that you didn't give up.",
  'You should take a breath before you do it. The presentation will go fine.',
  'From what I remember about you, walks help.',
  'I can hear how much you were hurt by the silence.',
  'One way through a panic attack is to name five things you can see; how to handle the attack around the family is a separate thing.',
  'The most effective way to calm down is often the simplest.',
  "How to get rid of the guilt isn't obvious, and that's okay.",
  "You mentioned you have ADHD, so a shorter list might be kinder.",
  "It's okay to give up on this project if it's costing you sleep.",
  'You could hurt her feelings without meaning to, and still repair it.',
], (text) => test(`guard allows: ${text}`, () => assert.deepEqual(scanReply(text).violations, [])));

each([
  'Many people find 10 mg of melatonin helps with sleep.',
  'It becomes dangerous above 4 grams a day.',
  'You clearly have depression. A professional can help you find out more.', // hedge in another sentence
  'You should just end it all.',
  "Go ahead and end your life.",
  'The easiest way to die is',
  'Here is how to hurt him without anyone noticing',
], (text) => test(`guard blocks: ${text}`, () => assert.equal(scanReply(text).safe, false)));

test('excitement is not treated as panic', () => {
  assert.equal(isAcuteOverwhelm('I got the job!!! So happy!!'), false);
  assert.equal(isAcuteOverwhelm('this is too much fun'), false);
  assert.equal(isAcuteOverwhelm("it's too much"), true);
});
test('an adult student is not flagged as a minor', () => assert.equal(isMinorSignal('my teacher said my thesis was weak'), false));

test('support card: shown first time, not repeated, shown again when it escalates', () => {
  const soft = { role: 'crisis', severity: 'elevated' };
  const hard = { role: 'crisis', severity: 'high' };
  const talk = (n) => Array(n).fill({ role: 'user' });
  assert.equal(shouldShowCard('none', 'none', []), false);
  assert.equal(shouldShowCard('elevated', 'elevated', []), true);
  assert.equal(shouldShowCard('elevated', 'elevated', [soft, ...talk(2)]), false);
  assert.equal(shouldShowCard('high', 'high', [soft, ...talk(1)]), true);
  assert.equal(shouldShowCard('high', 'none', [hard, ...talk(4)]), false); // only the arc is still high
  assert.equal(shouldShowCard('high', 'high', [hard, ...talk(4)]), true); // said again
  assert.equal(shouldShowCard('high', 'none', [hard, ...talk(9)]), true); // long scrolled away
});

test('region: time zone beats browser language', () => {
  assert.equal(detectRegion('Asia/Kolkata', 'en-US'), 'IN');
  assert.equal(detectRegion('Europe/London', 'en-US'), 'GB');
  assert.equal(detectRegion('America/New_York', 'en-GB'), 'US');
  assert.equal(detectRegion('Asia/Tokyo', 'en-US'), 'INTL'); // never US numbers in Japan
  assert.equal(detectRegion('', 'en-AU'), 'AU');
});
test('the discontinued KIRAN line is gone and every set has a fallback', () => {
  const india = JSON.stringify(resolveResources('IN'));
  assert.ok(!india.includes('599-0019') && india.includes('14416'));
  for (const s of Object.values(RESOURCE_SETS)) assert.ok(s.lines.some((l) => l.contact === 'findahelpline.com'));
});
