// One conversational turn: screen → card → reply → guard → save.

import * as storage from '../storage.js';
import * as db from '../db.js';
import { respond } from '../router.js';
import { isAcuteOverwhelm, HOSTED_TURNS } from '../prompt.js';
import { buildPersonalization } from '../personalize.js';
import { distill, summarize } from '../memory-distill.js';
import { screen, maxSeverity, shouldShowCard } from '../crisis.js';
import { classifyIntent } from '../crisis-intent.js';
import { scanReply, guardReply } from '../reply-guard.js';
import { EngineError, explain, needsSettings } from '../errors.js';
import { S, render, broadcast, company, reportError } from './state.js';
import { paintDraft } from './thread.js';
import { toast } from './dialog.js';

const isTalk = (m) => m.id !== 'draft' && m.content && (m.role === 'user' || m.role === 'assistant');
const plain = (m) => ({ role: m.role, content: m.content });
const visible = (convId) => S.activeConvId === convId;
const show = (convId) => { if (visible(convId)) render(); };

export async function send(text) {
  S.turn?.abort.abort(); // a reply still running in another conversation
  S.notice = null;
  if (!S.activeConvId) {
    const conv = await db.createConversation(text.length > 48 ? `${text.slice(0, 47).trimEnd()}…` : text);
    if (S.mode !== 'auto') await db.updateConversation(conv.id, { mode: S.mode });
    S.activeConvId = conv.id;
    S.messages = [];
    await storage.set({ activeConvId: conv.id });
  }
  const convId = S.activeConvId;
  const messages = S.messages;
  messages.push(await db.addMessage(convId, 'user', text));
  await runTurn(convId, messages);
}

/** Answer the last user message again. The old reply survives if this fails. */
export async function retry() {
  if (!S.activeConvId || S.turn || !S.messages.some((m) => m.role === 'user')) return;
  const last = S.messages.findLast((m) => m.role !== 'crisis'); // a card can land after the reply
  const old = last?.role === 'assistant' ? last : null;
  if (old) S.messages.splice(S.messages.indexOf(old), 1);
  await runTurn(S.activeConvId, S.messages, old);
}

/** Change what was said and continue from there; later messages are removed. */
export async function editAndResend(id, text) {
  const at = S.messages.findIndex((m) => m.id === id);
  if (at < 0 || !S.activeConvId) return;
  const removed = S.messages.splice(at + 1);
  await db.deleteMessages(removed.map((m) => m.id));
  await db.updateMessage(id, { content: text });
  S.messages[at].content = text;
  await forgetSummaryFrom(S.messages[at].at);
  await runTurn(S.activeConvId, S.messages);
}

/** A summary must not outlive the messages it was made from. */
export async function forgetSummaryFrom(at) {
  const conv = S.conversations.find((c) => c.id === S.activeConvId);
  if (conv?.summaryThrough && at <= conv.summaryThrough) await db.updateConversation(conv.id, { summary: '', summaryThrough: '' });
}

/**
 * @param {string} convId
 * @param {any[]} messages  owned by this turn even if the person navigates away
 * @param {any} [replaced]  the reply being regenerated
 */
async function runTurn(convId, messages, replaced = null) {
  const turn = { convId, abort: new AbortController(), messages };
  S.turn = turn;
  S.notice = null;
  S.rating = null;

  // Screen this message and the recent arc, so distress that builds is caught.
  const userTurns = messages.filter((m) => m.role === 'user').map((m) => m.content);
  const text = userTurns[userTurns.length - 1] || '';
  const arc = userTurns.slice(-4).join('\n');
  const own = screen(text).severity;
  let severity = maxSeverity(own, screen(arc).severity);
  const brief = severity === 'none' && isAcuteOverwhelm(text);

  const draft = { id: 'draft', role: 'assistant', content: '' };
  const addCard = async (level, ownLevel) => {
    if (!shouldShowCard(level, ownLevel, messages.filter((m) => m !== draft))) return;
    const card = { role: 'crisis', id: `card-${Date.now()}`, content: '', severity: level };
    const at = messages.indexOf(draft);
    messages.splice(at < 0 ? messages.length : at, 0, card);
    show(convId);
    Object.assign(card, await db.addMessage(convId, 'crisis', '', { severity: level }));
  };
  // Later layers may only raise the level, never lower it.
  const raise = async (level) => {
    if (maxSeverity(severity, level) === severity) return;
    severity = level;
    await addCard(level, 'elevated');
  };

  await addCard(severity, own);
  messages.push(draft);
  S.conversations = await db.listConversations();
  render();
  const classified = classifyIntent(arc, severity).then(raise).catch(reportError);

  const conv = S.conversations.find((c) => c.id === convId);
  const { store } = S;
  let reply = '';
  /** @type {string|null} */
  let engineId = null;
  /** @type {EngineError|null} */
  let failure = null;
  let blocked = false;
  /** @type {Promise<void>|undefined} */
  let signalled;
  try {
    const stream = respond({
      history: messages.filter(isTalk).map(plain),
      personalization: buildPersonalization({ ...store, memories: S.memory, message: text }),
      summary: conv?.summary,
      mode: conv?.mode || S.mode,
      cardShown: messages.slice(-5).some((m) => m.role === 'crisis'),
      brief,
      settings: store.settings,
      signal: turn.abort.signal,
      onSupportSignal: () => { signalled = raise('high'); },
      onEngine: (e) => {
        engineId = e.id;
        if (e.failed) toast(`${explain(e.failed, company(store.settings.activeProvider))} Answering on this device instead.`, 6000);
      },
    });
    for await (const delta of stream) {
      // Scan before painting, so an unsafe fragment is never on screen.
      if (!scanReply(reply + delta).safe) {
        reply += delta;
        blocked = true;
        break;
      }
      reply += delta;
      draft.content = reply;
      if (visible(convId)) paintDraft(reply);
    }
  } catch (e) {
    failure = e instanceof EngineError ? e : new EngineError('server', e?.message);
  }
  const stopped = turn.abort.signal.aborted;
  if (blocked) turn.abort.abort();
  await signalled;

  const guarded = guardReply(reply, { severity });
  await finish({ turn, draft, replaced, content: guarded.text.trim(), engineId, failure, stopped });
  await classified; // may still add a card beside the finished reply
  if (!failure && !stopped) await afterTurn(convId, messages);
}

async function finish({ turn, draft, replaced, content, engineId, failure, stopped }) {
  const { convId, messages } = turn;
  messages.splice(messages.indexOf(draft), 1);
  if (content) {
    messages.push(await db.addMessage(convId, 'assistant', content, { engine: engineId, ...(failure || stopped ? { interrupted: true } : {}) }));
    if (replaced) await db.deleteMessages([replaced.id]);
  } else if (replaced) {
    messages.push(replaced);
  }
  if (failure) {
    const text = explain(failure.kind, company(S.store.settings.activeProvider));
    S.notice = { convId, text: content ? `${text} The reply above is cut short.` : text, settings: needsSettings(failure.kind), retry: failure.kind !== 'none' };
  } else if (stopped && !content && !replaced) {
    S.notice = { convId, text: 'Stopped.', retry: true };
  }
  if (S.turn === turn) S.turn = null;
  S.conversations = await db.listConversations();
  broadcast();
  render();
}

// ---- after the reply: memory and long-conversation summary ------------------

async function afterTurn(convId, messages) {
  const talk = messages.filter(isTalk);
  await foldOldTurns(convId, talk);
  if (!S.store.memoryEnabled) return;
  if (talk.filter((m) => m.role === 'user').length % 3 !== 0) return;
  const found = await distill({ history: talk.map(plain), existing: S.memory, settings: S.store.settings });
  if (!found.length) return;
  const title = S.conversations.find((c) => c.id === convId)?.title || '';
  for (const { fact } of found) await db.addMemory(fact, { source: title, sourceConvId: convId });
  S.memory = await db.listMemory();
  broadcast();
  toast(found.length === 1 ? `Remembered: ${found[0].fact}` : `Remembered ${found.length} things. See About you.`);
}

const FOLD_EVERY = 8;
async function foldOldTurns(convId, talk) {
  const conv = S.conversations.find((c) => c.id === convId);
  const old = talk.slice(0, -HOSTED_TURNS + FOLD_EVERY).filter((m) => !conv?.summaryThrough || m.at > conv.summaryThrough);
  if (talk.length <= HOSTED_TURNS || old.length < FOLD_EVERY) return;
  const summary = await summarize({ previous: conv?.summary, turns: old.map(plain), settings: S.store.settings });
  if (!summary) return;
  await db.updateConversation(convId, { summary, summaryThrough: old[old.length - 1].at });
  S.conversations = await db.listConversations();
}
