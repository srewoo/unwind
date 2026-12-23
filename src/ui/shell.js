// App frame: sidebar, top bar, and which page is showing.

import * as storage from '../storage.js';
import * as db from '../db.js';
import { esc } from '../markdown.js';
import { icon } from './icons.js';
import { S, on, render, activeConv, broadcast } from './state.js';
import { threadHTML, nearBottom } from './thread.js';
import { composerHTML, fitComposer } from './composer.js';
import { confirmDialog, textDialog } from './dialog.js';
import { aboutHTML } from './views/about.js';
import { checkinHTML } from './views/checkin.js';
import { settingsHTML } from './views/settings.js';
import { onboardingHTML } from './views/onboarding.js';

const PAGES = {
  checkin: { title: 'Check in', html: checkinHTML },
  about: { title: 'About you', html: aboutHTML },
  settings: { title: 'Settings', html: settingsHTML },
};
export const isPage = (v) => Object.hasOwn(PAGES, v);

let shown = ''; // what the last render displayed, to know when to reset scroll

export function renderShell(root) {
  const key = S.view === 'chat' ? `chat:${S.activeConvId}` : S.view;
  const same = key === shown;
  const scroller = root.querySelector('.scroll');
  const top = scroller?.scrollTop ?? 0;
  const stick = !scroller || nearBottom(scroller);
  const active = document.activeElement;
  const focusId = same && active instanceof HTMLElement ? active.id : '';
  const caret = active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && active.type === 'search') ? active.selectionStart : null;

  root.innerHTML = S.view === 'onboarding' ? onboardingHTML() : frameHTML();
  shown = key;

  const next = root.querySelector('.scroll');
  if (next) {
    if (S.view === 'chat') next.scrollTop = same && !stick ? top : next.scrollHeight;
    else next.scrollTop = same ? top : 0;
  }
  fitComposer();
  const target = document.getElementById(focusId || (!same && S.view === 'chat' ? 'composer' : ''));
  target?.focus();
  if (caret !== null && (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement)) target.setSelectionRange(caret, caret);
}

function frameHTML() {
  const page = PAGES[S.view];
  return `${S.sidebarOpen ? '<div class="scrim" data-act="toggleSidebar"></div>' : ''}
    ${sidebarHTML()}
    <main>${topbarHTML(page?.title || activeConv()?.title || '')}
      ${page
        ? `<div class="scroll page"><div class="column">${page.html()}</div></div>`
        : `<div class="scroll" id="thread">${threadHTML()}</div>${composerHTML()}`}
    </main>`;
}

function sidebarHTML() {
  const list = S.results ? S.conversations.filter((c) => S.results?.has(c.id)) : S.conversations;
  const nav = (view, ic, label) =>
    `<button data-act="view" data-view="${view}" ${S.view === view ? 'aria-current="page"' : ''}>${icon(ic)} ${label}</button>`;
  return `<aside class="${S.sidebarOpen ? 'open' : ''}" aria-label="Conversations and pages">
    <div class="brand">${icon('leaf', { size: 20 })} Unwind</div>
    <button class="btn primary wide" data-act="newChat">${icon('plus', { size: 16 })} New conversation</button>
    ${S.conversations.length > 3 || S.query ? `<input type="search" id="search" placeholder="Search conversations" aria-label="Search conversations" value="${esc(S.query)}">` : ''}
    <ul class="convs">${list.map(convHTML).join('')}${S.results && !list.length ? '<li class="quiet">Nothing found.</li>' : ''}</ul>
    <nav>${nav('checkin', 'mood-smile', 'Check in')}${nav('about', 'user', 'About you')}${nav('settings', 'settings', 'Settings')}
      ${S.passcode ? `<button data-act="lockNow">${icon('lock')} Lock</button>` : ''}</nav>
  </aside>`;
}

const convHTML = (c) => `<li><button data-act="openConv" data-id="${esc(c.id)}" ${S.view === 'chat' && c.id === S.activeConvId ? 'aria-current="true"' : ''}>
  <span class="conv-title">${esc(c.title)}</span><span class="conv-meta">${esc(S.results?.get(c.id) || when(c.updatedAt))}</span></button></li>`;

function topbarHTML(title) {
  const menu = S.view === 'chat' && S.activeConvId
    ? `<div class="menu-wrap"><button class="iconbtn" data-act="menu" aria-label="Conversation options" aria-expanded="${S.menuOpen}">${icon('dots')}</button>
        ${S.menuOpen ? `<div class="menu"><button data-act="renameConv">${icon('edit', { size: 15 })} Rename</button>
          <button class="danger" data-act="deleteConv">${icon('trash', { size: 15 })} Delete</button></div>` : ''}</div>`
    : '';
  const surface = S.surface === 'panel'
    ? `<button class="iconbtn" data-act="expand" aria-label="Open in its own window" title="Open in its own window">${icon('expand')}</button>`
    : `<button class="iconbtn" data-act="collapse" aria-label="Move to the side panel" title="Move to the side panel">${icon('collapse')}</button>`;
  return `<header><button class="iconbtn hamburger" data-act="toggleSidebar" aria-label="Menu" aria-expanded="${S.sidebarOpen}">${icon('menu')}</button>
    ${title ? `<h1 class="title">${esc(title)}</h1>` : '<span class="title"></span>'}
    <button class="textbtn help" data-act="getHelp">${icon('lifebuoy', { size: 16 })} Get help</button>${menu}${surface}</header>`;
}

function when(iso) {
  const start = (d) => new Date(d).setHours(0, 0, 0, 0);
  const days = Math.round((start(Date.now()) - start(iso)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return days < 7 ? `${days} days ago` : new Date(iso).toLocaleDateString();
}

// ---- navigation -------------------------------------------------------------

export async function openConversation(id) {
  const conv = S.conversations.find((c) => c.id === id);
  if (!conv) return newChat();
  Object.assign(S, { view: 'chat', activeConvId: id, sidebarOpen: false, menuOpen: false, editing: null, rating: null });
  S.mode = conv.mode || S.store.profile.support;
  // A reply still streaming there owns the live list; the database lags it.
  const { turn } = S;
  S.messages = turn && turn.convId === id ? turn.messages : await db.getMessages(id);
  await storage.set({ activeConvId: id });
}

async function newChat() {
  Object.assign(S, { view: 'chat', activeConvId: null, messages: [], sidebarOpen: false, menuOpen: false, editing: null, notice: null });
  S.mode = S.store.profile.support;
  await storage.set({ activeConvId: null });
}

let searchRun = 0;
export function bindSearch(root) {
  root.addEventListener('input', async (e) => {
    if (e.target.id !== 'search') return;
    S.query = e.target.value;
    const run = ++searchRun;
    const results = S.query.trim() ? await db.search(S.query) : null;
    if (run !== searchRun) return; // a newer keystroke is in flight
    S.results = results;
    render();
  });
}

on({
  view: (el) => { Object.assign(S, { view: el.dataset.view, sidebarOpen: false, menuOpen: false }); render(); },
  newChat: async () => { await newChat(); render(); },
  openConv: async (el) => { await openConversation(el.dataset.id); render(); },
  toggleSidebar: () => { S.sidebarOpen = !S.sidebarOpen; render(); },
  menu: () => { S.menuOpen = !S.menuOpen; render(); },
  renameConv: async () => {
    S.menuOpen = false;
    render();
    const title = await textDialog({ title: 'Rename conversation', value: activeConv()?.title, max: 120 });
    if (!title || !S.activeConvId) return;
    await db.updateConversation(S.activeConvId, { title });
    S.conversations = await db.listConversations();
    broadcast();
    render();
  },
  deleteConv: async () => {
    S.menuOpen = false;
    render();
    const id = S.activeConvId;
    if (!id || !(await confirmDialog({ title: 'Delete this conversation?', text: 'Its messages are removed from this device. Things Unwind remembered from it stay in About you until you delete them.', ok: 'Delete', danger: true }))) return;
    if (S.turn?.convId === id) S.turn.abort.abort();
    await db.deleteConversation(id);
    S.conversations = await db.listConversations();
    await newChat();
    broadcast();
    render();
  },
  expand: () => chrome.runtime.sendMessage({ type: 'unwind:expand', hash: S.view === 'chat' ? `chat|${S.activeConvId || ''}` : S.view }),
});
