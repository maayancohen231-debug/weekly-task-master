import type { LibraryTask } from './task-types';

// R-1302 (8.12): the tasks she repeats most, counted from her planner data and
// from her Google calendar 25.10–8.12, go into the Task Library once so she can
// drag them instead of typing them again. Fixed ids, so a second device or the
// cloud merge never makes duplicates; a name already in the library is skipped.
const STORAGE_KEY = 'weekly-planner-data';
const FLAG = 'library-import-2026-12-08-v1';

const ITEMS: Array<[slug: string, content: string, minutes: number, calendarName?: string]> = [
  ['gratitude', 'Write a gratitude list', 15],
  ['tidy-room', 'Tidy up the room', 30],
  ['biz-english-1', 'Business English practice 1', 30],
  ['biz-english-2', 'Business English practice 2', 30],
  ['call-grandma', 'Call Grandma', 30],
  ['workout', 'Workout', 60, 'Fitness'],
  ['english-vocab', 'English vocabulary practice', 30],
  ['ptsd-protocol', 'Continue PTSD protocol development', 60],
  ['call-shay', 'Update call with Shay', 30],
  ['call-andres', 'Update call with Andres', 30],
  ['call-lea', 'Update call with Lea', 30],
  ['call-smadar', 'Update call with Smadar', 30],
  ['morning-routine', 'Morning routine', 30],
  ['morning-walk', 'Morning walk', 45, 'Personal Growth'],
  ['weekly-plan', 'Plan the weekly schedule + goals', 60, 'Personal Growth'],
  ['ongoing', 'Ongoing tasks', 60],
  ['routine', 'Routine tasks', 60],
  ['break', 'Break', 30],
  ['preply', 'English lesson (Preply)', 60],
  ['punct-task', 'Punct task', 60],
];

// Spellings that mean the same task (her calendar has "Onging task", "Go for a walk", "Shai").
const SAME: Record<string, string> = {
  'onging task': 'ongoing tasks', 'onging tasks': 'ongoing tasks', 'ongoing task': 'ongoing tasks',
  'go for a walk': 'morning walk', 'update call with shai': 'update call with shay',
  'routine task': 'routine tasks', 'gratitude list': 'write a gratitude list',
};
export const normalizeTaskName = (s: string) => {
  const n = s.trim().toLowerCase().replace(/\s+/g, ' ');
  return SAME[n] ?? n;
};

export function libraryImportItems(existing: LibraryTask[]): LibraryTask[] {
  const have = new Set(existing.map(t => normalizeTaskName(t.content)));
  const ids = new Set(existing.map(t => t.id));
  return ITEMS
    .filter(([slug, content]) => !have.has(normalizeTaskName(content)) && !ids.has(`lib-rec-${slug}`))
    .map(([slug, content, minutes, calendarName]) => ({
      id: `lib-rec-${slug}`, content, durationMinutes: minutes, ...(calendarName ? { calendarName } : {}),
    }));
}

export function importLibraryTasks(): void {
  try {
    if (localStorage.getItem(FLAG)) return;
    const raw = localStorage.getItem(STORAGE_KEY);
    const data = raw ? JSON.parse(raw) : { tasksByWeek: {}, goalsByWeek: {}, libraryTasks: [] };
    const lib: LibraryTask[] = Array.isArray(data.libraryTasks) ? data.libraryTasks : [];
    data.libraryTasks = [...lib, ...libraryImportItems(lib)];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    localStorage.setItem(FLAG, '1');
  } catch { /* ignore */ }
}
