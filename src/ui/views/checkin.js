// Mood check-in: log, two-week view, and patterns.

import * as storage from '../../storage.js';
import { MOODS, FACTORS, insights, dailySeries } from '../../mood-insights.js';
import { screen } from '../../crisis.js';
import { esc } from '../../markdown.js';
import { icon } from '../icons.js';
import { S, on, render, broadcast } from '../state.js';
import { cardHTML } from '../support.js';
import { toast } from '../dialog.js';

const blank = () => ({ mood: '', factors: /** @type {string[]} */ ([]), note: '' });
let entry = blank();
/** The check-in just saved, offered as the start of a conversation. */
let saved = /** @type {ReturnType<typeof blank>|null} */ (null);

export function checkinHTML() {
  return `<section>${saved ? savedHTML(saved) : formHTML()}</section>${S.store.moods.length ? historyHTML() : ''}`;
}

const formHTML = () => `<h2>How are you, really?</h2>
  <div class="moods" role="radiogroup" aria-label="How you feel">${MOODS.map((m) => `<button role="radio" aria-checked="${entry.mood === m.key}" data-act="pickMood" data-mood="${m.key}">${icon(m.ic, { size: 24 })}${m.key}</button>`).join('')}</div>
  <h3>What's part of it?</h3>
  <div class="chips">${FACTORS.map((f) => `<button class="chip" aria-pressed="${entry.factors.includes(f)}" data-act="toggleFactor" data-factor="${f}">${f}</button>`).join('')}</div>
  <label class="field"><span>Anything to note?</span><textarea id="mood-note" rows="3" maxlength="2000" data-change="moodNote">${esc(entry.note)}</textarea></label>
  <button class="btn primary" data-act="saveMood">Save check-in</button>`;

function savedHTML(s) {
  const { severity } = screen(s.note);
  return `<h2>Saved.</h2>${severity !== 'none' ? cardHTML(severity) : ''}
    <div class="row"><button class="btn primary" data-act="talkItThrough">Talk it through</button><button class="btn" data-act="newCheckin">Done</button></div>`;
}

function historyHTML() {
  const days = dailySeries(S.store.moods);
  const found = insights(S.store.moods);
  const label = (d) => d.date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const name = (score) => MOODS[Math.round(score) - 1].key;
  return `<section><h2>Last two weeks</h2>
    <ol class="chart">${days.map((d) => `<li title="${esc(label(d))}: ${d.score ? name(d.score) : 'no check-in'}"><span class="bar" style="height:${d.score ? d.score * 20 : 0}%"></span><span class="day">${d.date.toLocaleDateString(undefined, { weekday: 'narrow' })}</span><span class="sr">${esc(label(d))}: ${d.score ? name(d.score) : 'no check-in'}</span></li>`).join('')}</ol>
    ${found.length
      ? `<ul class="plain">${found.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`
      : '<p class="quiet">Patterns appear here once there are enough check-ins to mean something.</p>'}</section>
  <section><h2>Recent check-ins</h2><ul class="memories">${S.store.moods.slice(0, 10).map((m) => `<li><div>
      <p>${esc(m.mood)}${m.factors?.length ? ` <span class="quiet">${esc(m.factors.join(', '))}</span>` : ''}</p>${m.note ? `<p>${esc(m.note)}</p>` : ''}
      <p class="quiet">${new Date(m.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p></div>
      <button class="iconbtn" data-act="deleteMood" data-id="${esc(m.id)}" aria-label="Delete check-in">${icon('trash', { size: 16 })}</button></li>`).join('')}</ul></section>`;
}

async function reload() {
  S.store = await storage.getAll();
  broadcast();
  render();
}

on({
  pickMood: (el) => { entry.mood = el.dataset.mood || ''; render(); },
  toggleFactor: (el) => {
    const f = el.dataset.factor || '';
    entry.factors = entry.factors.includes(f) ? entry.factors.filter((x) => x !== f) : [...entry.factors, f];
    render();
  },
  moodNote: (el) => { entry.note = /** @type {HTMLTextAreaElement} */ (el).value; },
  saveMood: async () => {
    if (!entry.mood) { toast('Pick the one that fits best first.'); return; }
    saved = { ...entry, note: entry.note.trim() };
    await storage.addMood(saved);
    entry = blank();
    await reload();
  },
  newCheckin: () => { saved = null; render(); },
  talkItThrough: async () => {
    if (!saved) return;
    const why = saved.factors.length ? ` It's mostly about ${saved.factors.join(' and ').toLowerCase()}.` : '';
    S.draft = `I'm feeling ${saved.mood.toLowerCase()}.${why}${saved.note ? ` ${saved.note}` : ''}`;
    saved = null;
    await storage.set({ activeConvId: null });
    Object.assign(S, { view: 'chat', activeConvId: null, messages: [], mode: S.store.profile.support });
    render();
  },
  deleteMood: async (el) => { await storage.deleteMood(el.dataset.id); await reload(); },
});
