// Voice input: record, transcribe on the device, put the text in the composer.

import * as storage from '../storage.js';
import * as stt from '../stt.js';
import { S, on, render, reportError } from './state.js';
import { insertText } from './composer.js';
import { toast } from './dialog.js';

/** @type {ReturnType<typeof stt.createRecorder>|null} */
let recorder = null;
let recording = false;
let busy = false;
/** @type {number|null} */
let progress = null;

export function voiceState() {
  let text = '';
  if (recording) text = 'Listening…';
  else if (busy) text = progress === null ? 'Transcribing…' : `Getting the voice model… ${Math.round(progress * 100)}%`;
  return { recording, busy, text };
}

async function start() {
  // Chrome cannot show the microphone prompt from a side panel, so the first
  // time, ask from a tab.
  const { state } = await navigator.permissions.query({ name: /** @type {any} */ ('microphone') });
  if (state !== 'granted' && S.surface === 'panel') {
    await chrome.tabs.create({ url: chrome.runtime.getURL('window.html#mic') });
    return;
  }
  if (!S.store.sttHintShown) {
    toast(`The voice model (about ${stt.downloadSize()}) downloads once. Your audio stays on this device.`, 6000);
    S.store.sttHintShown = true;
    await storage.set({ sttHintShown: true });
  }
  const rec = stt.createRecorder({ silenceMs: 5000, onSilence: () => finish().catch(reportError) });
  recorder = rec;
  try {
    await rec.start();
  } catch {
    toast('Unwind needs microphone access. You can allow it from the icon in the address bar of a full tab.', 6000);
    return;
  }
  recording = true;
  render();
}

async function finish() {
  if (!recording || busy || !recorder) return; // a tap and the silence timer can coincide
  recording = false;
  busy = true;
  render();
  try {
    const text = await stt.transcribeBlob(await recorder.stop(), (f) => {
      progress = f;
      const el = document.getElementById('voice-status');
      if (el) el.textContent = voiceState().text;
    });
    busy = false;
    if (text) insertText(text);
    else toast("Didn't catch that. Try again?");
  } catch (e) {
    console.error('[Unwind] transcription failed:', e);
    toast("Voice didn't work this time. If this is the first use, check your connection so the model can download.", 6000);
  } finally {
    busy = false;
    progress = null;
    render();
  }
}

/** Stop the microphone without transcribing, e.g. when Unwind locks. */
export function cancelRecording() {
  if (recording) recorder?.cancel();
  recording = false;
}

on({
  mic: () => (recording ? finish() : start()),
  allowMic: async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      window.close();
    } catch {
      toast('Microphone access was declined.');
    }
  },
});
