import type { GCalCalendar } from '@/services/googleCalendar';
import { listOwnedEventsForRename, renameCalendarEvent } from '@/services/googleCalendar';
import { allTitleOverrides, setTitleOverride } from '@/lib/eventTitleOverrides';
import { translateText } from '@/lib/translate';

// R-2920, one time: names she gave events before R-2919 were saved only in the
// planner. Write them to Google, after she sees the list and approves it.
const DONE_KEY = 'weeklyTaskMaster.oldRenamesPushed';
// Events already renamed, kept only while a retry is pending: with A to B and
// B to C, an event that just became B must not be renamed again to C.
const RENAMED_KEY = 'weeklyTaskMaster.oldRenamesProgress';
const DAYS_BACK = 90;

/** Returns a message to show her, or null when there was nothing to do. */
export async function pushOldRenames(calendars: GCalCalendar[]): Promise<string | null> {
  if (localStorage.getItem(DONE_KEY)) return null;
  const names = new Map<string, string>();
  for (const [from, to] of Object.entries(allTitleOverrides())) {
    const en = (await translateText(to)).trim();
    // Not translated (offline?): leave everything for the next visit.
    if (/[\u0590-\u05FF]/.test(en)) return null;
    if (en) names.set(from, en);
  }
  const finish = () => {
    localStorage.setItem(DONE_KEY, new Date().toISOString());
    localStorage.removeItem(RENAMED_KEY);
  };
  const renamed = new Set<string>(JSON.parse(localStorage.getItem(RENAMED_KEY) ?? '[]'));
  if (names.size === 0) { finish(); return null; }

  const since = new Date(Date.now() - DAYS_BACK * 86_400_000).toISOString();
  const todo: Array<{ calendarId: string; id: string; from: string; to: string }> = [];
  for (const cal of calendars) {
    for (const ev of await listOwnedEventsForRename(cal, since)) {
      const to = names.get(ev.title.trim().toLowerCase());
      if (to && to !== ev.title && !renamed.has(ev.id)) todo.push({ calendarId: cal.id, id: ev.id, from: ev.title, to });
    }
  }
  if (todo.length === 0) { finish(); return null; }

  const counts = new Map<string, number>();
  for (const t of todo) { const k = `${t.from.trim()} ישתנה ל: ${t.to}`; counts.set(k, (counts.get(k) ?? 0) + 1); }
  const lines = [...counts].map(([k, n]) => `• ${k}${n > 1 ? ` (${n})` : ''}`);
  const more = lines.length > 25 ? `\n…ועוד ${lines.length - 25}` : '';
  if (!confirm(`לכתוב ביומן גוגל את השמות ששינית בעבר? ${todo.length} אירועים:\n\n${lines.slice(0, 25).join('\n')}${more}`)) {
    finish();
    return null;
  }

  let ok = 0, refused = 0, failed = 0;
  for (const t of todo) {
    try {
      await renameCalendarEvent(t.calendarId, t.id, t.to);
      ok++;
      renamed.add(t.id);
      localStorage.setItem(RENAMED_KEY, JSON.stringify([...renamed]));
    } catch (err: any) {
      console.warn('[pushOldRenames]', t, err);
      if (/organizer|forbidden|permission|writer/i.test(String(err?.message ?? err))) refused++;
      else failed++;
    }
  }
  if (failed === 0) {
    // A name that was itself renamed again (A to B, B to C) must not show A's events as C.
    for (const to of new Set(names.values())) setTitleOverride(to, '');
    finish();
  }
  return `עודכנו ${ok} אירועים ביומן גוגל.`
    + (refused ? ` ב־${refused} גוגל לא מרשה לשנות שם.` : '')
    + (failed ? ` ${failed} לא הצליחו, ננסה שוב בפתיחה הבאה.` : '');
}
