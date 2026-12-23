// On-device speech-to-text via Whisper (transformers.js + ONNX Runtime Web).
//
// Everything runs locally: the library and the WASM runtime are VENDORED in the
// extension (no remote code), and only the model *weights* download once from
// HuggingFace and are cached by the browser thereafter — the same "download
// once, then fully local" pattern as Gemini Nano. Audio never leaves the device.
//
// There is deliberately no fallback to the browser's SpeechRecognition: it can send audio to a server,
// which would break the promise this feature makes.

// English has a small dedicated model that is very accurate. The multilingual
// model of that size garbled Spanish and French in testing, so other languages
// get the next size up.
const english = () => /^en\b/i.test(globalThis.navigator?.language || 'en');
const modelId = () => (english() ? 'Xenova/whisper-tiny.en' : 'Xenova/whisper-base');

export const isEnglish = english;
/** Shown before the download, so it must stay true. */
export const downloadSize = () => (english() ? '40 MB' : '80 MB');

/** @type {any} */
let transcriber = null;
/** @type {Promise<any>|null} */
let loading = null;

export function supported() {
  return (
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof WebAssembly !== 'undefined' &&
    typeof MediaRecorder !== 'undefined'
  );
}

async function loadLib() {
  const url = chrome.runtime.getURL('vendor/transformers/transformers.js');
  const mod = await import(url);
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
 * onProgress(fraction 0..1) reports download progress.
 */
export async function ensureModel(onProgress) {
  if (transcriber) return transcriber;
  if (loading) return loading;
  loading = (async () => {
    const { pipeline } = await loadLib();
    // Quantized weights on the CPU: a quarter of the download, and quick enough
    // for a minute of speech.
    transcriber = await pipeline('automatic-speech-recognition', modelId(), {
      device: 'wasm',
      dtype: 'q8',
      // Full optimisation fails to load these weights in this runtime version.
      session_options: { graphOptimizationLevel: 'basic' },
      progress_callback: (p) => {
        if (p?.status === 'progress' && p.total > 1e6) onProgress?.(p.loaded / p.total);
      },
    });
    return transcriber;
  })();
  try {
    return await loading;
  } catch (e) {
    loading = null; // allow a retry
    throw e;
  }
}

export async function transcribeBlob(blob, onProgress) {
  const t = await ensureModel(onProgress);
  const audio = await decodeTo16kMono(blob);
  const language = english() ? {} : { language: navigator.language.slice(0, 2), task: 'transcribe' };
  const out = await t(audio, { chunk_length_s: 30, stride_length_s: 5, ...language });
  return (out?.text || '').trim();
}

// Decode any recorded audio Blob to 16kHz mono Float32 (what Whisper expects).
async function decodeTo16kMono(blob) {
  const buf = await blob.arrayBuffer();
  const Ctx = AudioContext;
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

/** @param {{ onSilence?: () => void, silenceMs?: number, maxMs?: number }} [options] */
export function createRecorder({ onSilence, silenceMs = 5000, maxMs = 60000 } = {}) {
  /** @type {any} */
  let media = null;
  /** @type {any} */
  let stream = null;
  /** @type {Blob[]} */
  let chunks = [];
  /** @type {any} */
  let ac = null;
  /** @type {any} */
  let monitor = null;
  let fired = false;

  function startMonitor() {
    if (!onSilence) return;
    try {
      const Ctx = AudioContext;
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

const now = () => performance.now();
