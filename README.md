# Unwind

A Chrome extension for thinking out loud with a companion that listens. No server, no account, no tracking. Not therapy, and not for emergencies.

Replies come from the user's own OpenAI, Anthropic or Google key, or from Chrome's on-device model.

## Run it

1. `chrome://extensions` → Developer mode → **Load unpacked** → this folder. Chrome 138 or later.
2. Click the toolbar icon to open the side panel.

There is no build step: the source runs as is. `npm install` is only for the tooling.

```
npm run check        manifest, syntax, types (tsc over JSDoc, strict) and lint
npm test             unit tests
npm run test:safety  59 scenarios against the crisis screen, offline
npm run test:e2e     the real extension in Chromium, with a fake AI provider, plus axe
npm run verify       all of the above
npm run build        dist/unwind-<version>.zip for the Web Store
npm run eval         scores real replies with a judge model; costs money, needs a key
```

`eval` reads a git-ignored `.env` file or the environment: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY`. `EVAL_PROVIDER`, `EVAL_MODEL` and `EVAL_JUDGE_MODEL` override the defaults. **Run it before releasing any change to `persona.js` or `prompt.js`**: the other suites cannot tell whether replies are good.

## How a message is handled (`src/ui/turn.js`)

1. **Screen** the message and the last few turns on the device (`crisis.js`, `crisis-rules.js`). Explicit risk shows helplines before anything is sent.
2. **Assemble** the prompt: persona, what is known about the person (`personalize.js`), reply mode, summary of older turns (`prompt.js`).
3. **Answer** with the chosen provider, else on-device (`router.js`, `providers.js`). Failures are explained, never written as if Unwind said them.
4. Two more layers can **add** helplines, never remove them: the on-device classifier (`crisis-intent.js`), and a hosted model starting its reply with a token that the app strips.
5. **Guard** the reply as it streams (`reply-guard.js`). A diagnosis, dose, method or prompt leak replaces the whole reply before it is shown or saved.
6. **Remember** durable themes now and then (`memory-distill.js`), never from a stretch that contained a crisis signal.

## Data (`src/vault.js`, `src/db.js`, `src/storage.js`)

Everything personal is AES-GCM encrypted with one random key. With a passcode, that key is stored only wrapped by PBKDF2 (600,000 rounds); without one it sits in IndexedDB, which deters casual reading but not someone using the profile. v1 data is migrated on first open.

## Before each release

- [ ] `npm run verify` and `npm run eval` pass.
- [ ] Re-check every number in `src/resources.js` on the operator's own site and update `RESOURCES_VERIFIED_ON`. One line had already been shut down when v2 was written.
- [ ] `privacy.html` still matches what the code sends.
- [ ] Bump the version in `manifest.json` and `package.json`.

To roll back, publish the previous code under a higher version number. v1 cannot read data that v2 has encrypted, so roll back to a v2 build.

## Known limits

- The interface is English only. Replies follow the language the person writes in.
- The pattern screen covers English, Spanish, Portuguese, French, German, Italian and Hindi, with a few phrases in Japanese, Chinese, Arabic and Russian. It will miss things; the other layers exist for that.
- No sync between computers. Export and import instead.

## Vendored runtime

`vendor/` holds transformers.js and ONNX Runtime Web, because extensions may not load remote code. In `transformers.js`, the bare imports `onnxruntime-web/webgpu` and `onnxruntime-common` are patched to `../ort/ort.webgpu.bundle.min.mjs`. When upgrading, keep both packages on matching versions and test voice typing by hand in a non-English locale too.
