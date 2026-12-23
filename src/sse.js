// Streaming POST with a stall timeout, yielding parsed server-sent JSON events.

import { EngineError, kindFromStatus } from './errors.js';

const FIRST_BYTE_MS = 90_000; // reasoning models think before they write
const STALL_MS = 45_000;

/** Turn a failed response into an EngineError, keeping only the error message. */
export async function httpError(res) {
  let detail = '';
  try {
    const body = await res.json();
    const err = (Array.isArray(body) ? body[0] : body)?.error;
    detail = err?.message || err?.type || '';
  } catch {
    /* not JSON: the status alone has to do */
  }
  return new EngineError(kindFromStatus(res.status, detail), detail, res.status);
}

/** fetch() that reports network failure as an EngineError. */
export async function request(url, init) {
  try {
    return await fetch(url, init);
  } catch (e) {
    if (init?.signal?.aborted) throw init.signal.reason ?? e;
    throw new EngineError('network');
  }
}

/**
 * @param {string} url
 * @param {{ headers: Record<string,string>, body: object, fallbackBody?: object, signal?: AbortSignal }} o
 *   `fallbackBody` is tried once if `body` gets a 400: optional parameters differ
 *   between models, and a rejected extra should not cost someone their reply.
 */
export async function* streamEvents(url, { headers, body, fallbackBody, signal }) {
  const stall = new AbortController();
  const combined = signal ? AbortSignal.any([signal, stall.signal]) : stall.signal;
  let timer;
  const arm = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(() => stall.abort(new EngineError('timeout')), ms);
  };
  const post = (b) =>
    request(url, { method: 'POST', signal: combined, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(b) });

  arm(FIRST_BYTE_MS);
  try {
    let res = await post(body);
    if (res.status === 400 && fallbackBody) {
      const err = await httpError(res);
      if (err.kind === 'auth') throw err;
      res = await post(fallbackBody);
    }
    if (!res.ok || !res.body) throw await httpError(res);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      arm(STALL_MS);
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = done ? '' : lines.pop() || '';
      for (const line of lines) {
        const data = line.startsWith('data:') ? line.slice(5).trim() : '';
        if (!data || data === '[DONE]') continue;
        let event;
        try {
          event = JSON.parse(data);
        } catch {
          continue; // malformed chunk
        }
        yield event;
      }
      if (done) return;
    }
  } catch (e) {
    if (signal?.aborted || e instanceof EngineError) throw e;
    if (stall.signal.aborted) throw new EngineError('timeout');
    throw new EngineError('network');
  } finally {
    clearTimeout(timer);
    stall.abort(); // closes the connection if the consumer stopped early
  }
}
