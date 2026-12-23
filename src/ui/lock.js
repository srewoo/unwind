// Lock screen and idle auto-lock.

import * as vault from '../vault.js';
import * as storage from '../storage.js';
import { icon } from './icons.js';
import { S, on, broadcast, reportError } from './state.js';
import { confirmDialog } from './dialog.js';
import { cancelRecording } from './voice.js';

export const lockHTML = () => `<main class="lock"><form data-submit="unlock">
  ${icon('lock', { size: 28 })}<h1>Unwind is locked</h1>
  <label class="field"><span>Passcode</span><input type="password" name="passcode" id="passcode" required autocomplete="off"></label>
  <p class="error" role="alert"></p>
  <button class="btn primary wide">Unlock</button></form>
  <p><button class="textbtn" data-act="getHelp">${icon('lifebuoy', { size: 16 })} Get help now</button></p>
  <p><button class="linkbtn" data-act="forgotPasscode">Forgot your passcode?</button></p></main>`;

/** @type {() => Promise<void>} */
let restart = async () => {};
let failures = 0;

async function lockNow() {
  S.turn?.abort.abort();
  cancelRecording();
  await vault.lock();
  broadcast('locked');
  await restart();
}

/** @param {() => Promise<void>} onChange  re-runs boot */
export function watchIdle(onChange) {
  restart = onChange;
  let last = 0;
  const active = () => {
    if (Date.now() - last < 20_000) return;
    last = Date.now();
    vault.touch().catch(reportError);
  };
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, active, { passive: true });
  const check = async () => {
    if (S.view === 'locked' || !S.passcode) return;
    if (await vault.shouldLock(await storage.autoLockMinutes())) await lockNow();
  };
  setInterval(() => check().catch(reportError), 15_000);
  // Timers are throttled in hidden pages; check the moment it is seen again.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check().catch(reportError); });
}

on({
  lockNow,
  unlock: async (el) => {
    const form = /** @type {HTMLFormElement} */ (el);
    const button = /** @type {HTMLButtonElement} */ (form.querySelector('button'));
    button.disabled = true;
    // Slow guessing at the keyboard; the key derivation slows it everywhere else.
    if (failures >= 5) await new Promise((r) => setTimeout(r, Math.min(30_000, 1000 * 2 ** (failures - 5))));
    const ok = await vault.unlock(String(new FormData(form).get('passcode')));
    button.disabled = false;
    if (ok) {
      failures = 0;
      await restart();
      broadcast('unlocked');
      return;
    }
    failures++;
    /** @type {HTMLElement} */ (form.querySelector('.error')).textContent = "That passcode didn't work.";
    /** @type {HTMLInputElement} */ (form.querySelector('input')).select();
  },
  forgotPasscode: async () => {
    const ok = await confirmDialog({
      title: 'Start over?',
      text: 'Your passcode is the only key to your data, so it cannot be recovered. You can delete everything on this device and start fresh. This cannot be undone.',
      ok: 'Delete everything', danger: true,
    });
    if (!ok) return;
    await storage.wipeAll();
    broadcast('reload');
    location.replace(location.pathname);
  },
});
