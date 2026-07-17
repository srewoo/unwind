// Service worker: opens surfaces, coordinates side-panel <-> full-screen window.
// No provider calls happen here — the UI pages fetch providers directly so that
// streaming stays simple and no data is proxied anywhere.

const SIDE_PANEL_PATH = 'sidepanel.html';
const WINDOW_PATH = 'window.html';
const ONBOARDING_URL = chrome.runtime.getURL('window.html#onboarding');

// The side panel is CONTEXTUAL: visible only in tabs where the user opened it.
// We track those tabs in storage.session (survives SW restarts, cleared on
// browser close) and disable the panel on any tab it wasn't opened in.
async function markOpened(tabId, on) {
  const { opened = {} } = await chrome.storage.session.get('opened');
  if (on) opened[tabId] = true;
  else delete opened[tabId];
  await chrome.storage.session.set({ opened });
}
async function isOpened(tabId) {
  const { opened = {} } = await chrome.storage.session.get('opened');
  return !!opened[tabId];
}

// Route the toolbar click to us rather than auto-opening a global panel.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.tabs.create({ url: ONBOARDING_URL });
});

// Toolbar click: open in THIS tab only.
// open() must be called first, synchronously — awaiting anything before it
// consumes the user gesture and Chrome rejects the call.
chrome.action.onClicked.addListener((tab) => {
  if (tab?.id == null) return;
  const tabId = tab.id;
  chrome.sidePanel.open({ tabId }).catch(() => {}); // gesture-critical: keep first
  chrome.sidePanel.setOptions({ tabId, path: SIDE_PANEL_PATH, enabled: true }).catch(() => {});
  markOpened(tabId, true);
});

// When switching tabs, keep the panel only where it was opened.
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const on = await isOpened(tabId);
  chrome.sidePanel
    .setOptions({ tabId, path: SIDE_PANEL_PATH, enabled: on })
    .catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  markOpened(tabId, false).catch(() => {});
});

// Surface switching between the side panel and a focused window.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'unwind:expand') {
    openFocusedWindow(msg.hash || '');
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === 'unwind:collapse') {
    // Best-effort: mark the active tab and try to reopen its panel. Opening
    // from a message may lack a gesture; if so it no-ops and the user can
    // reopen from the toolbar icon.
    chrome.tabs.query({ active: true, currentWindow: true }).then(async (tabs) => {
      const tabId = tabs[0]?.id;
      if (tabId == null) return;
      await chrome.sidePanel.setOptions({ tabId, path: SIDE_PANEL_PATH, enabled: true }).catch(() => {});
      await markOpened(tabId, true);
      chrome.sidePanel.open({ tabId }).catch(() => {});
    });
    sendResponse({ ok: true });
    return true;
  }
  return false;
});

async function openFocusedWindow(hash) {
  const url = chrome.runtime.getURL(WINDOW_PATH) + (hash ? '#' + hash : '');
  await chrome.windows.create({ url, type: 'popup', width: 1040, height: 720 });
}
