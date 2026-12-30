import type { GCalBusyEvent, GCalCalendar } from '@/services/googleCalendar';
import { categoryOf } from '@/lib/espresso';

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

/**
 * The same meeting can sit on two calendars as two separate events (different
 * ids). Show it once: same start, same end, same title, different calendar.
 * Keeps the copy linked to a planner task, else the one with a project
 * category, else the one she organizes. Nothing is deleted from Google.
 */
export function hideCopies(events: GCalBusyEvent[], linkedIds: Set<string>): GCalBusyEvent[] {
  const key = (ev: GCalBusyEvent) => [
    new Date(ev.start).getTime(),
    new Date(ev.end).getTime(),
    (ev.translatedTitle ?? ev.title).toLowerCase().replace(/[\u2010-\u2015-]/g, '-').replace(/\s+/g, ' ').trim(),
  ].join('|');
  const score = (ev: GCalBusyEvent) =>
    (linkedIds.has(ev.id) ? 4 : 0) + (categoryOf(ev.calendarName) !== 'personal' ? 2 : 0) + (ev.organizerSelf ? 1 : 0);
  const best = new Map<string, GCalBusyEvent>();
  for (const ev of events) {
    const cur = best.get(key(ev));
    if (!cur || score(ev) > score(cur)) best.set(key(ev), ev);
  }
  return events.filter(ev => {
    const kept = best.get(key(ev))!;
    return kept === ev || kept.calendarId === ev.calendarId;
  });
}
