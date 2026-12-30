import type { GCalBusyEvent, GCalCalendar } from '@/services/googleCalendar';
import { categoryOf } from '@/lib/espresso';
import { getDisplayTitle } from '@/lib/eventTitleOverrides';

// Google lets only the organizer move an event to another calendar. For an
// event she was invited to, the planner remembers the calendar she picked and
// shows the event under it here; the real event and its guests are untouched.
// Keyed by the series id, so every occurrence of a repeating event follows.
export const CALENDAR_OVERRIDES_KEY = 'weeklyTaskMaster.eventCalendarOverrides';

export interface CalendarOverride { id: string; name: string; color?: string }
export type CalendarOverrides = Record<string, CalendarOverride>;

const overrideKey = (ev: GCalBusyEvent) => ev.recurringEventId ?? ev.id;

export function loadCalendarOverrides(): CalendarOverrides {
  try {
    const parsed = JSON.parse(localStorage.getItem(CALENDAR_OVERRIDES_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** Pass null to go back to the event's real calendar. Returns the new map. */
export function setCalendarOverride(ev: GCalBusyEvent, cal: GCalCalendar | null): CalendarOverrides {
  const all = loadCalendarOverrides();
  if (cal) all[overrideKey(ev)] = { id: cal.id, name: cal.summary, color: cal.backgroundColor };
  else delete all[overrideKey(ev)];
  localStorage.setItem(CALENDAR_OVERRIDES_KEY, JSON.stringify(all));
  return all;
}

/** `calendarId` stays the real one (edits go there); only what is shown changes. */
export function applyCalendarOverrides(events: GCalBusyEvent[], overrides: CalendarOverrides): GCalBusyEvent[] {
  return events.map(ev => {
    const o = overrides[overrideKey(ev)];
    return o ? { ...ev, calendarName: o.name, calendarColor: o.color, shownCalendarId: o.id } : ev;
  });
}

const PROJECT_PREFIX_RE = /^\s*(punct|duvdevan)\s*(?:\/\/|:)\s*/i;

/** Title for comparing: English when known, no project prefix, no punctuation. */
function plainTitle(title: string): string {
  return title.replace(PROJECT_PREFIX_RE, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * Same name, allowing for a longer version or a slightly different translation
 * of it. Numbers must match, so "Assignment 04" and "Assignment 07" stay apart.
 */
export function sameTitle(a: string, b: string): boolean {
  const x = plainTitle(a), y = plainTitle(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const wx = new Set(x.split(' ')), wy = new Set(y.split(' '));
  const numbers = (w: Set<string>) => [...w].filter(t => /\d/.test(t)).sort().join(' ');
  if (numbers(wx) !== numbers(wy)) return false;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  if (short.includes(' ') && long.startsWith(`${short} `)) return true;
  const common = [...wx].filter(t => wy.has(t)).length;
  return common / (wx.size + wy.size - common) >= 0.7;
}

/** A planner block, as far as comparing it with a Google event needs. */
export interface ShownBlock { title: string; start: number; end: number }

/**
 * The same meeting can sit in Google as several separate events (different
 * ids), and also as a planner block. Show it once: same start, same end, same
 * title. Keeps the copy linked to a planner task, else the one with a project
 * category, else the one she organizes. Nothing is deleted from Google.
 */
export function hideCopies(events: GCalBusyEvent[], linkedIds: Set<string>, blocks: ShownBlock[] = []): GCalBusyEvent[] {
  const titleOf = (ev: GCalBusyEvent) => getDisplayTitle(ev.title, ev.translatedTitle ?? ev.title);
  const score = (ev: GCalBusyEvent) =>
    (linkedIds.has(ev.id) ? 4 : 0) + (categoryOf(ev.calendarName) !== 'personal' ? 2 : 0) + (ev.organizerSelf ? 1 : 0);
  const kept: Array<ShownBlock & { ev: GCalBusyEvent | null }> = blocks.map(b => ({ ...b, ev: null }));
  for (const ev of [...events].sort((a, b) => score(b) - score(a))) {
    const b = { title: titleOf(ev), start: new Date(ev.start).getTime(), end: new Date(ev.end).getTime() };
    const copy = !linkedIds.has(ev.id)
      && kept.some(k => k.start === b.start && k.end === b.end && sameTitle(k.title, b.title));
    if (!copy) kept.push({ ...b, ev });
  }
  const shown = new Set(kept.map(k => k.ev));
  return events.filter(ev => shown.has(ev));
}
