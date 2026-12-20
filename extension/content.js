// R-2147: on calendar.google.com, take drops from the Weekly Task Master side
// panel, work out the day and time under the pointer, and send them to the
// panel, which books the task in Google Calendar.
(() => {
  const TYPE = 'application/x-wtm';
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  // The date Google Calendar shows: /r/week/2026/12/20, or today when the URL has none.
  function shownDate() {
    const m = location.pathname.match(/\/r\/[a-z]+\/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
    return m ? `${m[1]}-${pad(m[2])}-${pad(m[3])}` : iso(new Date());
  }

  // Google's day key: ((year - 1970) << 9) | (month << 5) | day.
  function decodeDateKey(k) {
    const n = Number(k);
    if (!Number.isInteger(n) || n <= 0) return null;
    const y = (n >> 9) + 1970, m = (n >> 5) & 15, d = n & 31;
    if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1) return null;
    return `${y}-${pad(m)}-${pad(d)}`;
  }

  // The timed day column under the pointer (not the all-day row).
  function columnAt(x, y) {
    let el = document.elementFromPoint(x, y);
    while (el && el !== document.body) {
      if (el.hasAttribute && el.hasAttribute('data-datekey')) {
        const r = el.getBoundingClientRect();
        if (r.height > 300) return el;
      }
      el = el.parentElement;
    }
    return null;
  }

  function dateOf(col) {
    const fromKey = decodeDateKey(col.getAttribute('data-datekey'));
    if (fromKey) return fromKey;
    // Fallback: position among the visible timed columns, from the week start in the URL.
    const cols = [...document.querySelectorAll('[data-datekey]')]
      .filter(c => c.getBoundingClientRect().height > 300)
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    const i = cols.indexOf(col);
    if (i < 0) return null;
    const base = new Date(`${shownDate()}T00:00:00`);
    if (cols.length === 7) base.setDate(base.getDate() - base.getDay());
    base.setDate(base.getDate() + i);
    return iso(base);
  }

  // The column spans the whole day, top = 00:00. Snaps to 15 minutes.
  function timeAt(col, y) {
    const r = col.getBoundingClientRect();
    let mins = Math.round(((y - r.top) / r.height) * 24 * 4) * 15;
    mins = Math.max(0, Math.min(23 * 60 + 45, mins));
    return { time: `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`, top: r.top + (mins / 1440) * r.height, rect: r };
  }

  const isOurs = dt => !!dt && [...dt.types].some(t => t === TYPE || t === 'text/plain');

  let marker = null;
  function showMarker(rect, top, text) {
    if (!marker) {
      marker = document.createElement('div');
      marker.className = 'wtm-drop-marker';
      document.body.appendChild(marker);
    }
    marker.style.left = `${rect.left + 2}px`;
    marker.style.width = `${rect.width - 4}px`;
    marker.style.top = `${top}px`;
    marker.textContent = text;
    marker.hidden = false;
  }
  const hideMarker = () => { if (marker) marker.hidden = true; };

  function toast(text, ok) {
    const t = document.createElement('div');
    t.className = `wtm-toast ${ok ? 'wtm-ok' : 'wtm-err'}`;
    t.textContent = text;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), ok ? 3500 : 6000);
  }

  window.addEventListener('dragover', e => {
    if (!isOurs(e.dataTransfer)) return;
    const col = columnAt(e.clientX, e.clientY);
    if (!col) { hideMarker(); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const { time, top, rect } = timeAt(col, e.clientY);
    showMarker(rect, top, time);
  }, true);

  window.addEventListener('dragleave', e => { if (!e.relatedTarget) hideMarker(); }, true);
  window.addEventListener('dragend', hideMarker, true);

  // Google Calendar shows an event made elsewhere only after its next refresh,
  // which can take a while. Until then, show the booked block right away.
  // Kept until the real event shows up (Google re-draws its columns often,
  // so each block is put back into the current column of its day every second).
  const pending = [];
  function columnFor(key) {
    return [...document.querySelectorAll(`[data-datekey="${key}"]`)].find(c => c.getBoundingClientRect().height > 300) || null;
  }
  function placeholder(col, title, time, minutes) {
    const [h, m] = time.split(':').map(Number);
    const start = h * 60 + m;
    const el = document.createElement('div');
    el.className = 'wtm-placeholder';
    el.style.top = `${(start / 1440) * 100}%`;
    el.style.height = `${(Math.min(minutes, 1440 - start) / 1440) * 100}%`;
    el.textContent = `${title} · ${time}`;
    pending.push({ key: col.getAttribute('data-datekey'), col, title, el, until: Date.now() + 5 * 60000 });
    keepPlaceholders();
    // Ask Google Calendar to refresh, as it does when the window comes back into focus.
    window.dispatchEvent(new Event('focus'));
  }
  function keepPlaceholders() {
    for (let i = pending.length - 1; i >= 0; i--) {
      const p = pending[i];
      const col = (p.key && columnFor(p.key)) || (p.col.isConnected ? p.col : null);
      const real = col && [...col.querySelectorAll('[data-eventid]')].some(n => n !== p.el && n.textContent.includes(p.title));
      if (real || Date.now() > p.until) { p.el.remove(); pending.splice(i, 1); continue; }
      if (col && p.el.parentElement !== col) {
        if (getComputedStyle(col).position === 'static') col.style.position = 'relative';
        col.appendChild(p.el);
      }
    }
  }
  setInterval(() => { if (pending.length) keepPlaceholders(); }, 1000);

  window.addEventListener('drop', e => {
    hideMarker();
    const dt = e.dataTransfer;
    if (!isOurs(dt)) return;
    let raw = dt.getData(TYPE);
    if (!raw) {
      const txt = dt.getData('text/plain') || '';
      if (!txt.startsWith('wtm:')) return; // someone else's text: leave it alone
      raw = txt.slice(4);
    }
    const col = columnAt(e.clientX, e.clientY);
    e.preventDefault();
    e.stopPropagation();
    if (!col) { toast('Drop it on a time inside a day.', false); return; }
    let payload;
    try { payload = JSON.parse(raw); } catch { return; }
    const date = dateOf(col);
    const { time } = timeAt(col, e.clientY);
    if (!date) { toast('Could not tell which day this is.', false); return; }
    chrome.runtime.sendMessage({ type: 'wtm-drop', payload, date, time }).then(res => {
      if (res && res.ok && res.ask) { toast(`Pick a calendar for "${payload.title}" at the top of the panel ←`, false); placeholder(col, payload.title, time, res.minutes || 30); }
      else if (res && res.ok) { toast(`Booked: ${payload.title} · ${time}`, true); placeholder(col, payload.title, time, res.minutes || 30); }
      else toast((res && res.error) || 'Open the tasks panel and try again.', false);
    }).catch(() => toast('Open the tasks panel and try again.', false));
  }, true);

  // Hebrew event titles shown in English, like the planner (display only, the
  // real events are not changed). Typing boxes are never touched.
  const HEB = /[\u0590-\u05FF]/;
  const english = new Map(); // Hebrew text -> English (null = no translation)
  const asked = new Set();
  let queue = new Set(), timer = null;
  const skip = el => !el || el.closest('input, textarea, [contenteditable=""], [contenteditable="true"], script, style, #wtm-toast');
  function swap(node) {
    const raw = node.nodeValue, key = raw.trim();
    const en = english.get(key);
    if (en) node.nodeValue = raw.replace(key, en);
    else if (en === undefined && !asked.has(key)) { queue.add(key); if (!timer) timer = setTimeout(flush, 150); }
  }
  function scan(root) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: n => HEB.test(n.nodeValue) && !skip(n.parentElement) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
    });
    let n; while ((n = w.nextNode())) swap(n);
  }
  function flush() {
    timer = null;
    const texts = [...queue].slice(0, 40); texts.forEach(t => { queue.delete(t); asked.add(t); });
    if (queue.size) timer = setTimeout(flush, 150);
    if (!texts.length) return;
    chrome.runtime.sendMessage({ type: 'wtm-translate', texts }).then(r => {
      texts.forEach((t, i) => english.set(t, (r && r.out && r.out[i]) || null));
      scan(document.body);
    }).catch(() => texts.forEach(t => asked.delete(t)));
  }
  new MutationObserver(muts => {
    for (const m of muts) {
      if (m.type === 'characterData') { if (HEB.test(m.target.nodeValue) && !skip(m.target.parentElement)) swap(m.target); }
      else m.addedNodes.forEach(n => n.nodeType === 3 ? (HEB.test(n.nodeValue) && !skip(n.parentElement) && swap(n)) : n.nodeType === 1 && scan(n));
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  scan(document.body);

  // Open the tasks panel on the first click on the page (Chrome needs a click).
  let autoOpened = false;
  const autoOpen = () => {
    if (autoOpened) return;
    autoOpened = true;
    chrome.runtime.sendMessage({ type: 'wtm-auto-open' }).catch(() => {});
  };
  window.addEventListener('pointerdown', autoOpen, true);
  window.addEventListener('keydown', autoOpen, true);

  // Keep the panel on the week Google Calendar shows.
  let lastDate = null;
  function tellWeek() {
    const d = shownDate();
    if (d === lastDate) return;
    lastDate = d;
    chrome.runtime.sendMessage({ type: 'wtm-week', date: d }).catch(() => {});
  }
  setInterval(tellWeek, 1000);
  tellWeek();
  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    if (msg && msg.type === 'wtm-get-week') sendResponse({ date: shownDate() });
  });
})();
