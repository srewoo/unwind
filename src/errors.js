// Engine failures, classified so the UI can say what happened and what to do.

/** @typedef {'auth'|'quota'|'rate'|'model'|'network'|'timeout'|'server'|'refusal'|'empty'|'none'} ErrorKind */

export class EngineError extends Error {
  /** @param {ErrorKind} kind @param {string} [detail] @param {number} [status] */
  constructor(kind, detail = '', status = 0) {
    super(detail || kind);
    this.name = 'EngineError';
    this.kind = kind;
    this.status = status;
  }
}

/** @returns {ErrorKind} */
export function kindFromStatus(status, detail = '') {
  if (/quota|billing|credit|insufficient/i.test(detail)) return 'quota';
  // Gemini reports a bad key as 400.
  if (status === 401 || status === 403 || /api key not valid|invalid api key/i.test(detail)) return 'auth';
  if (status === 402) return 'quota';
  if (status === 429) return 'rate';
  if (status === 404 || /model.*(not found|does not exist|not supported|deprecated)/i.test(detail)) return 'model';
  return 'server';
}

const TEXT = {
  auth: (p) => `${p} didn't accept your key. It may have been revoked or mistyped.`,
  quota: (p) => `Your ${p} account is out of credit or over its limit.`,
  rate: (p) => `${p} is asking us to slow down. Give it a minute.`,
  model: (p) => `${p} no longer offers the model you picked. Choose another in Settings.`,
  network: (p) => `Couldn't reach ${p}. Check your connection.`,
  timeout: (p) => `${p} took too long to answer.`,
  server: (p) => `${p} had a problem on its side.`,
  refusal: (p) => `${p} declined to answer that message.`,
  empty: (p) => `${p} sent back an empty reply.`,
  none: () => "There's no AI set up yet, so I can't reply. Add a key, or turn on Chrome's on-device AI.",
};

/** @param {ErrorKind} kind @param {string} providerLabel */
export const explain = (kind, providerLabel) => (TEXT[kind] || TEXT.server)(providerLabel);

/** Problems the person fixes in Settings, rather than by trying again. */
export const needsSettings = (kind) => ['auth', 'quota', 'model', 'none'].includes(kind);
