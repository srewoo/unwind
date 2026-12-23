// The message thread: rendering and per-message actions.

import * as storage from '../storage.js';
import * as db from '../db.js';
import { markdown, esc } from '../markdown.js';
import { FEEDBACK, welcome } from '../personalize.js';
import { icon } from './icons.js';
import { S, on, render, broadcast, streamingHere } from './state.js';
import { cardHTML } from './support.js';
import { retry, editAndResend, forgetSummaryFrom } from './turn.js';
import { confirmDialog, toast } from './dialog.js';

const TYPING = '<span class="typing" role="status" aria-label="Unwind is replying"><i></i><i></i><i></i></span>';

export function threadHTML() {
  if (!S.messages.length) return welcomeHTML();
  const last = S.messages.findLast((m) => m.role !== 'crisis');
  return `<div class="column" role="log" aria-label="Conversation">${S.messages.map((m) => messageHTML(m, m === last)).join('')}${noticeHTML()}</div>`;
}

function welcomeHTML() {
  const w = welcome({ ...S.store, conversations: S.conversations });
  return `<div class="welcome">
    <h1>${esc(w.title)}</h1><p>${esc(w.line)}</p>
    <ul class="openers">${w.openers.map((o) => `<li><button data-act="opener">${esc(o)}</button></li>`).join('')}</ul>
  </div>`;
}

function messageHTML(m, isLast) {
  if (m.role === 'crisis') return cardHTML(m.severity || 'high');
  if (m.role === 'user') return S.editing === m.id ? editorHTML(m) : userHTML(m);
  if (m.id === 'draft') return `<article class="msg bot" id="draft">${m.content ? markdown(m.content) : TYPING}</article>`;
  return `<article class="msg bot">${markdown(m.content)}
    ${m.interrupted ? '<p class="quiet">This reply was cut short.</p>' : ''}
    <div class="msg-actions ${isLast ? 'always' : ''}">
      ${isLast && !m.feedback ? feedbackHTML(m) : ''}
      ${isLast ? tool('retry', 'refresh', 'Try again') : ''}
      ${tool('copyMsg', 'copy', 'Copy', m.id)}${tool('deleteMsg', 'trash', 'Delete', m.id)}
    </div></article>`;
}

const tool = (act, ic, label, id = '') =>
  `<button class="iconbtn" data-act="${act}" data-id="${esc(id)}" aria-label="${label}" title="${label}">${icon(ic, { size: 15 })}</button>`;

function feedbackHTML(m) {
  if (S.rating !== m.id) {
    return `<button class="textbtn" data-act="rate" data-kind="helped" data-id="${esc(m.id)}">This helped</button>
      <button class="textbtn" data-act="openRating" data-id="${esc(m.id)}">Not quite</button>`;
  }
  return `<span class="rating" role="group" aria-label="What was off?">${Object.entries(FEEDBACK)
    .filter(([k]) => k !== 'helped')
    .map(([k, f]) => `<button class="chip" data-act="rate" data-kind="${k}" data-id="${esc(m.id)}">${f.label}</button>`)
    .join('')}</span>`;
}

const userHTML = (m) => `<article class="msg user"><div class="bubble">${esc(m.content)}</div>
  <div class="msg-actions">${tool('editMsg', 'edit', 'Edit', m.id)}${tool('copyMsg', 'copy', 'Copy', m.id)}${tool('deleteMsg', 'trash', 'Delete', m.id)}</div></article>`;

const editorHTML = (m) => `<form class="msg user editor" data-submit="saveEdit" data-id="${esc(m.id)}">
  <textarea name="text" rows="3" required aria-label="Edit your message">${esc(m.content)}</textarea>
  <div class="row end"><button type="button" class="btn" data-act="cancelEdit">Cancel</button><button class="btn primary">Send again</button></div></form>`;

function noticeHTML() {
  const n = S.notice;
  if (!n || n.convId !== S.activeConvId) return '';
  return `<div class="notice" role="status"><p>${esc(n.text)}</p><div class="row">
    ${n.settings ? '<button class="btn" data-act="view" data-view="settings">Open Settings</button>' : ''}
    ${n.retry ? '<button class="btn" data-act="retry">Try again</button>' : ''}</div></div>`;
}

// ---- live painting ----------------------------------------------------------

export function nearBottom(el) {
  return el.scrollHeight - el.scrollTop - el.clientHeight < 90;
}

let frame = 0;
/** Paint the growing reply at most once per frame, following only if at the end. */
export function paintDraft(text) {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    const el = document.getElementById('draft');
    const thread = document.getElementById('thread');
    if (!el || !thread) return;
    const follow = nearBottom(thread);
    el.innerHTML = markdown(text);
    if (follow) thread.scrollTop = thread.scrollHeight;
  });
}

// ---- actions ----------------------------------------------------------------

const find = (el) => S.messages.find((m) => m.id === el.dataset.id);

on({
  opener: (el) => {
    S.draft = `${el.textContent}. `;
    render();
    const box = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('composer'));
    box?.focus();
    box?.setSelectionRange(S.draft.length, S.draft.length);
  },
  retry: () => retry(),
  copyMsg: async (el) => {
    await navigator.clipboard.writeText(find(el)?.content || '');
    toast('Copied');
  },
  deleteMsg: async (el) => {
    const m = find(el);
    if (!m || streamingHere()) return;
    if (!(await confirmDialog({ title: 'Delete this message?', text: 'It will be removed from this device.', ok: 'Delete', danger: true }))) return;
    await db.deleteMessages([m.id]);
    await forgetSummaryFrom(m.at);
    S.messages = S.messages.filter((x) => x !== m);
    S.conversations = await db.listConversations();
    broadcast();
    render();
  },
  editMsg: (el) => {
    if (streamingHere()) return;
    S.editing = el.dataset.id || null;
    render();
    /** @type {HTMLElement|null} */ (document.querySelector('.editor textarea'))?.focus();
  },
  cancelEdit: () => { S.editing = null; render(); },
  saveEdit: async (el) => {
    const form = /** @type {HTMLFormElement} */ (el);
    const text = String(new FormData(form).get('text')).trim();
    if (!text) return;
    const at = S.messages.findIndex((m) => m.id === form.dataset.id);
    const laterTurns = S.messages.slice(at + 1).filter((m) => m.role === 'user').length;
    if (laterTurns && !(await confirmDialog({ title: 'Continue from here?', text: 'Everything after this message will be deleted, and Unwind will answer the new version.', ok: 'Send again' }))) return;
    S.editing = null;
    await editAndResend(form.dataset.id, text);
  },
  openRating: (el) => { S.rating = el.dataset.id || null; render(); },
  rate: async (el) => {
    const m = find(el);
    const kind = el.dataset.kind || '';
    if (!m || !FEEDBACK[kind]) return;
    m.feedback = kind;
    S.rating = null;
    await Promise.all([storage.addFeedback(kind), db.updateMessage(m.id, { feedback: kind })]);
    S.store = await storage.getAll();
    broadcast();
    render();
    toast(kind === 'helped' ? 'Good to know.' : "Noted. I'll adjust from here; Try again redoes this one.", 4500);
  },
});
