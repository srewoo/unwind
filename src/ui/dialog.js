// Toasts and dialogs built on <dialog>: focus trap, Escape and backdrop come
// from the browser. Replaces prompt()/confirm(), which block the page.

import { esc } from '../markdown.js';

export function toast(message, ms = 3200) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = message;
  document.body.append(t);
  setTimeout(() => t.remove(), ms);
}

/**
 * @param {string} body  trusted HTML
 * @param {(form: HTMLFormElement) => any} [read]
 * @returns {Promise<any>} what `read` returned, or null if dismissed
 */
function open(body, read = () => true) {
  const d = document.createElement('dialog');
  d.innerHTML = `<form method="dialog">${body}</form>`;
  document.body.append(d);
  const form = /** @type {HTMLFormElement} */ (d.firstElementChild);
  return new Promise((resolve) => {
    let result = null;
    form.addEventListener('submit', async (e) => {
      const btn = /** @type {HTMLButtonElement|null} */ (e.submitter);
      if (btn?.value === 'cancel') return;
      e.preventDefault();
      const value = await read(form);
      if (value === undefined) return; // the form reported a problem; stay open
      result = value;
      d.close();
    });
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    d.addEventListener('close', () => { d.remove(); resolve(result); });
    d.showModal();
  });
}

const buttons = (ok, danger) => `<div class="dialog-actions">
  <button value="cancel" class="btn" formnovalidate>Cancel</button>
  <button value="ok" class="btn ${danger ? 'danger' : 'primary'}">${esc(ok)}</button></div>`;

/** @returns {Promise<boolean>} */
export async function confirmDialog({ title, text, ok = 'OK', danger = false }) {
  return !!(await open(`<h2>${esc(title)}</h2><p>${esc(text)}</p>${buttons(ok, danger)}`));
}

/** @returns {Promise<string|null>} trimmed text, or null */
export function textDialog({ title, value = '', ok = 'Save', multiline = false, max = 1000 }) {
  const field = multiline
    ? `<textarea name="v" rows="4" maxlength="${max}" required aria-label="${esc(title)}">${esc(value)}</textarea>`
    : `<input name="v" maxlength="${max}" required value="${esc(value)}" aria-label="${esc(title)}">`;
  return open(`<h2>${esc(title)}</h2>${field}${buttons(ok, false)}`, (f) => String(new FormData(f).get('v')).trim() || undefined);
}

/**
 * Ask for a passcode, twice when choosing a new one. `check` may reject it.
 * @param {{ title: string, text: string, ok: string, confirm?: boolean, min?: number, check?: (p: string) => Promise<string|null> }} o
 */
export function passcodeDialog({ title, text, ok, confirm = false, min = 1, check }) {
  const input = (name, label) =>
    `<label class="field"><span>${label}</span><input type="password" name="${name}" required autocomplete="off" minlength="${min}"></label>`;
  return open(
    `<h2>${esc(title)}</h2><p>${esc(text)}</p>${input('a', 'Passcode')}${confirm ? input('b', 'Type it again') : ''}
     <p class="error" role="alert"></p>${buttons(ok, false)}`,
    async (f) => {
      const data = new FormData(f);
      const pass = String(data.get('a'));
      const problem = confirm && pass !== data.get('b') ? "Those don't match." : await check?.(pass);
      /** @type {HTMLElement} */ (f.querySelector('.error')).textContent = problem || '';
      return problem ? undefined : pass;
    },
  );
}

/** @param {string} html trusted HTML */
export const infoDialog = (html) =>
  open(`${html}<div class="dialog-actions"><button value="cancel" class="btn">Close</button></div>`);
