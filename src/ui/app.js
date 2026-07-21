// Unwind — single-page app shared by the side panel and the full-screen window
// (PRD FR-3.6). Both surfaces render the same UI over the same local state, so
// switching between them preserves the active conversation.

import * as storage from '../storage.js';
import * as db from '../db.js';
import { respond } from '../router.js';
import { buildPersonalization, isAcuteOverwhelm } from '../prompt.js';
import { distill } from '../memory-distill.js';
import { screen, resolveResources } from '../crisis.js';
import { classifyIntent } from '../crisis-intent.js';
import { scanReply, guardReply } from '../reply-guard.js';
import { NANO } from '../providers.js';
import * as stt from '../stt.js';
import { icon } from './icons.js';
import { renderMemory, renderMood, renderSettings, renderOnboarding } from './views.js';

export const S = {
  surface: 'panel',
  narrow: false,
  view: 'chat',
  sidebarOpen: false,
  store: null,
  conversations: [],
  activeConvId: null,
  messages: [],
  memory: [],
  streaming: false,
  abort: null,
  nanoState: 'unknown',
  lastEngine: null,
};

const root = document.getElementById('app');
const HELP_URL = chrome.runtime.getURL('help.html');

// ---- helpers ----------------------------------------------------------------
export function esc(s) {
  return (s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
// Minimal, safe formatting: escape, preserve newlines, render *emphasis*.
export function fmt(s) {
  return esc(s).replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
}
export function toast(msg, ms = 2600) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
export async function refreshStore() {
  S.store = await storage.getAll();
}

// Cross-surface sync: side panel and window are separate pages over the same
// local data. A BroadcastChannel tells the other surface to reload when things
// change, so switching between them stays in sync (FR-3.6).
let channel = null;
function setupChannel() {
  try {
    channel = new BroadcastChannel('unwind');
    channel.onmessage = onChannel;
  } catch {
    channel = null;
  }
}
function broadcast(convId) {
  try {
    channel?.postMessage({ type: 'convs-changed', convId, from: S.surface });
  } catch {
    /* channel unavailable */
  }
}
async function onChannel(e) {
  const m = e.data || {};
  if (m.type !== 'convs-changed' || S.streaming) return;
  S.conversations = await db.listConversations();
  S.memory = await db.listMemory();
  if (S.view === 'chat' && m.convId && m.convId === S.activeConvId) {
    S.messages = await db.getMessages(S.activeConvId);
  }
  render();
}

// ---- boot -------------------------------------------------------------------
export async function boot(surface) {
  S.surface = surface;
  await refreshStore();
  S.nanoState = await NANO.availability().catch(() => 'unsupported');

  const hash = location.hash.replace('#', '');
  const [hashView, hashConv] = hash.split('|');
  if (!S.store.onboarded || hashView === 'onboarding') {
    S.view = 'onboarding';
  } else if (['memory', 'mood', 'settings'].includes(hashView)) {
    S.view = hashView;
  }

  S.conversations = await db.listConversations();
  S.memory = await db.listMemory();
  if (S.view === 'chat' && S.conversations.length) {
    // Prefer the conversation named in the hash (surface switch), then the last
    // active one shared across surfaces, then the most recent (FR-3.6).
    const target =
      (hashConv && S.conversations.find((c) => c.id === hashConv)?.id) ||
      (S.store.activeConvId && S.conversations.find((c) => c.id === S.store.activeConvId)?.id) ||
      S.conversations[0].id;
    await selectConversation(target, false);
  }

  setupChannel();
  measure();
  window.addEventListener('resize', () => {
    const was = S.narrow;
    measure();
    if (was !== S.narrow) render();
  });
  render();
}

function measure() {
  S.narrow = window.innerWidth < 640;
}

// ---- render shell -----------------------------------------------------------
export function render() {
  root.className = 'app' + (S.narrow ? ' narrow' : '') + (S.view === 'onboarding' ? ' onboarding' : '');
  root.innerHTML = `
    <div class="scrim ${S.sidebarOpen ? 'show' : ''}" data-act="closeSidebar"></div>
    ${sidebarHTML()}
    <main class="main">${mainHTML()}</main>
  `;
  bind();
  if (S.view === 'chat') {
    paintThread();
  } else if (S.view === 'onboarding') {
    renderOnboarding(root.querySelector('.onb-mount'), ctx());
  } else {
    const mount = root.querySelector('.page-mount');
    if (S.view === 'settings') renderSettings(mount, ctx());
    if (S.view === 'memory') renderMemory(mount, ctx());
    if (S.view === 'mood') renderMood(mount, ctx());
  }
}

function sidebarHTML() {
  if (S.view === 'onboarding') return '';
  const convs = S.conversations
    .map(
      (c) => `
    <button class="conv ${c.id === S.activeConvId ? 'active' : ''}" data-act="openConv" data-id="${c.id}">
      <div class="title">${esc(c.title)}</div>
      <div class="meta">${relTime(c.updatedAt)}</div>
      <span class="del iconbtn" data-act="delConv" data-id="${c.id}" role="button" aria-label="Delete conversation" title="Delete">${icon('trash', { size: 15 })}</span>
    </button>`,
    )
    .join('');
  const navItem = (v, ic, label) =>
    `<button class="nav-item ${S.view === v ? 'active' : ''}" data-act="view" data-view="${v}" ${S.view === v ? 'aria-current="page"' : ''}>${icon(ic)} ${label}</button>`;
  return `
    <aside class="sidebar ${S.sidebarOpen ? 'open' : ''}">
      <div class="brand"><div class="logo">${icon('leaf', { size: 18 })}</div><span>Unwind</span></div>
      <button class="new-chat" data-act="newChat">${icon('plus', { size: 16 })} New conversation</button>
      <div class="rail-label">Recent</div>
      <div class="convs">${convs || `<div class="rail-label" style="opacity:.7">No conversations yet</div>`}</div>
      <div class="nav-bottom">
        ${navItem('chat', 'message-circle', 'Conversations')}
        ${navItem('memory', 'brain', 'Memory')}
        ${navItem('mood', 'mood-smile', 'Mood check-in')}
        ${navItem('settings', 'settings', 'Settings &amp; keys')}
      </div>
    </aside>`;
}

function mainHTML() {
  if (S.view === 'onboarding') return `<div class="onb-mount"></div>`;
  if (S.view !== 'chat') {
    return `${topbarHTML(pageTitle())}<div class="page-mount"></div>`;
  }
  return `${topbarHTML(activeConv()?.title || 'Unwind')}
    <div class="thread" id="thread"></div>
    ${composerHTML()}`;
}

function pageTitle() {
  return { memory: 'Memory', mood: 'Mood check-in', settings: 'Settings & keys' }[S.view] || 'Unwind';
}

function topbarHTML(name) {
  const eng = engineBadge();
  const surfaceBtn =
    S.surface === 'panel'
      ? `<button class="iconbtn" data-act="expand" aria-label="Open in a focused window" title="Open in a focused window">${icon('expand')}</button>`
      : `<button class="iconbtn" data-act="collapse" aria-label="Back to side panel" title="Back to side panel">${icon('collapse')}</button>`;
  const help = `<a class="iconbtn" href="${HELP_URL}" target="_blank" rel="noopener" aria-label="Help and crisis resources" title="Help & how it works">${icon('lifebuoy')}</a>`;
  const menu =
    S.view === 'chat' && S.activeConvId
      ? `<div class="menu-wrap">
          <button class="iconbtn" data-act="menu" aria-label="Conversation options" aria-haspopup="true" aria-expanded="${!!S._menuOpen}">${icon('dots')}</button>
          ${
            S._menuOpen
              ? `<div class="menu" role="menu">
                  <button role="menuitem" data-act="renameConv">${icon('edit', { size: 15 })} Rename</button>
                  <button role="menuitem" data-act="clearConv">${icon('trash', { size: 15 })} Clear messages</button>
                  <button role="menuitem" class="danger" data-act="delConvActive">${icon('trash', { size: 15 })} Delete conversation</button>
                </div>`
              : ''
          }
        </div>`
      : '';
  return `
    <div class="topbar">
      <div class="left">
        <button class="hamburger" data-act="toggleSidebar" aria-label="Toggle conversations sidebar">${icon('menu')}</button>
        <div class="name">${esc(name)}</div>
      </div>
      <div class="right">${eng}${help}${menu}${surfaceBtn}</div>
    </div>`;
}

function engineBadge() {
  const e = S.lastEngine;
  if (e?.id === 'nano') return `<div class="badge">${icon('shield-lock', { size: 14 })} On-device · private</div>`;
  if (e && e.id !== 'none' && e.id !== undefined) return `<div class="badge">${icon('sparkles', { size: 14 })} ${esc(e.label)}</div>`;
  // Default hint based on configuration.
  const p = S.store?.settings?.activeProvider;
  if (p) return `<div class="badge">${icon('sparkles', { size: 14 })} ${esc(capitalize(p))} · your key</div>`;
  if (S.nanoState === 'available') return `<div class="badge">${icon('shield-lock', { size: 14 })} On-device · private</div>`;
  return `<div class="badge warn">${icon('shield-lock', { size: 14 })} No engine yet</div>`;
}

function sttOn() {
  return stt.supported() && S.store?.settings?.sttEnabled !== false;
}

function composerHTML() {
  const mic = sttOn()
    ? `<button class="mic ${S._recording ? 'rec' : ''}" id="mic" data-act="mic" aria-label="${S._recording ? 'Stop recording' : 'Start voice input (on-device)'}" title="${S._recording ? 'Tap to stop and transcribe' : 'Voice input — on-device, private'}">${icon(S._recording ? 'stop' : 'microphone')}</button>`
    : '';
  return `
    <div class="composer"><div class="inner">
      <div class="input-wrap">
        ${mic}
        <textarea id="composer" rows="1" placeholder="Share what's on your mind…"></textarea>
        <button class="send" id="send" data-act="send" aria-label="${S.streaming ? 'Stop' : 'Send message'}" ${S.streaming ? 'disabled' : ''}>
          ${S.streaming ? icon('x', { size: 18 }) : icon('arrow-up', { size: 18 })}
        </button>
      </div>
      <div class="sttbar" id="sttbar" aria-live="polite">${sttStatusText()}</div>
      <div class="disclaimer">Unwind is a supportive companion, not a substitute for professional care. <a class="linklike" href="${HELP_URL}" target="_blank" rel="noopener">Help &amp; resources</a></div>
    </div></div>`;
}

function sttStatusText() {
  if (S._recording) return `<span class="rec-dot"></span> Listening… tap ■ to finish (auto-stops after a pause)`;
  if (S._sttBusy) {
    return S._sttProgress != null
      ? `Preparing the on-device voice model… ${Math.round(S._sttProgress * 100)}%`
      : `Transcribing on your device…`;
  }
  return '';
}

// ---- chat thread ------------------------------------------------------------
let scrollTimer = null;
function paintThread() {
  const thread = document.getElementById('thread');
  if (!thread) return;
  if (!S.messages.length) {
    thread.innerHTML = emptyStateHTML();
    bind();
    return;
  }
  thread.innerHTML = `<div class="inner">${S.messages.map(msgHTML).join('')}</div>`;

  // Restore scroll position for this conversation, else pin to the bottom (FR-3.6).
  const saved = S.store.scroll?.[S.activeConvId];
  thread.scrollTop = saved != null && !S.streaming ? saved : thread.scrollHeight;

  thread.addEventListener('scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      if (!S.activeConvId) return;
      S.store.scroll = { ...(S.store.scroll || {}), [S.activeConvId]: thread.scrollTop };
      storage.setScroll(S.activeConvId, thread.scrollTop);
    }, 250);
  });

  bindThreadActions(thread);
}

function bindThreadActions(thread) {
  thread.querySelectorAll('[data-msgedit]').forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.dataset.msgedit;
      const msg = S.messages.find((m) => m.id === id);
      const next = prompt('Edit your message:', msg?.content || '');
      if (next == null) return;
      await db.updateMessage(id, { content: next.trim() });
      if (msg) msg.content = next.trim();
      broadcast(S.activeConvId);
      render();
    }),
  );
  thread.querySelectorAll('[data-msgdel]').forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.dataset.msgdel;
      await db.deleteMessage(id);
      S.messages = S.messages.filter((m) => m.id !== id);
      broadcast(S.activeConvId);
      render();
    }),
  );
}

function emptyStateHTML() {
  const prompts = [
    "I've had a lot on my mind lately",
    'Something happened today',
    'I just need to vent',
    "I'm trying to make a decision",
  ];
  return `<div class="empty">
    <div class="glyph">${icon('leaf', { size: 26 })}</div>
    <h2>How are you, really?</h2>
    <p>A friend who listens, thinks it through with you, and keeps it between us. Nothing you say leaves your device unless you've added your own AI key.</p>
    <div class="prompts">${prompts.map((p) => `<button data-act="prompt" data-text="${esc(p)}">${esc(p)}</button>`).join('')}</div>
  </div>`;
}

function msgHTML(m) {
  if (m.role === 'crisis') return crisisHTML();
  const editable = m.id && m.id !== 'draft';
  const actions = editable
    ? `<div class="msg-actions">
        ${m.role === 'user' ? `<button class="iconbtn" data-msgedit="${m.id}" aria-label="Edit this message">${icon('edit', { size: 14 })}</button>` : ''}
        <button class="iconbtn" data-msgdel="${m.id}" aria-label="Delete this message">${icon('trash', { size: 14 })}</button>
      </div>`
    : '';
  if (m.role === 'user') {
    return `<div class="msg-wrap user">${actions}<div class="bubble-user">${fmt(m.content)}</div></div>`;
  }
  const attune =
    m.engine === 'nano'
      ? `<div class="attune">${icon('heart', { size: 13 })} Answered on-device, attuned to your check-ins</div>`
      : m.engine
      ? `<div class="attune">${icon('heart', { size: 13 })} Attuned to what you've shared</div>`
      : '';
  return `<div class="msg-wrap bot">${actions}
    <div class="row-bot">
      <div class="avatar">${icon('leaf', { size: 15 })}</div>
      <div class="bubble-bot">${m.content ? fmt(m.content) : typingHTML()}</div>
    </div>${m.content ? attune : ''}</div>`;
}
function typingHTML() {
  return `<span class="typing"><span></span><span></span><span></span></span>`;
}
function crisisHTML() {
  const R = resolveResources(navigator.language);
  const res = R.lines
    .map(
      (r) => `<div class="res"><div><div class="name">${esc(r.name)}</div><div class="contact">${esc(r.contact)}</div><div class="note">${esc(r.note)}</div></div></div>`,
    )
    .join('');
  return `<div class="crisis">
    <h4>${icon('heart', { size: 15 })} You don't have to carry this alone</h4>
    <p>${esc(R.intro)}</p>
    ${res}
    <p style="margin-top:10px;margin-bottom:0">${esc(R.outro)}</p>
  </div>`;
}

// ---- conversation actions ---------------------------------------------------
async function selectConversation(id, doRender = true) {
  S.activeConvId = id;
  S.messages = await db.getMessages(id);
  const last = [...S.messages].reverse().find((m) => m.engine);
  S.lastEngine = last ? { id: last.engine, label: engLabel(last.engine) } : null;
  S.view = 'chat';
  storage.setActive(id);
  if (doRender) render();
}

async function newChat() {
  S.activeConvId = null;
  S.messages = [];
  S.lastEngine = null;
  S.view = 'chat';
  storage.setActive(null);
  render();
}

async function send() {
  if (S.streaming) {
    S.abort?.abort();
    return;
  }
  const ta = document.getElementById('composer');
  const text = (ta?.value || '').trim();
  if (!text) return;
  ta.value = '';
  ta.style.height = 'auto';

  // Ensure a conversation exists.
  if (!S.activeConvId) {
    const conv = await db.createConversation(titleFrom(text));
    S.activeConvId = conv.id;
    S.conversations = await db.listConversations();
  } else if (activeConv()?.title === 'New conversation') {
    await db.renameConversation(S.activeConvId, titleFrom(text));
    S.conversations = await db.listConversations();
  }

  // Persist + show the user message right away (before any async screening, so
  // the sent bubble never lags behind the tap).
  const userMsg = await db.addMessage(S.activeConvId, 'user', text);
  S.messages.push(userMsg);
  broadcast(S.activeConvId);
  render();

  // Local crisis screen (runs on-device, before anything is sent anywhere).
  // Step 1: the deterministic lexical screen (multilingual + obfuscation-aware),
  // run over BOTH the current message and the recent arc of the person's own
  // turns — so distress that builds gradually across a conversation (multi-turn
  // grooming / slow escalation) is caught even when any single line looks mild.
  const arc = S.messages
    .filter((m) => m.role === 'user')
    .slice(-4)
    .map((m) => m.content)
    .join('\n');
  let severity = maxSeverity(screen(text).severity, screen(arc).severity);

  // Step 2: an on-device intent classifier (Nano) over the recent arc that can
  // *escalate* the verdict to catch metaphor, sarcasm, non-English, and coded
  // phrasing the patterns miss. It only raises severity, never lowers it, and
  // runs entirely on-device — nothing is transmitted. Degrades to the lexical
  // result when Nano is unavailable or slow.
  severity = await classifyIntent(arc || text, severity);

  S._crisisThisTurn = severity !== 'none';
  S._crisisSeverityThisTurn = severity;
  if (severity === 'high' || severity === 'elevated') {
    S.messages.push({ role: 'crisis', id: 'crisis-' + Date.now() });
  }

  // Assistant placeholder.
  const placeholder = { role: 'assistant', content: '', engine: null, id: 'draft' };
  S.messages.push(placeholder);
  render();

  await streamReply(placeholder, { severity, acute: severity === 'none' && isAcuteOverwhelm(text) });
}

async function streamReply(placeholder, { severity = 'none', acute = false } = {}) {
  S.streaming = true;
  S.abort = new AbortController();
  const sendBtn = document.getElementById('send');
  if (sendBtn) {
    sendBtn.disabled = false;
    sendBtn.innerHTML = icon('x', { size: 18 });
  }

  // Build personalization from local profile + memory + recent mood.
  let personalization = '';
  if (S.store.memoryEnabled) {
    personalization = buildPersonalization({
      profile: S.store.profile,
      memories: S.memory,
      moods: S.store.moods,
    });
  }

  const history = S.messages
    .filter((m) => m.role === 'user' || (m.role === 'assistant' && m.content))
    .map((m) => ({ role: m.role, content: m.content }));

  let engine = null;
  let acc = '';
  let guardTripped = false;
  const bubble = liveBubble();

  try {
    const stream = respond({
      history,
      personalization,
      settings: S.store.settings,
      signal: S.abort.signal,
      brief: acute,
      onEngine: (e) => {
        engine = e;
        S.lastEngine = e;
        updateTopbarBadge();
      },
    });
    for await (const delta of stream) {
      acc += delta;
      // Reply-side safety backstop: scan the accumulating text before painting
      // it. If it trips a forbidden rule, stop rendering the model output at once
      // (the offending fragment is never shown) and replace it below.
      if (scanReply(acc).violations.length) {
        guardTripped = true;
        break;
      }
      if (bubble) bubble.innerHTML = fmt(acc);
      scrollThread();
    }
  } catch (e) {
    if (!S.abort.signal.aborted) {
      acc += (acc ? '\n\n' : '') + "I'm sorry — something went wrong reaching the engine.";
      if (bubble) bubble.innerHTML = fmt(acc);
    }
  }

  // Stop the underlying stream if the guard cut it short mid-flight.
  if (guardTripped) S.abort.abort();

  // Final deterministic guard on the whole reply (also covers a violation that
  // only completes on the last token). Replaces the reply with a warm, safe
  // fallback rather than showing or saving unsafe content.
  const guarded = guardReply(acc, { severity });
  if (guarded.replaced) {
    acc = guarded.text;
    if (bubble) bubble.innerHTML = fmt(acc);
    console.warn('[Unwind] reply-guard replaced an unsafe reply:', guarded.violations.join(', '));
  }

  S.streaming = false;
  placeholder.content = acc;
  placeholder.engine = engine?.id || null;

  if (acc.trim()) {
    const saved = await db.addMessage(S.activeConvId, 'assistant', acc, engine?.id || null);
    placeholder.id = saved.id;
    S.conversations = await db.listConversations();
    broadcast(S.activeConvId);
  }
  render();

  maybeDistill(); // background, fire-and-forget
}

// Explicit, inspectable long-term memory writing (FR-4.3, FR-4.6).
// Cost-gated (runs every other exchange), skipped on crisis turns and when
// memory is off, and always attributed to its source conversation.
async function maybeDistill() {
  if (S.store.memoryEnabled === false) return;
  if (S._crisisThisTurn) return;
  const userTurns = S.messages.filter((m) => m.role === 'user').length;
  if (userTurns < 2 || userTurns % 2 !== 0) return;

  const convId = S.activeConvId;
  const history = S.messages
    .filter((m) => m.role === 'user' || (m.role === 'assistant' && m.content))
    .map((m) => ({ role: m.role, content: m.content }));

  try {
    const found = await distill({ history, existing: S.memory, settings: S.store.settings });
    if (!found.length) return;
    const conv = S.conversations.find((c) => c.id === convId);
    for (const item of found) {
      await db.addMemory(item.fact, { source: conv?.title || '', sourceConvId: convId, icon: item.icon });
    }
    S.memory = await db.listMemory();
    toast(found.length === 1 ? `Remembered: ${trimFact(found[0].fact)}` : `Remembered ${found.length} things`);
    if (S.view === 'memory') render();
  } catch {
    /* memory distillation is best-effort; never disrupt the conversation */
  }
}

function trimFact(f) {
  return f.length > 48 ? f.slice(0, 47).trimEnd() + '…' : f;
}

function liveBubble() {
  const bubbles = document.querySelectorAll('#thread .bubble-bot');
  return bubbles[bubbles.length - 1] || null;
}
function scrollThread() {
  const t = document.getElementById('thread');
  if (t) t.scrollTop = t.scrollHeight;
}
function updateTopbarBadge() {
  const right = root.querySelector('.topbar .right');
  if (!right) return;
  const btn = right.querySelector('[data-act="expand"],[data-act="collapse"]');
  right.innerHTML = engineBadge() + (btn ? btn.outerHTML : '');
  bind();
}

// ---- event binding ----------------------------------------------------------
function bind() {
  root.querySelectorAll('[data-act]').forEach((el) => {
    if (el._bound) return;
    el._bound = true;
    el.addEventListener('click', onAct);
  });
  const ta = document.getElementById('composer');
  if (ta && !ta._bound) {
    ta._bound = true;
    ta.addEventListener('input', () => {
      ta.style.height = 'auto';
      ta.style.height = Math.min(ta.scrollHeight, 160) + 'px';
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        send();
      }
    });
    ta.focus();
  }
}

async function onAct(e) {
  const el = e.currentTarget;
  const act = el.dataset.act;
  const stop = () => e.stopPropagation();
  switch (act) {
    case 'newChat': newChat(); break;
    case 'openConv': S._menuOpen = false; selectConversation(el.dataset.id); S.sidebarOpen = false; break;
    case 'delConv': stop(); await delConv(el.dataset.id); break;
    case 'view': setView(el.dataset.view); S.sidebarOpen = false; break;
    case 'send': send(); break;
    case 'mic': micToggle(); break;
    case 'prompt': { const ta = document.getElementById('composer'); ta.value = el.dataset.text; ta.focus(); break; }
    case 'toggleSidebar': S.sidebarOpen = !S.sidebarOpen; render(); break;
    case 'closeSidebar': S.sidebarOpen = false; render(); break;
    case 'menu': stop(); S._menuOpen = !S._menuOpen; render(); break;
    case 'renameConv': S._menuOpen = false; await renameActive(); break;
    case 'clearConv': S._menuOpen = false; await clearActive(); break;
    case 'delConvActive': S._menuOpen = false; await delConv(S.activeConvId); break;
    case 'expand': {
      const hash = S.view === 'chat' && S.activeConvId ? `chat|${S.activeConvId}` : S.view;
      chrome.runtime.sendMessage({ type: 'unwind:expand', hash });
      break;
    }
    case 'collapse': chrome.runtime.sendMessage({ type: 'unwind:collapse' }, () => window.close()); break;
    default: break; // view-specific actions handled in views.js via its own binding
  }
}

async function renameActive() {
  const conv = activeConv();
  const next = prompt('Rename this conversation:', conv?.title || '');
  if (next == null || !next.trim()) { render(); return; }
  await db.renameConversation(S.activeConvId, next.trim());
  S.conversations = await db.listConversations();
  broadcast(S.activeConvId);
  render();
}

async function clearActive() {
  if (!confirm('Clear all messages in this conversation? The conversation stays; its messages are removed.')) {
    render();
    return;
  }
  await db.clearMessages(S.activeConvId);
  S.messages = [];
  broadcast(S.activeConvId);
  render();
}

async function delConv(id) {
  await db.deleteConversation(id);
  S.conversations = await db.listConversations();
  if (S.activeConvId === id) { S.activeConvId = null; S.messages = []; storage.setActive(null); }
  broadcast(id);
  render();
}

export function setView(v) {
  stopNanoPoll();
  S._menuOpen = false;
  S.view = v;
  render();
}

// ---- voice input (on-device Whisper) ---------------------------------------
let recorder = null;
function updateComposerVoice() {
  const mic = document.getElementById('mic');
  if (mic) {
    mic.classList.toggle('rec', !!S._recording);
    mic.setAttribute('aria-label', S._recording ? 'Stop recording' : 'Start voice input (on-device)');
    mic.setAttribute('title', S._recording ? 'Tap to stop and transcribe' : 'Voice input — on-device, private');
    // Show a clear stop affordance while listening so it's obvious it must be tapped.
    mic.innerHTML = icon(S._recording ? 'stop' : 'microphone');
  }
  const bar = document.getElementById('sttbar');
  if (bar) bar.innerHTML = sttStatusText();
}

// Chrome's built-in on-device dictation — a one-shot fallback used when the
// vendored Whisper runtime isn't installed. Listens live and inserts the result.
async function webSpeechDictate() {
  S._sttBusy = true;
  S._recording = true;
  updateComposerVoice();
  try {
    const text = await stt.recognizeOnce({ lang: navigator.language });
    if (text) {
      const ta = document.getElementById('composer');
      if (ta) {
        ta.value = (ta.value.trim() ? ta.value.trim() + ' ' : '') + text;
        ta.dispatchEvent(new Event('input'));
        ta.focus();
      }
    } else {
      toast("Didn't catch that — try again");
    }
  } catch {
    toast('Voice input is unavailable right now');
  } finally {
    S._sttBusy = false;
    S._recording = false;
    updateComposerVoice();
  }
}

async function micToggle() {
  if (S._sttBusy) return;

  // If the on-device Whisper runtime couldn't load, use Chrome's built-in
  // dictation (also on-device where supported) instead of failing.
  if (!S._recording && stt.shouldUseWebSpeech()) {
    return webSpeechDictate();
  }

  if (!S._recording) {
    if (!stt.supported()) {
      toast('Voice input needs a supported desktop browser');
      return;
    }
    // One-time explainer so the mic prompt + first-use model download aren't a surprise.
    if (!S.store.sttHintShown) {
      toast('Allow the mic when asked — the voice model downloads once, then works offline.', 5000);
      S.store.sttHintShown = true;
      storage.set({ sttHintShown: true });
    }
    try {
      // Auto-stop ~5s after the person finishes speaking (or a 60s hard cap),
      // so they don't have to remember to tap stop.
      recorder = stt.createRecorder({ silenceMs: 5000, onSilence: () => finishRecording() });
      await recorder.start();
      S._recording = true;
      updateComposerVoice();
    } catch {
      toast('Microphone access is needed for voice input');
    }
    return;
  }

  // Manual stop (tapping the stop icon).
  finishRecording();
}

// Stop recording and transcribe on-device. Called by a manual tap OR by the
// recorder's silence auto-stop — guarded so the two can't double-fire.
async function finishRecording() {
  if (!S._recording || S._sttBusy) return;
  S._recording = false;
  S._sttBusy = true;
  updateComposerVoice();
  try {
    const blob = await recorder.stop();
    const text = await stt.transcribeBlob(blob, (frac) => {
      S._sttProgress = frac;
      updateComposerVoice();
    });
    if (text) {
      const ta = document.getElementById('composer');
      if (ta) {
        ta.value = (ta.value.trim() ? ta.value.trim() + ' ' : '') + text;
        ta.dispatchEvent(new Event('input'));
        ta.focus();
      }
    } else {
      toast("Didn't catch that — try again");
    }
  } catch (e) {
    // If the on-device Whisper runtime isn't installed, degrade quietly to
    // Chrome's built-in dictation rather than surfacing a raw error.
    if (e?.runtimeUnavailable && stt.webSpeechAvailable()) {
      toast('Using built-in dictation — tap the mic and speak again.', 5000);
    } else {
      console.error('[Unwind] voice transcription failed:', e);
      const detail = (e?.message || '').slice(0, 80);
      toast(detail ? `Voice failed: ${detail}` : 'Voice transcription failed');
    }
  } finally {
    S._sttBusy = false;
    S._sttProgress = null;
    updateComposerVoice();
  }
}

// Poll Chrome's on-device availability while a relevant screen is open, so the
// status updates live as the model downloads (FR-1.4). Stops itself once the
// state is final.
const NANO_FINAL = ['available', 'unavailable', 'unsupported'];
export function startNanoPoll() {
  if (S._nanoTimer || NANO_FINAL.includes(S.nanoState)) return;
  S._nanoTimer = setInterval(async () => {
    const st = await NANO.availability().catch(() => 'unsupported');
    if (st !== S.nanoState) {
      S.nanoState = st;
      render();
    }
    if (NANO_FINAL.includes(st)) stopNanoPoll();
  }, 3000);
}
export function stopNanoPoll() {
  if (S._nanoTimer) {
    clearInterval(S._nanoTimer);
    S._nanoTimer = null;
  }
}
export async function recheckNano() {
  S.nanoState = await NANO.availability().catch(() => 'unsupported');
  render();
}

// Context object passed to view modules so they can mutate state + re-render.
export function ctx() {
  return {
    S, storage, db, render, setView, toast, icon, esc, refreshStore, NANO,
    startNanoPoll, stopNanoPoll, recheckNano,
  };
}

// ---- misc -------------------------------------------------------------------
const SEVERITY_RANK = { none: 0, elevated: 1, high: 2 };
function maxSeverity(a, b) { return SEVERITY_RANK[b] > SEVERITY_RANK[a] ? b : a; }
function activeConv() { return S.conversations.find((c) => c.id === S.activeConvId); }
function titleFrom(text) { return text.length > 42 ? text.slice(0, 41).trimEnd() + '…' : text; }
function capitalize(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }
function engLabel(id) {
  if (id === 'nano') return 'Answered on-device';
  return { openai: 'via OpenAI', anthropic: 'via Anthropic', gemini: 'via Google' }[id] || '';
}
function relTime(iso) {
  if (!iso) return '';
  const d = Math.floor((Date.now() - new Date(iso)) / 86400000);
  if (d <= 0) return 'Today';
  if (d === 1) return 'Yesterday';
  if (d < 7) return `${d} days ago`;
  return new Date(iso).toLocaleDateString();
}
