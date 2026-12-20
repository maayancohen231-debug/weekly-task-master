// R-2147: the side panel opens from the toolbar button, only on Google Calendar tabs.
const isCalendar = url => typeof url === 'string' && url.startsWith('https://calendar.google.com/');

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.sidePanel.setOptions({ enabled: false }).catch(() => {});
});

function sync(tabId, url) {
  chrome.sidePanel.setOptions(isCalendar(url)
    ? { tabId, path: 'panel.html', enabled: true }
    : { tabId, enabled: false }).catch(() => {});
}

chrome.tabs.onUpdated.addListener((tabId, info, tab) => { if (info.url || info.status === 'complete') sync(tabId, tab.url); });
chrome.tabs.onActivated.addListener(({ tabId }) => chrome.tabs.get(tabId).then(t => sync(tabId, t.url)).catch(() => {}));
