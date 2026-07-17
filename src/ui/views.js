// View modules for the non-chat pages. Each renders into a mount element and
// binds its own events. `ctx` carries shared state + helpers from app.js.

import { CATALOG, recommendedModel, catalogModels } from '../models.js';
import { getAdapter } from '../providers.js';
import { requestProvider, revokeProvider } from '../perms.js';
import * as stt from '../stt.js';
import * as db from '../db.js';

const pageUrl = (p) => chrome.runtime.getURL(p);

const PROVIDER_COLORS = { openai: '#10a37f', anthropic: '#c15f3c', gemini: '#4285f4' };
const PROVIDER_ICONS = { openai: 'circle', anthropic: 'sparkles', gemini: 'brand-google' };

// ============================ MEMORY ========================================
export function renderMemory(mount, ctx) {
  const { S, icon, esc } = ctx;
  const p = S.store.profile;
  const memOn = S.store.memoryEnabled !== false;

  mount.innerHTML = `<div class="page"><div class="inner">
    <div class="page-head"><h2>Memory</h2>
      <button class="pill-btn" data-m="addNote">${icon('plus', { size: 15 })} Add a note</button></div>
    <p class="subhead">Everything Unwind remembers about you lives here — on your device only. You can edit or delete anything, or turn memory off entirely.</p>

    <div class="card row">
      <div>
        <div style="font-size:14px">Remember our conversations</div>
        <div style="font-size:12px;color:var(--text-muted);margin-top:3px">Lets Unwind recall context so it feels continuous.</div>
      </div>
      <button class="toggle ${memOn ? '' : 'off'}" data-m="toggleMem" role="switch" aria-checked="${memOn}" aria-label="Toggle memory"></button>
    </div>

    <div class="section-label">About you</div>
    <div class="card">
      <div class="kv"><span class="k">Preferred name</span>
        <input class="v" data-f="name" value="${esc(p.name)}" placeholder="What should I call you?"></div>
      <div class="kv"><span class="k">Tone you like</span>
        <select class="v" data-f="tone">
          ${['Gentle & warm', 'Direct & practical', 'Playful & light', 'Quiet & spacious']
            .map((t) => `<option ${t === p.tone ? 'selected' : ''}>${t}</option>`)
            .join('')}
        </select></div>
      <div class="kv" style="align-items:flex-start"><span class="k" style="padding-top:4px">Working on</span>
        <div class="v" style="max-width:60%">${tagsHTML(p.focus, 'focus', esc)}</div></div>
      <div class="kv" style="align-items:flex-start"><span class="k" style="padding-top:4px">Please avoid</span>
        <div class="v" style="max-width:60%">${tagsHTML(p.avoid, 'avoid', esc)}</div></div>
    </div>

    <div class="section-label">Remembered themes</div>
    ${
      S.memory.length
        ? S.memory.map((m) => memCard(m, icon, esc)).join('')
        : `<div class="card" style="color:var(--text-muted);font-size:13px">Nothing remembered yet. As you talk, you can save salient things here — or add a note.</div>`
    }
  </div></div>`;

  bindMemory(mount, ctx);
}

function tagsHTML(list = [], field, esc) {
  const tags = (list || [])
    .map((t, i) => `<span class="tag" data-tagremove="${field}:${i}">${esc(t)} ✕</span>`)
    .join('');
  return `<div style="text-align:right">${tags}<input class="tag-input" data-tagadd="${field}" placeholder="add + Enter" style="margin-top:6px"></div>`;
}

function memCard(m, icon, esc) {
  return `<div class="card"><div class="mem-item">
    <div class="mem-icon">${icon(m.icon || 'note', { size: 16 })}</div>
    <div class="mem-body">
      <div class="fact" contenteditable="false" data-mem="${m.id}">${esc(m.fact)}</div>
      <div class="src">${m.source ? 'From “' + esc(m.source) + '”' : 'Added by you'} · ${relDay(m.at)}</div>
    </div>
    <div class="mem-actions">
      <button class="iconbtn" data-memedit="${m.id}">${icon('edit', { size: 16 })}</button>
      <button class="iconbtn" data-memdel="${m.id}">${icon('trash', { size: 16 })}</button>
    </div>
  </div></div>`;
}

function bindMemory(mount, ctx) {
  const { S, storage, render, refreshStore, toast } = ctx;
  const saveProfile = async (patch) => {
    const profile = { ...S.store.profile, ...patch };
    await storage.set({ profile });
    await refreshStore();
  };

  mount.querySelector('[data-m="toggleMem"]')?.addEventListener('click', async () => {
    await storage.set({ memoryEnabled: !(S.store.memoryEnabled !== false) });
    await refreshStore();
    render();
  });
  mount.querySelector('[data-m="addNote"]')?.addEventListener('click', async () => {
    const fact = prompt('What should Unwind remember?');
    if (fact && fact.trim()) {
      await db.addMemory(fact.trim(), { icon: 'note' });
      S.memory = await db.listMemory();
      render();
    }
  });
  mount.querySelector('[data-f="name"]')?.addEventListener('change', (e) => saveProfile({ name: e.target.value.trim() }));
  mount.querySelector('[data-f="tone"]')?.addEventListener('change', (e) => saveProfile({ tone: e.target.value }));

  mount.querySelectorAll('[data-tagadd]').forEach((inp) => {
    inp.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter') return;
      const field = inp.dataset.tagadd;
      const val = inp.value.trim();
      if (!val) return;
      const next = [...(S.store.profile[field] || []), val];
      await saveProfile({ [field]: next });
      render();
    });
  });
  mount.querySelectorAll('[data-tagremove]').forEach((tag) => {
    tag.addEventListener('click', async () => {
      const [field, idx] = tag.dataset.tagremove.split(':');
      const next = [...(S.store.profile[field] || [])];
      next.splice(Number(idx), 1);
      await saveProfile({ [field]: next });
      render();
    });
  });
  mount.querySelectorAll('[data-memdel]').forEach((b) =>
    b.addEventListener('click', async () => {
      await db.deleteMemory(b.dataset.memdel);
      S.memory = await db.listMemory();
      render();
    }),
  );
  mount.querySelectorAll('[data-memedit]').forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.dataset.memedit;
      const node = mount.querySelector(`[data-mem="${id}"]`);
      const next = prompt('Edit this memory:', node?.textContent || '');
      if (next != null) {
        await db.updateMemory(id, { fact: next.trim() });
        S.memory = await db.listMemory();
        render();
        toast('Memory updated');
      }
    }),
  );
}

// ============================ MOOD ==========================================
const MOODS = [
  { key: 'Overwhelmed', ic: 'cloud-storm', score: 0.15 },
  { key: 'Low', ic: 'cloud', score: 0.35 },
  { key: 'Stretched', ic: 'cloud-fog', score: 0.5 },
  { key: 'Okay', ic: 'sun-low', score: 0.72 },
  { key: 'Good', ic: 'sun', score: 0.92 },
];
const FACTORS = [
  { key: 'Work', ic: 'briefcase' },
  { key: 'Sleep', ic: 'bed' },
  { key: 'People', ic: 'users' },
  { key: 'Health', ic: 'heart' },
];
const draft = { mood: null, factors: new Set(), note: '' };

export function renderMood(mount, ctx) {
  const { S, icon, esc } = ctx;
  const week = weekTrend(S.store.moods);

  mount.innerHTML = `<div class="page"><div class="inner">
    <div class="page-head"><h2>How are you, really?</h2></div>
    <p class="subhead">A quiet moment to notice how you're feeling. No streaks, no scores — just for you.</p>

    <div class="section-label">Right now I feel</div>
    <div class="mood-row">
      ${MOODS.map(
        (m) => `<button class="mood-opt ${draft.mood === m.key ? 'sel' : ''}" data-mood="${m.key}">
        ${icon(m.ic, { size: 24 })}<div class="lbl">${m.key}</div></button>`,
      ).join('')}
    </div>

    <div class="section-label">What's contributing?</div>
    <div style="margin-bottom:18px">
      ${FACTORS.map(
        (f) => `<button class="chip ${draft.factors.has(f.key) ? 'sel' : ''}" data-factor="${f.key}">${icon(f.ic, { size: 14 })} ${f.key}</button>`,
      ).join('')}
    </div>

    <div class="section-label">Anything you want to note</div>
    <textarea class="textbox" data-note placeholder="Just for you…" style="margin-bottom:16px">${esc(draft.note)}</textarea>
    <div style="display:flex;gap:12px;align-items:center">
      <button class="save-btn" data-m="saveMood">${icon('check', { size: 16 })} Save check-in</button>
      <button class="pill-btn" data-m="talk">${icon('message-circle', { size: 15 })} Talk it through</button>
    </div>

    <div class="section-label">This week</div>
    <div class="card">
      <div class="trend">
        ${week.bars.map((b) => `<div class="bar ${b.today ? 'today' : ''}" style="height:${Math.round(b.h * 100)}%"></div>`).join('')}
      </div>
      <div class="trend-labels">${week.labels.map((l) => `<span>${l}</span>`).join('')}</div>
      ${
        week.insight
          ? `<div style="font-size:13px;color:var(--text-muted);margin-top:12px;line-height:1.5;border-top:.5px solid var(--border-soft);padding-top:12px">${icon('sparkles', { size: 15, cls: '' })} ${esc(week.insight)}</div>`
          : ''
      }
    </div>
  </div></div>`;

  bindMood(mount, ctx);
}

function bindMood(mount, ctx) {
  const { S, storage, render, refreshStore, toast, setView } = ctx;
  mount.querySelectorAll('[data-mood]').forEach((b) =>
    b.addEventListener('click', () => { draft.mood = b.dataset.mood; render(); }),
  );
  mount.querySelectorAll('[data-factor]').forEach((b) =>
    b.addEventListener('click', () => {
      const k = b.dataset.factor;
      draft.factors.has(k) ? draft.factors.delete(k) : draft.factors.add(k);
      render();
    }),
  );
  const note = mount.querySelector('[data-note]');
  note?.addEventListener('input', () => (draft.note = note.value));

  mount.querySelector('[data-m="saveMood"]')?.addEventListener('click', async () => {
    if (!draft.mood) { toast('Pick how you feel first'); return; }
    await storage.addMood({ mood: draft.mood, factors: [...draft.factors], note: draft.note.trim() });
    await refreshStore();
    draft.mood = null; draft.factors = new Set(); draft.note = '';
    render();
    toast('Check-in saved');
  });
  mount.querySelector('[data-m="talk"]')?.addEventListener('click', async () => {
    // Seed a new conversation from the check-in and jump to chat.
    const seed = `I just did a check-in. I'm feeling ${draft.mood || 'unsure'}${
      draft.factors.size ? ' — ' + [...draft.factors].join(', ') : ''
    }.${draft.note ? ' ' + draft.note.trim() : ''}`;
    const conv = await db.createConversation('Talking it through');
    S.activeConvId = conv.id;
    S.conversations = await db.listConversations();
    S.messages = [];
    setView('chat');
    setTimeout(() => {
      const ta = document.getElementById('composer');
      if (ta) { ta.value = seed; ta.focus(); }
    }, 40);
  });
}

// Honest, state-driven voice status line + action row (reflects what actually
// happened — not just whether the device is capable).
function sttStatusLine(icon) {
  const accel = stt.hasWebGPU() ? 'WebGPU accelerated' : 'runs on CPU (WASM)';
  const check = icon('circle-check', { size: 13 });
  switch (stt.status()) {
    case 'unsupported':
      return `<div class="pstate notset">Not supported in this browser</div>`;
    case 'unavailable':
      return `<div class="pstate notset">Runtime not installed — using built-in dictation</div>`;
    case 'downloading':
      return `<div class="pstate">${icon('download', { size: 13 })} Downloading the voice model…</div>`;
    case 'ready':
      return `<div class="pstate connected">${check} Ready · ${accel}</div>`;
    default: // 'idle'
      return `<div class="pstate notset">Not downloaded yet · downloads once on first use (${accel})</div>`;
  }
}

function sttActionRow(icon, { onboarding = false } = {}) {
  const st = stt.status();
  const muted = 'margin-top:8px;font-size:12px;color:var(--text-muted);display:flex;gap:6px;align-items:flex-start';
  if (st === 'unsupported') return '';
  if (st === 'unavailable') {
    // Keep a persistent line so the click never looks like "nothing happened".
    return `<div class="state" style="${muted}">${icon('cpu', { size: 13 })} <span>The on-device voice model couldn't be set up here — the mic will use your browser's built-in dictation instead.</span></div>`;
  }
  if (st === 'ready') {
    return `<div class="state" style="${muted}">${icon('circle-check', { size: 13 })} <span>Voice model ready — tap the mic in the message box to speak.</span></div>`;
  }
  const idleLabel = onboarding ? 'Download voice model (~40 MB) · one-time' : 'Download voice model now';
  const label = st === 'downloading' ? 'Preparing…' : idleLabel;
  return `<div class="state" style="margin-top:8px"><button class="pill-btn" data-m="dlVoice" ${st === 'downloading' ? 'disabled' : ''}>${icon('download', { size: 14 })} <span data-dllabel>${label}</span></button> <span data-voiceprog style="font-size:12px;color:var(--text-muted);margin-left:8px"></span></div>`;
}

// Shared binding for the "Download voice model" button (used by Settings and
// Onboarding). Kicking off ensureModel first sets stt's internal loading flag,
// so status() reports 'downloading' by the time we re-render.
function bindVoiceDownload(mount, ctx) {
  const { render, toast } = ctx;
  mount.querySelector('[data-m="dlVoice"]')?.addEventListener('click', async () => {
    // Progress fires many times; render() rebuilds the DOM and detaches the
    // original mount, so query the LIVE document each tick — not the stale node.
    const p = stt.ensureModel((frac) => {
      const label = document.querySelector('[data-dllabel]');
      if (label) label.textContent = `Downloading ${Math.round(frac * 100)}%`;
    });
    render(); // status() === 'downloading' → disabled button shows "Preparing…"
    try {
      await p;
      render(); // status() === 'ready' → line + row reflect it
      toast?.('Voice model ready — works offline now.');
    } catch (err) {
      render(); // 'unavailable' (runtime missing) or back to 'idle' (network)
      const msg = err?.runtimeUnavailable
        ? "Voice model runtime isn't installed here — using your browser's built-in dictation instead."
        : 'Download failed — check your connection.';
      const el = document.querySelector('[data-voiceprog]');
      if (el) el.innerHTML = `<span class="perr">${msg}</span>`;
      else toast?.(msg); // no persistent status line here — surface it anyway
    }
  });
}

// ============================ SETTINGS ======================================
export function renderSettings(mount, ctx) {
  const { S, icon, esc, storage } = ctx;
  const s = S.store.settings;
  const providerCard = (id) => {
    const cat = CATALOG[id];
    const connected = !!s.keys?.[id];
    const active = s.activeProvider === id;
    const model = s.models?.[id] || recommendedModel(id);
    const models = catalogModels(id);
    return `<div class="card" data-prov="${id}">
      <div class="provider">
        <div class="plogo" style="background:${PROVIDER_COLORS[id]}">${icon(PROVIDER_ICONS[id], { size: 17 })}</div>
        <div class="pinfo"><div class="pname">${cat.label}</div>
          <div class="pstate ${connected ? 'connected' : 'notset'}">${
            connected ? icon('circle-check', { size: 13 }) + ' Connected' : 'Not set up'
          }</div></div>
        ${connected ? `<button class="radio ${active ? 'on' : 'off'}" data-setactive="${id}" role="radio" aria-checked="${active}" aria-label="Use ${cat.label}" title="Use this provider"></button>` : ''}
      </div>
      ${
        connected
          ? `<div class="keyfield">${icon('key', { size: 15 })} ${esc(storage.maskKey(s.keys[id]))}
              <button class="iconbtn" data-removekey="${id}" style="margin-left:auto" title="Remove key">${icon('trash', { size: 15 })}</button></div>
            <div class="model-row"><span class="mlbl">Model</span>
              <select data-model="${id}">${models
                .map(
                  (m) =>
                    `<option value="${m.id}" ${m.id === model ? 'selected' : ''}>${esc(m.label)}${
                      m.id === recommendedModel(id) ? '  — Recommended' : ''
                    }</option>`,
                )
                .join('')}</select></div>
            <div class="hint">${icon('sparkles', { size: 14 })} Best model for this key selected automatically. Only models your key can access are shown.</div>`
          : `<div class="keyfield">
              <input type="password" data-keyinput="${id}" placeholder="Paste your ${cat.label} API key">
              <button class="pill-btn" data-addkey="${id}">${icon('plus', { size: 14 })} Add</button></div>
             <div class="hint" data-validate="${id}" style="display:none"></div>`
      }
    </div>`;
  };

  const nanoLabel = {
    available: { txt: 'Ready · fully private', cls: 'connected', ic: 'circle-check' },
    downloadable: { txt: 'Available · will download on first use', cls: 'connected', ic: 'download' },
    downloading: { txt: 'Downloading model…', cls: 'connected', ic: 'download' },
    unavailable: { txt: 'Not available on this device', cls: 'notset', ic: 'x' },
    unsupported: { txt: 'Not supported in this browser', cls: 'notset', ic: 'x' },
    unknown: { txt: 'Checking…', cls: 'notset', ic: 'cpu' },
  }[S.nanoState] || { txt: 'Unknown', cls: 'notset', ic: 'cpu' };

  mount.innerHTML = `<div class="page"><div class="inner">
    <div class="page-head"><h2>Settings &amp; keys</h2></div>
    <p class="subhead">Bring your own AI key for the richest conversations, or use Chrome's built-in on-device model. Your keys never leave this device except to reach the provider you choose.</p>

    <div class="banner">${icon('shield-lock', { size: 17 })}
      <div>Nothing you say is stored on any server. In on-device mode, nothing leaves your computer at all.</div></div>

    <div class="section-label">AI providers (bring your own key)</div>
    ${['openai', 'anthropic', 'gemini'].map(providerCard).join('')}

    <div class="section-label">On-device fallback</div>
    <div class="card">
      <div class="provider">
        <div class="plogo" style="background:var(--sage)">${icon('cpu', { size: 17 })}</div>
        <div class="pinfo"><div class="pname">Chrome built-in AI (Gemini Nano)</div>
          <div class="pstate ${nanoLabel.cls}">${icon(nanoLabel.ic, { size: 13 })} ${nanoLabel.txt}</div></div>
        <button class="toggle ${s.nanoEnabled !== false ? '' : 'off'}" data-m="toggleNano" role="switch" aria-checked="${s.nanoEnabled !== false}" aria-label="Toggle on-device fallback"></button>
      </div>
      <div class="hint">Used automatically when no key is set or a request fails. Runs entirely on your computer — a smaller model, but nothing ever leaves the device.</div>
      ${onbNanoControls(S, icon)}
    </div>

    <div class="section-label">Voice input</div>
    <div class="card">
      <div class="provider">
        <div class="plogo" style="background:var(--sage)">${icon('microphone', { size: 17 })}</div>
        <div class="pinfo"><div class="pname">On-device voice (Whisper)</div>
          ${sttStatusLine(icon)}</div>
        <button class="toggle ${s.sttEnabled !== false ? '' : 'off'}" data-m="toggleStt" role="switch" aria-checked="${s.sttEnabled !== false}" aria-label="Toggle voice input"></button>
      </div>
      <div class="hint">Speak instead of typing. Runs entirely on your computer — audio never leaves the device. The model (~40 MB) downloads once, then works offline.</div>
      ${sttActionRow(icon)}
    </div>

    <div class="section-label">Your data</div>
    <div class="card">
      <div class="kv"><span class="k">On this device</span><span class="v" data-stats>…</span></div>
      <div class="kv"><span class="k">Export my data</span><button class="pill-btn" data-m="export">${icon('download', { size: 14 })} Export</button></div>
      <div class="kv"><span class="k">Trim old conversations</span><button class="pill-btn" data-m="prune">${icon('trash', { size: 14 })} Keep 50 most recent</button></div>
      <div class="kv"><span class="k" style="color:var(--danger)">Delete everything &amp; keys</span>
        <button class="danger-btn" data-m="wipe">${icon('trash', { size: 14 })} Delete all</button></div>
    </div>

    <p class="foot-note">Unwind is a supportive companion, not therapy or a substitute for professional care.<br>If you're in crisis, help is available — see resources in any conversation.</p>
    <p class="foot-note"><a href="${pageUrl('help.html')}" target="_blank" rel="noopener">Help &amp; how it works</a> · <a href="${pageUrl('privacy.html')}" target="_blank" rel="noopener">Privacy policy</a></p>
  </div></div>`;

  bindSettings(mount, ctx);
}

function bindSettings(mount, ctx) {
  const { S, storage, render, refreshStore, toast, icon } = ctx;
  bindNanoControls(mount, ctx);
  if (['downloadable', 'downloading', 'unknown'].includes(S.nanoState)) ctx.startNanoPoll?.();

  mount.querySelectorAll('[data-addkey]').forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.dataset.addkey;
      const input = mount.querySelector(`[data-keyinput="${id}"]`);
      const key = (input?.value || '').trim();
      const hint = mount.querySelector(`[data-validate="${id}"]`);
      if (!key) return;
      b.disabled = true;
      // Request network access to just this provider (least privilege, §6.5).
      // Must be first — before any await — to stay within the user gesture.
      const granted = await requestProvider(id);
      if (!granted) {
        b.disabled = false;
        if (hint) { hint.style.display = 'flex'; hint.innerHTML = `<span class="perr">${icon('x', { size: 14 })} Access to ${CATALOG[id].label} is needed to validate your key.</span>`; }
        return;
      }
      if (hint) { hint.style.display = 'flex'; hint.innerHTML = `${icon('cpu', { size: 14 })} Checking your key…`; }
      const result = await getAdapter(id).validate(key);
      if (result.ok) {
        const model = recommendedModel(id);
        await storage.setKey(id, key, model);
        await refreshStore();
        toast(`${CATALOG[id].label} connected`);
        render();
      } else {
        b.disabled = false;
        if (hint) hint.innerHTML = `<span class="perr">${icon('x', { size: 14 })} Couldn't validate: ${escText(result.error)}</span>`;
      }
    }),
  );
  mount.querySelectorAll('[data-removekey]').forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.dataset.removekey;
      await storage.removeKey(id);
      await revokeProvider(id); // drop network access we no longer need (§6.5)
      await refreshStore();
      render();
      toast('Key removed');
    }),
  );
  mount.querySelectorAll('[data-setactive]').forEach((b) =>
    b.addEventListener('click', async () => {
      await storage.updateSettings({ activeProvider: b.dataset.setactive });
      await refreshStore();
      render();
    }),
  );
  mount.querySelectorAll('[data-model]').forEach((sel) =>
    sel.addEventListener('change', async () => {
      const id = sel.dataset.model;
      const models = { ...S.store.settings.models, [id]: sel.value };
      await storage.updateSettings({ models });
      await refreshStore();
    }),
  );
  mount.querySelector('[data-m="toggleNano"]')?.addEventListener('click', async () => {
    await storage.updateSettings({ nanoEnabled: !(S.store.settings.nanoEnabled !== false) });
    await refreshStore();
    render();
  });
  mount.querySelector('[data-m="toggleStt"]')?.addEventListener('click', async () => {
    await storage.updateSettings({ sttEnabled: !(S.store.settings.sttEnabled !== false) });
    await refreshStore();
    render();
  });
  bindVoiceDownload(mount, ctx);
  mount.querySelector('[data-m="export"]')?.addEventListener('click', async () => {
    const data = {
      exportedAt: new Date().toISOString(),
      profile: S.store.profile,
      moods: S.store.moods,
      ...(await db.exportAll()),
      // Keys are intentionally excluded from exports (PR-5).
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'unwind-export.json';
    a.click();
    URL.revokeObjectURL(url);
    toast('Exported (keys excluded)');
  });
  mount.querySelector('[data-m="wipe"]')?.addEventListener('click', async () => {
    if (!confirm('Delete ALL conversations, memory, mood logs, and API keys from this device? This cannot be undone.')) return;
    await db.wipeAll();
    await storage.wipeAll();
    await refreshStore();
    S.conversations = []; S.memory = []; S.messages = []; S.activeConvId = null;
    ctx.setView('settings');
    toast('Everything deleted');
  });
  mount.querySelector('[data-m="prune"]')?.addEventListener('click', async () => {
    const removed = await db.pruneConversations(50);
    S.conversations = await db.listConversations();
    if (S.activeConvId && !S.conversations.find((c) => c.id === S.activeConvId)) {
      S.activeConvId = null;
      S.messages = [];
    }
    render();
    toast(removed ? `Removed ${removed} older conversation${removed > 1 ? 's' : ''}` : 'Nothing to trim');
  });

  // Storage-hygiene readout: counts + approximate on-device usage (NFR-6).
  (async () => {
    const el = mount.querySelector('[data-stats]');
    if (!el) return;
    const c = await db.counts();
    let size = '';
    try {
      const est = await navigator.storage?.estimate?.();
      if (est?.usage) size = ` · ~${(est.usage / 1048576).toFixed(1)} MB used`;
    } catch {
      /* estimate unavailable */
    }
    el.innerHTML = `${c.conversations} conversations · ${c.messages} messages · ${c.memory} memories${size}` +
      (c.conversations > 100 ? `<br><span class="perr" style="font-size:12px">That's a lot — consider trimming to keep things snappy.</span>` : '');
  })();
}

// ============================ ONBOARDING ====================================
export function renderOnboarding(mount, ctx) {
  const { S, icon, storage, refreshStore, setView, startNanoPoll } = ctx;
  const nano = {
    available: 'Chrome\'s on-device AI is ready — zero setup, fully private.',
    downloadable: 'Chrome\'s on-device AI is available; it downloads once on first use.',
    downloading: `Downloading the on-device model… ${nanoPct(S)}`,
    unavailable: 'This device can\'t run the on-device model — a personal key is the way to go.',
    unsupported: 'On-device AI needs Chrome 138+ on desktop. A personal key works everywhere.',
    unknown: 'Checking on-device availability…',
  }[S.nanoState] || '';
  const nanoControls = onbNanoControls(S, icon);

  mount.innerHTML = `<div class="onb"><div class="inner">
    <div class="logo-big">${icon('leaf', { size: 30 })}</div>
    <h1>Welcome to Unwind</h1>
    <p class="lead">A private, warm space to think things through — like a journal that listens back. Unwind is a supportive companion, <strong>not therapy, not a clinician, and not for emergencies</strong>.</p>

    <p class="tip" style="font-size:12.5px;color:var(--sage-dark);text-align:left;margin:2px 0 10px;display:flex;gap:8px;align-items:flex-start">${icon('sparkles', { size: 15 })} <span><strong>For the best experience, use your own API key and pick a higher-tier model.</strong> Bigger models listen more closely and reply more thoughtfully. The built-in on-device model works fully offline, but is smaller and simpler.</span></p>

    <div class="paths">
      <button class="path" data-o="key">
        <div class="pi">${icon('key', { size: 18 })}</div>
        <div><h3>Use my own API key <span style="font-weight:600;color:var(--sage-dark)">· recommended</span></h3><p>Best quality. Bring an OpenAI, Anthropic, or Google key and choose a higher-tier model for richer, more attuned replies. Your key stays on this device and only talks to the provider you pick.</p></div>
      </button>
      <div class="path" data-o="nano">
        <div class="pi">${icon('shield-lock', { size: 18 })}</div>
        <div style="flex:1">
          <h3>Use Chrome's built-in AI</h3>
          <p>Fully private, no setup. Runs entirely on your computer — nothing ever leaves the device.</p>
          <div class="state" style="color:var(--sage-dark)">${icon('cpu', { size: 13 })} ${nano}</div>
          ${nanoControls}
        </div>
      </div>
    </div>

    ${
      stt.supported()
        ? `<div class="onb-voice" style="text-align:left;margin:2px 0 10px">
             <p style="font-size:12.5px;color:var(--text-muted);display:flex;gap:8px;align-items:flex-start;margin:0">${icon('microphone', { size: 15 })} <span>Prefer to talk? Tap the mic in the message box — voice runs entirely on your device. You can download the small voice model (~40 MB) once now, or it'll download on first use.</span></p>
             ${sttActionRow(icon, { onboarding: true })}
           </div>`
        : ''
    }
    <div class="disclaim">${icon('heart', { size: 16 })}
      <div>If you're ever in crisis, Unwind will surface real helplines for your region — but it can't replace emergency services. If you'd like to talk to someone, you can find a free, confidential helpline in your country any time at <a href="https://findahelpline.com" target="_blank" rel="noopener">findahelpline.com</a>. Hosted providers (if you add a key) process your messages under <em>their</em> policies.</div></div>

    <div class="continue">
      <button class="primary-btn" data-o="start">Start with a quiet space</button>
    </div>
    <p class="foot-note"><a href="${pageUrl('help.html')}" target="_blank" rel="noopener">Help &amp; how it works</a> · <a href="${pageUrl('privacy.html')}" target="_blank" rel="noopener">Privacy policy</a></p>
  </div></div>`;

  const finish = async (goSettings) => {
    await storage.set({ onboarded: true });
    await refreshStore();
    if (history.replaceState) history.replaceState(null, '', location.pathname);
    setView(goSettings ? 'settings' : 'chat');
  };
  mount.querySelector('[data-o="key"]')?.addEventListener('click', () => finish(true));
  mount.querySelector('[data-o="nano"]')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-nano]')) return; // let the control buttons handle themselves
    finish(false);
  });
  mount.querySelector('[data-o="start"]')?.addEventListener('click', () => finish(false));
  bindNanoControls(mount, ctx);
  bindVoiceDownload(mount, ctx);

  // Keep availability live while this screen is open.
  if (['downloadable', 'downloading', 'unknown'].includes(S.nanoState)) startNanoPoll();
}

// ---- shared Nano availability controls (onboarding + settings) --------------
function nanoPct(S) {
  return S._nanoProgress != null ? `${Math.round(S._nanoProgress * 100)}%` : '';
}
function onbNanoControls(S, icon) {
  if (S.nanoState === 'downloadable') {
    return `<div class="state" style="margin-top:8px">
      <button class="pill-btn" data-nano="download">${icon('download', { size: 14 })} Download now (one time)</button></div>`;
  }
  if (S.nanoState === 'unknown') {
    return `<div class="state" style="margin-top:8px">
      <button class="ghost-btn" style="padding:6px 0" data-nano="recheck">Check again</button></div>`;
  }
  return '';
}
export function bindNanoControls(mount, ctx) {
  const { S, NANO, recheckNano, render, toast } = ctx;
  mount.querySelector('[data-nano="recheck"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    recheckNano();
  });
  mount.querySelector('[data-nano="download"]')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    S.nanoState = 'downloading';
    S._nanoProgress = 0;
    render();
    try {
      await NANO.download((loaded) => {
        S._nanoProgress = loaded;
        const el = mount.querySelector('.state');
        if (el) el.textContent = `Downloading the on-device model… ${Math.round(loaded * 100)}%`;
      });
      S.nanoState = await NANO.availability().catch(() => 'unsupported');
      S._nanoProgress = null;
      render();
      toast('On-device AI ready');
    } catch (err) {
      S.nanoState = await NANO.availability().catch(() => 'unsupported');
      S._nanoProgress = null;
      render();
      toast("Couldn't download the on-device model");
    }
  });
}

// ---- small utils ------------------------------------------------------------
function escText(s) {
  return (s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function relDay(iso) {
  if (!iso) return '';
  const d = Math.floor((Date.now() - new Date(iso)) / 86400000);
  if (d <= 0) return 'today';
  if (d === 1) return 'yesterday';
  if (d < 7) return `${d} days ago`;
  return new Date(iso).toLocaleDateString();
}
function weekTrend(moods = []) {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const now = new Date();
  const monday = new Date(now);
  const dow = (now.getDay() + 6) % 7; // 0 = Monday
  monday.setDate(now.getDate() - dow);
  monday.setHours(0, 0, 0, 0);
  const scoreOf = (m) => (MOODS.find((x) => x.key === m)?.score ?? 0);
  const bars = days.map((_, i) => {
    const dayStart = new Date(monday);
    dayStart.setDate(monday.getDate() + i);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayStart.getDate() + 1);
    const inDay = moods.filter((m) => {
      const t = new Date(m.at);
      return t >= dayStart && t < dayEnd;
    });
    const h = inDay.length ? inDay.reduce((s, m) => s + scoreOf(m.mood), 0) / inDay.length : 0;
    return { h, today: i === dow };
  });
  const logged = bars.filter((b) => b.h > 0);
  const insight =
    logged.length >= 3
      ? "You've checked in a few times this week. Want to look at what's been shaping how you feel?"
      : logged.length
      ? 'A gentle start. Checking in a few times helps patterns show up here.'
      : '';
  return { bars, labels: days, insight };
}
