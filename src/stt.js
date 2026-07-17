// On-device speech-to-text via Whisper (transformers.js + ONNX Runtime Web).
//
// Everything runs locally: the library and the WASM runtime are VENDORED in the
// extension (no remote code), and only the model *weights* download once from
// HuggingFace and are cached by the browser thereafter — the same "download
// once, then fully local" pattern as Gemini Nano. Audio never leaves the device.
//
// WebGPU is used when available, falling back to WASM. A Chrome on-device Web
// Speech path is provided as a last-resort fallback when Whisper can't init.

const MODEL = 'Xenova/whisper-tiny.en'; // small, fast, English; ~40MB one-time
let transcriber = null;
let loading = null;
// Set once if the vendored ONNX Runtime web bundle can't be resolved/loaded, so
// the UI can route future voice taps to Chrome's built-in dictation instead of
// re-hitting a load that will fail the same way. See README → "Vendoring the STT runtime".
let whisperUnavailable = false;

/** Whisper can't run here — prefer Chrome's built-in on-device dictation if present. */
export function shouldUseWebSpeech() {
  return whisperUnavailable && webSpeechAvailable();
}

export class SttRuntimeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SttRuntimeError';
    this.runtimeUnavailable = true;
  }
}

export function supported() {
  return (
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof WebAssembly !== 'undefined' &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function hasWebGPU() {
  return typeof navigator !== 'undefined' && 'gpu' in navigator;
}

export function webSpeechAvailable() {
  return typeof self !== 'undefined' && ('SpeechRecognition' in self || 'webkitSpeechRecognition' in self);
}

async function loadLib() {
  const url = chrome.runtime.getURL('vendor/transformers/transformers.js');
  let mod;
  try {
    mod = await import(url);
  } catch (e) {
    // transformers.js imports the vendored ORT web bundle by relative path; if
    // that bundle is missing or fails to load, this throws. Mark the runtime
    // unavailable so the caller falls back to built-in dictation instead of a
    // raw error — and log the underlying cause so it stays diagnosable.
    whisperUnavailable = true;
    console.warn('[Unwind] on-device voice runtime failed to load:', e);
    throw new SttRuntimeError(
      'On-device voice model runtime is not installed. Using built-in dictation instead.',
    );
  }
  const { pipeline, env } = mod;
  env.allowLocalModels = false;      // weights come from HuggingFace, then cached
  env.useBrowserCache = true;
  const ort = env.backends?.onnx?.wasm;
  if (ort) {
    ort.wasmPaths = chrome.runtime.getURL('vendor/ort/'); // vendored WASM, no CDN
    ort.numThreads = 1;   // avoid SharedArrayBuffer / cross-origin-isolation needs
    ort.proxy = false;    // run on the main thread, no blob worker
  }
  return { pipeline, env };
}

/**
 * Ensure the Whisper model is loaded (downloading + caching weights on first use).
 * onProgress(fraction 0..1, file) reports download progress.
 */
export async function ensureModel(onProgress) {
  if (transcriber) return transcriber;
  if (loading) return loading;
  loading = (async () => {
    const { pipeline } = await loadLib();
    const build = (device) =>
      pipeline('automatic-speech-recognition', MODEL, {
        device,
        progress_callback: (p) => {
          if (p?.status === 'progress' && p.total) onProgress?.(p.loaded / p.total, p.file);
        },
      });
    try {
      transcriber = await build(hasWebGPU() ? 'webgpu' : 'wasm');
    } catch (e) {
      // WebGPU can fail on some GPUs/drivers — fall back to WASM before giving up.
      if (hasWebGPU()) {
        console.warn('[Unwind] WebGPU init failed, falling back to WASM:', e);
        transcriber = await build('wasm');
      } else {
        throw e;
      }
    }
    return transcriber;
  })();
  try {
    return await loading;
  } catch (e) {
    loading = null; // allow a retry
    throw e;
  }
}

export function modelReady() {
  return !!transcriber;
}

/**
 * Real, honest STT status for the UI — reflects what actually happened, not just
 * device capability. One of:
 *   'unsupported'  — this browser can't run on-device voice at all
 *   'unavailable'  — Whisper runtime isn't installed here; built-in dictation is used
 *   'downloading'  — the model is downloading right now
 *   'ready'        — the model is loaded and ready this session
 *   'idle'         — supported, but not downloaded/loaded yet (downloads on first use)
 */
export function status() {
  if (!supported()) return 'unsupported';
  if (whisperUnavailable) return 'unavailable';
  if (transcriber) return 'ready';
  if (loading) return 'downloading';
  return 'idle';
}

export async function transcribeBlob(blob, onProgress) {
  const t = await ensureModel(onProgress);
  const audio = await decodeTo16kMono(blob);
  const out = await t(audio, { chunk_length_s: 30, stride_length_s: 5 });
  return (out?.text || '').trim();
}

// Decode any recorded audio Blob to 16kHz mono Float32 (what Whisper expects).
async function decodeTo16kMono(blob) {
  const buf = await blob.arrayBuffer();
  const Ctx = self.AudioContext || self.webkitAudioContext;
  const ac = new Ctx({ sampleRate: 16000 });
  try {
    const decoded = await ac.decodeAudioData(buf);
    return decoded.getChannelData(0);
  } finally {
    ac.close?.();
  }
}

// --- microphone recorder -----------------------------------------------------
// Options:
//   onSilence   called once when the person has spoken and then gone quiet for
//               `silenceMs`, or when `maxMs` is hit — so the caller can auto-stop.
//   silenceMs   quiet gap after speech that triggers auto-stop (default 5s).
//   maxMs       hard cap so a forgotten mic never records forever (default 60s).
const SILENCE_RMS = 0.015; // below this level (0..1) counts as "quiet"

export function createRecorder({ onSilence, silenceMs = 5000, maxMs = 60000 } = {}) {
  let media = null;
  let stream = null;
  let chunks = [];
  let ac = null;
  let monitor = null;
  let fired = false;

  function startMonitor() {
    if (!onSilence) return;
    try {
      const Ctx = self.AudioContext || self.webkitAudioContext;
      ac = new Ctx();
      const src = ac.createMediaStreamSource(stream);
      const analyser = ac.createAnalyser();
      analyser.fftSize = 2048;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      const started = now();
      let lastSound = started;
      let hasSpoken = false;
      monitor = setInterval(() => {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / buf.length);
        const t = now();
        if (rms > SILENCE_RMS) {
          lastSound = t;
          hasSpoken = true;
        }
        // Auto-stop after a real pause following speech, or at the hard cap.
        if ((hasSpoken && t - lastSound >= silenceMs) || t - started >= maxMs) {
          stopMonitor();
          if (!fired) {
            fired = true;
            onSilence();
          }
        }
      }, 150);
    } catch {
      /* no level monitoring available — manual stop still works */
    }
  }

  function stopMonitor() {
    if (monitor) clearInterval(monitor);
    monitor = null;
    ac?.close?.();
    ac = null;
  }

  return {
    async start() {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chunks = [];
      fired = false;
      media = new MediaRecorder(stream);
      media.ondataavailable = (e) => {
        if (e.data && e.data.size) chunks.push(e.data);
      };
      media.start();
      startMonitor();
    },
    stop() {
      stopMonitor();
      return new Promise((resolve) => {
        media.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          resolve(new Blob(chunks, { type: media.mimeType || 'audio/webm' }));
        };
        media.stop();
      });
    },
    cancel() {
      stopMonitor();
      try {
        media?.state !== 'inactive' && media?.stop();
      } catch {
        /* already stopped */
      }
      stream?.getTracks().forEach((t) => t.stop());
    },
  };
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : new Date().getTime());

// --- fallback: Chrome on-device Web Speech API -------------------------------
// One-shot recognition; resolves with the transcript. Used only when Whisper
// can't initialize. Prefer on-device processing where the browser supports it.
export function recognizeOnce({ lang } = {}) {
  return new Promise((resolve, reject) => {
    const Rec = self.SpeechRecognition || self.webkitSpeechRecognition;
    if (!Rec) return reject(new Error('Speech recognition unavailable'));
    const r = new Rec();
    r.lang = lang || navigator.language || 'en-US';
    r.interimResults = false;
    r.maxAlternatives = 1;
    if ('processLocally' in r) r.processLocally = true; // keep audio on-device where supported
    let done = false;
    r.onresult = (e) => {
      done = true;
      resolve(e.results?.[0]?.[0]?.transcript?.trim() || '');
    };
    r.onerror = (e) => !done && reject(new Error(e.error || 'speech error'));
    r.onend = () => !done && resolve('');
    r.start();
    return r;
  });
}
