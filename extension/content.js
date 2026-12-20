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
      if (res && res.ok) toast(`Booked: ${payload.title} · ${time}`, true);
      else toast((res && res.error) || 'Open the tasks panel and try again.', false);
    }).catch(() => toast('Open the tasks panel and try again.', false));
  }, true);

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
