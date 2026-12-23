// Loads the real extension in Chromium. Only the AI provider's network
// responses and Chrome's native permission prompt are faked.
import { test as base, expect, chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));

export class App {
  constructor(context, id) {
    this.context = context;
    this.id = id;
    this.requests = [];
    /** Set per test: (requestBody) => string | { status, message } | Promise */
    this.reply = () => 'Hello **there**.';
  }

  async open(path = 'window.html') {
    const page = await this.context.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()));
    await page.addInitScript(() => { chrome.permissions.request = async () => true; });
    await page.route('https://api.anthropic.com/**', (route) => this.#answer(route));
    await page.goto(`chrome-extension://${this.id}/${path}`);
    return page;
  }

  async #answer(route) {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (route.request().url().includes('/models')) {
      return route.fulfill({ headers, json: { data: [{ id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', lifecycle: 'active' }, { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5' }] } });
    }
    const body = route.request().postDataJSON();
    this.requests.push(body);
    const system = JSON.stringify(body.system);
    const background = /extracting durable facts|Summarize the earlier part/.test(system);
    const r = background ? '[]' : await this.reply(body);
    if (typeof r !== 'string') return route.fulfill({ status: r.status, headers, json: { error: { message: r.message } } });
    const events = r.match(/[\s\S]{1,7}/g).map((text) => `data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text } })}\n\n`);
    return route.fulfill({ headers: { ...headers, 'content-type': 'text/event-stream' }, body: events.join('') });
  }

  /** Onboard with a name and a key, ending on the empty chat. */
  async ready(path) {
    const page = await this.open(path);
    await page.getByLabel('What should I call you?').fill('Sam');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Use your own AI key').fill('sk-ant-test-key-123456');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByRole('heading', { name: /, Sam/ })).toBeVisible();
    return page;
  }
}

export async function say(page, text) {
  await page.getByLabel('Your message').fill(text);
  await page.keyboard.press('Enter');
}

export const test = base.extend({
  // eslint-disable-next-line no-empty-pattern
  app: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium', viewport: { width: 1040, height: 760 },
      args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`],
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
    await use(new App(context, new URL(worker.url()).host));
    await context.close();
  },
});
export { expect };
