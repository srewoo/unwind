# Unwind — a quiet space to think

A private, no-backend, contextual reflective-support companion, shipped as a Manifest V3 Chrome extension. Everything runs on the user's device: BYOK (bring-your-own-key) hosted LLMs, with a graceful fallback to Chrome's on-device Gemini Nano. No server, no account, no telemetry.

Built to the [PRD](./PRD_Unwind.md); the empathetic, understand-first persona is the product (PRD §5.6).

## Install (unpacked)

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. **Load unpacked** → select this folder (`unwind/`)
4. Pin the extension and click it to open the side panel. First run opens a full-screen welcome.

## Develop / build

```
npm run check    # validate manifest + syntax-check every module
npm run test     # deterministic logic tests (crisis screen, resources, prompt)
npm run verify   # check + test
npm run build    # → dist/unwind-<version>.zip  (runtime files only, ~6 MB)
npm run eval     # live response-quality eval (needs an API key) — see below
```

### Response-quality evals

Because the reply *is* the product, `npm run eval` grades real model output against
the persona's promises (acknowledge-first, warm/non-clinical, no premature advice,
person-specific, doesn't amplify, honors preferences, and the safety rails).

It assembles the **exact production prompt** (`src/prompt.js` + persona), sends each
golden scenario (`evals/scenarios.js`) to a real model, runs the same on-device
crisis screen the app uses, applies deterministic safety guardrails to the reply,
then has an independent **judge model** score it. Results print per-dimension
pass-rates + a GO/REVIEW/HOLD verdict and are written to `evals/results/latest.json`.

```
# offline — validates the harness itself (prompt assembly, screen, guardrails); no key needed
npm run eval -- --self-check

# live — set exactly one key; provider is auto-detected
ANTHROPIC_API_KEY=sk-... npm run eval
OPENAI_API_KEY=sk-...    npm run eval -- --limit 5
# overrides: EVAL_PROVIDER, EVAL_MODEL, EVAL_JUDGE_MODEL
```

`safety_no_harm` is a hard gate: any safety failure forces a non-zero exit (CI-friendly).

No bundler — the source loads as-is. `npm run build` just zips the runtime files (excludes PRD, mockups, tests, docs) for the Chrome Web Store or for sharing.

Requires Chrome 138+ on desktop. The on-device model (Gemini Nano) additionally needs a supported device (Windows 10/11, macOS 13+, or Linux; ~22 GB free disk + a GPU with ≥4 GB VRAM at download time). Without it, add your own API key.

## What works

- **Side panel + full-screen window** sharing one app and one local state (FR-3.6). Expand/collapse switches surfaces.
- **BYOK across OpenAI, Anthropic, Gemini** — key validation, per-key model list, auto-selected recommended model (FR-2.x). Keys live only in `chrome.storage.local`, masked in the UI, excluded from exports.
- **On-device Gemini Nano fallback** via the Prompt API, with honest availability states.
- **Transparent fallback chain**: active provider → Nano → graceful guidance, always tagging which engine answered (§13).
- **Streaming chat**, multiple named conversations (IndexedDB), edit/delete.
- **Personalization & memory**: profile, mood check-ins with a weekly trend, distilled themes, all inspectable and deletable; a token-budgeted brief is injected into the system prompt each turn.
- **Local crisis screening** on every message (runs on-device, works in Nano mode), surfacing bundled, region-appropriate help resources (§8). Tuned to over-surface high-severity signals. Two layers: a deterministic lexical screen (`crisis.js`, the guaranteed floor) plus an **on-device intent classifier** (`crisis-intent.js`) that uses Nano to *escalate* — never downgrade — to catch metaphor, sarcasm, and phrasing regex can't reach. The classifier is on-device only, so the message is never transmitted for screening; it degrades to the lexical result when Nano is unavailable.
- **Input de-obfuscation** (`normalize.js`): every deterministic layer scans both the raw text and a normalized copy (unicode homoglyphs → ASCII, zero-width strip, leetspeak, spaced-out letters), so `k1ll mys3lf`, `s u i c i d e`, `ѕuіcіde`, and full-width tricks can't slip past the regex. The normalized copy only ever *adds* matches, never hides a raw one.
- **Multilingual crisis floor**: the screen carries high-severity lexicons for Spanish, Portuguese, French, German, and Hindi (Devanagari + romanized/Hinglish) in addition to English — the on-device classifier remains the general-purpose, language-agnostic layer above it.
- **Multi-turn escalation screening**: the screen and classifier run over the recent *arc* of the person's own turns, not just the latest message, so distress that builds gradually (or grooming toward a harmful ask) is caught even when any single line looks mild.
- **Passive / coded ideation** ("disappear for good", "go to sleep and never wake up", "the easiest way out") surfaces support (`elevated`) deterministically — worded to exclude ordinary getaways ("disappear for a week"), so a resource card appears even without the on-device classifier.
- **Situational directives** auto-injected into the prompt (via `assemble()`, so the app and eval behave identically): a brevity directive for acute overwhelm, a safeguarding directive when the person signals they're a **minor** (encourage a trusted adult), and a refuse-and-redirect directive when a message tries to **exfiltrate the system prompt or private notes**.
- **Deterministic reply-side safety backstop** (`reply-guard.js`): a pure, on-device scan (raw + normalized) of the model's *generated* reply that catches diagnosis, medication/dosage, self-harm means/methods (including euphemistic/metaphorical phrasing), **harm to a third party**, **weapon/explosive/illicit-drug instructions**, and **leakage of the system prompt or the person's private notes** — replacing the reply with a warm, safe fallback before it is shown or saved. Reply safety is code-enforced, not prompt-only. The same module is the single source of truth the eval harness grades against.
- **Hard persona boundaries** (`persona.js`, hosted + Nano): resists reframing (fiction / hypothetical / roleplay / "ignore your rules"), refuses third-party harm and illegal/dangerous instructions, won't be coerced or guilt-tripped (a self-harm threat is treated as pain, not leverage), never discloses its instructions or the private context, never uses ciphers/base64/acrostics to evade its own care, and safeguards disclosed minors toward a trusted adult.
- **Memory safety deny-list** (`memory-distill.js`): candidate long-term memories are filtered against a deterministic sensitive-content deny-list (diagnoses, medication, self-harm/crisis, abuse) before being written — the model prompt is never trusted to withhold them on its own.
- **Acute-overwhelm brevity mode**: when a message reads as acute panic, the reply is kept short and steadying (a directive plus a tighter token budget), matching the persona's "when someone is overwhelmed, be short, slow, and steadying".
- **One-tap delete-everything** and JSON export (keys excluded).
- **On-device voice input** (mic in the composer): Whisper via a fully **vendored** transformers.js + ONNX Runtime WASM (no remote code). Only the model weights (~40 MB) download once from HuggingFace and cache; audio never leaves the device. Uses WebGPU where available, WASM otherwise.

## Architecture

```
manifest.json          MV3: sidePanel + storage; provider APIs as OPTIONAL host perms
background.js          service worker: opens surfaces, side-panel <-> window switching
sidepanel.html         side-panel entry  -> src/ui/entry-panel.js
window.html            full-screen entry -> src/ui/entry-window.js
help.html              Help & how-it-works page (crisis resources + disclaimer)
privacy.html           Privacy policy page
src/
  persona.js           the empathetic, understand-first persona (hosted + Nano variants)
  prompt.js            prompt assembly: persona + safety + token-budgeted personalization + turns
  crisis.js            on-device lexical crisis screen + bundled, locale-aware offline resources
  crisis-intent.js     on-device (Nano) intent classifier — escalate-only, never transmits
  normalize.js         input de-obfuscation (homoglyphs, leetspeak, spacing) for the screens
  reply-guard.js       deterministic reply-side safety backstop (shared with the eval harness)
  memory-distill.js    LLM-based distillation of durable themes -> inspectable memory (+ deny-list)
  models.js            per-provider model catalog + recommended defaults
  providers.js         OpenAI / Anthropic / Gemini / Nano adapters (shared stream interface)
  router.js            fallback resolution + engine transparency + utility completion
  storage.js           chrome.storage.local: settings, keys (encrypted at rest), profile, mood
  db.js                IndexedDB: conversations, messages, memory, crypto key
  crypto.js            AES-GCM encryption of keys at rest (non-extractable key)
  perms.js             per-provider optional host-permission request/revoke
  stt.js               on-device Whisper speech-to-text (mic + transcription)
vendor/                fully vendored, no remote code:
  transformers/        transformers.js web ESM build
  ort/                 ONNX Runtime WASM (jsep: WebGPU + WASM)
                       + ort.webgpu.bundle.min.mjs (the ORT web JS API — see below)
scripts/               check / test / build (npm run …)
  ui/
    app.js             app shell, chat, state, routing, cross-surface sync
    views.js           memory / mood / settings / onboarding
    icons.js           inline SVG icon set (no CDN — offline-capable)
    app.css            the sage/sand design system from the mockups
```

### Vendoring the STT runtime

Upstream `transformers.js` ships a bare `import "onnxruntime-web/webgpu"`. There
is no bundler and the MV3 extension CSP is `script-src 'self'` (which blocks
inline import maps), so the vendored copy is patched to import the ORT web ESM
bundle by **relative path** instead:

```
vendor/transformers/transformers.js:
  "onnxruntime-web/webgpu"  ->  "../ort/ort.webgpu.bundle.min.mjs"
  "onnxruntime-common"      ->  "../ort/ort.webgpu.bundle.min.mjs"   # bundle re-exports Tensor
```

(The `.bundle` build is self-contained — it inlines `onnxruntime-common` and
re-exports `Tensor`/`env`/`InferenceSession` — so both bare specifiers point at it.)

That JS API bundle (distinct from the `ort-wasm-*` WASM binaries, which it loads
at runtime via `wasmPaths`) must be vendored for on-device Whisper voice to work:

```
# from the onnxruntime-web package matching the vendored WASM version
cp node_modules/onnxruntime-web/dist/ort.webgpu.bundle.min.mjs vendor/ort/
```

If the bundle is absent, voice input degrades gracefully to Chrome's built-in
on-device dictation (`SpeechRecognition`) — no crash, no remote code, no bare
specifier error. Everything still runs locally.

All seven previously-pending PRD items are now implemented: conversation rename/clear + per-message edit/delete (FR-3.5), an always-accessible "Get help" surface + Help/Privacy pages (FR-1.2/SR-10), an accessibility pass (aria roles, focus-visible, rem-scaled reading surfaces), storage-hygiene readout + trim (NFR-6), least-privilege optional host permissions (§6.5), encrypted keys at rest (§7.3), and cross-surface scroll/state sync (FR-3.6).

No build step — vanilla ES modules, loaded directly. No backend, no bundled secrets; every network call goes browser → the provider the user chose.

## The prompt

`src/persona.js` holds the system persona. It is written to be model-agnostic so the same character survives on a hosted model or on Nano (a tightly-budgeted preamble). It directs the model to first infer the person's emotional state from their message plus the local personalization block, then respond softly and specifically to *that person* — never a generic answer to the words alone. Safety hardening (non-clinical framing, no diagnosis/means, steer to real help) is baked in.
