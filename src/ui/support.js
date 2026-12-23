// Helplines: the in-chat card and the always-available "Get help" dialog.

import { resolveResources } from '../crisis.js';
import { esc } from '../markdown.js';
import { icon } from './icons.js';
import { region, on } from './state.js';
import { infoDialog } from './dialog.js';
import { regionSetting } from '../storage.js';

export function linesHTML(regionCode) {
  return `<ul class="lines">${resolveResources(regionCode).lines
    .map((r) => `<li><span class="line-name">${esc(r.name)}</span>
      ${r.href ? `<a class="line-contact" href="${esc(r.href)}" ${r.href.startsWith('http') ? 'target="_blank" rel="noopener noreferrer"' : ''}>${esc(r.contact)}</a>` : `<span class="line-contact">${esc(r.contact)}</span>`}
      <span class="line-note">${esc(r.note)}</span></li>`)
    .join('')}</ul>`;
}

/** @param {import('../crisis.js').Severity} severity */
export function cardHTML(severity) {
  // Explicit risk gets the numbers straight away. Softer signals get an offer,
  // so a misread message costs one quiet line and not a wall of hotlines.
  if (severity !== 'high') {
    return `<details class="support soft"><summary>${icon('lifebuoy', { size: 16 })} If it would help to talk to a person, these lines are open</summary>${linesHTML(region())}</details>`;
  }
  return `<section class="support" aria-label="Crisis support">
    <h3>${icon('lifebuoy', { size: 16 })} You don't have to carry this alone</h3>
    <p>What you wrote matters. These people are trained for exactly this, and you don't need the right words to call.</p>
    ${linesHTML(region())}</section>`;
}

on({
  getHelp: async () => {
    // Works on the lock screen too, before the vault is open.
    await infoDialog(`<h2>Talk to a person</h2><p>If you might hurt yourself or someone else, or you aren't safe, please reach out now.</p>${linesHTML(region(await regionSetting()))}`);
  },
});
