// Message box: text, reply mode, voice, send/stop.

import * as db from '../db.js';
import * as stt from '../stt.js';
import { esc } from '../markdown.js';
import { MODES } from '../personalize.js';
import { icon } from './icons.js';
import { S, on, render, engine, streamingHere, reportError } from './state.js';
import { send } from './turn.js';
import { voiceState } from './voice.js';

const box = () => /** @type {HTMLTextAreaElement|null} */ (document.getElementById('composer'));

export function composerHTML() {
  const busy = streamingHere();
  const e = engine();
  const voice = stt.supported() && S.store.settings.sttEnabled;
  const v = voiceState();
  return `<div class="composer"><div class="column">
    <div class="box">
      <textarea id="composer" rows="1" maxlength="20000" placeholder="Say it however it comes out…" aria-label="Your message">${esc(S.draft)}</textarea>
      <div class="row">
        <label class="mode"><span class="sr">How should Unwind respond?</span>
          <select data-change="mode">${Object.entries(MODES).map(([k, m]) => `<option value="${k}" ${k === S.mode ? 'selected' : ''}>${m.label}</option>`).join('')}</select></label>
        <span class="voice-status" id="voice-status" role="status">${esc(v.text)}</span>
        ${voice ? `<button class="iconbtn ${v.recording ? 'rec' : ''}" data-act="mic" ${v.busy ? 'disabled' : ''} aria-label="${v.recording ? 'Stop recording' : 'Speak instead of typing'}" title="${v.recording ? 'Stop' : 'Speak. Audio stays on this device.'}">${icon(v.recording ? 'stop' : 'microphone')}</button>` : ''}
        ${busy
          ? `<button class="send" data-act="stopReply" aria-label="Stop reply" title="Stop">${icon('stop')}</button>`
          : `<button class="send" data-act="send" aria-label="Send" title="Send (Enter)">${icon('arrow-up')}</button>`}
      </div>
    </div>
    <p class="fine">${e ? `${esc(e.label)}, ${esc(e.where)}.` : '<button class="linkbtn" data-act="view" data-view="settings">Set up an AI to get replies.</button>'} Not therapy or a crisis service.</p>
  </div></div>`;
}

export function fitComposer() {
  const el = box();
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
}

export function insertText(text) {
  S.draft = S.draft.trim() ? `${S.draft.trim()} ${text}` : text;
  render();
  box()?.focus();
}

async function submit() {
  const text = S.draft.trim();
  if (!text || streamingHere()) return;
  S.draft = '';
  await send(text);
}

export function bindComposer(root) {
  root.addEventListener('input', (e) => {
    if (e.target !== box()) return;
    S.draft = box()?.value || '';
    fitComposer();
  });
  root.addEventListener('keydown', (e) => {
    // isComposing: Enter confirms a candidate in Hindi, Japanese, Chinese input.
    if (e.target !== box() || e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    submit().catch(reportError);
  });
}

on({
  send: submit,
  stopReply: () => S.turn?.abort.abort(),
  mode: async (el) => {
    S.mode = /** @type {HTMLSelectElement} */ (el).value;
    if (S.activeConvId) {
      await db.updateConversation(S.activeConvId, { mode: S.mode });
      S.conversations = await db.listConversations();
    }
  },
});
