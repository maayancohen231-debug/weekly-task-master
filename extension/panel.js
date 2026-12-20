// R-2147: relays between the Google Calendar tab (content.js) and the
// planner running at #panel in the iframe.
const APP_ORIGIN = 'https://weekly-task-master.vercel.app';
const frame = document.getElementById('app');
const waiting = new Map();
let lastWeek = null;

function toApp(msg) { frame.contentWindow && frame.contentWindow.postMessage(msg, APP_ORIGIN); }

window.addEventListener('message', e => {
  if (e.origin !== APP_ORIGIN || !e.data) return;
  if (e.data.type === 'wtm-panel-ready') {
    if (lastWeek) toApp({ type: 'wtm-week', date: lastWeek });
    else askTabForWeek();
  } else if (e.data.type === 'wtm-drop-result') {
    const done = waiting.get(e.data.reqId);
    if (done) { waiting.delete(e.data.reqId); done({ ok: e.data.ok, error: e.data.error, minutes: e.data.minutes, ask: e.data.ask }); }
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !sender.tab) return;
  if (msg.type === 'wtm-week') { lastWeek = msg.date; toApp(msg); return; }
  if (msg.type === 'wtm-drop') {
    // Only the panel in the same window as the calendar tab books the drop,
    // so a panel open in another window does not book it a second time.
    chrome.windows.getCurrent().then(w => {
      if (w.id !== sender.tab.windowId) return;
      relayDrop(msg, sendResponse);
    }).catch(() => relayDrop(msg, sendResponse));
    return true; // answer later
  }
});

function relayDrop(msg, sendResponse) {
  {
    const reqId = Math.random().toString(36).slice(2);
    waiting.set(reqId, sendResponse);
    setTimeout(() => { if (waiting.delete(reqId)) sendResponse({ ok: false, error: 'The panel did not answer. Reopen it and try again.' }); }, 8000);
    toApp({ ...msg, reqId });
  }
}

function askTabForWeek() {
  chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
    if (!tab) return;
    chrome.tabs.sendMessage(tab.id, { type: 'wtm-get-week' }).then(r => {
      if (r && r.date) { lastWeek = r.date; toApp({ type: 'wtm-week', date: r.date }); }
    }).catch(() => {});
  });
}
