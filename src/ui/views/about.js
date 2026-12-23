// About you: what the person told Unwind, and what it remembered.

import * as storage from '../../storage.js';
import * as db from '../../db.js';
import { esc } from '../../markdown.js';
import { MODES, styleNotes, buildPersonalization } from '../../personalize.js';
import { icon } from '../icons.js';
import { S, on, render, broadcast } from '../state.js';
import { textDialog, confirmDialog } from '../dialog.js';

export const TONES = ['Gentle & warm', 'Direct & practical', 'Playful & light', 'Quiet & spacious'];

export const modeOptions = (selected) =>
  Object.entries(MODES).map(([k, m]) => `<option value="${k}" ${k === selected ? 'selected' : ''}>${m.label}</option>`).join('');

export function aboutHTML() {
  const p = S.store.profile;
  const notes = styleNotes(S.store.feedback);
  const brief = buildPersonalization({ ...S.store, memories: S.memory });
  return `<section>
    <label class="field"><span>What should I call you?</span><input data-change="profile" data-field="name" id="p-name" maxlength="80" value="${esc(p.name)}"></label>
    <label class="field"><span>How should I sound?</span><select data-change="profile" data-field="tone" id="p-tone">${TONES.map((t) => `<option ${t === p.tone ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
    <label class="field"><span>When you bring me something hard</span><select data-change="profile" data-field="support" id="p-support">${modeOptions(p.support)}</select></label>
    <label class="field"><span>Anything you'd like me to know</span><textarea data-change="profile" data-field="about" id="p-about" rows="3" maxlength="1000" placeholder="Who's in your life, what this year has been like, how you'd like to be spoken to…">${esc(p.about)}</textarea></label>
    ${tags('focus', "What you're working on", p.focus, 'e.g. sleeping better')}
    ${tags('avoid', 'Please avoid', p.avoid, 'e.g. toxic positivity')}
    ${notes.length ? `<div class="field"><span>What your feedback has taught me</span><ul class="plain">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
      <button class="btn" data-act="resetFeedback">Forget this feedback</button></div>` : ''}
  </section>
  <section>
    <div class="row between"><h2>What I remember</h2>
      <button class="switch" role="switch" aria-checked="${S.store.memoryEnabled}" data-act="toggleMemory" aria-label="Remember things between conversations"></button></div>
    <p class="quiet">${S.store.memoryEnabled
      ? 'Themes from our conversations, so you don\'t have to start over. Diagnoses, medication and crisis moments are never saved.'
      : 'Off. Nothing new is saved, and what is below and your check-ins are not used in replies. What you set above still applies.'}</p>
    <ul class="memories">${S.memory.map((m) => `<li><div><p>${esc(m.fact)}</p><p class="quiet">${m.source ? `From “${esc(m.source)}”` : 'Added by you'}</p></div>
      <button class="iconbtn" data-act="editMemory" data-id="${esc(m.id)}" aria-label="Edit">${icon('edit', { size: 16 })}</button>
      <button class="iconbtn" data-act="deleteMemory" data-id="${esc(m.id)}" aria-label="Forget this">${icon('trash', { size: 16 })}</button></li>`).join('') || '<li class="quiet">Nothing yet.</li>'}</ul>
    <button class="btn" data-act="addMemory">${icon('plus', { size: 15 })} Add something to remember</button>
  </section>
  <details class="disclosure"><summary>See exactly what goes along with your messages</summary>
    <pre>${esc(brief || 'Nothing yet.')}</pre></details>`;
}

const tags = (field, label, list, placeholder) => `<form class="field" data-submit="addTag" data-field="${field}"><label for="t-${field}">${label}</label>
  ${list.length ? `<ul class="tags">${list.map((t, i) => `<li>${esc(t)}<button type="button" data-act="removeTag" data-field="${field}" data-i="${i}" aria-label="Remove ${esc(t)}">${icon('x', { size: 12 })}</button></li>`).join('')}</ul>` : ''}
  <div class="row"><input id="t-${field}" name="tag" maxlength="120" placeholder="${placeholder}"><button class="btn">Add</button></div></form>`;

async function saveProfile(patch) {
  const profile = { ...S.store.profile, ...patch };
  await storage.set({ profile });
  S.store.profile = profile;
  if (patch.support && !S.activeConvId) S.mode = patch.support;
  broadcast();
}
async function reloadMemory() {
  S.memory = await db.listMemory();
  broadcast();
  render();
}

on({
  profile: (el) => {
    const input = /** @type {HTMLInputElement} */ (el);
    return saveProfile({ [input.dataset.field || '']: input.value.trim() });
  },
  addTag: async (el) => {
    const form = /** @type {HTMLFormElement} */ (el);
    const field = form.dataset.field === 'avoid' ? 'avoid' : 'focus';
    const tag = String(new FormData(form).get('tag')).trim();
    if (!tag) return;
    await saveProfile({ [field]: [...new Set([...S.store.profile[field], tag])].slice(0, 20) });
    render();
    document.getElementById(`t-${field}`)?.focus();
  },
  removeTag: async (el) => {
    const field = el.dataset.field === 'avoid' ? 'avoid' : 'focus';
    await saveProfile({ [field]: S.store.profile[field].filter((_, i) => i !== Number(el.dataset.i)) });
    render();
  },
  resetFeedback: async () => {
    await storage.set({ feedback: [] });
    S.store.feedback = [];
    broadcast();
    render();
  },
  toggleMemory: async () => {
    S.store.memoryEnabled = !S.store.memoryEnabled;
    await storage.set({ memoryEnabled: S.store.memoryEnabled });
    broadcast();
    render();
  },
  addMemory: async () => {
    const fact = await textDialog({ title: 'What should I remember?', multiline: true, max: 300 });
    if (!fact) return;
    await db.addMemory(fact);
    await reloadMemory();
  },
  editMemory: async (el) => {
    const m = S.memory.find((x) => x.id === el.dataset.id);
    const fact = m && (await textDialog({ title: 'Edit', value: m.fact, multiline: true, max: 300 }));
    if (!fact) return;
    await db.updateMemory(m.id, { fact });
    await reloadMemory();
  },
  deleteMemory: async (el) => {
    if (!(await confirmDialog({ title: 'Forget this?', text: 'I won\'t bring it up again.', ok: 'Forget', danger: true }))) return;
    await db.deleteMemory(el.dataset.id);
    await reloadMemory();
  },
});
