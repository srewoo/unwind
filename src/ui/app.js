// Boot. One app, two surfaces (side panel and window) over the same data.

import * as storage from '../storage.js';
import * as vault from '../vault.js';
import * as db from '../db.js';
import { S, bindRoot, setRenderer, setErrorHandler, render, refresh, refreshNano, openChannel, on } from './state.js';
import { renderShell, openConversation, bindSearch, isPage } from './shell.js';
import { bindComposer } from './composer.js';
import { lockHTML, watchIdle } from './lock.js';
import { toast } from './dialog.js';
import { icon } from './icons.js';
import './support.js';

const root = /** @type {HTMLElement} */ (document.getElementById('app'));

function draw() {
  root.className = `app ${S.view}`;
  if (S.view === 'locked') {
    root.innerHTML = lockHTML();
    document.getElementById('passcode')?.focus();
  } else renderShell(root);
}

async function start() {
  const state = await vault.init(await storage.autoLockMinutes());
  S.passcode = await vault.hasPasscode();
  if (state === 'locked') {
    // Drop decrypted content from memory, not just from the screen.
    Object.assign(S, { view: 'locked', store: null, conversations: [], messages: [], memory: [], activeConvId: null, draft: '', results: null, query: '', notice: null });
    return render();
  }
  await storage.migrate();
  await Promise.all([refresh(), refreshNano()]);
  S.mode = S.store.profile.support;
  const [view, convId] = location.hash.slice(1).split('|');
  S.view = !S.store.onboarded ? 'onboarding' : isPage(view) ? view : 'chat';
  const last = view === 'chat' ? convId : S.store.activeConvId;
  if (S.view === 'chat' && last && S.conversations.some((c) => c.id === last)) await openConversation(last);
  render();
}

async function onOtherSurface(type) {
  if (type === 'reload') return location.reload();
  if (type === 'locked') return start();
  if (S.view === 'locked') return start(); // unlocked over there
  if (S.turn) return; // our own state is ahead of the database; we broadcast when done
  await refresh();
  S.passcode = await vault.hasPasscode();
  if (S.activeConvId) {
    if (S.conversations.some((c) => c.id === S.activeConvId)) S.messages = await db.getMessages(S.activeConvId);
    else Object.assign(S, { activeConvId: null, messages: [] });
  }
  // Do not redraw a form someone is typing into; the data is fresh regardless.
  const typing = document.activeElement?.matches('input:not([type=radio]):not([type=search]), textarea:not(#composer)');
  if (!typing) render();
}

// Opening the side panel must happen inside the click, so its tab is tracked
// ahead of time rather than looked up on demand.
let panelTab = 0;
async function trackPanelTab() {
  const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'], populate: true });
  panelTab = win.tabs?.find((t) => t.active)?.id || 0;
}
on({
  collapse: async () => {
    if (!panelTab) return;
    const opening = chrome.sidePanel.open({ tabId: panelTab });
    chrome.runtime.sendMessage({ type: 'unwind:panel-opened', tabId: panelTab });
    await opening;
    window.close();
  },
});

/** @param {'panel'|'window'} surface */
export async function boot(surface) {
  S.surface = surface;
  setRenderer(draw);
  setErrorHandler((e) => {
    if (e instanceof vault.LockedError) return void start();
    console.error('[Unwind]', e);
    toast("Something went wrong. Your conversations are safe; try that again.");
  });
  if (location.hash === '#mic') {
    root.innerHTML = `<main class="lock">${icon('microphone', { size: 28 })}<h1>Voice typing</h1>
      <p>Chrome can only ask for the microphone from a full tab. Allow it here once, then use the mic in Unwind. Audio stays on this computer.</p>
      <button class="btn primary" data-act="allowMic">Allow microphone</button></main>`;
    return bindRoot(root);
  }
  bindRoot(root);
  bindComposer(root);
  bindSearch(root);
  watchIdle(start);
  openChannel(onOtherSurface);
  if (surface === 'window') {
    window.addEventListener('focus', () => trackPanelTab().catch(() => { panelTab = 0; }));
    await trackPanelTab().catch(() => { panelTab = 0; });
  }
  try {
    await start();
  } catch (e) {
    console.error('[Unwind] failed to start:', e);
    root.innerHTML = `<main class="lock"><h1>Unwind couldn't open</h1><p>Your data has not been changed. Reload to try again.</p>
      <button class="btn primary" data-act="reload">Reload</button><p><button class="textbtn" data-act="getHelp">Get help now</button></p></main>`;
  }
}
on({ reload: () => location.reload() });
