// Service worker: opens the side panel and the window. It never sees any
// conversation data and makes no network calls.

const PANEL = 'sidepanel.html';

// The panel is contextual: it stays in the tabs where it was opened. Those tabs
// are kept in storage.session, which survives worker restarts.
async function openedTabs() {
  return (await chrome.storage.session.get('opened')).opened || {};
}
async function markOpened(tabId, isOpen) {
  const opened = await openedTabs();
  if (isOpen) opened[tabId] = true;
  else delete opened[tabId];
  await chrome.storage.session.set({ opened });
}

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(console.error);

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('window.html') });
});

chrome.action.onClicked.addListener((tab) => {
  if (tab.id == null) return;
  // open() first and un-awaited: anything before it uses up the click.
  chrome.sidePanel.open({ tabId: tab.id }).catch(console.error);
  chrome.sidePanel.setOptions({ tabId: tab.id, path: PANEL, enabled: true }).catch(console.error);
  markOpened(tab.id, true);
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const enabled = !!(await openedTabs())[tabId];
  chrome.sidePanel.setOptions({ tabId, path: PANEL, enabled }).catch(() => {}); // tab already gone
});
chrome.tabs.onRemoved.addListener((tabId) => markOpened(tabId, false));

// Only our own pages can send these: there are no content scripts and nothing
// is externally connectable. Checked anyway.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id !== chrome.runtime.id) return;
  if (msg?.type === 'unwind:expand') {
    const hash = /^[\w|-]{0,80}$/.test(msg.hash || '') ? msg.hash : '';
    chrome.windows.create({ url: `${chrome.runtime.getURL('window.html')}#${hash}`, type: 'popup', width: 1040, height: 760 });
  } else if (msg?.type === 'unwind:panel-opened' && Number.isInteger(msg.tabId)) {
    markOpened(msg.tabId, true);
  }
});
