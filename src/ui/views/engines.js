// Choosing what answers: shared by Settings and onboarding.

import * as storage from '../../storage.js';
import { CATALOG, PROVIDER_IDS, modelsFor, recommendedModel, providerFromKey } from '../../models.js';
import { getAdapter, NANO } from '../../providers.js';
import { requestProvider, revokeProvider } from '../../perms.js';
import { EngineError, explain } from '../../errors.js';
import { esc } from '../../markdown.js';
import { icon } from '../icons.js';
import { S, on, render, broadcast, company, refreshNano } from '../state.js';
import { toast, confirmDialog } from '../dialog.js';

const NANO_TEXT = {
  available: 'Ready. Nothing you write leaves this computer. Simpler replies than a cloud model.',
  downloadable: 'Private and free, with simpler replies. Needs a one-time download of a few gigabytes.',
  downloading: 'Downloading…',
  unavailable: "This computer can't run it.",
  unsupported: "This version of Chrome doesn't include it.",
  unknown: 'Checking…',
};
/** @type {number|null} */
let progress = null;
let adding = false;
let problem = '';
let typedKey = '';
let typedProvider = '';

export function enginesHTML() {
  const { settings } = S.store;
  const connected = PROVIDER_IDS.filter((id) => settings.keys[id]);
  const active = settings.activeProvider || 'nano';
  const row = (id, name, detail, extra = '') => `<li class="engine"><label>
    <input type="radio" name="engine" value="${id}" data-change="pickEngine" ${id === active ? 'checked' : ''} ${id === 'nano' && S.nano !== 'available' ? 'disabled' : ''}>
    <span><strong>${esc(name)}</strong><span class="quiet">${detail}</span></span></label>${extra}</li>`;
  return `<ul class="engines">${connected.map((id) => row(id, CATALOG[id].label, `Key ${esc(storage.maskKey(settings.keys[id]))}. Messages go to ${esc(company(id))}.`,
    `<div class="row"><select data-change="pickModel" data-provider="${id}" aria-label="${esc(CATALOG[id].label)} model">${modelsFor(id, settings).map((m) => `<option value="${esc(m.id)}" ${m.id === settings.models[id] ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select>
      <button class="iconbtn" data-act="refreshModels" data-provider="${id}" aria-label="Refresh model list" title="Refresh model list">${icon('refresh', { size: 16 })}</button>
      <button class="iconbtn" data-act="removeKey" data-provider="${id}" aria-label="Remove key" title="Remove key">${icon('trash', { size: 16 })}</button></div>`)).join('')}
    ${row('nano', "Chrome's on-device AI", `<span id="nano-text">${progress === null ? NANO_TEXT[S.nano] : `Downloading… ${Math.round(progress * 100)}%`}</span>`,
      S.nano === 'downloadable' && progress === null ? '<div class="row"><button class="btn" data-act="downloadNano">Download</button></div>' : '')}</ul>
    ${keyFormHTML(connected.length > 0)}`;
}

function keyFormHTML(hasKey) {
  const provider = typedProvider || providerFromKey(typedKey) || '';
  return `<form data-submit="addKey" class="field"><label for="key">${hasKey ? 'Add or replace a key' : 'Use your own AI key'}</label>
    <p class="quiet">OpenAI, Anthropic or Google. Better replies; you pay the provider directly.</p>
    <div class="row wrap"><input type="password" id="key" name="key" autocomplete="off" spellcheck="false" required placeholder="Paste your key" value="${esc(typedKey)}">
      <select name="provider" id="key-provider" aria-label="Provider"><option value="">Detect provider</option>${PROVIDER_IDS.map((id) => `<option value="${id}" ${id === provider ? 'selected' : ''}>${esc(CATALOG[id].label)}</option>`).join('')}</select>
      <button class="btn primary" ${adding ? 'disabled' : ''}>${adding ? 'Checking…' : 'Add'}</button></div>
    <p class="error" role="alert">${esc(problem)}</p></form>`;
}

async function changed() {
  S.store = await storage.getAll();
  broadcast();
  render();
}

async function connect(provider, key) {
  const models = await getAdapter(provider).listModels(key);
  if (!models.length) throw new EngineError('model');
  const current = S.store.settings.models[provider];
  const model = models.some((m) => m.id === current) ? current : recommendedModel(provider, models);
  return { model, models };
}

on({
  addKey: async (el) => {
    const data = new FormData(/** @type {HTMLFormElement} */ (el));
    typedKey = String(data.get('key')).trim();
    typedProvider = String(data.get('provider'));
    const provider = typedProvider || providerFromKey(typedKey);
    problem = provider ? '' : "I can't tell which provider this key is for. Pick one from the list.";
    if (!provider) return render();
    // Must come before any await: Chrome only prompts during the click itself.
    const granted = await requestProvider(provider);
    if (!granted) problem = `Chrome needs your permission for Unwind to contact ${company(provider)}.`;
    else {
      adding = true;
      render();
      try {
        const { model, models } = await connect(provider, typedKey);
        await storage.setKey(provider, typedKey, model, models);
        typedKey = typedProvider = '';
        toast(`${CATALOG[provider].label} is ready.`);
      } catch (e) {
        problem = explain(e instanceof EngineError ? e.kind : 'server', company(provider));
        if (!S.store.settings.keys[provider]) await revokeProvider(provider);
      }
      adding = false;
    }
    await changed();
  },
  pickEngine: async (el) => {
    const id = /** @type {HTMLInputElement} */ (el).value;
    await storage.updateSettings({ activeProvider: id === 'nano' ? null : id });
    await changed();
  },
  pickModel: async (el) => {
    const { settings } = S.store;
    await storage.updateSettings({ models: { ...settings.models, [el.dataset.provider || '']: /** @type {HTMLSelectElement} */ (el).value } });
    await changed();
  },
  refreshModels: async (el) => {
    const id = el.dataset.provider || '';
    const { settings } = S.store;
    try {
      const { model, models } = await connect(id, settings.keys[id]);
      await storage.updateSettings({ models: { ...settings.models, [id]: model }, available: { ...settings.available, [id]: models } });
      toast('Model list updated.');
    } catch (e) {
      toast(explain(e instanceof EngineError ? e.kind : 'server', company(id)));
    }
    await changed();
  },
  removeKey: async (el) => {
    const id = el.dataset.provider || '';
    if (!(await confirmDialog({ title: `Remove your ${CATALOG[id].label} key?`, text: 'Your conversations stay. You can add it again later.', ok: 'Remove', danger: true }))) return;
    await storage.removeKey(id);
    await revokeProvider(id);
    await changed();
  },
  downloadNano: async () => {
    progress = 0;
    render();
    try {
      await NANO.download((f) => {
        progress = f;
        const text = document.getElementById('nano-text');
        if (text) text.textContent = `Downloading… ${Math.round(f * 100)}%`;
      });
      toast('On-device AI is ready.');
    } catch {
      toast("The download didn't finish. Chrome needs about 22 GB free and a recent GPU.", 6000);
    }
    progress = null;
    await refreshNano();
    render();
  },
});
