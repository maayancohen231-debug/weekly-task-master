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

// R-2147: open the panel by itself. Chrome only opens a side panel after a click,
// so the first click anywhere on Google Calendar opens it (once per page load).
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'wtm-auto-open' || !sender.tab) return;
  const tabId = sender.tab.id;
  chrome.sidePanel.setOptions({ tabId, path: 'panel.html', enabled: true }).catch(() => {});
  chrome.sidePanel.open({ tabId }).catch(() => {});
});

// R-2147: Hebrew titles on Google Calendar shown in English, like the planner.
// Uses the planner's own translator; answers are kept so each title is sent once.
const TR_KEY = 'wtm-tr-cache-v1';
let trCache = null;
const trPending = new Map();
async function loadTr() {
  if (trCache) return trCache;
  try { trCache = (await chrome.storage.local.get(TR_KEY))[TR_KEY] || {}; } catch { trCache = {}; }
  return trCache;
}
const fixBrand = t => t.replace(/\b[PF]un(?:kt|cture|ct)\b/gi, 'Punct');
async function translate(text) {
  const c = await loadTr();
  if (c[text]) return fixBrand(c[text]);
  if (trPending.has(text)) return trPending.get(text);
  const p = (async () => {
    try {
      const res = await fetch('https://weekly-task-master.vercel.app/api/translate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
      });
      const data = res.ok ? await res.json() : null;
      const out = data && typeof data.translated === 'string' && data.translated ? fixBrand(data.translated) : null;
      if (out && out !== text) { c[text] = out; try { chrome.storage.local.set({ [TR_KEY]: c }).catch(() => {}); } catch {} }
      return out;
    } catch { return null; } finally { trPending.delete(text); }
  })();
  trPending.set(text, p);
  return p;
}
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'wtm-translate' || !Array.isArray(msg.texts)) return;
  Promise.all(msg.texts.map(t => translate(t))).then(out => sendResponse({ out }));
  return true;
});
