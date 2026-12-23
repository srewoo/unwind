// First run: two short steps. Who you are (all optional), then what answers.

import * as storage from '../../storage.js';
import { esc } from '../../markdown.js';
import { icon } from '../icons.js';
import { S, on, render, engine } from '../state.js';
import { modeOptions } from './about.js';
import { enginesHTML } from './engines.js';

let step = 1;

export function onboardingHTML() {
  const p = S.store.profile;
  return `<main><div class="scroll onboarding"><div class="column">
    <div class="brand">${icon('leaf', { size: 22 })} Unwind</div>
    ${step === 1
      ? `<h1>A quiet place to think out loud</h1>
        <p>Write or talk about whatever is on your mind. Unwind listens, remembers what matters to you, and thinks it through with you. It isn't therapy, and it isn't for emergencies.</p>
        <form data-submit="onboardProfile">
          <label class="field"><span>What should I call you?</span><input name="name" maxlength="80" value="${esc(p.name)}" autocomplete="off"></label>
          <label class="field"><span>When you bring me something hard</span><select name="support">${modeOptions(p.support)}</select></label>
          <label class="field"><span>Anything you'd like me to know first?</span><textarea name="about" rows="3" maxlength="1000">${esc(p.about)}</textarea></label>
          <p class="quiet">All optional, encrypted on this device, and changeable later in About you.</p>
          <div class="row"><button class="btn primary">Continue</button></div></form>
        <p><button class="textbtn" data-act="getHelp">${icon('lifebuoy', { size: 16 })} I need help from a person now</button></p>`
      : `<h1>Choose what answers you</h1>
        <p>Unwind has no server. Your conversations stay in this browser. If you use a key, your messages go straight to that company to be answered, under their policies.</p>
        ${enginesHTML()}
        <div class="row"><button class="btn" data-act="onboardBack">Back</button><button class="btn primary" data-act="onboardDone">${engine() ? 'Start' : 'Skip for now'}</button></div>`}
  </div></div></main>`;
}

on({
  onboardProfile: async (el) => {
    const data = new FormData(/** @type {HTMLFormElement} */ (el));
    const profile = {
      ...S.store.profile,
      name: String(data.get('name')).trim(), support: String(data.get('support')), about: String(data.get('about')).trim(),
    };
    await storage.set({ profile });
    S.store.profile = profile;
    S.mode = profile.support;
    step = 2;
    render();
  },
  onboardBack: () => { step = 1; render(); },
  onboardDone: async () => {
    await storage.set({ onboarded: true });
    S.store.onboarded = true;
    S.view = 'chat';
    history.replaceState(null, '', location.pathname);
    render();
  },
});
