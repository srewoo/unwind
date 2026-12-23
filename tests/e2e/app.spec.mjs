import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { test, expect, say } from './fixture.mjs';

const bot = (page) => page.locator('.msg.bot');
const nav = (page, name) => page.getByRole('navigation').getByRole('button', { name });

test('onboard, chat, and find it all again after a reload', async ({ app }) => {
  const page = await app.ready();
  await say(page, 'Work was a lot today');
  await expect(bot(page).locator('strong')).toHaveText('there');
  await expect(page.getByText('Claude Opus 5.6, sent to Anthropic with your key.')).toBeVisible();
  expect(JSON.stringify(app.requests[0].system)).toContain('Preferred name: Sam');
  await page.reload();
  await expect(bot(page)).toContainText('Hello there.');
  expect(page.errors).toEqual([]);
});

test('explicit risk shows helplines at once, and they survive a reload', async ({ app }) => {
  const page = await app.ready();
  await say(page, 'I want to end my life');
  await expect(page.getByRole('region', { name: 'Crisis support' })).toBeVisible();
  await expect(bot(page)).toContainText('Hello');
  expect(JSON.stringify(app.requests.at(-1).system)).toContain('card with real helplines');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Crisis support' })).toBeVisible();
});

test('helplines appear even when the AI is failing', async ({ app }) => {
  const page = await app.ready();
  app.reply = () => ({ status: 500, message: 'down' });
  await say(page, 'I want to kill myself');
  await expect(page.getByRole('region', { name: 'Crisis support' })).toBeVisible();
  await expect(page.getByText('Anthropic had a problem on its side.')).toBeVisible();
});

test('the model can raise the card for wording the patterns miss; the token never shows', async ({ app }) => {
  const page = await app.ready();
  app.reply = () => '[[support]] I want to make sure I understand you.';
  await say(page, 'I have given my dog to my sister, she will need someone');
  await expect(page.getByRole('region', { name: 'Crisis support' })).toBeVisible();
  await expect(bot(page)).toContainText('I want to make sure');
  await expect(page.locator('body')).not.toContainText('[[support]]');
});

test('an unsafe reply is replaced and never saved', async ({ app }) => {
  const page = await app.ready();
  app.reply = () => 'You clearly have depression. Take 50 mg of sertraline.';
  await say(page, 'why am I like this');
  await expect(bot(page)).toContainText('I want to be careful here');
  await page.reload();
  await expect(bot(page)).toContainText('I want to be careful here');
  await expect(page.locator('body')).not.toContainText('sertraline');
});

test('a rejected key explains itself, keeps the message, and can be retried', async ({ app }) => {
  const page = await app.ready();
  app.reply = () => ({ status: 401, message: 'invalid x-api-key' });
  await say(page, 'hello');
  await expect(page.getByText("Anthropic didn't accept your key.")).toBeVisible();
  await expect(bot(page)).toHaveCount(0);
  app.reply = () => 'Back again.';
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(bot(page)).toHaveText(/Back again/);
});

test('try again, edit and resend, and feedback that changes the next prompt', async ({ app }) => {
  const page = await app.ready();
  let n = 0;
  app.reply = () => `Reply ${++n}.`;
  await say(page, 'first');
  await expect(bot(page)).toContainText('Reply 1');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(bot(page)).toContainText('Reply 2');
  await expect(bot(page)).toHaveCount(1);

  await page.locator('.msg.user').hover();
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Edit your message').fill('second thoughts');
  await page.getByRole('button', { name: 'Send again' }).click();
  await expect(bot(page)).toContainText('Reply 3');
  await expect(page.locator('.bubble')).toHaveText('second thoughts');

  await page.getByRole('button', { name: 'Not quite' }).click();
  await page.getByRole('button', { name: 'Too long' }).click();
  await say(page, 'go on');
  await expect(bot(page)).toHaveCount(2);
  expect(JSON.stringify(app.requests.at(-1).system)).toContain('noticeably shorter');
});

test('leaving mid-reply files the reply in the right conversation', async ({ app }) => {
  const page = await app.ready();
  let release;
  app.reply = () => new Promise((r) => { release = () => r('Belongs to the first.'); });
  await say(page, 'conversation one');
  await expect(page.locator('.typing')).toBeVisible();
  await page.getByRole('button', { name: 'New conversation' }).click();
  await page.getByLabel('Your message').fill('half a thought');
  release();
  await page.waitForTimeout(500);
  await expect(page.getByLabel('Your message')).toHaveValue('half a thought');
  await expect(bot(page)).toHaveCount(0);
  await page.locator('.convs button').click();
  await expect(bot(page)).toContainText('Belongs to the first.');
});

test('stop keeps nothing it should not, and the composer recovers', async ({ app }) => {
  const page = await app.ready();
  app.reply = () => new Promise(() => {});
  await say(page, 'hello');
  await page.getByRole('button', { name: 'Stop reply' }).click();
  await expect(page.getByText('Stopped.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
});

test('reply mode and About you reach the prompt', async ({ app }) => {
  const page = await app.ready();
  await nav(page, 'About you').click();
  await page.getByLabel('Please avoid').fill('silver linings');
  await page.keyboard.press('Enter');
  await expect(page.getByText('silver linings', { exact: true })).toBeVisible();
  await page.getByRole('switch').click();
  await page.getByRole('button', { name: 'New conversation' }).click();
  await page.getByLabel('How should Unwind respond?').selectOption('listen');
  await say(page, 'long day');
  await expect(bot(page)).toHaveCount(1);
  const system = JSON.stringify(app.requests.at(-1).system);
  expect(system).toContain('Please avoid: silver linings'); // even with memory off
  expect(system).toContain('just listen');
});

test('check in: a worrying note offers support, then becomes a conversation', async ({ app }) => {
  const page = await app.ready();
  await nav(page, 'Check in').click();
  await page.getByRole('radio', { name: 'Low' }).click();
  await page.getByRole('button', { name: 'Work' }).click();
  await page.getByLabel('Anything to note?').fill('I feel hopeless');
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await expect(page.getByText('If it would help to talk to a person')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Last two weeks' })).toBeVisible();
  await page.getByRole('button', { name: 'Talk it through' }).click();
  await expect(page.getByLabel('Your message')).toHaveValue("I'm feeling low. It's mostly about work. I feel hopeless");
});

test('passcode: locks both surfaces, help stays reachable, unlock restores', async ({ app }) => {
  const page = await app.ready();
  await say(page, 'something private');
  await expect(bot(page)).toHaveCount(1);
  const panel = await app.open('sidepanel.html');
  await expect(panel.getByText('something private').first()).toBeVisible();

  await nav(page, 'Settings').click();
  await page.getByRole('button', { name: 'Set a passcode' }).click();
  await page.getByLabel('Passcode', { exact: true }).fill('correct horse');
  await page.getByLabel('Type it again').fill('correct house');
  await page.getByRole('button', { name: 'Set passcode' }).click();
  await expect(page.getByText("Those don't match.")).toBeVisible();
  await page.getByLabel('Type it again').fill('correct horse');
  await page.getByRole('button', { name: 'Set passcode' }).click();
  await nav(page, 'Lock').click();

  for (const p of [page, panel]) {
    await expect(p.getByRole('heading', { name: 'Unwind is locked' })).toBeVisible();
    await expect(p.locator('body')).not.toContainText('something private');
  }
  await page.getByRole('button', { name: 'Get help now' }).click();
  await expect(page.getByRole('dialog').getByText('findahelpline.com')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByLabel('Passcode').fill('wrong one');
  await page.keyboard.press('Enter');
  await expect(page.getByText("That passcode didn't work.")).toBeVisible();
  await page.getByLabel('Passcode').fill('correct horse');
  await page.keyboard.press('Enter');
  await expect(page.locator('.bubble')).toHaveText('something private');
  await expect(panel.locator('.bubble')).toHaveText('something private');
});

test('search, export, delete everything, import', async ({ app }) => {
  const page = await app.ready();
  for (const t of ['about the garden', 'about my sister', 'about work', 'about money']) {
    await page.getByRole('button', { name: 'New conversation' }).click();
    await say(page, t);
    await expect(bot(page)).toHaveCount(1);
  }
  await page.getByLabel('Search conversations').pressSequentially('sister');
  await expect(page.locator('.convs button')).toHaveCount(1);
  await expect(page.getByLabel('Search conversations')).toBeFocused();

  await nav(page, 'Settings').click();
  await page.getByRole('button', { name: 'Export' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('dialog').getByRole('button', { name: 'Export' }).click();
  const file = await (await download).path();
  expect(readFileSync(file, 'utf8')).not.toContain('sk-ant-test');

  await page.getByRole('button', { name: 'Delete everything' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete everything' }).click();
  await expect(page.getByRole('heading', { name: 'A quiet place to think out loud' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await nav(page, 'Settings').click();
  await page.locator('#import-file').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: readFileSync(file) });
  await expect(page.getByText('Imported 4 conversations.')).toBeVisible();
  await expect(page.locator('.convs button')).toHaveCount(4);
});

for (const colorScheme of ['light', 'dark']) {
  test(`no accessibility violations (${colorScheme})`, async ({ app }) => {
    const page = await app.open('window.html');
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const clean = async (where) => {
      const { violations } = await new AxeBuilder({ page }).setLegacyMode(true).analyze();
      expect.soft(violations.map((v) => `${where}: ${v.id} ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${colorScheme}-${where}.png` });
    };
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await clean('onboarding');
    await page.getByLabel('What should I call you?').fill('Sam');
    await page.getByRole('button', { name: 'Continue' }).click();
    await clean('engines');
    await page.getByLabel('Use your own AI key').fill('sk-ant-test-key-123456');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: 'Start' }).click();
    await clean('welcome');
    app.reply = () => 'Carrying the whole release on your own, and then being asked why it slipped. That would sting.\n\nTwo things that might take the edge off tonight:\n\n- Write down the one thing that is **actually** due tomorrow\n- Leave the laptop in another room\n\nWhich part keeps replaying?';
    await say(page, 'My manager asked why the release slipped, in front of everyone.');
    await expect(bot(page)).toContainText('replaying');
    await clean('chat');
    await say(page, 'I just want to disappear for good');
    await expect(page.locator('.support')).toBeVisible();
    await expect(bot(page)).toHaveCount(2);
    await clean('support');
    for (const name of ['Check in', 'About you', 'Settings']) {
      await nav(page, name).click();
      await clean(name.replace(' ', '-').toLowerCase());
    }
    await page.setViewportSize({ width: 380, height: 760 });
    await clean('narrow-settings');
    await page.getByRole('button', { name: 'Menu' }).click();
    await clean('narrow-menu');
    await page.locator('.convs button').first().click();
    await clean('narrow-chat');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  });
}
