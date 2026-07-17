// Least-privilege host permissions (PRD §6.5, §7.3). Provider API origins are
// declared as OPTIONAL in the manifest and requested only when the user adds a
// key for that provider — and revoked when the key is removed. So the extension
// only ever holds network access to providers the user actually enabled.

const ORIGINS = {
  openai: 'https://api.openai.com/*',
  anthropic: 'https://api.anthropic.com/*',
  gemini: 'https://generativelanguage.googleapis.com/*',
};

export function originFor(provider) {
  return ORIGINS[provider];
}

export function hasProvider(provider) {
  return chrome.permissions.contains({ origins: [ORIGINS[provider]] });
}

// Must be called from a user gesture (e.g. directly in a click handler, before
// any awaited work) or Chrome will reject the prompt.
export function requestProvider(provider) {
  return chrome.permissions.request({ origins: [ORIGINS[provider]] });
}

export async function revokeProvider(provider) {
  try {
    await chrome.permissions.remove({ origins: [ORIGINS[provider]] });
  } catch {
    /* nothing to revoke */
  }
}
