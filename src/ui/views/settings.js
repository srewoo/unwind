// Settings: AI, privacy, helplines, voice, data.

import * as storage from '../../storage.js';
import * as db from '../../db.js';
import * as vault from '../../vault.js';
import { REGIONS } from '../../crisis.js';
import { buildExport, parseImport, mergeMoods, MAX_IMPORT_BYTES } from '../../backup.js';
import { S, on, render, broadcast, region } from '../state.js';
import { toast, confirmDialog, passcodeDialog } from '../dialog.js';
import { enginesHTML } from './engines.js';
import * as stt from '../../stt.js';
import { revokeProvider } from '../../perms.js';

const AUTOLOCK = [[5, 'After 5 minutes'], [15, 'After 15 minutes'], [60, 'After an hour'], [0, 'When Chrome closes']];

export function settingsHTML() {
  const { settings } = S.store;
  const detected = REGIONS.find((r) => r.region === region(''))?.label;
  return `<section><h2>What answers you</h2>${enginesHTML()}</section>
  <section><h2>Privacy</h2>
    ${S.passcode
      ? `<label class="field"><span>Lock automatically</span><select data-change="autoLock" id="autolock">${AUTOLOCK.map(([v, l]) => `<option value="${v}" ${v === settings.autoLock ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
         <div class="row"><button class="btn" data-act="changePasscode">Change passcode</button><button class="btn" data-act="removePasscode">Turn off passcode</button></div>`
      : `<p class="quiet">Anyone using this browser profile can open Unwind. A passcode encrypts everything so only you can.</p>
         <button class="btn" data-act="setPasscode">Set a passcode</button>`}</section>
  <section><h2>Helplines</h2>
    <label class="field"><span>Show numbers for</span><select data-change="region" id="region"><option value="">Detect (${detected})</option>${REGIONS.map((r) => `<option value="${r.region}" ${r.region === settings.region ? 'selected' : ''}>${r.label}</option>`).join('')}</select></label></section>
  ${stt.supported() ? `<section><div class="row between"><h2>Voice typing</h2><button class="switch" role="switch" aria-checked="${settings.sttEnabled}" data-act="toggleVoice" aria-label="Voice typing"></button></div>
    <p class="quiet">Turned into text on this computer; audio is never sent. Downloads a model the first time (about ${stt.downloadSize()}).${stt.isEnglish() ? '' : ' It makes more mistakes outside English, so read it over before sending.'}</p></section>` : ''}
  <section><h2>Your data</h2>
    <p class="quiet">Kept in this browser profile only. It doesn't sync, so export a copy before you switch computers.</p>
    <div class="row wrap"><button class="btn" data-act="exportData">Export</button>
      <button class="btn" data-act="importData">Import</button><input type="file" id="import-file" data-change="importFile" accept="application/json,.json" hidden>
      <button class="btn danger" data-act="wipe">Delete everything</button></div></section>
  <p class="fine"><a href="help.html" target="_blank">How it works</a> <a href="privacy.html" target="_blank">Privacy policy</a></p>`;
}

async function changed() {
  S.store = await storage.getAll();
  S.passcode = await vault.hasPasscode();
  broadcast();
  render();
}

const choosePasscode = (title) =>
  passcodeDialog({
    title, ok: 'Set passcode', confirm: true, min: vault.MIN_PASSCODE,
    text: `At least ${vault.MIN_PASSCODE} characters; longer is stronger. It can't be recovered: if you forget it, your conversations are gone.`,
  });
const provePasscode = (title, check) =>
  passcodeDialog({ title, text: 'Enter your current passcode.', ok: 'Continue', check: async (p) => ((await check(p)) ? null : "That passcode didn't work.") });

on({
  setPasscode: async () => {
    const pass = await choosePasscode('Set a passcode');
    if (!pass) return;
    await vault.setPasscode(pass);
    toast('Passcode on. Everything is locked to it.');
    await changed();
  },
  changePasscode: async () => {
    if (!(await provePasscode('Change passcode', vault.unlock))) return;
    const pass = await choosePasscode('New passcode');
    if (!pass) return;
    await vault.setPasscode(pass);
    toast('Passcode changed.');
  },
  removePasscode: async () => {
    if (!(await provePasscode('Turn off passcode', vault.removePasscode))) return;
    toast('Passcode off.');
    await changed();
  },
  autoLock: async (el) => { await storage.updateSettings({ autoLock: Number(/** @type {HTMLSelectElement} */ (el).value) }); await changed(); },
  region: async (el) => { await storage.updateSettings({ region: /** @type {HTMLSelectElement} */ (el).value }); await changed(); },
  toggleVoice: async () => { await storage.updateSettings({ sttEnabled: !S.store.settings.sttEnabled }); await changed(); },

  exportData: async () => {
    if (!(await confirmDialog({ title: 'Export your data?', text: 'The file is not encrypted: anyone who opens it can read your conversations. API keys are left out.', ok: 'Export' }))) return;
    const blob = new Blob([JSON.stringify(buildExport(S.store, await db.dump()), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `unwind-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  },
  importData: () => document.getElementById('import-file')?.click(),
  importFile: async (el) => {
    const input = /** @type {HTMLInputElement} */ (el);
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error('That file is too large to be an Unwind export.');
      const data = parseImport(await file.text());
      const added = await db.restore('conversations', data.conversations);
      await db.restore('messages', data.messages);
      await db.restore('memory', data.memory);
      const { profile, moods } = S.store;
      // An import fills in a blank profile; it never overwrites one.
      const blank = !profile.name && !profile.about && !profile.focus.length && !profile.avoid.length;
      await storage.set({ moods: mergeMoods(moods, data.moods), ...(blank ? { profile: data.profile } : {}) });
      [S.conversations, S.memory] = await Promise.all([db.listConversations(), db.listMemory()]);
      toast(added ? `Imported ${added} conversation${added === 1 ? '' : 's'}.` : 'Nothing new in that file.');
      await changed();
    } catch (e) {
      toast(e instanceof Error ? e.message : "That file couldn't be imported.", 6000);
    }
  },
  wipe: async () => {
    if (!(await confirmDialog({ title: 'Delete everything?', text: 'All conversations, memories, check-ins, settings and API keys are removed from this device. This cannot be undone.', ok: 'Delete everything', danger: true }))) return;
    S.turn?.abort.abort();
    await Promise.all(Object.keys(S.store.settings.keys).map(revokeProvider));
    await storage.wipeAll();
    broadcast('reload');
    location.replace(location.pathname);
  },
});
