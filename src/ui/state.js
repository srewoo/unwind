// Shared UI state and the event registry. No rendering here.

import * as storage from '../storage.js';
import * as db from '../db.js';
import { NANO } from '../providers.js';
import { modelsFor, isProvider } from '../models.js';
import { detectRegion } from '../crisis.js';

/**
 * @typedef {object} Turn  a reply in progress
 * @property {string} convId
 * @property {AbortController} abort
 * @property {any[]} messages  the message list it belongs to
 */

export const S = {
  /** @type {'panel'|'window'} */ surface: 'panel',
  view: 'chat',
  /** @type {Awaited<ReturnType<typeof storage.getAll>>} */ store: /** @type {any} */ (null),
  /** @type {import('../db.js').Conversation[]} */ conversations: [],
  /** @type {string|null} */ activeConvId: null,
  /** @type {any[]} */ messages: [],
  /** @type {import('../db.js').Memory[]} */ memory: [],
  /** @type {Turn|null} */ turn: null,
  nano: 'unknown',
  draft: '',
  mode: 'auto',
  sidebarOpen: false,
  menuOpen: false,
  query: '',
  /** @type {Map<string, string>|null} */ results: null,
  /** @type {string|null} */ editing: null,
  /** @type {string|null} */ rating: null,
  /** @type {{ convId: string|null, text: string, settings?: boolean, retry?: boolean }|null} */ notice: null,
  passcode: false,
};

/** @type {Record<string, (el: HTMLElement, e: Event) => unknown>} */
const handlers = {};
/** Register handlers for data-act (click), data-change and data-submit names. */
export const on = (map) => Object.assign(handlers, map);

export function bindRoot(root) {
  const listen = (type, attr) =>
    root.addEventListener(type, (e) => {
      const el = e.target instanceof Element ? e.target.closest(`[data-${attr}]`) : null;
      const fn = el && handlers[el.dataset[attr]];
      if (!fn) return;
      if (type === 'submit') e.preventDefault();
      Promise.resolve(fn(el, e)).catch(reportError);
    });
  listen('click', 'act');
  listen('change', 'change');
  listen('submit', 'submit');
}

let onError = (e) => console.error('[Unwind]', e);
export const setErrorHandler = (fn) => { onError = fn; };
export const reportError = (e) => onError(e);

let renderFn = () => {};
export const setRenderer = (fn) => { renderFn = fn; };
export const render = () => renderFn();

export async function refresh() {
  [S.store, S.conversations, S.memory] = await Promise.all([storage.getAll(), db.listConversations(), db.listMemory()]);
}
export async function refreshNano() {
  S.nano = await NANO.availability();
}

/** The person's helpline region: their choice, else the best guess. */
export function region(setting = S.store?.settings.region) {
  return setting || detectRegion(Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.language);
}

export const activeConv = () => S.conversations.find((c) => c.id === S.activeConvId);
export const streamingHere = () => !!S.turn && S.turn.convId === S.activeConvId;

const COMPANY = { openai: 'OpenAI', anthropic: 'Anthropic', gemini: 'Google' };
export const company = (id) => COMPANY[id] || 'The AI provider';

/** What will answer next, and where the words go. */
export function engine() {
  const { settings } = S.store;
  const id = settings.activeProvider;
  if (id && isProvider(id) && settings.keys[id]) {
    const model = modelsFor(id, settings).find((m) => m.id === settings.models[id]);
    return { id, label: model?.label || settings.models[id], where: `sent to ${company(id)} with your key` };
  }
  if (S.nano === 'available') return { id: 'nano', label: 'On-device AI', where: 'nothing leaves this computer' };
  return null;
}

// Side panel and window share data; tell the other one when it changes.
/** @type {BroadcastChannel|null} */
let channel = null;
export function openChannel(onMessage) {
  channel = new BroadcastChannel('unwind');
  channel.onmessage = (e) => Promise.resolve(onMessage(e.data)).catch(reportError);
}
export const broadcast = (type = 'changed') => channel?.postMessage(type);
