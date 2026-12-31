/**
 * Google Calendar API Service
 *
 * SETUP REQUIRED:
 * 1. Go to https://console.cloud.google.com
 * 2. Create project → Enable "Google Calendar API"
 * 3. Credentials → OAuth 2.0 Client ID (Web app)
 *    Authorized origins: http://localhost:5173
 * 4. Paste your Client ID below
 */

import { translateText, getCachedTranslation } from '@/lib/translate';
import { categoryOf } from '@/lib/espresso';

export const GOOGLE_CLIENT_ID = '45693353250-orevcu10pnhfg4nlbidmp1nlj8nmtoto.apps.googleusercontent.com';

const SCOPE = 'https://www.googleapis.com/auth/calendar';
const TOKEN_KEY = 'gcal_token';
const REFRESH_TOKEN_KEY = 'gcal_refresh_token';
const SYNC_KEY = 'gcal_synced_events';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface GCalToken {
  access_token: string;
  expires_at: number; // ms since epoch
}

export interface GCalCalendar {
  id: string;
  summary: string;
  backgroundColor?: string;
  primary?: boolean;
  selected?: boolean;
  accessRole?: string;
}

export interface GCalBusyEvent {
  id: string;
  title: string;
  // English translation of `title` when it was Hebrew, filled in by
  // fetchWeekEvents (undefined for a title that was already English, or if
  // translation failed) — kept separate from `title` so the original text
  // stays intact for anything keyed on it (e.g. eventTitleOverrides).
  translatedTitle?: string;
  start: string; // ISO datetime
  end: string; // ISO datetime
  calendarId: string;
  calendarName: string;
  calendarColor?: string;
  /** Calendar she filed it under in the planner only (see lib/shownEvents.ts). */
  shownCalendarId?: string;
  // Set on one occurrence of a repeating event: the series' own id. Google
  // refuses to move a single occurrence to another calendar, so a move uses it.
  recurringEventId?: string;
  // Set on events from a work calendar shared with her read-only (R-1302):
  // shown under its category with a "Punct // " style prefix, never written to.
  readOnly?: boolean;
  titlePrefix?: string;
  /** She organizes this event (so she may rename it in Google). */
  organizerSelf?: boolean;
}

export interface GCalEventResult {
  id: string;
  htmlLink: string;
  calendarId: string;
  calendarName: string;
}

export interface SyncedEventInfo {
  eventId: string;
  calendarId: string;
  calendarName: string;
  htmlLink: string;
  syncedAt: string;
}

// TokenClient shape from Google Identity Services
interface TokenClient {
  requestAccessToken: (opts?: { prompt?: string }) => void;
}

// CodeClient shape from Google Identity Services (authorization-code / "offline" flow)
interface CodeClient {
  requestCode: () => void;
}

// ── Token storage ─────────────────────────────────────────────────────────────

export function getStoredToken(): GCalToken | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    if (!raw) return null;
    const token = JSON.parse(raw) as GCalToken;
    return token;
  } catch { return null; }
}

export function isTokenValid(): boolean {
  const token = getStoredToken();
  if (!token) return false;
  return token.expires_at > Date.now() + 60_000; // 1 min buffer
}

function storeToken(response: { access_token: string; expires_in: number }): GCalToken {
  const token: GCalToken = {
    access_token: response.access_token,
    expires_at: Date.now() + response.expires_in * 1000,
  };
  localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
  return token;
}

/** Clears the short-lived access token only — used for a silent-refresh failure, keeps the refresh token so recovery can retry. */
export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

export function getStoredRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_TOKEN_KEY);
}

function storeRefreshToken(token: string): void {
  localStorage.setItem(REFRESH_TOKEN_KEY, token);
}

/** Full disconnect — clears both the access token and the persistent refresh token. */
export function clearAllTokens(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
}

// ── Synced events storage ─────────────────────────────────────────────────────

export function loadSyncedEvents(): Record<string, SyncedEventInfo> {
  try { return JSON.parse(localStorage.getItem(SYNC_KEY) ?? '{}'); }
  catch { return {}; }
}

/** Replaces the whole task -> event map (used by the R-820 week import resync). */
export function saveAllSyncedEvents(data: Record<string, SyncedEventInfo>): void {
  localStorage.setItem(SYNC_KEY, JSON.stringify(data));
}

export function saveSyncedEvent(taskId: string, info: SyncedEventInfo): void {
  const data = loadSyncedEvents();
  data[taskId] = info;
  localStorage.setItem(SYNC_KEY, JSON.stringify(data));
}

// ── GIS script loader ─────────────────────────────────────────────────────────

let _scriptLoaded = false;
function loadGISScript(): Promise<void> {
  if (_scriptLoaded || (window as any).google?.accounts?.oauth2) {
    _scriptLoaded = true;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src*="accounts.google.com/gsi"]');
    if (existing) {
      existing.addEventListener('load', () => { _scriptLoaded = true; resolve(); });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => { _scriptLoaded = true; resolve(); };
    script.onerror = () => reject(new Error('Failed to load Google Identity Services script'));
    document.head.appendChild(script);
  });
}

// ── OAuth token client ────────────────────────────────────────────────────────

let _tokenClient: TokenClient | null = null;
let _tokenResolve: ((token: GCalToken) => void) | null = null;
let _tokenReject: ((err: Error) => void) | null = null;

async function getTokenClient(): Promise<TokenClient> {
  await loadGISScript();
  if (_tokenClient) return _tokenClient;

  const google = (window as any).google;
  if (!google?.accounts?.oauth2) throw new Error('Google Identity Services not available');

  _tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: GOOGLE_CLIENT_ID,
    scope: SCOPE,
    callback: (resp: { access_token?: string; expires_in?: number; error?: string }) => {
      if (resp.error || !resp.access_token) {
        _tokenReject?.(new Error(resp.error ?? 'OAuth failed'));
      } else {
        const token = storeToken({ access_token: resp.access_token, expires_in: resp.expires_in ?? 3600 });
        _tokenResolve?.(token);
      }
      _tokenResolve = null;
      _tokenReject = null;
    },
  });

  return _tokenClient!;
}

/** Request a new access token (shows popup if needed). */
export async function requestToken(prompt = ''): Promise<GCalToken> {
  if (!GOOGLE_CLIENT_ID) {
    throw new Error('Google Client ID not configured. Edit src/services/googleCalendar.ts.');
  }
  const client = await getTokenClient();
  return new Promise((resolve, reject) => {
    _tokenResolve = resolve;
    _tokenReject = reject;
    client.requestAccessToken({ prompt });
  });
}

// ── OAuth code client (authorization-code flow — the only Google flow that
// issues a refresh token, needed so the user isn't forced to reconnect every
// time an access token expires) ────────────────────────────────────────────

let _codeClient: CodeClient | null = null;
let _codeResolve: ((code: string) => void) | null = null;
let _codeReject: ((err: Error) => void) | null = null;

async function getCodeClient(): Promise<CodeClient> {
  await loadGISScript();
  if (_codeClient) return _codeClient;

  const google = (window as any).google;
  if (!google?.accounts?.oauth2) throw new Error('Google Identity Services not available');

  _codeClient = google.accounts.oauth2.initCodeClient({
    client_id: GOOGLE_CLIENT_ID,
    scope: SCOPE,
    ux_mode: 'popup',
    callback: (resp: { code?: string; error?: string }) => {
      if (resp.error || !resp.code) {
        _codeReject?.(new Error(resp.error ?? 'OAuth failed'));
      } else {
        _codeResolve?.(resp.code);
      }
      _codeResolve = null;
      _codeReject = null;
    },
  });

  return _codeClient!;
}

// Cached across the page's lifetime — the server config doesn't change
// mid-session, and this lets connect() decide up front which single popup to
// show instead of discovering mid-flow that the persistent path can't work.
let _persistentConfigured: boolean | null = null;
async function checkPersistentConfigured(): Promise<boolean> {
  if (_persistentConfigured !== null) return _persistentConfigured;
  try {
    const res = await fetch('/api/google/exchange');
    const data = await res.json();
    _persistentConfigured = res.ok && data.configured === true;
  } catch {
    _persistentConfigured = false;
  }
  return _persistentConfigured;
}

/**
 * Full "connect" flow. When the server-side piece is configured
 * (GOOGLE_CLIENT_SECRET set), shows the Google consent popup and exchanges
 * the resulting authorization code server-side (POST /api/google/exchange,
 * the only place that touches the client secret) for an access token and —
 * critically — a refresh token, which lets every later token renewal happen
 * silently via refreshAccessToken() with no popup and no dependency on
 * third-party cookies. Otherwise falls back to the classic single-popup
 * implicit flow — checked *before* opening any popup, specifically to avoid
 * ever needing a second, browser-blocked popup mid-flow.
 */
export async function connectPersistent(): Promise<GCalToken> {
  if (!GOOGLE_CLIENT_ID) {
    throw new Error('Google Client ID not configured. Edit src/services/googleCalendar.ts.');
  }

  if (!(await checkPersistentConfigured())) {
    return requestToken('consent');
  }

  const client = await getCodeClient();
  const code = await new Promise<string>((resolve, reject) => {
    _codeResolve = resolve;
    _codeReject = reject;
    client.requestCode();
  });

  const res = await fetch('/api/google/exchange', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, origin: window.location.origin }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error ?? 'Token exchange failed');
  }
  const data = await res.json();

  if (data.refresh_token) storeRefreshToken(data.refresh_token);
  return storeToken({ access_token: data.access_token, expires_in: data.expires_in ?? 3600 });
}

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const GMAIL_FLAG_KEY = 'gmail_connected';

export function isGmailConnected(): boolean {
  return localStorage.getItem(GMAIL_FLAG_KEY) === '1' && (isTokenValid() || !!getStoredRefreshToken());
}

export function markGmailDisconnected(): void {
  localStorage.removeItem(GMAIL_FLAG_KEY);
}

/**
 * Adds read-only Gmail access on top of Calendar (incremental consent), for
 * the morning brief. One popup; the new refresh token covers both scopes, so
 * Calendar keeps working exactly as before. Read-only: nothing is ever sent.
 */
export async function connectGmail(): Promise<GCalToken> {
  const token = await connectWithExtraScope(GMAIL_SCOPE, 'Gmail access was not granted');
  localStorage.setItem(GMAIL_FLAG_KEY, '1');
  return token;
}

/**
 * One popup that adds `extraScope` on top of Calendar (incremental consent:
 * everything granted before stays granted). The new refresh token covers all
 * of them, so Calendar keeps working exactly as before.
 */
export async function connectWithExtraScope(extraScope: string, notGrantedMessage = 'Permission was not granted'): Promise<GCalToken> {
  if (!(await checkPersistentConfigured())) throw new Error('Server not configured for persistent Google access');
  await loadGISScript();
  const google = (window as any).google;
  if (!google?.accounts?.oauth2) throw new Error('Google Identity Services not available');

  const code = await new Promise<string>((resolve, reject) => {
    const client = google.accounts.oauth2.initCodeClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: `${SCOPE} ${extraScope}`,
      include_granted_scopes: true,
      ux_mode: 'popup',
      callback: (resp: { code?: string; error?: string; scope?: string }) => {
        if (resp.error || !resp.code) return reject(new Error(resp.error ?? 'OAuth failed'));
        if (resp.scope && !resp.scope.includes(extraScope)) return reject(new Error(notGrantedMessage));
        resolve(resp.code);
      },
      error_callback: (err: { type?: string; message?: string }) => reject(new Error(err?.message ?? err?.type ?? 'Popup closed')),
    });
    client.requestCode();
  });

  const res = await fetch('/api/google/exchange', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, origin: window.location.origin }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error ?? 'Token exchange failed');
  }
  const data = await res.json();
  if (data.refresh_token) storeRefreshToken(data.refresh_token);
  return storeToken({ access_token: data.access_token, expires_in: data.expires_in ?? 3600 });
}

/** Silently mints a fresh access token from the stored refresh token — no popup, no third-party-cookie dependency. */
export async function refreshAccessToken(): Promise<GCalToken> {
  const refreshToken = getStoredRefreshToken();
  if (!refreshToken) throw new Error('No refresh token stored');

  const res = await fetch('/api/google/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  const data = await res.json();
  if (!res.ok) {
    // invalid_grant here means the refresh token itself is dead (revoked, or
    // hit Google's 7-day cap for an unverified/Testing-status OAuth client)
    // — no amount of retrying will fix it, only a full reconnect will.
    clearAllTokens();
    throw new Error(data.error ?? 'Refresh failed');
  }
  return storeToken({ access_token: data.access_token, expires_in: data.expires_in ?? 3600 });
}

/** Get a valid token, refreshing silently if expired — prefers the persistent refresh-token flow, falls back to the old GIS silent-reissue trick for a session that hasn't upgraded to it yet. */
export async function getValidToken(): Promise<string> {
  if (isTokenValid()) return getStoredToken()!.access_token;

  if (getStoredRefreshToken()) {
    const token = await refreshAccessToken();
    return token.access_token;
  }

  try {
    const token = await Promise.race([
      requestToken(''),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000)),
    ]);
    return token.access_token;
  } catch {
    throw new Error('Session expired. Please reconnect Google Calendar.');
  }
}

// ── Calendar API calls ────────────────────────────────────────────────────────

async function isRateLimited(res: Response): Promise<boolean> {
  if (res.status === 429) return true;
  if (res.status !== 403) return false;
  const body = await res.clone().json().catch(() => ({}));
  return /ratelimitexceeded/i.test(body?.error?.errors?.[0]?.reason ?? '');
}

async function gcalFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const token = await getValidToken();
  const url = path.startsWith('http') ? path : `https://www.googleapis.com/calendar/v3${path}`;
  // Google refuses bursts ("Rate Limit Exceeded"), e.g. when a new week creates
  // many events at once. A refused request was not carried out, so send it again.
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(url, {
      ...options,
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(options.headers ?? {}),
      },
    });
    if (attempt >= 5 || !(await isRateLimited(res))) break;
    await new Promise(r => setTimeout(r, 1000 * 2 ** attempt + Math.random() * 1000));
  }
  if (res.status === 401) {
    clearToken();
    throw new Error('Google Calendar session expired. Please reconnect.');
  }
  if (res.status === 429) throw new Error('Google Calendar quota exceeded. Try again later.');
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error?.message ?? `API error ${res.status}`);
  }
  return res;
}

/** Fetch the user's calendar list. */
export async function fetchCalendars(): Promise<GCalCalendar[]> {
  const res = await gcalFetch('/users/me/calendarList?maxResults=50');
  const data = await res.json();
  return (data.items ?? []) as GCalCalendar[];
}

// The calendar list rarely changes; reuse it for a few minutes instead of an extra round trip per week.
let calendarsCache: { at: number; list: Promise<GCalCalendar[]> } | null = null;
function cachedCalendars(): Promise<GCalCalendar[]> {
  if (calendarsCache && Date.now() - calendarsCache.at < 10 * 60_000) return calendarsCache.list;
  const list = fetchCalendars();
  calendarsCache = { at: Date.now(), list };
  list.catch(() => { calendarsCache = null; });
  return list;
}

// Work calendars that live in her other Google accounts and are shared with
// this one (R-1302, 8.12). Read straight by id, so they show even before she
// adds them to her own calendar list, and they never become a target for
// creating, moving or renaming events: the share is read-only.
export const SHARED_WORK_CALENDARS: Array<{ id: string; name: string; prefix: string }> = [
  { id: 'maayan.c@ibuildit.xyz', name: 'PUNCT (work)', prefix: 'Punct' },
];

/**
 * Calendars never shown in the planner, even when they are in her Google list.
 * The Duvdevan work account is shared as free/busy only, so it added nothing
 * but untitled "busy" blocks; she asked to turn it off (30.12.2026).
 */
const HIDDEN_CALENDAR_IDS = new Set(['maayan.c@217.co.il']);

/**
 * Placeholder blocks ("Busy") that another calendar mirrors next to her real
 * events, with no details. She asked to hide them (30.12.2026). Free/busy
 * blocks of SHARED_WORK_CALENDARS are kept: they are tagged with their project.
 */
const BUSY_PLACEHOLDER_RE = /^\s*(busy|עסוק|עסוקה|לא פנוי|לא פנויה)\s*$/i;

/** Translate the Hebrew titles that are not cached yet. Returns a new array (same order). */
export async function fillTranslations(events: GCalBusyEvent[]): Promise<GCalBusyEvent[]> {
  return Promise.all(events.map(async ev => {
    if (ev.translatedTitle) return ev;
    try {
      const t = await translateText(ev.title);
      return t && t !== ev.title ? { ...ev, translatedTitle: t } : ev;
    } catch { return ev; }
  }));
}

/**
 * Fetch existing events across every calendar the user has access to, within
 * a time range. Deliberately does NOT filter by `selected` — that flag is
 * just Google Calendar's own sidebar show/hide toggle, unrelated to whether
 * a calendar's events are real and current. Filtering on it silently hid
 * events on any calendar the user had toggled off for their own viewing,
 * which is exactly the kind of gap this planner exists to prevent.
 */
export async function fetchWeekEvents(timeMinISO: string, timeMaxISO: string, opts: { translate?: boolean } = {}): Promise<GCalBusyEvent[]> {
  const own = (await cachedCalendars()).filter(c => !HIDDEN_CALENDAR_IDS.has(c.id));
  const ownIds = new Set(own.map(c => c.id));
  const calendars: Array<GCalCalendar & { work?: { prefix: string } }> = [
    ...own.map(c => {
      const w = SHARED_WORK_CALENDARS.find(x => x.id === c.id);
      return w ? { ...c, summary: w.name, work: { prefix: w.prefix } } : c;
    }),
    ...SHARED_WORK_CALENDARS.filter(w => !ownIds.has(w.id)).map(w => ({ id: w.id, summary: w.name, work: { prefix: w.prefix } })),
  ];

  const results = await Promise.allSettled(
    calendars.map(async (cal) => {
      const params = new URLSearchParams({
        timeMin: timeMinISO,
        timeMax: timeMaxISO,
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '250',
      });
      // A busy week can hold more than one page of events on a single calendar
      // (the PUNCT calendar had 80+ in the week of 15.11 and the old 50 cap cut
      // off Thursday), so follow nextPageToken until the week is complete.
      type RawEvent = { id: string; summary?: string; recurringEventId?: string; organizer?: { self?: boolean }; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string } };
      const items: RawEvent[] = [];
      let pageToken: string | undefined;
      for (let page = 0; page < 10; page++) {
        if (pageToken) params.set('pageToken', pageToken);
        const res = await gcalFetch(`/calendars/${encodeURIComponent(cal.id)}/events?${params}`);
        const data = await res.json();
        items.push(...((data.items ?? []) as RawEvent[]));
        pageToken = data.nextPageToken;
        if (!pageToken) break;
      }
      return items
        .filter(ev => ev.start?.dateTime && ev.end?.dateTime) // skip all-day events
        .filter(ev => cal.work || !BUSY_PLACEHOLDER_RE.test(ev.summary ?? ''))
        .map((ev): GCalBusyEvent => ({
          id: ev.id,
          // A calendar shared as "free/busy only" gives times without a title.
          title: ev.summary ?? (cal.work ? 'busy' : '(No title)'),
          ...(cal.work ? { readOnly: true, titlePrefix: cal.work.prefix } : {}),
          start: ev.start!.dateTime!,
          end: ev.end!.dateTime!,
          calendarId: cal.id,
          calendarName: cal.summary,
          calendarColor: cal.backgroundColor,
          recurringEventId: ev.recurringEventId,
          organizerSelf: !!ev.organizer?.self,
        }));
    })
  );

  // The same meeting can sit on two of her calendars at once (e.g. she's
  // invited to an event that also lives on a shared calendar) — Google gives
  // both copies the SAME event id. Left in, the overlap layout (keyed by id)
  // saw two items, gave the pair a 2-column split, then collapsed both onto
  // column 1: one half-width block with an empty gap to its left. Keep only
  // the first copy (calendar-list order).
  // A work-calendar meeting she also copied onto her own PUNCT calendar has
  // a different id there, so also drop a work event whose start, end and
  // title match one already kept (shown once, R-1302).
  const events: GCalBusyEvent[] = [];
  const seenIds = new Set<string>();
  const seenSlots = new Set<string>();
  const slotKey = (ev: GCalBusyEvent) => `${new Date(ev.start).getTime()}|${new Date(ev.end).getTime()}|${ev.title.trim().toLowerCase()}`;
  const timeKey = (ev: GCalBusyEvent) => `${new Date(ev.start).getTime()}|${new Date(ev.end).getTime()}`;
  const ownTimes = new Map<string, string[]>();
  for (const r of results) {
    if (r.status !== 'fulfilled') {
      console.warn('[googleCalendar] failed to fetch events for a calendar:', r.reason);
      continue;
    }
    for (const ev of r.value) {
      if (seenIds.has(ev.id)) continue;
      if (ev.readOnly && seenSlots.has(slotKey(ev))) continue;
      // Free/busy-only work event at the exact time of one of her own events on the same category.
      if (ev.readOnly && ev.title === 'busy' && (ownTimes.get(timeKey(ev)) ?? []).some(n => categoryOf(n) === categoryOf(ev.calendarName))) continue;
      seenIds.add(ev.id);
      seenSlots.add(slotKey(ev));
      if (!ev.readOnly) ownTimes.set(timeKey(ev), [...(ownTimes.get(timeKey(ev)) ?? []), ev.calendarName]);
      events.push(ev);
    }
  }

  // English titles: cached ones are applied at once; the rest only when asked (translate !== false),
  // otherwise the caller shows the week first and fills them with fillTranslations().
  for (const ev of events) {
    const hit = getCachedTranslation(ev.title);
    if (hit && hit !== ev.title) ev.translatedTitle = hit;
  }
  if (opts.translate !== false) return fillTranslations(events);

  return events;
}

/** Create an event on the given calendar (defaults to 30 minutes). */
export async function createCalendarEvent(
  calendarId: string,
  title: string,
  startDateTime: string, // ISO local datetime e.g. "2026-03-22T10:00"
  description = '',
  durationMinutes = 30,
): Promise<{ id: string; htmlLink: string }> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const start = new Date(startDateTime);
  const end = new Date(start.getTime() + durationMinutes * 60 * 1000);

  const body = {
    summary: title,
    description: description || undefined,
    start: { dateTime: start.toISOString(), timeZone: tz },
    end: { dateTime: end.toISOString(), timeZone: tz },
  };

  const res = await gcalFetch(`/calendars/${encodeURIComponent(calendarId)}/events`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return res.json();
}

/** Reschedule an existing event's start/end time (used when a block is dragged to a new slot). */
export async function updateCalendarEvent(
  calendarId: string,
  eventId: string,
  startDateTime: string, // ISO local datetime e.g. "2026-03-22T10:00"
  durationMinutes = 30,
  // When given, the event's title is updated too — renaming a task in the
  // app previously left the old title on the Google Calendar event.
  title?: string,
): Promise<{ id: string; htmlLink: string }> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const start = new Date(startDateTime);
  const end = new Date(start.getTime() + durationMinutes * 60 * 1000);

  const body = {
    ...(title ? { summary: title } : {}),
    start: { dateTime: start.toISOString(), timeZone: tz },
    end: { dateTime: end.toISOString(), timeZone: tz },
  };

  const res = await gcalFetch(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
  return res.json();
}

/** Change only an event's title in Google (R-1302: English titles in Google itself). */
export async function renameCalendarEvent(calendarId: string, eventId: string, title: string): Promise<void> {
  await gcalFetch(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ summary: title }),
  });
}

/**
 * Events since a date on a calendar she owns: single events, repeating series
 * (once each) and occurrences edited on their own. Other people's calendars and
 * the read-only work calendars return nothing.
 */
export async function listOwnedEventsForRename(cal: GCalCalendar, sinceISO: string): Promise<Array<{ id: string; title: string }>> {
  if (cal.accessRole !== 'owner' || HIDDEN_CALENDAR_IDS.has(cal.id) || SHARED_WORK_CALENDARS.some(w => w.id === cal.id)) return [];
  const out: Array<{ id: string; title: string }> = [];
  const params = new URLSearchParams({ timeMin: sinceISO, maxResults: '2500', fields: 'nextPageToken,items(id,summary,status)' });
  for (;;) {
    const data = await (await gcalFetch(`/calendars/${encodeURIComponent(cal.id)}/events?${params}`)).json();
    for (const ev of data.items ?? []) if (ev.summary && ev.status !== 'cancelled') out.push({ id: ev.id, title: ev.summary });
    if (!data.nextPageToken) return out;
    params.set('pageToken', data.nextPageToken);
  }
}

/**
 * Rename an event in Google; a repeating event is renamed as a whole series.
 * An occurrence that was edited on its own keeps its own title in Google, so
 * the one she renamed is checked and fixed too.
 */
export async function renameEventOrSeries(calendarId: string, eventId: string, seriesId: string | undefined, title: string): Promise<void> {
  await renameCalendarEvent(calendarId, seriesId ?? eventId, title);
  if (!seriesId) return;
  const res = await gcalFetch(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?fields=summary`);
  if ((await res.json()).summary !== title) await renameCalendarEvent(calendarId, eventId, title);
}

/**
 * Move an existing event to a different calendar, via Google's dedicated
 * `move` endpoint (preserves the event id/attendees/etc., unlike a
 * delete+recreate) — used to let her reassign which calendar a real
 * Google Calendar event (synced in, not created by this app) belongs to.
 */
export async function moveCalendarEvent(calendarId: string, eventId: string, destinationCalendarId: string): Promise<{ id: string }> {
  const res = await gcalFetch(
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}/move?destination=${encodeURIComponent(destinationCalendarId)}`,
    { method: 'POST' }
  );
  return res.json();
}

export interface GCalAttendee {
  email: string;
  displayName?: string;
  responseStatus?: 'needsAction' | 'declined' | 'tentative' | 'accepted';
  organizer?: boolean;
  self?: boolean;
}

/** Read who is currently invited to an event. */
export async function fetchEventAttendees(calendarId: string, eventId: string): Promise<GCalAttendee[]> {
  const res = await gcalFetch(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?fields=attendees`);
  const data = await res.json();
  return (data.attendees ?? []) as GCalAttendee[];
}

/**
 * Replace an event's guest list and have Google email the change
 * (`sendUpdates=all`) — new guests get a real invitation, removed ones a
 * cancellation. PATCH replaces the whole `attendees` array, so callers pass
 * the full list (existing guests included), never just the additions.
 */
export async function setEventAttendees(calendarId: string, eventId: string, attendees: GCalAttendee[]): Promise<GCalAttendee[]> {
  // Existing guests are sent back exactly as fetched (responseStatus
  // included) so re-saving the list never resets someone's yes/no.
  const body = { attendees };
  const res = await gcalFetch(
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=all&fields=attendees`,
    { method: 'PATCH', body: JSON.stringify(body) }
  );
  const data = await res.json();
  return (data.attendees ?? []) as GCalAttendee[];
}

/** Delete a synced event (used when a task is unscheduled or removed). */
export async function deleteCalendarEvent(calendarId: string, eventId: string): Promise<void> {
  try {
    await gcalFetch(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, {
      method: 'DELETE',
    });
  } catch (err) {
    // Event already gone (deleted directly in Google Calendar) — not fatal.
    // Any other failure is passed on, so the screen can say the delete
    // didn't happen instead of hiding an event that is still in Google.
    const msg = String((err as any)?.message ?? err);
    if (/not found|has been deleted|API error (404|410)/i.test(msg)) {
      console.warn('[googleCalendar] event already gone:', eventId);
      return;
    }
    throw err;
  }
}

// ── Calendar name → keyword matching ─────────────────────────────────────────

// Each rule maps keywords (found in task content) to a calendar identifier.
// The identifier is matched against calendar summaries using a fuzzy includes check
// so emoji variants and exact casing don't matter.
const CALENDAR_RULES: Array<{ calKey: string; keywords: string[] }> = [
  {
    // Checked first: every Punct task goes to the PUNCT calendar.
    calKey: 'punct',
    keywords: ['punct', 'punkt', 'puncture', 'פונקט'],
  },
  {
    calKey: 'fitness',
    keywords: ['gym', 'workout', 'sport', 'exercise', 'fitness', 'health', 'nutrition', 'run', 'swim', 'yoga', 'pilates', 'crossfit', 'be fit'],
  },
  {
    // "Fauda Base+ Expert" — already exists as a calendar in her Google
    // account (from course registration emails); this just teaches the
    // matcher to route Fauda-related tasks there.
    calKey: 'fauda',
    keywords: ['fauda', 'פאודה'],
  },
  {
    calKey: 'fam',
    keywords: ['family', 'mom', 'dad', 'sister', 'brother', 'grandma', 'grandpa', 'home', 'parent', 'sibling', 'ima', 'aba'],
  },
  {
    calKey: 'trips',
    keywords: ['trip', 'flight', 'hotel', 'vacation', 'airport', 'thailand', 'abroad', 'mitzpe', 'tzora', 'טיול'],
  },
  {
    calKey: 'studies',
    keywords: ['study', 'exam', 'university', 'course', 'assignment', 'lecture', 'school', 'academic', 'semester', 'degree', 'english practice', 'business english', 'python exam', 'price theory', 'microeconomics', 'לימוד', 'בחינה'],
  },
  {
    calKey: 'mindwell',
    keywords: ['mindwell', 'therapy', 'mental health', 'wellbeing', 'ptsd', 'protocol', 'טיפול', 'therapist'],
  },
  {
    // More specific than the bare "חוסן"/"hosen" keyword below — checked first
    // so "מחלקת חוסן" routes to the חוסן department calendar, not Duvdevan.
    calKey: 'חוסן',
    keywords: ['מחלקת חוסן', 'אירועי חוסן', 'resilience department'],
  },
  {
    calKey: 'duvdevan',
    keywords: ['duvdevan', 'דובדבן', 'cherry', 'חוסן', 'hosen', 'hoshen'],
  },
  {
    calKey: 'friends',
    keywords: ['friend', 'hangout', 'social', 'with itay', 'with ariel', 'with noco', 'with stav', 'חברה', 'חברים'],
  },
  {
    calKey: 'personal growth',
    keywords: ['goal', 'habit', 'initiative', 'growth', 'pitch', 'startup', 'regulo'],
  },
  {
    calKey: 'psychology',
    keywords: ['psychology', 'torah', 'religious', 'study group', 'ginat', 'פסיכולוגיה', 'תורה'],
  },
  {
    calKey: 'service time',
    keywords: ['volunteer', 'service', 'community', 'reserve', 'casualty', 'wounded', 'injured', 'מילואים', 'שירות'],
  },
  {
    calKey: 'shabbat',
    keywords: ['shabbat', 'holiday', 'jewish', 'yom tov', 'שבת', 'חג'],
  },
  {
    calKey: 'birthdays',
    keywords: ['birthday', 'celebration', 'born', 'יום הולדת'],
  },
  {
    calKey: 'open space',
    keywords: ['hobby', 'fun', 'creative', 'free time', 'sunset', 'gratitude', 'תחביב'],
  },
];

/** Find a calendar whose summary contains the key (case-insensitive, emoji-tolerant). */
function findCalByKey(key: string, calendars: GCalCalendar[]): GCalCalendar | undefined {
  const k = key.toLowerCase();
  return calendars.find(c => c.summary.toLowerCase().includes(k));
}

const DEFAULT_CALENDAR_KEY = 'busy era';

/**
 * Resolves a calendar from the user's own learned keyword->calendar picks
 * (highest priority — these came from her explicitly choosing) or the
 * built-in keyword rules. Returns undefined when neither matches, meaning
 * the caller should ask rather than silently fall back to a default.
 */
export function resolveLearnedOrRuleMatch(
  taskContent: string,
  calendars: GCalCalendar[],
  learnedKeywords: Record<string, string> = {},
): GCalCalendar | undefined {
  const lower = taskContent.toLowerCase();

  for (const [keyword, calendarId] of Object.entries(learnedKeywords)) {
    if (keyword && lower.includes(keyword)) {
      const cal = calendars.find(c => c.id === calendarId);
      if (cal) return cal;
    }
  }

  for (const rule of CALENDAR_RULES) {
    if (rule.keywords.some(kw => lower.includes(kw))) {
      const cal = findCalByKey(rule.calKey, calendars);
      if (cal) return cal;
    }
  }

  return undefined;
}

export function matchCalendarName(
  taskContent: string,
  calendars: GCalCalendar[],
  learnedKeywords: Record<string, string> = {},
): GCalCalendar {
  return (
    resolveLearnedOrRuleMatch(taskContent, calendars, learnedKeywords) ??
    // Default: "In My Busy Era" or primary calendar
    findCalByKey(DEFAULT_CALENDAR_KEY, calendars) ??
    calendars.find(c => c.primary) ??
    calendars[0]
  );
}

export function isConfigured(): boolean {
  return Boolean(GOOGLE_CLIENT_ID);
}
