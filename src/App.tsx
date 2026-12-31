import { pushOldRenames } from '@/lib/pushOldRenames';
import { getDisplayTitle, setTitleOverride } from '@/lib/eventTitleOverrides';
import { applyCalendarOverrides, hideCopies, sameTitle, loadCalendarOverrides, setCalendarOverride } from '@/lib/shownEvents';
import { English } from '@/lib/useEnglish';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { isHiddenPunctTask, withPunctEnglish } from './lib/punctImport';
import { useExclusivePopup } from '@/lib/useExclusivePopup';
import {
  DndContext, pointerWithin, KeyboardSensor, PointerSensor,
  useSensor, useSensors, DragOverlay, DragEndEvent, DragStartEvent,
  defaultDropAnimationSideEffects,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { ChevronLeft, ChevronRight, GraduationCap, CalendarDays, Unlink, LayoutList, CalendarRange, Calendar, AlertTriangle, X, Eraser, Tags, MoreHorizontal, RotateCw, Languages } from 'lucide-react';
import { AcademicBoard } from '@/components/AcademicBoard';
import { GoalsGantt } from '@/components/GoalsGantt';
import {
  isConfigured, isTokenValid, requestToken,
  refreshAccessToken, getStoredRefreshToken, clearAllTokens, connectPersistent,
  loadSyncedEvents, createCalendarEvent, updateCalendarEvent, deleteCalendarEvent, moveCalendarEvent, renameEventOrSeries,
  saveSyncedEvent, renameCalendarEvent, fetchWeekEvents, fillTranslations, fetchCalendars, matchCalendarName, resolveLearnedOrRuleMatch,
  type SyncedEventInfo, type GCalBusyEvent, type GCalCalendar,
} from '@/services/googleCalendar';
import { WeekCalendarGrid } from '@/components/WeekCalendarGrid';
import { TaskSidebarPanel } from '@/components/TaskSidebarPanel';
import { type QuickAddResult } from '@/components/QuickAddPanel';
import { CalendarTaskBlock } from '@/components/CalendarTaskBlock';
import { GCalBusyBlock } from '@/components/GCalBusyBlock';
import { type WeeklyGoal } from '@/components/WeeklyGoals';
import { WelcomeBanner } from '@/components/WelcomeBanner';
import { MyCalendarsPanel } from '@/components/MyCalendarsPanel';
import { categoryOf, useHiddenCategories } from '@/lib/espresso';
import { DayListView } from '@/components/DayListView';
import { CalendarKeywordsModal } from '@/components/CalendarKeywordsModal';
import { StudyDeadlinesPanel } from '@/components/UniversityStudies';
import { CalendarSidePanel } from '@/components/CalendarSidePanel';
import type { PanelDragPayload } from '@/lib/panelDrag';
import { CloudSyncButton } from '@/components/CloudSyncButton';
import { onCloudApplied, startCloudSync } from '@/services/cloudSync';
import { WEEK_IMPORT_ID_PREFIX, WEEK_IMPORT_WEEK, resyncWeekImport, weekImportResyncPending } from '@/lib/weekImport';
import { getCachedTranslation, translateText } from '@/lib/translate';
import { parseQuickEventText } from '@/lib/parseQuickEvent';
import { parseSlotId, slotId, BANK_ID, startAfterEndsIn, timeToMinutes } from '@/lib/calendar-grid';
import {
  DAYS, DAY_INDEX_TO_ID, getWeekSunday, getWeekKey, formatDayDate, getMonthYear, getWeekRange, nextStatus,
  formatLocalDateTime, timeOnDay,
} from '@/lib/task-types';
import type { Task, LibraryTask, TaskColor, DailyGoal } from '@/lib/task-types';

// ── Error Boundary ────────────────────────────────────────────────────────────

interface EBState { hasError: boolean; message: string }
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, EBState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(err: Error): EBState {
    return { hasError: true, message: err.message };
  }
  componentDidCatch(err: Error, info: React.ErrorInfo) {
    console.error('[ErrorBoundary] caught:', err, info.componentStack);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-background flex items-center justify-center p-8">
          <div className="bg-card rounded-2xl shadow-card p-8 max-w-md w-full text-center space-y-4">
            <p className="text-2xl">⚠️</p>
            <h2 className="text-lg font-bold text-foreground">Something went wrong</h2>
            <p className="text-sm text-muted-foreground font-mono bg-muted p-3 rounded-xl text-left break-words">
              {this.state.message}
            </p>
            <button
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="px-4 py-2 bg-primary text-primary-foreground rounded-xl text-sm font-semibold hover:opacity-90 transition-base"
            >
              Try Again
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// ── Storage ───────────────────────────────────────────────────────────────────

const STORAGE_KEY = 'weekly-planner-data';
const VIEW_STORAGE_KEY = 'weekly-planner-view';
const DAY_IDS = DAYS.map(d => d.id);

type PlannerView = 'calendar' | 'day' | 'list';

/** Remembers the last view she picked (Week/Day/List) so it doesn't silently reset to Week on every reload. */
function loadPlannerView(): PlannerView {
  const raw = localStorage.getItem(VIEW_STORAGE_KEY);
  const view: PlannerView = raw === 'calendar' || raw === 'day' || raw === 'list' ? raw : 'calendar';
  // Seven columns don't fit a phone: open on today's Day view there (R-1302).
  if (view === 'calendar' && typeof window !== 'undefined' && window.innerWidth < 640) return 'day';
  return view;
}

interface DailyGoalName {
  id: string;
  name: string;
}

interface StorageData {
  tasksByWeek: Record<string, Task[]>;
  goalsByWeek: Record<string, WeeklyGoal[]>;
  /** The daily-goal checklist itself — shared across every week, not per-week. */
  dailyGoalNames: DailyGoalName[];
  /** Per-week completion state: weekKey -> goalId -> dayId -> done. */
  dailyGoalDoneByWeek: Record<string, Record<string, Record<string, boolean>>>;
  libraryTasks: LibraryTask[];
  /** Keyword -> Google Calendar id, learned from the user's manual calendar
   * picks so future tasks with a similar keyword auto-resolve without asking. */
  learnedCalendarKeywords: Record<string, string>;
  /** `${content}|${dayId}` keys for recurring tasks the user explicitly
   * deleted — the auto-populate effect below must never recreate one of
   * these from a leftover copy it missed, so deletion is permanent until
   * the user recurring-toggles a matching task back on. */
  deletedRecurringKeys: string[];
}

/**
 * Daily goals used to be stored per-week (dailyGoalsByWeek: DailyGoal[] with
 * embedded doneByDay), which meant the checklist itself reset every week.
 * Migrate old data into a shared goal-name list plus per-week done state,
 * de-duplicating goals across weeks by name.
 */
function migrateDailyGoals(parsed: Partial<StorageData> & { dailyGoalsByWeek?: Record<string, DailyGoal[]> }): {
  dailyGoalNames: DailyGoalName[];
  dailyGoalDoneByWeek: Record<string, Record<string, Record<string, boolean>>>;
} {
  if (!parsed.dailyGoalsByWeek) {
    return { dailyGoalNames: parsed.dailyGoalNames ?? [], dailyGoalDoneByWeek: parsed.dailyGoalDoneByWeek ?? {} };
  }
  const nameToId = new Map<string, string>();
  const dailyGoalNames: DailyGoalName[] = [];
  const dailyGoalDoneByWeek: Record<string, Record<string, Record<string, boolean>>> = {};

  for (const [weekKey, weekGoals] of Object.entries(parsed.dailyGoalsByWeek)) {
    for (const g of weekGoals) {
      let id = nameToId.get(g.name);
      if (!id) {
        id = g.id;
        nameToId.set(g.name, id);
        dailyGoalNames.push({ id, name: g.name });
      }
      dailyGoalDoneByWeek[weekKey] ??= {};
      dailyGoalDoneByWeek[weekKey][id] = { ...dailyGoalDoneByWeek[weekKey][id], ...g.doneByDay };
    }
  }
  return { dailyGoalNames, dailyGoalDoneByWeek };
}

function loadStorage(): StorageData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StorageData> & { dailyGoalsByWeek?: Record<string, DailyGoal[]> };
      return {
        tasksByWeek: parsed.tasksByWeek ?? {},
        goalsByWeek: parsed.goalsByWeek ?? {},
        ...migrateDailyGoals(parsed),
        libraryTasks: parsed.libraryTasks ?? [],
        learnedCalendarKeywords: parsed.learnedCalendarKeywords ?? {},
        deletedRecurringKeys: parsed.deletedRecurringKeys ?? [],
      };
    }
  } catch { /* ignore */ }
  return { tasksByWeek: {}, goalsByWeek: {}, dailyGoalNames: [], dailyGoalDoneByWeek: {}, libraryTasks: [], learnedCalendarKeywords: {}, deletedRecurringKeys: [] };
}

function genId(): string {
  return Math.random().toString(36).substr(2, 9);
}

function getRealId(id: string): string {
  const parts = id.split('_');
  if (parts.length > 1 && (DAY_IDS as string[]).includes(parts[parts.length - 1])) {
    return parts.slice(0, -1).join('_');
  }
  return id;
}

// ── App shell — only handles page routing, no other hooks ────────────────────

export default function App() {
  const [page, setPage] = useState<'planner' | 'academic' | 'gantt' | 'panel'>(() => {
    if (typeof window === 'undefined') return 'planner';
    if (window.location.hash === '#panel') return 'panel';
    if (window.location.hash === '#gantt') return 'gantt';
    if (window.location.hash === '#studies') return 'academic';
    return 'planner';
  });

  useEffect(() => {
    const want = page === 'gantt' ? '#gantt' : page === 'academic' ? '#studies' : page === 'panel' ? '#panel' : '';
    if (window.location.hash !== want) history.replaceState(null, '', want || window.location.pathname + window.location.search);
  }, [page]);

  if (page === 'gantt') {
    return (
      <ErrorBoundary>
        <GoalsGantt onBack={() => setPage('planner')} />
      </ErrorBoundary>
    );
  }

  // Inside the Chrome extension's side panel on Google Calendar (R-2147).
  if (page === 'panel') {
    return (
      <ErrorBoundary>
        <Planner panel onNavigateAcademic={() => window.open('/#studies', '_blank')} onNavigateGantt={() => window.open('/#gantt', '_blank')} />
      </ErrorBoundary>
    );
  }

  if (page === 'academic') {
    return (
      <ErrorBoundary>
        <AcademicBoard onBack={() => setPage('planner')} />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <Planner onNavigateAcademic={() => setPage('academic')} onNavigateGantt={() => setPage('gantt')} />
    </ErrorBoundary>
  );
}

// ── Planner — all hooks live here ────────────────────────────────────────────

function Planner({ onNavigateAcademic, onNavigateGantt, panel = false }: { onNavigateAcademic: () => void; onNavigateGantt: () => void; panel?: boolean }) {
  const [weekStartRaw, setWeekStart] = useState(() => getWeekSunday(new Date()));

  // "Today" was previously frozen at mount (useMemo with no real time
  // dependency), so a tab left open across midnight kept highlighting
  // yesterday until a manual refresh. Ticking every minute lets it
  // self-correct instead.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  // The stored week start is a fixed instant (Sunday 00:00 in the timezone the
  // app had then). If the computer's timezone changes while the app is open
  // (e.g. flying from Israel to Italy), that instant reads as Saturday 23:00
  // and every column shifts by a day. Re-snap it to the local Sunday; `now`
  // ticks every minute, so this catches a timezone change without a reload.
  const snappedWeekStart = getWeekSunday(new Date(weekStartRaw.getTime() + 2 * 86_400_000));
  const weekStartRef = useRef(snappedWeekStart);
  if (weekStartRef.current.getTime() !== snappedWeekStart.getTime()) weekStartRef.current = snappedWeekStart;
  const weekStart = weekStartRef.current;
  const weekKey = useMemo(() => getWeekKey(weekStart), [weekStart]);

  const currentWeekSunday = useMemo(() => getWeekSunday(now), [now]);
  const isCurrentWeek = weekStart.getTime() === currentWeekSunday.getTime();

  const todayDayId = useMemo(() => {
    if (!isCurrentWeek) return null;
    return DAY_INDEX_TO_ID[now.getDay()] ?? null;
  }, [isCurrentWeek, now]);

  const [storageData, setStorageData] = useState<StorageData>(loadStorage);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [plannerView, setPlannerView] = useState<PlannerView>(loadPlannerView);
  useEffect(() => {
    localStorage.setItem(VIEW_STORAGE_KEY, plannerView);
  }, [plannerView]);
  const [cleanupSelection, setCleanupSelection] = useState<Set<string> | null>(null);
  const cleanupCardRef = useRef<HTMLDivElement>(null);
  useExclusivePopup(!!cleanupSelection, () => setCleanupSelection(null), { ref: cleanupCardRef });
  const [showCalendarKeywords, setShowCalendarKeywords] = useState(false);
  const [selectedDayId, setSelectedDayId] = useState(() => todayDayId ?? DAY_IDS[0]);
  const selectedDayIndex = (DAY_IDS as string[]).indexOf(selectedDayId);

  const navigateDay = (dir: number) => {
    const newIdx = selectedDayIndex + dir;
    if (newIdx < 0) {
      navigateWeek(-1);
      setSelectedDayId(DAY_IDS[DAY_IDS.length - 1]);
    } else if (newIdx >= DAY_IDS.length) {
      navigateWeek(1);
      setSelectedDayId(DAY_IDS[0]);
    } else {
      setSelectedDayId(DAY_IDS[newIdx]);
    }
  };
  const goToToday = () => {
    setWeekStart(currentWeekSunday);
    setSelectedDayId(DAY_INDEX_TO_ID[new Date().getDay()] ?? DAY_IDS[0]);
  };

  // selectedDayId only otherwise changes via the Day view's own </>
  // navigation, so without this, switching into Day view from Week/List
  // always showed whatever day was left selected from last time (or the day
  // the app happened to mount on) instead of something contextually current.
  const switchToDayView = () => {
    setSelectedDayId(todayDayId ?? DAY_IDS[0]);
    setPlannerView('day');
  };

  // Google Calendar state
  const [gcalConnected, setGcalConnected] = useState(() => isTokenValid());
  const [calendars, setCalendars] = useState<GCalCalendar[]>([]);
  const [syncedEvents, setSyncedEvents] = useState<Record<string, SyncedEventInfo>>(() => loadSyncedEvents());
  const syncedTaskIds = useMemo(() => new Set(Object.keys(syncedEvents)), [syncedEvents]);
  const [busyEventsByDay, setBusyEventsByDay] = useState<Record<string, GCalBusyEvent[]>>({});
  // Surfaces the actual fetch failure in the UI — sync failures were
  // previously only ever logged to the console, which is unreachable on a
  // phone, making them impossible to diagnose without a laptop in hand.
  const [gcalSyncError, setGcalSyncError] = useState<string | null>(null);

  // Silent token refresh. Prefers the persistent refresh-token flow (a plain
  // server call, no popup, no third-party-cookie dependency) over the old
  // GIS silent-reissue trick, which routinely fails on mobile browsers that
  // block the third-party iframe it relies on — that's what forced reconnects
  // every session before.
  useEffect(() => {
    if (!isConfigured()) return;
    const tryRefresh = async () => {
      if (isTokenValid()) { setGcalConnected(true); return; }
      if (getStoredRefreshToken()) {
        try {
          await refreshAccessToken();
          setGcalConnected(true);
        } catch {
          setGcalConnected(false); // refresh token is dead — needs a real reconnect
        }
        return;
      }
      const hasStoredToken = !!localStorage.getItem('gcal_token');
      if (!hasStoredToken) return;
      try {
        await requestToken(''); // legacy silent reissue, for a session that hasn't upgraded yet
        setGcalConnected(true);
      } catch {
        // Silent refresh failed — keep current state, don't force disconnect
      }
    };
    tryRefresh();
    const id = setInterval(tryRefresh, 45 * 60 * 1000);
    return () => clearInterval(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // connectPersistent() gets a refresh token via the server (GOOGLE_CLIENT_SECRET
  // is set on Vercel as of 2026-11-04), so the connection survives access-token
  // expiry; it falls back to the plain requestToken flow if the server isn't
  // configured.
  const handleConnectCalendar = async () => {
    try {
      await connectPersistent();
      setGcalConnected(true);
      setGcalSyncError(null);
    } catch (err: any) {
      console.error('Google Calendar connect failed:', err);
      setGcalSyncError(`Couldn't connect to Google Calendar: ${err?.message ?? err}`);
    }
  };

  const handleDisconnectCalendar = () => {
    setGcalSyncError(null);
    clearAllTokens();
    setGcalConnected(false);
  };

  // A Google Calendar API call can fail mid-session (token expired, or
  // revoked server-side) well after the connect flow itself reported
  // success — gcalFetch() already clears the dead token when that happens,
  // but nothing previously told the UI, so "Connected" stayed lit while
  // every sync silently did nothing. Try one silent recovery (refresh token
  // if we have one, else the legacy silent reissue) before conceding the
  // connection is actually dead and flipping the badge back to disconnected.
  const recoverGcalConnection = useCallback(async (): Promise<boolean> => {
    if (isTokenValid()) return true;
    try {
      if (getStoredRefreshToken()) {
        await refreshAccessToken();
      } else {
        await Promise.race([
          requestToken(''),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000)),
        ]);
      }
      return true;
    } catch {
      setGcalConnected(false);
      return false;
    }
  }, []);

  // Cache the user's calendar list once connected, so tasks can be
  // auto-matched to a calendar without prompting.
  useEffect(() => {
    if (!gcalConnected) { setCalendars([]); return; }
    fetchCalendars().then(list => { setCalendars(list); setGcalSyncError(null); }).catch(async (err) => {
      if (await recoverGcalConnection()) {
        fetchCalendars().then(list => { setCalendars(list); setGcalSyncError(null); }).catch((err2) => {
          setCalendars([]);
          setGcalSyncError(`Couldn't load your calendars: ${err2?.message ?? err2}`);
        });
      } else {
        setCalendars([]);
        setGcalSyncError(`Couldn't load your calendars: ${err?.message ?? err}`);
      }
    });
  }, [gcalConnected, recoverGcalConnection]);

  // One time (R-2920): older planner-only event names go to Google. Waits a few
  // seconds so names from her other devices arrive first; skipped in the side
  // panel, where the browser blocks the approval dialog.
  const oldRenamesStartedRef = useRef(false);
  useEffect(() => {
    if (!gcalConnected || calendars.length === 0 || window.self !== window.top) return;
    const timer = setTimeout(() => {
      if (oldRenamesStartedRef.current) return;
      oldRenamesStartedRef.current = true;
      pushOldRenames(calendars)
        .then(msg => { if (msg) { alert(msg); setBusyReloadTick(n => n + 1); } })
        .catch(err => console.warn('[App] old renames not pushed, will retry next visit', err));
    }, 5000);
    return () => clearTimeout(timer);
  }, [gcalConnected, calendars]);

  // Pull existing Google Calendar events for the visible week, bucketed by day.
  const busyFetchRef = useRef(0);
  const weekEventsCacheRef = useRef(new Map<string, GCalBusyEvent[]>());
  const [busyReloadTick, setBusyReloadTick] = useState(0);
  useEffect(() => {
    if (!gcalConnected) { setBusyEventsByDay({}); return; }
    const requestId = ++busyFetchRef.current;

    const bucketByDay = (events: GCalBusyEvent[]): Record<string, GCalBusyEvent[]> => {
      const byDay: Record<string, GCalBusyEvent[]> = {};
      for (const ev of events) {
        const start = new Date(ev.start);
        const dayStart = new Date(weekStart);
        dayStart.setHours(0, 0, 0, 0);
        const diffDays = Math.round((new Date(start).setHours(0, 0, 0, 0) - dayStart.getTime()) / 86_400_000);
        const dayId = DAY_INDEX_TO_ID[diffDays];
        if (!dayId) continue;
        (byDay[dayId] ??= []).push(ev);
      }
      return byDay;
    };

    const rangeFor = (offsetWeeks: number) => {
      const start = new Date(weekStart);
      start.setDate(start.getDate() + offsetWeeks * 7);
      const end = new Date(start);
      end.setDate(end.getDate() + 7); // covers sun..sat
      return [start.toISOString(), end.toISOString()] as const;
    };
    const key = (offsetWeeks: number) => rangeFor(offsetWeeks)[0];

    // Show a week we already have at once (refreshed below), else clear the previous week's blocks.
    const cached = weekEventsCacheRef.current.get(key(0));
    setBusyEventsByDay(cached ? bucketByDay(cached) : {});

    // Events first, English titles after: the week appears without waiting for translations.
    const show = async (events: GCalBusyEvent[]) => {
      if (busyFetchRef.current !== requestId) return;
      weekEventsCacheRef.current.set(key(0), events);
      setBusyEventsByDay(bucketByDay(events));
      setGcalSyncError(null);
      if (events.some(e => !e.translatedTitle && /[\u0590-\u05FF]/.test(e.title))) {
        const done = await fillTranslations(events);
        if (busyFetchRef.current !== requestId) return;
        weekEventsCacheRef.current.set(key(0), done);
        setBusyEventsByDay(bucketByDay(done));
      }
    };
    // Warm the weeks before and after, so the arrows feel instant.
    const prefetch = () => {
      for (const off of [1, -1]) {
        if (weekEventsCacheRef.current.has(key(off))) continue;
        const [a, b] = rangeFor(off);
        fetchWeekEvents(a, b, { translate: false })
          .then(evs => { weekEventsCacheRef.current.set(key(off), evs); return fillTranslations(evs); })
          .then(evs => weekEventsCacheRef.current.set(key(off), evs))
          .catch(() => {});
      }
    };

    const load = async () => {
      const [rangeStart, rangeEnd] = rangeFor(0);
      try {
        await show(await fetchWeekEvents(rangeStart, rangeEnd, { translate: false }));
        prefetch();
      } catch (err) {
        if (busyFetchRef.current !== requestId) return;
        console.warn('[App] failed to fetch busy events, attempting recovery:', err);
        if (await recoverGcalConnection()) {
          try {
            await show(await fetchWeekEvents(rangeStart, rangeEnd, { translate: false }));
            return;
          } catch (err2: any) {
            console.warn('[App] busy events retry after recovery also failed:', err2);
            if (busyFetchRef.current !== requestId) return;
            setBusyEventsByDay({});
            setGcalSyncError(`Couldn't load calendar events: ${err2?.message ?? err2}`);
            return;
          }
        }
        if (busyFetchRef.current !== requestId) return;
        setBusyEventsByDay({});
        setGcalSyncError(`Couldn't load calendar events: ${(err as any)?.message ?? err}`);
      }
    };
    load();
  }, [weekKey, gcalConnected, recoverGcalConnection, busyReloadTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const tasks = useMemo(
    () => (storageData.tasksByWeek[weekKey] ?? []).filter(t => !isHiddenPunctTask(t.id)).map(withPunctEnglish),
    [storageData, weekKey],
  );

  // Busy events that are themselves the Google Calendar side of a task we already
  // render as a CalendarTaskBlock — drop them so the same event never shows twice.
  // Only trust syncedEvents entries that still map to a real, currently-scheduled
  // task: e.g. "Load Sample Data" replaces the task list without touching the
  // separate synced-events store, and a leftover stale mapping must never hide a
  // real, unrelated Google Calendar event.
  const activeSyncedGcalEventIds = useMemo(() => {
    const activeSyncKeys = new Set<string>();
    tasks.forEach(t => {
      if (!t.startTime) return;
      if (t.isDaily) DAYS.forEach(d => activeSyncKeys.add(`${t.id}_${d.id}`));
      else activeSyncKeys.add(t.id);
    });
    const ids = new Set<string>();
    for (const [key, info] of Object.entries(syncedEvents)) {
      if (activeSyncKeys.has(key)) ids.add(info.eventId);
    }
    return ids;
  }, [tasks, syncedEvents]);

  // "My calendars" (R-439): categories she unticked are hidden from the grid.
  const { hidden: hiddenCategories, toggle: toggleCategory } = useHiddenCategories();
  const [calendarOverrides, setCalendarOverrides] = useState(loadCalendarOverrides);
  // Ground-truth numbers for the status line — turns "sync succeeded but
  // came back empty" (a real, silent failure mode) into something visible
  // instead of indistinguishable from "sync never ran."
  const busyEventCount = useMemo(() => Object.values(busyEventsByDay).flat().length, [busyEventsByDay]);
  const goals = useMemo(() => storageData.goalsByWeek[weekKey] ?? [], [storageData, weekKey]);
  const dailyGoals = useMemo(() => {
    const doneForWeek = storageData.dailyGoalDoneByWeek[weekKey] ?? {};
    return storageData.dailyGoalNames.map(g => ({ id: g.id, name: g.name, doneByDay: doneForWeek[g.id] ?? {} }));
  }, [storageData, weekKey]);
  const libraryTasks = storageData.libraryTasks;
  const learnedCalendarKeywords = storageData.learnedCalendarKeywords;

  // Calendar pickers list the calendars she actually uses first. "Use" is
  // counted from what is already stored — keywords pointing at a calendar,
  // every task ever synced into it, and this week's events in it — so the
  // order is right from the first load with no new tracking. Display only:
  // matching logic keeps the raw `calendars`, whose order picks the default.
  const calendarsByUse = useMemo(() => {
    const score = new Map<string, number>();
    const bump = (id: string | undefined) => { if (id) score.set(id, (score.get(id) ?? 0) + 1); };
    Object.values(learnedCalendarKeywords).forEach(bump);
    Object.values(syncedEvents).forEach(info => bump(info.calendarId));
    Object.values(busyEventsByDay).flat().forEach(ev => bump(ev.calendarId));
    return calendars
      .map((cal, i) => ({ cal, i, n: score.get(cal.id) ?? 0 }))
      .sort((a, b) => b.n - a.n || a.i - b.i)
      .map(x => x.cal);
  }, [calendars, learnedCalendarKeywords, syncedEvents, busyEventsByDay]);

  // Save every change. A failed save (storage full / blocked) must not crash
  // the whole page, so it is caught and reported instead.
  const lastSavedRef = useRef<string | null>(null);
  useEffect(() => {
    const json = JSON.stringify(storageData);
    if (json === lastSavedRef.current) return;
    try {
      localStorage.setItem(STORAGE_KEY, json);
      lastSavedRef.current = json;
    } catch (err) {
      console.error('[App] save failed', err);
      alert('השמירה נכשלה: הזיכרון של הדפדפן מלא או חסום. השינוי האחרון לא נשמר.');
    }
  }, [storageData]);

  // Another open tab of the planner saved: take its data, so this tab doesn't
  // later overwrite it with its own older copy (that silently erased tasks
  // added in the other tab).
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY || !e.newValue || e.newValue === lastSavedRef.current) return;
      lastSavedRef.current = e.newValue;
      setStorageData(loadStorage());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Cloud storage (R-199): start syncing, and when data from another device
  // arrives, load it into the screen the same way as another tab's save.
  useEffect(() => {
    startCloudSync();
    return onCloudApplied(() => {
      lastSavedRef.current = localStorage.getItem(STORAGE_KEY);
      setStorageData(loadStorage());
    });
  }, []);

  const setTasks = useCallback((updater: (prev: Task[]) => Task[]) => {
    setStorageData(prev => ({
      ...prev,
      tasksByWeek: { ...prev.tasksByWeek, [weekKey]: updater(prev.tasksByWeek[weekKey] ?? []) },
    }));
  }, [weekKey]);

  // One-time manual cleanup for tasks that got stuck on a stale time slot by
  // the rollover bug (fixed going forward, but couldn't be auto-corrected
  // retroactively without risking unscheduling something genuinely meant for
  // this week) — every non-daily scheduled task in the *currently viewed*
  // week, reviewed and confirmed by her before anything is touched.
  const scheduledInViewedWeek = useMemo(
    () => tasks.filter(t => !t.isDaily && t.startTime),
    [tasks],
  );
  const openCleanup = () => setCleanupSelection(new Set(scheduledInViewedWeek.map(t => t.id)));
  const applyCleanup = () => {
    if (!cleanupSelection) return;
    // The Google Calendar side goes too, like a drag back to the bank —
    // otherwise the old event stayed in Google and came back as a busy block.
    removeSyncedEvents([...cleanupSelection]);
    // A grid-only event sent to the bank becomes a real task, so it shows in
    // the bank, the list and the stats alike (it used to appear in the bank only).
    setTasks(prev => prev.map(t => cleanupSelection.has(t.id) ? { ...t, startTime: undefined, isCalendarOnly: false } : t));
    setCleanupSelection(null);
  };

  const setGoals = useCallback((updater: (prev: WeeklyGoal[]) => WeeklyGoal[]) => {
    setStorageData(prev => ({
      ...prev,
      goalsByWeek: { ...prev.goalsByWeek, [weekKey]: updater(prev.goalsByWeek[weekKey] ?? []) },
    }));
  }, [weekKey]);

  const setDailyGoalNames = useCallback((updater: (prev: DailyGoalName[]) => DailyGoalName[]) => {
    setStorageData(prev => ({ ...prev, dailyGoalNames: updater(prev.dailyGoalNames) }));
  }, []);
  const setDailyGoalDoneForWeek = useCallback((updater: (prev: Record<string, Record<string, boolean>>) => Record<string, Record<string, boolean>>) => {
    setStorageData(prev => ({
      ...prev,
      dailyGoalDoneByWeek: { ...prev.dailyGoalDoneByWeek, [weekKey]: updater(prev.dailyGoalDoneByWeek[weekKey] ?? {}) },
    }));
  }, [weekKey]);

  const setLibraryTasks = useCallback((updater: (prev: LibraryTask[]) => LibraryTask[]) => {
    setStorageData(prev => ({ ...prev, libraryTasks: updater(prev.libraryTasks) }));
  }, []);

  // Remembers a keyword -> calendar pick so matchCalendarOrLearned resolves
  // the same way next time without asking again.
  const learnCalendarKeyword = useCallback((keyword: string, calendarId: string) => {
    setStorageData(prev => ({
      ...prev,
      learnedCalendarKeywords: { ...prev.learnedCalendarKeywords, [keyword.toLowerCase()]: calendarId },
    }));
  }, []);

  const removeCalendarKeyword = useCallback((keyword: string) => {
    setStorageData(prev => {
      const next = { ...prev.learnedCalendarKeywords };
      delete next[keyword];
      return { ...prev, learnedCalendarKeywords: next };
    });
  }, []);

  // Auto-populate current week with any recurring (isDaily) tasks from other weeks
  useEffect(() => {
    setStorageData(prev => {
      const weekTasks = prev.tasksByWeek[weekKey] ?? [];

      const deletedKeys = new Set(prev.deletedRecurringKeys ?? []);

      // Weekly series: the copy from the closest week at-or-before this one
      // is the template (so a move/rename made last week carries forward);
      // if this week is before the series started, nothing is added.
      const weeklyTemplates = new Map<string, { wk: string; t: Task }>();
      for (const [wk, wkTasks] of Object.entries(prev.tasksByWeek)) {
        if (wk > weekKey) continue;
        for (const t of wkTasks) {
          if (!t.isWeekly || !t.recurId || deletedKeys.has(`weekly:${t.recurId}`)) continue;
          const cur = weeklyTemplates.get(t.recurId);
          if (!cur || wk > cur.wk) weeklyTemplates.set(t.recurId, { wk, t });
        }
      }
      const weekRecurIds = new Set(weekTasks.map(t => t.recurId).filter(Boolean));
      const weeklyToAdd = [...weeklyTemplates.values()]
        .map(v => v.t)
        .filter(t => !weekRecurIds.has(t.recurId));

      const allDailyTasks = Object.values(prev.tasksByWeek).flat().filter(t => t.isDaily);
      if (allDailyTasks.length === 0 && weeklyToAdd.length === 0) return prev;

      const seen = new Set<string>();
      const templates: Task[] = [];
      for (const t of allDailyTasks) {
        const key = `${t.content}|${t.dayId}`;
        if (deletedKeys.has(key)) continue;
        if (!seen.has(key)) { seen.add(key); templates.push(t); }
      }

      const existingKeys = new Set(weekTasks.filter(t => t.isDaily).map(t => `${t.content}|${t.dayId}`));
      const toAdd = [...templates.filter(t => !existingKeys.has(`${t.content}|${t.dayId}`)), ...weeklyToAdd];
      if (toAdd.length === 0) return prev;

      const newTasks: Task[] = toAdd.map((t, i) => ({
        ...t,
        id: genId(),
        status: 'none' as const,
        dailyStatuses: {},
        dueDate: undefined,
        sortOrder: weekTasks.length + i,
      }));

      return {
        ...prev,
        tasksByWeek: {
          ...prev.tasksByWeek,
          [weekKey]: [...weekTasks, ...newTasks],
        },
      };
    });
  }, [weekKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Rollover-to-current-week was tried and reverted per direct request — it
  // kept surfacing large numbers of unrelated past-week tasks (128 in one
  // case) into the current week and made the grid unreadable. A week's
  // tasks now simply stay in that week, full stop; nothing here moves them.

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  // Tasks created via the Bank/Library — excludes plain calendar events quick-added
  // by clicking directly on the grid, which aren't tracked as to-dos.
  const trackedTasks = useMemo(() => tasks.filter(t => !t.isCalendarOnly), [tasks]);

  const progress = useMemo(() => {
    let total = 0, done = 0;
    trackedTasks.forEach(t => {
      if (t.isDaily) {
        // 'none' default, not t.status — see DayListView's tasksByDay for
        // why a daily task's shared status field must never leak into a
        // specific day's computation (it was inflating this percentage
        // toward "done" for every day that hadn't actually been touched).
        DAYS.forEach(d => { total++; if ((t.dailyStatuses?.[d.id] ?? 'none') === 'green') done++; });
      } else {
        total++;
        if (t.status === 'green') done++;
      }
    });
    return total === 0 ? 0 : Math.round((done / total) * 100);
  }, [trackedTasks]);

  // Unscheduled, not-yet-done tasks (no startTime) — the task bank.
  const bankTasks = useMemo(() => tasks.filter(t => !t.startTime && t.status !== 'green'), [tasks]);

  // The bank shows the whole week's backlog in every view. It used to narrow
  // to the focused day in Day view, and tasks filed under another day looked
  // as if they had vanished ("לאן נעלמו המשימות בבנק?", R-1302).
  const bankTasksForPanel = bankTasks;

  // Scheduled tasks (have startTime), bucketed by day — isDaily tasks appear
  // in every day column with an independently-clickable status per day.
  const scheduledTasksByDay = useMemo(() => {
    const map: Record<string, Task[]> = {};
    DAYS.forEach(d => { map[d.id] = []; });
    tasks.forEach(t => {
      if (!t.startTime) return;
      if (t.isDaily) {
        DAYS.forEach(d => {
          // 'none' default, not t.status — see DayListView's tasksByDay.
          const dayStatus = (t.dailyStatuses?.[d.id] ?? 'none') as Task['status'];
          map[d.id].push({ ...t, dayId: d.id, id: `${t.id}_${d.id}`, status: dayStatus, startTime: timeOnDay(t, d.id) });
        });
      } else if (map[t.dayId]) {
        map[t.dayId].push(t);
      }
    });
    return map;
  }, [tasks]);

  // The grid's copy, without the categories hidden in "My calendars".
  const gridTasksByDay = useMemo(() => {
    if (hiddenCategories.size === 0 || calendars.length === 0) return scheduledTasksByDay;
    const calOf = (t: Task) => (t.calendarId ? calendars.find(c => c.id === t.calendarId) : undefined)
      ?? matchCalendarName(t.content, calendars, learnedCalendarKeywords);
    const out: Record<string, Task[]> = {};
    for (const [dayId, list] of Object.entries(scheduledTasksByDay)) {
      out[dayId] = list.filter(t => !hiddenCategories.has(categoryOf(calOf(t)?.summary)));
    }
    return out;
  }, [scheduledTasksByDay, hiddenCategories, calendars, learnedCalendarKeywords]);

  const visibleBusyEventsByDay = useMemo(() => {
    const out: Record<string, GCalBusyEvent[]> = {};
    for (const [dayId, events] of Object.entries(busyEventsByDay)) {
      const dayIndex = DAYS.findIndex(d => d.id === dayId);
      const blocks = (scheduledTasksByDay[dayId] ?? []).map(t => {
        const start = new Date(formatLocalDateTime(weekStart, dayIndex, t.startTime!)).getTime();
        return { title: getCachedTranslation(t.content) ?? t.content, start, end: start + (t.durationMinutes ?? 30) * 60_000 };
      });
      out[dayId] = hideCopies(applyCalendarOverrides(events, calendarOverrides), activeSyncedGcalEventIds, blocks)
        .filter(ev => !activeSyncedGcalEventIds.has(ev.id) && !hiddenCategories.has(categoryOf(ev.calendarName)));
    }
    return out;
  }, [busyEventsByDay, scheduledTasksByDay, weekStart, activeSyncedGcalEventIds, hiddenCategories, calendarOverrides]);

  // The "⋯" menu in the nav bar (cloud save, keywords, calendar connection, ...).
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  useExclusivePopup(moreOpen, () => setMoreOpen(false), { ref: moreRef });

  // ── Google Calendar auto-sync ────────────────────────────────────────────

  // Keys currently being created/updated — lets the backfill reconciler below
  // tell "not synced yet" apart from "sync already in flight", so it never
  // fires a second, duplicate create for the same task while the first request
  // is still pending.
  const pendingSyncRef = useRef<Set<string>>(new Set());

  // When a task's calendar can't be confidently resolved (no learned pick, no
  // matching keyword rule) and there's a real choice to make, sync pauses and
  // this holds what's needed to resume once the user picks — see the "which
  // calendar" banner below and resolvePendingCalendarAsk.
  const [pendingCalendarAsk, setPendingCalendarAsk] = useState<
    { syncKey: string; content: string; dayIndex: number; time: string; duration: number } | null
  >(null);

  const syncTaskToCalendar = useCallback(async (
    syncKey: string, content: string, dayIndex: number, time: string, duration: number, existingCalendarId?: string,
  ) => {
    if (!gcalConnected || calendars.length === 0) {
      // Already in Google, so this edit would be lost there: say so.
      if (syncedEvents[syncKey]) setGcalSyncError(`"${content}" changed only here: Google Calendar is not connected. Reconnect and make the change again.`);
      return;
    }
    let calendarId = existingCalendarId;
    if (!calendarId) {
      const confident = resolveLearnedOrRuleMatch(content, calendars, learnedCalendarKeywords);
      if (confident) {
        calendarId = confident.id;
      } else if (calendars.length > 1) {
        setPendingCalendarAsk({ syncKey, content, dayIndex, time, duration });
        return;
      } else {
        calendarId = matchCalendarName(content, calendars, learnedCalendarKeywords).id;
      }
    }
    if (!calendarId) return;
    pendingSyncRef.current.add(syncKey);
    try {
      // Titles in Google are always English (her rule): a Hebrew title is translated before it is written (R-1302).
      content = await translateText(content);
      const startDateTime = formatLocalDateTime(weekStart, dayIndex, time);
      const existing = syncedEvents[syncKey];
      if (existing) {
        await updateCalendarEvent(existing.calendarId, existing.eventId, startDateTime, duration, content);
        const info: SyncedEventInfo = { ...existing, syncedAt: new Date().toISOString() };
        saveSyncedEvent(syncKey, info);
        setSyncedEvents(prev => ({ ...prev, [syncKey]: info }));
      } else {
        const event = await createCalendarEvent(calendarId, content, startDateTime, '', duration);
        const info: SyncedEventInfo = {
          eventId: event.id, calendarId,
          calendarName: calendars.find(c => c.id === calendarId)?.summary ?? '',
          htmlLink: event.htmlLink, syncedAt: new Date().toISOString(),
        };
        saveSyncedEvent(syncKey, info);
        setSyncedEvents(prev => ({ ...prev, [syncKey]: info }));
      }
    } catch (err) {
      console.error('[App] auto-sync failed:', syncKey, err);
      setGcalSyncError(`"${content}" was not saved to Google Calendar: ${(err as any)?.message ?? err}`);
    } finally {
      pendingSyncRef.current.delete(syncKey);
    }
  }, [gcalConnected, calendars, weekStart, syncedEvents, learnedCalendarKeywords]);

  // The user picked a calendar for an ambiguous task from the "which calendar"
  // banner — remember it (so similar content auto-resolves next time), pin it
  // on the task itself (so future resyncs of this exact task skip the ask too),
  // then resume the sync that was paused waiting for this answer.
  const resolvePendingCalendarAsk = useCallback((calendarId: string) => {
    if (!pendingCalendarAsk) return;
    const { syncKey, content, dayIndex, time, duration } = pendingCalendarAsk;
    learnCalendarKeyword(content, calendarId);
    const realId = getRealId(syncKey);
    setTasks(prev => prev.map(t => t.id === realId ? { ...t, calendarId } : t));
    setPendingCalendarAsk(null);
    syncTaskToCalendar(syncKey, content, dayIndex, time, duration, calendarId);
  }, [pendingCalendarAsk, learnCalendarKeyword, setTasks, syncTaskToCalendar]);

  // Skip without picking — syncs to the default calendar this once but
  // doesn't learn anything, so she's asked again next time.
  const skipPendingCalendarAsk = useCallback(() => {
    if (!pendingCalendarAsk) return;
    const { syncKey, content, dayIndex, time, duration } = pendingCalendarAsk;
    const fallbackId = matchCalendarName(content, calendars, learnedCalendarKeywords).id;
    setPendingCalendarAsk(null);
    syncTaskToCalendar(syncKey, content, dayIndex, time, duration, fallbackId);
  }, [pendingCalendarAsk, calendars, learnedCalendarKeywords, syncTaskToCalendar]);

  const removeSyncedEvents = useCallback((keys: string[]) => {
    keys.forEach(key => {
      const info = syncedEvents[key];
      if (info) deleteCalendarEvent(info.calendarId, info.eventId).catch(err =>
        setGcalSyncError(`An event was removed here but not from Google Calendar: ${err?.message ?? err}`));
    });
    setSyncedEvents(prev => {
      const next = { ...prev };
      keys.forEach(k => delete next[k]);
      return next;
    });
  }, [syncedEvents]);

  // Backfill sync for scheduled tasks that don't have a Google Calendar event
  // yet — covers two real gaps: (1) recurring daily tasks that got auto-copied
  // into a newly-visited week (the auto-populate effect above only touches
  // local state, it never calls syncTaskToCalendar), and (2) tasks that were
  // scheduled while Calendar wasn't connected and never got a retroactive sync
  // once the user connected. Purely additive — it only ever creates missing
  // events, never deletes, so a transient computation glitch here can't wipe
  // a real synced event (deletion stays explicit: deleteTask / toggleDaily /
  // drag-to-bank).
  // R-820: the 22.11 week import was rebuilt (English, full days). Until its
  // Google events are updated in place (see resyncWeekImport), the backfill
  // below leaves those blocks alone so it can't create duplicates.
  const [weekResyncPending, setWeekResyncPending] = useState(() => weekImportResyncPending());
  const weekResyncStartedRef = useRef(false);
  useEffect(() => {
    if (!weekResyncPending || !gcalConnected || calendars.length === 0 || weekResyncStartedRef.current) return;
    weekResyncStartedRef.current = true;
    resyncWeekImport(calendars, learnedCalendarKeywords)
      .then(calendarFor => {
        if (Object.keys(calendarFor).length === 0) return;
        setStorageData(prev => ({
          ...prev,
          tasksByWeek: {
            ...prev.tasksByWeek,
            [WEEK_IMPORT_WEEK]: (prev.tasksByWeek[WEEK_IMPORT_WEEK] ?? []).map(t =>
              calendarFor[t.id] && !t.calendarId ? { ...t, calendarId: calendarFor[t.id] } : t),
          },
        }));
      })
      .catch(err => console.warn('[App] week import resync failed', err))
      .finally(() => {
        setSyncedEvents(loadSyncedEvents());
        setWeekResyncPending(false);
        setBusyReloadTick(n => n + 1);
      });
  }, [weekResyncPending, gcalConnected, calendars, learnedCalendarKeywords]);

  useEffect(() => {
    if (!gcalConnected || calendars.length === 0) return;
    // Also check the stored map: a create that finished after this render but
    // before this (deferred) effect ran is already saved there, while
    // `syncedEvents` here is still the older copy. Without this, a big batch
    // of creates (e.g. an import) made a second, duplicate event for some.
    const stored = loadSyncedEvents();
    const has = (key: string) => !!syncedEvents[key] || !!stored[key] || pendingSyncRef.current.has(key);
    tasks.forEach(t => {
      if (!t.startTime) return;
      if (weekResyncPending && t.id.startsWith(WEEK_IMPORT_ID_PREFIX)) return;
      const duration = t.durationMinutes ?? 30;
      if (t.isDaily) {
        DAYS.forEach((d, idx) => {
          const key = `${t.id}_${d.id}`;
          if (!has(key)) {
            syncTaskToCalendar(key, t.content, idx, timeOnDay(t, d.id)!, duration, t.calendarId);
          }
        });
      } else {
        const key = t.id;
        if (!has(key)) {
          const dayIndex = DAYS.findIndex(d => d.id === t.dayId);
          syncTaskToCalendar(key, t.content, dayIndex, t.startTime!, duration, t.calendarId);
        }
      }
    });
  }, [tasks, gcalConnected, calendars, syncedEvents, syncTaskToCalendar, weekResyncPending]);

  // The List view moves a task to another day by changing its dayId only
  // (it knows nothing about Google Calendar), so a scheduled task dragged to
  // another day there kept its event on the old day in Google. Follow those
  // day changes here and move the event too.
  const lastDayRef = useRef<{ weekKey: string; days: Map<string, string> }>({ weekKey: '', days: new Map() });
  useEffect(() => {
    const prev = lastDayRef.current;
    const days = new Map(tasks.filter(t => !t.isDaily && t.startTime).map(t => [t.id, t.dayId]));
    lastDayRef.current = { weekKey, days };
    if (prev.weekKey !== weekKey || plannerView !== 'list') return;
    tasks.forEach(t => {
      const was = prev.days.get(t.id);
      if (was && was !== t.dayId && syncedEvents[t.id]) listMovedRef.current.add(t.id);
    });
    if (listMovedRef.current.size === 0) return;
    // A drag passes over several columns; wait until it settles, then send
    // Google only the final day.
    const timer = setTimeout(() => {
      const ids = [...listMovedRef.current];
      listMovedRef.current.clear();
      ids.forEach(id => {
        const t = tasksRef.current.find(x => x.id === id);
        if (!t || t.isDaily || !t.startTime) return;
        const dayIndex = DAYS.findIndex(d => d.id === t.dayId);
        syncTaskToCalendarRef.current(t.id, t.content, dayIndex, t.startTime, t.durationMinutes ?? 30, t.calendarId);
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [tasks, weekKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const listMovedRef = useRef<Set<string>>(new Set());
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const syncTaskToCalendarRef = useRef(syncTaskToCalendar);
  syncTaskToCalendarRef.current = syncTaskToCalendar;

  // ── Task mutations ───────────────────────────────────────────────────────

  const addUnscheduledTask = useCallback(async (text: string) => {
    const translated = await translateText(text);
    // In Day view the bank is filtered to the focused day (see bankTasksForPanel) —
    // default new tasks to that day so they don't immediately vanish from the list.
    const dayId = plannerView === 'day' ? selectedDayId : DAY_IDS[0];
    setTasks(prev => [...prev, {
      id: genId(), content: translated,
      originalText: /[֐-׿]/.test(text) ? text : undefined,
      status: 'none', color: 'none', dayId, isDaily: false, sortOrder: prev.length,
    }]);
  }, [setTasks, plannerView, selectedDayId]);

  // Creates a task directly scheduled on the calendar grid — clicking an
  // empty slot, rather than only being able to add via the Task Bank and
  // then drag it onto a time.
  const addScheduledTask = useCallback(async (dayId: string, time: string, text: string, duration = 30) => {
    if (!text.trim()) return;
    const translated = await translateText(text);
    const newId = genId();
    setTasks(prev => [...prev, {
      id: newId, content: translated,
      originalText: /[֐-׿]/.test(text) ? text : undefined,
      status: 'none', color: 'none', dayId, isDaily: false, sortOrder: prev.length,
      startTime: time, durationMinutes: duration, isCalendarOnly: true,
    }]);
    const dayIndex = DAYS.findIndex(d => d.id === dayId);
    syncTaskToCalendar(newId, translated, dayIndex, time, duration);
  }, [setTasks, syncTaskToCalendar]);

  // Freeform "quick add" from the sidebar chat box — parses a note like
  // "11.8" / "13:30" / "ראיון לאליס קוד" into a date+time+title via Claude.
  // A date inside the currently displayed week gets the full task-tracked
  // path (same as addScheduledTask, so it shows on the grid immediately and
  // gets the "which calendar?" ask if ambiguous). A date in a different week
  // goes straight to Google Calendar instead — the visible week never jumps
  // out from under the user for a background capture action.
  const quickAddFromChat = useCallback(async (text: string): Promise<QuickAddResult> => {
    const { date, time, title } = await parseQuickEventText(text);
    if (!date) throw new Error("Couldn't find a date in that — try including one, e.g. 11.8.");
    if (!time) throw new Error("Couldn't find a time in that — include one, e.g. 13:30.");
    if (!gcalConnected || calendars.length === 0) throw new Error('Connect Google Calendar first.');

    const parsedDate = new Date(`${date}T00:00:00`);
    const targetWeekStart = getWeekSunday(parsedDate);

    if (getWeekKey(targetWeekStart) === weekKey) {
      const dayId = DAY_INDEX_TO_ID[parsedDate.getDay()];
      await addScheduledTask(dayId, time, title);
      return { ok: true, message: "Added to this week's calendar." };
    }

    const translated = await translateText(title);
    const calendar = matchCalendarName(translated, calendars, learnedCalendarKeywords);
    const event = await createCalendarEvent(calendar.id, translated, `${date}T${time}`, '', 30);
    return {
      ok: true,
      message: `Added to ${calendar.summary} for ${date}.`,
      link: event.htmlLink,
    };
  }, [gcalConnected, calendars, learnedCalendarKeywords, weekKey, addScheduledTask]);

  // Deletes the real Google Calendar event behind a read-only "busy" block
  // (an event pulled straight from Google Calendar, not created by this app —
  // these previously had no delete affordance at all).
  // R-1302: write the English title into Google itself for this week's Hebrew
  // events that she organizes. Invitations from others and read-only work
  // calendars are left alone; a repeating event is renamed once for the series.
  const translateWeekTitlesInGoogle = useCallback(async () => {
    const all = Object.values(busyEventsByDay).flat()
      .filter(ev => ev.organizerSelf && !ev.readOnly && /[\u0590-\u05FF]/.test(ev.title));
    const seen = new Set<string>();
    const todo = all.filter(ev => { const k = `${ev.calendarId}|${ev.recurringEventId ?? ev.id}`; if (seen.has(k)) return false; seen.add(k); return true; });
    if (todo.length === 0) { alert('אין השבוע אירועים בעברית שאת מארגנת.'); return; }
    if (!confirm(`לכתוב שם באנגלית ב־${todo.length} אירועים של השבוע ביומן גוגל?\n(אירועים שהזמינו אותך אליהם לא משתנים)`)) return;
    let ok = 0, failed = 0;
    for (const ev of todo) {
      try {
        const en = ev.translatedTitle ?? await translateText(ev.title);
        if (!en || /[\u0590-\u05FF]/.test(en)) { failed++; continue; }
        await renameCalendarEvent(ev.calendarId, ev.recurringEventId ?? ev.id, en);
        ok++;
      } catch (err) { console.warn('[App] rename to English failed', ev.id, err); failed++; }
    }
    alert(failed ? `עודכנו ${ok}, לא הצליחו ${failed}.` : `עודכנו ${ok} אירועים.`);
    window.location.reload();
  }, [busyEventsByDay]);

  const deleteBusyEvent = useCallback((ev: GCalBusyEvent) => {
    if (!confirm(`Delete "${ev.title}" from Google Calendar? This can't be undone.`)) return;
    let removedFrom: string | null = null;
    setBusyEventsByDay(prev => {
      const next: Record<string, GCalBusyEvent[]> = {};
      for (const [dayId, events] of Object.entries(prev)) {
        if (events.some(e => e.id === ev.id)) removedFrom = dayId;
        next[dayId] = events.filter(e => e.id !== ev.id);
      }
      return next;
    });
    deleteCalendarEvent(ev.calendarId, ev.id).catch(err => {
      // Before, a failed delete was ignored: the block vanished but the event
      // stayed in Google and came back on the next refresh.
      console.error('[App] failed to delete busy event:', err);
      const dayId = removedFrom;
      if (dayId) {
        setBusyEventsByDay(prev => (prev[dayId] ?? []).some(e => e.id === ev.id)
          ? prev
          : { ...prev, [dayId]: [...(prev[dayId] ?? []), ev] });
      }
      alert(`מחיקת האירוע מהיומן נכשלה: ${err?.message ?? err}`);
    });
  }, []);

  // Resizing a busy block changes its duration in place (same start time) —
  // patches Google Calendar directly and updates local state optimistically,
  // the same as a task resize, just without a local Task record to update.
  const resizeBusyEvent = useCallback((ev: GCalBusyEvent, durationMinutes: number) => {
    const newEnd = new Date(new Date(ev.start).getTime() + durationMinutes * 60_000).toISOString();
    const setEnd = (end: string) => setBusyEventsByDay(prev => {
      const next: Record<string, GCalBusyEvent[]> = {};
      for (const [dayId, events] of Object.entries(prev)) {
        next[dayId] = events.map(e => e.id === ev.id ? { ...e, end } : e);
      }
      return next;
    });
    setEnd(newEnd);
    updateCalendarEvent(ev.calendarId, ev.id, ev.start, durationMinutes)
      .catch(err => {
        console.error('[App] failed to resize busy event:', err);
        setEnd(ev.end);
        alert(`שינוי משך האירוע ביומן נכשל: ${err?.message ?? err}`);
      });
  }, []);

  // New start/end typed in the pencil popup. Same day, so the block stays in its column.
  const editBusyEventTime = useCallback((ev: GCalBusyEvent, start: string, end: string) => {
    const setTimes = (s: string, e: string) => setBusyEventsByDay(prev => {
      const next: Record<string, GCalBusyEvent[]> = {};
      for (const [dayId, events] of Object.entries(prev)) {
        next[dayId] = events.map(x => x.id === ev.id ? { ...x, start: s, end: e } : x);
      }
      return next;
    });
    setTimes(start, end);
    return updateCalendarEvent(ev.calendarId, ev.id, start, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60_000))
      .then(() => {}, err => {
        console.error('[App] failed to edit busy event time:', err);
        setTimes(ev.start, ev.end);
        alert(`שינוי שעת האירוע ביומן נכשל: ${err?.message ?? err}`);
      });
  }, []);

  // New name typed in the pencil popup: written to Google itself (R-2919), for
  // the whole series when the event repeats.
  const renameBusyEvent = useCallback(async (ev: GCalBusyEvent, title: string) => {
    const sameEvent = (e: GCalBusyEvent) => e.calendarId === ev.calendarId
      && (e.id === ev.id || (!!ev.recurringEventId && e.recurringEventId === ev.recurringEventId));
    try {
      await renameEventOrSeries(ev.calendarId, ev.id, ev.recurringEventId, title);
    } catch (err: any) {
      console.error('[App] failed to rename busy event:', err);
      const msg = String(err?.message ?? err);
      // Someone else's event: Google refuses, so the name is kept here only.
      if (/organizer|forbidden|permission|writer/i.test(msg)) {
        setTitleOverride(ev.title, title);
        setBusyEventsByDay(prev => ({ ...prev }));
        setGcalSyncError(`Google doesn't let you rename "${ev.title}" (someone else's event), so the new name shows only here.`);
      } else {
        alert(`שינוי שם האירוע ביומן נכשל: ${msg}`);
      }
      return;
    }
    // A copy of the same meeting on another calendar keeps its old title. Show
    // it under the new name too, so it is still recognised as a copy and hidden.
    const all = Object.values(busyEventsByDay).flat();
    const shownTitle = (e: GCalBusyEvent) => getDisplayTitle(e.title, e.translatedTitle ?? e.title);
    const at = (iso: string) => new Date(iso).getTime();
    const mine = all.filter(sameEvent);
    all.filter(e => !sameEvent(e) && mine.some(m => at(m.start) === at(e.start) && at(m.end) === at(e.end) && sameTitle(shownTitle(m), shownTitle(e))))
      .forEach(e => setTitleOverride(e.title, title));
    // An older display-only name saved for this exact text must not hide the real one.
    setTitleOverride(title, '');
    setBusyEventsByDay(prev => Object.fromEntries(Object.entries(prev).map(([dayId, events]) =>
      [dayId, events.map(e => sameEvent(e) ? { ...e, title, translatedTitle: undefined } : e)])));
  }, [busyEventsByDay]);

  // Reassign a real Google Calendar event (synced in, not created here) to a
  // different one of her calendars — previously only app-created tasks had
  // a calendar picker; a busy block had no way to change this at all.
  const moveBusyEventCalendar = useCallback((ev: GCalBusyEvent, calendarId: string) => {
    if (calendarId === (ev.shownCalendarId ?? ev.calendarId)) return;
    // Any earlier planner-only choice is replaced by this one.
    setCalendarOverrides(setCalendarOverride(ev, null));
    if (calendarId === ev.calendarId) return;
    const real = calendars.find(c => c.id === ev.calendarId);
    const cal = calendars.find(c => c.id === calendarId);
    const calendarName = cal?.summary ?? '';
    const calendarColor = cal?.backgroundColor;
    // A repeating event can only be moved as a whole series (Google rejects
    // moving one occurrence), so every occurrence on screen moves with it.
    const sameEvent = (e: GCalBusyEvent) =>
      e.id === ev.id || (!!ev.recurringEventId && e.recurringEventId === ev.recurringEventId && e.calendarId === ev.calendarId);
    const apply = (to: { calendarId: string; calendarName: string; calendarColor?: string }) =>
      setBusyEventsByDay(prev => {
        const next: Record<string, GCalBusyEvent[]> = {};
        for (const [dayId, events] of Object.entries(prev)) {
          next[dayId] = events.map(e => sameEvent(e) ? { ...e, ...to } : e);
        }
        return next;
      });
    apply({ calendarId, calendarName, calendarColor });
    moveCalendarEvent(ev.calendarId, ev.recurringEventId ?? ev.id, calendarId)
      .catch(err => {
        // Previously the error was only logged: the block showed the new
        // calendar but Google kept the old one, so it "came back" on refresh.
        console.error('[App] failed to move busy event to new calendar:', err);
        apply({ calendarId: ev.calendarId, calendarName: real?.summary ?? ev.calendarName, calendarColor: real?.backgroundColor ?? ev.calendarColor });
        const msg = String(err?.message ?? err);
        // Someone else's invitation: Google refuses, so file it here only.
        if (cal && /organizer|forbidden|permission|writer/i.test(msg)) {
          setCalendarOverrides(setCalendarOverride(ev, cal));
          return;
        }
        alert(/failed to fetch|networkerror|load failed/i.test(msg)
          ? 'אין חיבור לאינטרנט, האירוע נשאר ביומן הקודם. אפשר לנסות שוב כשהחיבור יחזור.'
          : `העברת האירוע ליומן אחר נכשלה: ${msg}`);
      });
  }, [calendars]);

  // Ends a weekly series from the current week onward: copies already
  // auto-created in later weeks are removed (with their Calendar events),
  // past weeks keep their copies as plain tasks (history), and a tombstone stops the
  // auto-populate effect from bringing it back. The current week's copy is
  // removed on delete, or kept as a plain one-off task when just toggled off.
  const stopWeeklySeries = useCallback((recurId: string, removeCurrent: boolean) => {
    const futureIds: string[] = [];
    Object.entries(storageData.tasksByWeek).forEach(([wk, wkTasks]) => {
      if (wk <= weekKey) return;
      wkTasks.forEach(t => { if (t.recurId === recurId) futureIds.push(t.id); });
    });
    const currentCopy = (storageData.tasksByWeek[weekKey] ?? []).find(t => t.recurId === recurId);
    removeSyncedEvents([...futureIds, ...(removeCurrent && currentCopy ? [currentCopy.id] : [])]);
    const key = `weekly:${recurId}`;
    setStorageData(prev => ({
      ...prev,
      tasksByWeek: Object.fromEntries(
        Object.entries(prev.tasksByWeek).map(([wk, wkTasks]) => [
          wk,
          wk > weekKey || (wk === weekKey && removeCurrent)
            ? wkTasks.filter(t => t.recurId !== recurId)
            : wkTasks.map(t => t.recurId === recurId ? { ...t, isWeekly: false, recurId: undefined } : t),
        ]),
      ),
      deletedRecurringKeys: prev.deletedRecurringKeys.includes(key)
        ? prev.deletedRecurringKeys
        : [...prev.deletedRecurringKeys, key],
    }));
  }, [storageData.tasksByWeek, weekKey, setStorageData, removeSyncedEvents]);

  const deleteTask = useCallback((id: string) => {
    const realId = getRealId(id);
    const task = tasks.find(t => t.id === realId);
    if (!task) return;
    if (task.startTime) {
      // A daily task has one copy per week, each with its own Google events;
      // removing only this week's left the other weeks' events in Google,
      // where they came back as plain blocks ("I deleted it and it's back").
      const copyIds = task.isDaily
        ? Object.values(storageData.tasksByWeek).flat()
          .filter(t => t.isDaily && t.content === task.content && t.dayId === task.dayId)
          .map(t => t.id)
        : [realId];
      if (!copyIds.includes(realId)) copyIds.push(realId);
      const keys = task.isDaily ? copyIds.flatMap(cid => DAYS.map(d => `${cid}_${d.id}`)) : [realId];
      removeSyncedEvents(keys);
    }
    if (task.isWeekly && task.recurId) {
      stopWeeklySeries(task.recurId, true);
    } else if (task.isDaily) {
      // A recurring task is stored as one copy per week (same content+dayId,
      // the identity key the auto-populate effect above matches on). Deleting
      // only the current week's copy left every other week's copy in place,
      // so the very next time that effect ran it treated the task as "missing
      // from this week" and silently re-added it — the task could never
      // actually be deleted. Removing every week's copy at once fixes that.
      const key = `${task.content}|${task.dayId}`;
      setStorageData(prev => ({
        ...prev,
        tasksByWeek: Object.fromEntries(
          Object.entries(prev.tasksByWeek).map(([wk, wkTasks]) => [
            wk,
            wkTasks.filter(t => !(t.isDaily && t.content === task.content && t.dayId === task.dayId)),
          ]),
        ),
        // Belt-and-suspenders on top of the cross-week removal above: even if
        // some copy is missed (edited content, a race with another tab, a
        // week not yet loaded), the auto-populate effect will refuse to
        // resurrect this exact key until it's explicitly re-created.
        deletedRecurringKeys: prev.deletedRecurringKeys.includes(key)
          ? prev.deletedRecurringKeys
          : [...prev.deletedRecurringKeys, key],
      }));
    } else {
      setTasks(prev => prev.filter(t => t.id !== realId));
    }
  }, [tasks, storageData.tasksByWeek, setTasks, setStorageData, removeSyncedEvents, stopWeeklySeries]);

  // Duplicates onto the same day/time as a one-off (not recurring, even if the
  // original is isDaily) — it lands stacked side by side with the original
  // and can be dragged wherever it actually belongs from there.
  const duplicateTask = useCallback((id: string) => {
    const realId = getRealId(id);
    const task = tasks.find(t => t.id === realId);
    if (!task) return;
    const newId = genId();
    setTasks(prev => [...prev, {
      ...task, id: newId, isDaily: false, dailyStatuses: undefined, isWeekly: false, recurId: undefined, sortOrder: prev.length,
    }]);
    if (task.startTime) {
      const dayIndex = DAYS.findIndex(d => d.id === task.dayId);
      syncTaskToCalendar(newId, task.content, dayIndex, task.startTime, task.durationMinutes ?? 30, task.calendarId);
    }
  }, [tasks, setTasks, syncTaskToCalendar]);

  const cycleStatus = useCallback((id: string) => {
    const parts = id.split('_');
    if (parts.length > 1 && (DAY_IDS as string[]).includes(parts[parts.length - 1])) {
      const dayId = parts[parts.length - 1];
      const realId = parts.slice(0, -1).join('_');
      setTasks(prev => prev.map(t => {
        if (t.id !== realId || !t.isDaily) return t;
        // 'none' by default, NOT t.status — see DayListView's tasksByDay
        // for why a daily task's shared `status` field must never leak
        // into a specific day's computation.
        const cur = t.dailyStatuses?.[dayId] ?? 'none';
        return { ...t, dailyStatuses: { ...t.dailyStatuses, [dayId]: nextStatus(cur) } };
      }));
      return;
    }
    setTasks(prev => prev.map(t => t.id === id ? { ...t, status: nextStatus(t.status) } : t));
  }, [setTasks]);

  // Toggling isDaily changes which sync-key scheme the task's calendar events
  // live under (single `realId` key for a one-off task vs. one `realId_dayId`
  // key per day for a daily task) — flip the flag and migrate the synced
  // events to match, otherwise the old key's event is orphaned (and reappears
  // as a duplicate "busy" block) while the new keys never get created.
  const toggleDaily = useCallback((id: string) => {
    const realId = getRealId(id);
    const task = tasks.find(t => t.id === realId);
    if (!task) return;
    const turningOn = !task.isDaily;
    if (turningOn && task.isWeekly && task.recurId) stopWeeklySeries(task.recurId, false);
    setTasks(prev => prev.map(t => t.id === realId ? { ...t, isDaily: turningOn } : t));
    if (turningOn) {
      // The user explicitly wants this content+day recurring again — lift
      // any earlier tombstone so the auto-populate effect is allowed to
      // propagate it to other weeks instead of silently ignoring it forever.
      const key = `${task.content}|${task.dayId}`;
      setStorageData(prev => ({
        ...prev,
        deletedRecurringKeys: prev.deletedRecurringKeys.filter(k => k !== key),
      }));
    }
    if (!task.startTime) return;

    const duration = task.durationMinutes ?? 30;
    if (turningOn) {
      removeSyncedEvents([realId]);
      DAYS.forEach((d, idx) => {
        syncTaskToCalendar(`${realId}_${d.id}`, task.content, idx, timeOnDay({ ...task, isDaily: true }, d.id)!, duration, task.calendarId);
      });
    } else {
      removeSyncedEvents(DAYS.map(d => `${realId}_${d.id}`));
      const dayIndex = DAYS.findIndex(d => d.id === task.dayId);
      syncTaskToCalendar(realId, task.content, dayIndex, task.startTime!, duration, task.calendarId);
    }
  }, [tasks, setTasks, setStorageData, removeSyncedEvents, syncTaskToCalendar, stopWeeklySeries]);

  const toggleWeekly = useCallback((id: string) => {
    const realId = getRealId(id);
    const task = tasks.find(t => t.id === realId);
    if (!task) return;
    if (task.isWeekly && task.recurId) {
      stopWeeklySeries(task.recurId, false);
      return;
    }
    // Weekly and daily are mutually exclusive — switching from daily goes
    // through toggleDaily so its per-day Calendar events get migrated back.
    if (task.isDaily) toggleDaily(id);
    const recurId = genId();
    setTasks(prev => prev.map(t => t.id === realId ? { ...t, isWeekly: true, recurId, isDaily: false } : t));
  }, [tasks, setTasks, stopWeeklySeries, toggleDaily]);

  const setTaskColor = useCallback((id: string, color: TaskColor) => {
    const realId = getRealId(id);
    setTasks(prev => prev.map(t => t.id === realId ? { ...t, color } : t));
  }, [setTasks]);

  const editTaskNow = useCallback((id: string, updates: { content?: string; startTime?: string; durationMinutes?: number }) => {
    const realId = getRealId(id);
    const task = tasks.find(t => t.id === realId);
    if (!task) return;
    const newContent = updates.content?.trim() || task.content;
    // A daily task edited from one day's block: a new time applies to that
    // day only (her ask, R-238); title and length still apply to every day.
    const editedDay = task.isDaily && id !== realId ? id.slice(realId.length + 1) : null;
    const dayTimeChanged = !!editedDay && !!updates.startTime && updates.startTime !== timeOnDay(task, editedDay);
    const newDailyTimes = dayTimeChanged
      ? (() => {
          const next = { ...(task.dailyTimes ?? {}) };
          if (updates.startTime === task.startTime) delete next[editedDay!];
          else next[editedDay!] = updates.startTime!;
          return next;
        })()
      : task.dailyTimes;
    const newStartTime = editedDay ? task.startTime : (updates.startTime ?? task.startTime);
    // Start, end and title are saved together. Before, the end time went
    // through a separate resize call that still held the old start and
    // title, and could send Google the old values right after the new ones.
    const newDuration = updates.durationMinutes ?? task.durationMinutes;

    if (task.isDaily) {
      // A daily task is stored as one copy per week, matched across weeks by
      // content+dayId (see the auto-populate effect above and deleteTask's
      // same cross-week sweep). Updating only the current week's copy left
      // the old content/time behind in every other week's copy — the
      // auto-populate effect then saw the *old* key as missing from this
      // week (which now only had the *new* key) and silently re-added a
      // stale duplicate right back in, which is exactly what looked like
      // "renaming duplicates the event." Updating every week's copy at once
      // keeps the auto-populate effect from ever seeing two different keys
      // for what is conceptually the same recurring task.
      const oldKey = `${task.content}|${task.dayId}`;
      setStorageData(prev => ({
        ...prev,
        tasksByWeek: Object.fromEntries(
          Object.entries(prev.tasksByWeek).map(([wk, wkTasks]) => [
            wk,
            wkTasks.map(t =>
              t.isDaily && `${t.content}|${t.dayId}` === oldKey
                ? { ...t, content: newContent, startTime: newStartTime, durationMinutes: newDuration, dailyTimes: newDailyTimes }
                : t,
            ),
          ]),
        ),
      }));
    } else {
      setTasks(prev => prev.map(t => t.id === realId ? { ...t, content: newContent, startTime: newStartTime, durationMinutes: newDuration } : t));
    }

    if (!newStartTime) return;
    const duration = newDuration ?? 30;
    if (task.isDaily) {
      const updated = { ...task, startTime: newStartTime, dailyTimes: newDailyTimes };
      DAYS.forEach((d, idx) => {
        syncTaskToCalendar(`${realId}_${d.id}`, newContent, idx, timeOnDay(updated, d.id)!, duration, task.calendarId);
      });
    } else {
      const dayIndex = DAYS.findIndex(d => d.id === task.dayId);
      syncTaskToCalendar(realId, newContent, dayIndex, newStartTime, duration, task.calendarId);
    }
  }, [tasks, setTasks, setStorageData, syncTaskToCalendar]);
  const editTaskNowRef = useRef(editTaskNow);
  editTaskNowRef.current = editTaskNow;

  // A title she edits in Hebrew is translated before it is saved, so the block
  // itself turns English, not only the Google copy (her rule; 9.12).
  const editTask = useCallback(async (id: string, updates: { content?: string; startTime?: string; durationMinutes?: number }) => {
    const content = updates.content?.trim();
    if (content && /[\u0590-\u05FF]/.test(content)) {
      const en = await translateText(content);
      editTaskNowRef.current(id, { ...updates, content: en });
    } else {
      editTaskNow(id, updates);
    }
  }, [editTaskNow]);

  // Old tasks still saved in Hebrew are translated once (block and Google copy), so
  // nothing on the planner stays in Hebrew (her rule; 10.12).
  const translatedOnceRef = useRef(new Set<string>());
  useEffect(() => {
    for (const t of tasks) {
      if (!t.content || !/[\u0590-\u05FF]/.test(t.content) || translatedOnceRef.current.has(t.id)) continue;
      translatedOnceRef.current.add(t.id);
      translateText(t.content).then(en => { if (en && en !== t.content) editTaskNowRef.current(t.id, { content: en }); });
    }
  }, [tasks]);

  const resizeTask = useCallback((id: string, durationMinutes: number) => {
    const realId = getRealId(id);
    const task = tasks.find(t => t.id === realId);
    if (!task) return;
    setTasks(prev => prev.map(t => t.id === realId ? { ...t, durationMinutes } : t));
    if (!task.startTime) return;
    if (task.isDaily) {
      DAYS.forEach((d, idx) => {
        syncTaskToCalendar(`${realId}_${d.id}`, task.content, idx, timeOnDay(task, d.id)!, durationMinutes, task.calendarId);
      });
    } else {
      const dayIndex = DAYS.findIndex(d => d.id === task.dayId);
      syncTaskToCalendar(realId, task.content, dayIndex, task.startTime!, durationMinutes, task.calendarId);
    }
  }, [tasks, setTasks, syncTaskToCalendar]);

  // Move a scheduled task to a different Google Calendar — deletes the old event
  // (if any) and recreates it on the newly chosen calendar, since Calendar's API
  // has no simple "reassign calendar" call for an existing event.
  const setTaskCalendar = useCallback(async (id: string, calendarId: string) => {
    const realId = getRealId(id);
    const task = tasks.find(t => t.id === realId);
    if (!task) return;
    setTasks(prev => prev.map(t => t.id === realId ? { ...t, calendarId } : t));
    if (!task.startTime || !gcalConnected) return;

    const duration = task.durationMinutes ?? 30;
    const calendarName = calendars.find(c => c.id === calendarId)?.summary ?? '';
    const keys = task.isDaily ? DAYS.map(d => `${realId}_${d.id}`) : [realId];

    for (const key of keys) {
      const dayId = task.isDaily ? key.slice(realId.length + 1) : task.dayId;
      const dayIndex = DAYS.findIndex(d => d.id === dayId);
      const startDateTime = formatLocalDateTime(weekStart, dayIndex, timeOnDay(task, dayId)!);
      const existing = syncedEvents[key];
      try {
        if (existing) await deleteCalendarEvent(existing.calendarId, existing.eventId);
        const event = await createCalendarEvent(calendarId, task.content, startDateTime, '', duration);
        const info: SyncedEventInfo = {
          eventId: event.id, calendarId, calendarName,
          htmlLink: event.htmlLink, syncedAt: new Date().toISOString(),
        };
        saveSyncedEvent(key, info);
        setSyncedEvents(prev => ({ ...prev, [key]: info }));
      } catch (err: any) {
        console.error('[App] failed to move task to new calendar:', key, err);
        alert(`העברת המשימה ליומן אחר נכשלה: ${err?.message ?? err}`);
        return;
      }
    }
  }, [tasks, setTasks, syncedEvents, calendars, gcalConnected, weekStart]);

  const splitTask = useCallback((id: string) => {
    const realId = getRealId(id);
    const task = tasks.find(t => t.id === realId);
    if (!task) return;
    const partsStr = prompt('How many parts to split into?', '3');
    if (!partsStr) return;
    const count = parseInt(partsStr);
    if (isNaN(count) || count < 2 || count > 10) return;
    if (task.startTime) {
      const keys = task.isDaily ? DAYS.map(d => `${realId}_${d.id}`) : [realId];
      removeSyncedEvents(keys);
    }
    const newTasks: Task[] = Array.from({ length: count }, (_, i) => ({
      id: genId(), content: `${task.content} (${i + 1}/${count})`,
      status: 'none' as const, color: task.color,
      dayId: DAYS[i % DAYS.length]?.id ?? task.dayId, isDaily: false, sortOrder: i,
    }));
    setTasks(prev => [...prev.filter(t => t.id !== realId), ...newTasks]);
  }, [tasks, setTasks, removeSyncedEvents]);

  const addLibraryTask = useCallback((t: LibraryTask) => setLibraryTasks(prev => [t, ...prev]), [setLibraryTasks]);
  // Her ask (R-2147): "Travel time" at the top of the library. Fixed id, so
  // cloud sync merges it instead of adding a copy per device; added once.
  useEffect(() => {
    const FLAG = 'lib:travel-time-added';
    try { if (localStorage.getItem(FLAG)) return; localStorage.setItem(FLAG, '1'); } catch { return; }
    setLibraryTasks(prev => prev.some(t => t.id === 'travel-time' || t.content.trim().toLowerCase() === 'travel time')
      ? prev : [{ id: 'travel-time', content: 'Travel time', durationMinutes: 90 }, ...prev]);
  }, [setLibraryTasks]);
  // Her ask (R-2147): a Punct development & ongoing tasks block in the library, on the PUNCT calendar.
  useEffect(() => {
    const FLAG = 'lib:punct-dev-added';
    try { if (localStorage.getItem(FLAG)) return; localStorage.setItem(FLAG, '1'); } catch { return; }
    setLibraryTasks(prev => prev.some(t => t.id === 'punct-dev-ongoing')
      ? prev : [{ id: 'punct-dev-ongoing', content: 'Punct // Development & ongoing tasks', durationMinutes: 60, calendarName: 'PUNCT' }, ...prev]);
  }, [setLibraryTasks]);
  // Travel time is an hour and a half (her ask); fixes the copy added before that.
  useEffect(() => {
    const FLAG = 'lib:travel-time-90';
    try { if (localStorage.getItem(FLAG)) return; localStorage.setItem(FLAG, '1'); } catch { return; }
    setLibraryTasks(prev => prev.map(t => t.id === 'travel-time' && !t.durationMinutes ? { ...t, durationMinutes: 90 } : t));
  }, [setLibraryTasks]);
  const deleteLibraryTask = useCallback((id: string) => setLibraryTasks(prev => prev.filter(t => t.id !== id)), [setLibraryTasks]);
  const setLibraryTaskColor = useCallback((id: string, color: TaskColor) => setLibraryTasks(prev => prev.map(t => t.id === id ? { ...t, color } : t)), [setLibraryTasks]);
  const setLibraryTaskDuration = useCallback((id: string, durationMinutes: number | undefined) => setLibraryTasks(prev => prev.map(t => t.id === id ? { ...t, durationMinutes } : t)), [setLibraryTasks]);

  const addGoal = useCallback((name: string, target: number) => {
    setGoals(prev => [...prev, { id: genId(), name, targetCount: target }]);
  }, [setGoals]);
  const deleteGoal = useCallback((id: string) => {
    setGoals(prev => prev.filter(g => g.id !== id));
  }, [setGoals]);

  const addDailyGoal = useCallback((name: string) => {
    setDailyGoalNames(prev => [...prev, { id: genId(), name }]);
  }, [setDailyGoalNames]);
  const deleteDailyGoal = useCallback((id: string) => {
    setDailyGoalNames(prev => prev.filter(g => g.id !== id));
  }, [setDailyGoalNames]);
  const toggleDailyGoalDay = useCallback((goalId: string, dayId: string) => {
    setDailyGoalDoneForWeek(prev => ({
      ...prev,
      [goalId]: { ...prev[goalId], [dayId]: !prev[goalId]?.[dayId] },
    }));
  }, [setDailyGoalDoneForWeek]);

  const navigateWeek = (dir: number) => setWeekStart(prev => {
    const d = new Date(prev); d.setDate(d.getDate() + dir * 7); return d;
  });

  // Keyboard shortcuts like Google Calendar (R-1302): t = today, j/k or ←/→ =
  // next/previous week (day in Day view), d = Day view, w = Week view,
  // l = List. Ignored while typing in a box or with a modifier key held.
  const shortcutsRef = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcutsRef.current = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    if (document.querySelector('[role="dialog"]')) return;
    const step = (dir: number) => (plannerView === 'day' ? navigateDay(dir) : navigateWeek(dir));
    switch (e.key) {
      case 't': case 'T': goToToday(); break;
      case 'j': case 'J': case 'ArrowRight': step(1); break;
      case 'k': case 'K': case 'ArrowLeft': step(-1); break;
      case 'd': case 'D': switchToDayView(); break;
      case 'w': case 'W': setPlannerView('calendar'); break;
      case 'l': case 'L': setPlannerView('list'); break;
      default: return;
    }
    e.preventDefault();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => shortcutsRef.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ── Drag & drop: bank ↔ time grid ────────────────────────────────────────

  const handleDragStart = (e: DragStartEvent) => setActiveId(e.active.id as string);

  const handleDragEnd = useCallback((e: DragEndEvent) => {
    const { active, over } = e;
    setActiveId(null);
    if (!over) return;
    const aid = active.id as string;
    const overId = over.id as string;

    // Same rule as clicking an empty slot: a drop into a half-hour slot that
    // another event ends partway into (08:45, in the 08:30 slot) starts right
    // after it instead of overlapping it. The item being dragged is skipped
    // so its own old end time doesn't count.
    const dropSlot = (() => {
      const slot = parseSlotId(overId);
      if (!slot) return null;
      const draggedId = aid.startsWith('busy_') ? aid.slice('busy_'.length) : getRealId(aid);
      const toMin = (d: Date) => d.getHours() * 60 + d.getMinutes();
      const ends = [
        ...(scheduledTasksByDay[slot.dayId] ?? [])
          .filter(t => getRealId(t.id) !== draggedId)
          .map(t => timeToMinutes(t.startTime!) + (t.durationMinutes ?? 30)),
        ...(busyEventsByDay[slot.dayId] ?? [])
          .filter(ev => ev.id !== draggedId)
          .map(ev => toMin(new Date(ev.end))),
      ];
      return { dayId: slot.dayId, time: startAfterEndsIn(slot.time, ends) };
    })();

    // A read-only Google Calendar block dragged to a new slot: reschedule the
    // real event directly (no local Task record involved) and move it to the
    // new day bucket optimistically so the UI updates without waiting for
    // the next weekly refetch.
    if (aid.startsWith('busy_')) {
      const evId = aid.slice('busy_'.length);
      const found = Object.values(busyEventsByDay).flat().find(e => e.id === evId);
      if (!found) return;
      const slot = dropSlot;
      if (!slot) return;
      const { dayId, time } = slot;
      const dayIndex = DAYS.findIndex(d => d.id === dayId);
      const duration = Math.max(15, Math.round((new Date(found.end).getTime() - new Date(found.start).getTime()) / 60_000));
      const startDateTime = formatLocalDateTime(weekStart, dayIndex, time);
      const newStart = new Date(startDateTime);
      const newEnd = new Date(newStart.getTime() + duration * 60_000);
      const place = (ev: GCalBusyEvent, toDay: string) => setBusyEventsByDay(prev => {
        const next: Record<string, GCalBusyEvent[]> = {};
        for (const [dId, evs] of Object.entries(prev)) next[dId] = evs.filter(e => e.id !== evId);
        (next[toDay] ??= []).push(ev);
        return next;
      });
      const fromDay = Object.entries(busyEventsByDay).find(([, evs]) => evs.some(e => e.id === evId))?.[0] ?? dayId;
      place({ ...found, start: newStart.toISOString(), end: newEnd.toISOString() }, dayId);
      updateCalendarEvent(found.calendarId, found.id, startDateTime, duration)
        .catch(err => {
          // Before, only logged: the block sat in its new place while Google
          // kept the old time, and it jumped back on the next refresh.
          console.error('[App] failed to reschedule busy event:', err);
          place(found, fromDay);
          alert(`הזזת האירוע ביומן נכשלה: ${err?.message ?? err}`);
        });
      return;
    }

    // Library template dropped: create a new task, scheduled if dropped on a slot.
    const lib = libraryTasks.find(lt => lt.id === aid);
    if (lib) {
      const slot = dropSlot;
      const libCalendarId = lib.calendarId
        ?? (lib.calendarName ? calendars.find(c => c.summary.toLowerCase().includes(lib.calendarName!.toLowerCase()))?.id : undefined);
      const newId = genId();
      setTasks(prev => [...prev, {
        id: newId, content: lib.content, originalText: lib.originalText,
        status: 'none', color: lib.color ?? 'none',
        dayId: slot?.dayId ?? DAY_IDS[0], isDaily: false, sortOrder: 0,
        startTime: slot?.time,
        durationMinutes: lib.durationMinutes,
        calendarId: libCalendarId,
        // Dropped straight onto a grid slot == a plain calendar event, same as
        // the empty-slot quick-add path — not a to-do, so it shouldn't show up
        // in the Bank/List/Stats. A drop elsewhere (no slot) stays a real task.
        isCalendarOnly: !!slot,
      }]);
      if (slot) {
        const dayIndex = DAYS.findIndex(d => d.id === slot.dayId);
        syncTaskToCalendar(newId, lib.content, dayIndex, slot.time, lib.durationMinutes ?? 30, libCalendarId);
      }
      return;
    }

    const realAid = getRealId(aid);
    const task = tasks.find(t => t.id === realAid);
    if (!task) return;
    const duration = task.durationMinutes ?? 30;

    // Dropped back onto the bank: unschedule.
    if (overId === BANK_ID) {
      if (!task.startTime) return;
      const keys = task.isDaily ? DAYS.map(d => `${realAid}_${d.id}`) : [realAid];
      removeSyncedEvents(keys);
      // A grid-only event dropped on the bank becomes a real task, so it is
      // in the list and stats too, not only in the bank.
      setTasks(prev => prev.map(t => t.id === realAid ? { ...t, startTime: undefined, isCalendarOnly: false } : t));
      return;
    }

    // Dropped onto a time slot: schedule (or reschedule) + auto-sync.
    const slot = dropSlot;
    if (!slot) return;
    const { dayId, time } = slot;
    // One day's block of a scheduled daily task: move only that day (R-238).
    // The block keeps its own day; only its time changes.
    const draggedDay = task.isDaily && task.startTime && aid !== realAid ? aid.slice(realAid.length + 1) : null;
    if (draggedDay) {
      if (timeOnDay(task, draggedDay) === time) return; // no-op
      setTasks(prev => prev.map(t => {
        if (t.id !== realAid) return t;
        const dailyTimes = { ...(t.dailyTimes ?? {}) };
        if (time === t.startTime) delete dailyTimes[draggedDay];
        else dailyTimes[draggedDay] = time;
        return { ...t, dailyTimes };
      }));
      const idx = DAYS.findIndex(d => d.id === draggedDay);
      syncTaskToCalendar(`${realAid}_${draggedDay}`, task.content, idx, time, duration, task.calendarId);
      return;
    }

    if (task.startTime === time && !task.dailyTimes && (task.isDaily || task.dayId === dayId)) return; // no-op

    // Scheduling the whole task (from the bank) sets one time for every day.
    setTasks(prev => prev.map(t => t.id === realAid ? { ...t, dayId: t.isDaily ? t.dayId : dayId, startTime: time, dailyTimes: undefined } : t));

    if (task.isDaily) {
      DAYS.forEach((d, idx) => {
        syncTaskToCalendar(`${realAid}_${d.id}`, task.content, idx, time, duration, task.calendarId);
      });
    } else {
      const dayIndex = DAYS.findIndex(d => d.id === dayId);
      syncTaskToCalendar(realAid, task.content, dayIndex, time, duration, task.calendarId);
    }
  }, [libraryTasks, calendars, tasks, setTasks, removeSyncedEvents, syncTaskToCalendar, busyEventsByDay, scheduledTasksByDay, weekStart]);

  const activeTask = useMemo(() => {
    if (!activeId) return null;
    for (const dayTasks of Object.values(scheduledTasksByDay)) {
      const found = dayTasks.find(t => t.id === activeId);
      if (found) return found;
    }
    return tasks.find(t => t.id === activeId) ?? null;
  }, [activeId, scheduledTasksByDay, tasks]);

  const activeBusyEvent = useMemo(() => {
    if (!activeId || !activeId.startsWith('busy_')) return null;
    const evId = activeId.slice('busy_'.length);
    return Object.values(busyEventsByDay).flat().find(e => e.id === evId) ?? null;
  }, [activeId, busyEventsByDay]);

  const activeLib = activeId ? libraryTasks.find(lt => lt.id === activeId) : null;

  // ── Google Calendar side panel (R-2147) ─────────────────────────────────
  // The extension's panel page relays two messages from calendar.google.com:
  // the week Google Calendar shows (the panel follows it, so its bank is that
  // week's bank), and a drop of a panel item on a day + time, which goes
  // through the same path as a drop on the planner's own grid.
  const panelDropRef = useRef<(p: PanelDragPayload, date: string, time: string) => string | null>(() => null);
  // How long the dropped block is, so the extension can show it on Google Calendar at once.
  const panelMinutes = (p: PanelDragPayload): number => p.kind === 'new' ? p.duration
    : p.kind === 'lib' ? (libraryTasks.find(l => l.id === p.id)?.durationMinutes ?? 30)
    : (tasks.find(t => t.id === getRealId(p.id))?.durationMinutes ?? 30);
  const panelMinutesRef = useRef(panelMinutes);
  panelMinutesRef.current = panelMinutes;
  // Whether the drop will wait for her to pick a calendar in the panel.
  const panelNeedsAsk = (p: PanelDragPayload): boolean => {
    if (calendars.length <= 1) return false;
    if (p.kind === 'lib') { const l = libraryTasks.find(x => x.id === p.id); if (l?.calendarId || l?.calendarName) return false; }
    if (p.kind === 'task') { const t = tasks.find(x => x.id === getRealId(p.id)); if (t?.calendarId) return false; }
    return !resolveLearnedOrRuleMatch(p.title, calendars, learnedCalendarKeywords);
  };
  const panelNeedsAskRef = useRef(panelNeedsAsk);
  panelNeedsAskRef.current = panelNeedsAsk;
  panelDropRef.current = (p, date, time) => {
    if (!gcalConnected) return 'Google Calendar is not connected in the planner.';
    const d = new Date(`${date}T00:00:00`);
    if (Number.isNaN(d.getTime()) || !/^\d{2}:\d{2}$/.test(time)) return 'Could not read the day or time.';
    if (getWeekKey(getWeekSunday(d)) !== weekKey) return 'Drop it on the week shown in the panel.';
    // One drop books once, even if two panels (two windows) both got it (R-2147).
    const dropKey = `${p.kind}:${'id' in p ? p.id : p.title}:${date}:${time}`;
    try {
      const last = JSON.parse(localStorage.getItem('panel:last-drop') ?? 'null');
      if (last && last.key === dropKey && Date.now() - last.at < 10000) return null;
      localStorage.setItem('panel:last-drop', JSON.stringify({ key: dropKey, at: Date.now() }));
    } catch { /* storage blocked: book anyway */ }
    const dayId = DAY_INDEX_TO_ID[d.getDay()];
    if (p.kind === 'new') { void addScheduledTask(dayId, time, p.title, p.duration); return null; }
    const known = p.kind === 'lib' ? libraryTasks.some(l => l.id === p.id) : tasks.some(t => t.id === getRealId(p.id));
    if (!known) return 'That item is no longer in the panel.';
    handleDragEnd({ active: { id: p.id }, over: { id: slotId(dayId, time) } } as unknown as DragEndEvent);
    return null;
  };
  useEffect(() => {
    if (!panel) return;
    const onMsg = (e: MessageEvent) => {
      if (e.source !== window.parent || !/^chrome-extension:\/\//.test(e.origin)) return;
      const m = e.data as { type?: string; reqId?: string; date?: string; time?: string; payload?: PanelDragPayload };
      if (m?.type === 'wtm-week' && m.date) {
        const d = new Date(`${m.date}T00:00:00`);
        if (!Number.isNaN(d.getTime())) setWeekStart(getWeekSunday(d));
      } else if (m?.type === 'wtm-drop' && m.payload && m.date && m.time) {
        const error = panelDropRef.current(m.payload, m.date, m.time);
        (e.source as Window).postMessage({ type: 'wtm-drop-result', reqId: m.reqId, ok: !error, error, minutes: error ? undefined : panelMinutesRef.current(m.payload), ask: !error && panelNeedsAskRef.current(m.payload) }, e.origin);
      }
    };
    window.addEventListener('message', onMsg);
    window.parent.postMessage({ type: 'wtm-panel-ready' }, '*');
    return () => window.removeEventListener('message', onMsg);
  }, [panel]);

  if (panel) {
    return (
      <CalendarSidePanel
        bankTasks={bankTasksForPanel}
        libraryTasks={libraryTasks}
        weekLabel={getWeekRange(weekStart)}
        gcalConnected={gcalConnected}
        onAddTask={addUnscheduledTask}
        onAddLibraryTask={async text => {
          const content = await translateText(text);
          addLibraryTask({ id: Math.random().toString(36).slice(2, 11), content, originalText: /[\u0590-\u05FF]/.test(text) ? text : undefined });
        }}
        notices={pendingCalendarAsk && (
          <div className="mx-3 mb-2 px-3 py-2.5 bg-primary/10 rounded-xl text-xs flex flex-col gap-2">
            <span className="break-words text-foreground/80" dir="auto">
              Which calendar should <span className="font-semibold" dir="auto">"{pendingCalendarAsk.content}"</span> go to?
            </span>
            <div className="flex flex-wrap gap-1.5">
              {calendarsByUse.map(cal => (
                <button key={cal.id} onClick={() => resolvePendingCalendarAsk(cal.id)}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-card border border-border hover:border-primary/40 transition-base">
                  <span className="shrink-0 w-2 h-2 rounded-full" style={{ backgroundColor: cal.backgroundColor ?? '#999' }} />
                  <English text={cal.summary} />
                </button>
              ))}
              <button onClick={skipPendingCalendarAsk} className="px-2.5 py-1 rounded-lg text-[11px] text-muted-foreground hover:text-foreground">Default</button>
            </div>
          </div>
        )}
      />
    );
  }

  return (
    <div className="h-screen app-bg text-foreground font-sans flex flex-col overflow-hidden">
      <div className="shrink-0">
        <WelcomeBanner
          name="Maayan"
          active={plannerView === 'list' ? 'tasks' : 'calendar'}
          onTasks={() => setPlannerView('list')}
          onCalendar={() => setPlannerView('calendar')}
          onProgress={onNavigateGantt}
        />
      </div>

      <header className="px-8 py-3.5 border-b border-border shrink-0">
        {/* Wraps onto two rows on a phone instead of running off the screen (R-1302). */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <div className="flex items-center gap-2">
              <button onClick={() => (plannerView === 'day' ? navigateDay(-1) : navigateWeek(-1))} aria-label={plannerView === 'day' ? 'Previous day' : 'Previous week'} className="w-10 h-10 flex items-center justify-center border border-input text-foreground hover:bg-muted transition-base">
                <ChevronLeft size={16} />
              </button>
              <button onClick={() => (plannerView === 'day' ? navigateDay(1) : navigateWeek(1))} aria-label={plannerView === 'day' ? 'Next day' : 'Next week'} className="w-10 h-10 flex items-center justify-center border border-input text-foreground hover:bg-muted transition-base">
                <ChevronRight size={16} />
              </button>
              {plannerView === 'day' ? (
                <button
                  onClick={goToToday}
                  disabled={isCurrentWeek && selectedDayId === todayDayId}
                  className="h-10 px-5 text-[13px] font-medium border border-input text-foreground hover:bg-muted transition-base disabled:opacity-40"
                >Today</button>
              ) : (
                <button
                  onClick={() => setWeekStart(currentWeekSunday)}
                  disabled={isCurrentWeek}
                  className="h-10 px-5 text-[13px] font-medium border border-input text-foreground hover:bg-muted transition-base disabled:opacity-40"
                >Today</button>
              )}
            </div>
            <p className="flex items-baseline gap-3 min-w-0">
              <span className="font-display text-[30px] leading-none font-medium text-foreground">
                {plannerView === 'day' ? `${DAYS[selectedDayIndex]?.label ?? ''}` : getMonthYear(weekStart)}
              </span>
              <span className="text-[13px] text-muted-foreground">
                {plannerView === 'day' ? formatDayDate(weekStart, selectedDayIndex) : getWeekRange(weekStart)}
              </span>
            </p>
          </div>
          <div className="flex-1" />

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center border border-input">
              {([
                ['calendar', 'Week', CalendarRange, () => setPlannerView('calendar')],
                ['day', 'Day', Calendar, switchToDayView],
                ['list', 'List', LayoutList, () => setPlannerView('list')],
              ] as const).map(([view, label, Icon, onClick]) => (
                <button
                  key={view}
                  onClick={onClick}
                  aria-pressed={plannerView === view}
                  className={`flex items-center gap-1.5 h-10 px-6 text-[13px] font-medium transition-base ${
                    plannerView === view ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span>{label}</span>
                </button>
              ))}
            </div>
            {isConfigured() && (
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${gcalConnected ? (gcalSyncError ? 'bg-destructive' : 'bg-[hsl(var(--status-green))]') : 'bg-muted-foreground/30'}`}
                role="status"
                title={gcalConnected
                  ? `Google Calendar: ${calendars.length} calendar${calendars.length === 1 ? '' : 's'}, ${busyEventCount} event${busyEventCount === 1 ? '' : 's'} this week`
                  : 'Google Calendar not connected'}
              />
            )}
            {/* R-825: round refresh button, reloads the app (picks up a new version and re-syncs). */}
            <button
              onClick={() => window.location.reload()}
              aria-label="Refresh"
              title="Refresh"
              className="flex items-center justify-center w-10 h-10 rounded-full bg-muted text-foreground/80 hover:text-foreground hover:bg-accent transition-base"
            >
              <RotateCw size={17} />
            </button>
            <div ref={moreRef} className="relative">
              <button
                onClick={() => setMoreOpen(o => !o)}
                aria-label="More actions"
                aria-expanded={moreOpen}
                className="flex items-center justify-center w-10 h-10 rounded-xl text-foreground/70 hover:text-foreground hover:bg-muted transition-base"
              >
                <MoreHorizontal size={18} />
              </button>
              {moreOpen && (
                <div className="absolute right-0 top-full mt-1.5 z-[150] w-60 bg-card rounded-xl shadow-overlay border border-border p-1.5 flex flex-col gap-0.5">
                  <div className="px-1.5 py-1"><CloudSyncButton /></div>
                  {gcalConnected && calendars.length > 0 && (
                    <button onClick={() => { setMoreOpen(false); setShowCalendarKeywords(true); }} className="flex items-center gap-2 w-full min-h-[40px] px-3 text-[13px] text-left text-foreground/85 hover:bg-muted rounded-lg transition-base">
                      <Tags size={14} /> Calendar keywords
                    </button>
                  )}
                  {isConfigured() && (gcalConnected ? (
                    <button onClick={() => { setMoreOpen(false); handleDisconnectCalendar(); }} className="flex items-center gap-2 w-full min-h-[40px] px-3 text-[13px] text-left text-foreground/85 hover:bg-muted rounded-lg transition-base">
                      <Unlink size={14} /> Disconnect calendar
                    </button>
                  ) : (
                    <button onClick={() => { setMoreOpen(false); handleConnectCalendar(); }} className="flex items-center gap-2 w-full min-h-[40px] px-3 text-[13px] text-left text-foreground/85 hover:bg-muted rounded-lg transition-base">
                      <CalendarDays size={14} /> Connect calendar
                    </button>
                  ))}
                  {scheduledInViewedWeek.length > 0 && (
                    <button onClick={() => { setMoreOpen(false); openCleanup(); }} className="flex items-center gap-2 w-full min-h-[40px] px-3 text-[13px] text-left text-foreground/85 hover:bg-muted rounded-lg transition-base">
                      <Eraser size={14} /> Clean up week
                    </button>
                  )}
                  {gcalConnected && (
                    <button onClick={() => { setMoreOpen(false); translateWeekTitlesInGoogle(); }} className="flex items-center gap-2 w-full min-h-[40px] px-3 text-[13px] text-left text-foreground/85 hover:bg-muted rounded-lg transition-base">
                      <Languages size={14} /> English titles in Google
                    </button>
                  )}
                  <button onClick={() => { setMoreOpen(false); onNavigateAcademic(); }} className="flex items-center gap-2 w-full min-h-[40px] px-3 text-[13px] text-left text-foreground/85 hover:bg-muted rounded-lg transition-base">
                    <GraduationCap size={14} /> University Studies
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {gcalSyncError && (
        <div className="mx-4 mt-3 px-3 py-2 bg-[hsl(var(--status-red-bg))] text-destructive rounded-xl text-xs flex items-center gap-2 shrink-0">
          <AlertTriangle size={14} className="shrink-0" />
          <span className="flex-1 break-words" dir="auto">{gcalSyncError}</span>
          <button onClick={() => setGcalSyncError(null)} className="shrink-0 p-0.5 hover:opacity-70 transition-base">
            <X size={14} />
          </button>
        </div>
      )}

      {pendingCalendarAsk && (
        <div className="mx-4 mt-3 px-3 py-2.5 bg-primary/10 rounded-xl text-xs flex flex-col gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <Calendar size={14} className="shrink-0 text-primary" />
            <span className="flex-1 break-words text-foreground/80" dir="auto">
              Which calendar should <span className="font-semibold" dir="auto">"{pendingCalendarAsk.content}"</span> go to? I'll remember this for next time.
            </span>
            <button onClick={skipPendingCalendarAsk} className="shrink-0 p-0.5 text-muted-foreground/60 hover:text-foreground transition-base" title="Use the default calendar this once">
              <X size={14} />
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {calendarsByUse.map(cal => (
              <button
                key={cal.id}
                onClick={() => resolvePendingCalendarAsk(cal.id)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-card border border-border hover:border-primary/40 hover:shadow-sm-custom transition-base"
              >
                <span className="shrink-0 w-2 h-2 rounded-full" style={{ backgroundColor: cal.backgroundColor ?? '#999' }} />
                <English text={cal.summary} />
              </button>
            ))}
          </div>
        </div>
      )}


      <main className="flex-1 flex flex-col md:flex-row min-h-0 overflow-y-auto md:overflow-hidden">
        {plannerView === 'calendar' || plannerView === 'day' ? (
          <DndContext sensors={sensors} collisionDetection={pointerWithin}
            onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
            <div className="order-2 md:order-none w-full md:w-[250px] shrink-0 flex flex-col gap-6 md:overflow-y-auto py-6 pl-8 pr-[22px] md:border-r border-border scroll-thin">
              <StudyDeadlinesPanel onOpenStudies={onNavigateAcademic} />
              <TaskSidebarPanel
                tasks={bankTasksForPanel}
                onAddTask={addUnscheduledTask}
                onDelete={deleteTask}
                onCycleStatus={cycleStatus}
                onToggleDaily={toggleDaily} onToggleWeekly={toggleWeekly}
                onSetColor={setTaskColor}
                onSplitTask={splitTask}
                libraryTasks={libraryTasks}
                onAddLibraryTask={addLibraryTask}
                onDeleteLibraryTask={deleteLibraryTask}
                onSetLibraryColor={setLibraryTaskColor}
                onSetLibraryDuration={setLibraryTaskDuration}
              />
              <MyCalendarsPanel hidden={hiddenCategories} onToggle={toggleCategory} />
            </div>

            <div className="flex-1 flex flex-col min-h-[75vh] md:min-h-0 min-w-0 px-5">
              <WeekCalendarGrid
                days={plannerView === 'day'
                  ? [{ id: selectedDayId, label: DAYS[selectedDayIndex]?.label ?? '', date: formatDayDate(weekStart, selectedDayIndex) }]
                  : DAYS.map((d, i) => ({ id: d.id, label: d.label, date: formatDayDate(weekStart, i) }))}
                todayDayId={todayDayId}
                scheduledTasksByDay={gridTasksByDay}
                busyEventsByDay={visibleBusyEventsByDay}
                syncedTaskIds={syncedTaskIds}
                syncedEvents={syncedEvents}
                onDelete={deleteTask}
                onDuplicate={duplicateTask}
                onEdit={editTask}
                onSetColor={setTaskColor}
                onResize={resizeTask}
                calendars={calendarsByUse}
                onSetCalendar={setTaskCalendar}
                learnedCalendarKeywords={learnedCalendarKeywords}
                onDeleteBusyEvent={deleteBusyEvent}
                onResizeBusyEvent={resizeBusyEvent}
                onEditBusyEventTime={editBusyEventTime}
                onRenameBusyEvent={renameBusyEvent}
                onSetBusyEventCalendar={moveBusyEventCalendar}
                onQuickAdd={addScheduledTask}
              />
            </div>

            <DragOverlay dropAnimation={{ sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: '0.5' } } }) }}>
              {activeTask ? (
                <CalendarTaskBlock
                  task={activeTask} top={0} height={36} left="0" width="100%"
                  onDelete={deleteTask} onSetColor={setTaskColor}
                  isOverlay
                />
              ) : null}
              {activeLib ? <div className="px-4 py-2.5 bg-card rounded-xl shadow-overlay border border-primary/20 text-[13px] font-medium text-foreground">{activeLib.content}</div> : null}
              {activeBusyEvent ? (
                <GCalBusyBlock event={activeBusyEvent} top={0} height={36} left="0" width="100%" isOverlay />
              ) : null}
            </DragOverlay>
          </DndContext>
        ) : (
          <DayListView
            tasks={trackedTasks}
            weekStart={weekStart}
            todayDayId={todayDayId}
            setTasks={setTasks}
            onDelete={deleteTask}
            onCycleStatus={cycleStatus}
            onToggleDaily={toggleDaily} onToggleWeekly={toggleWeekly}
            onSetColor={setTaskColor}
            calendars={calendarsByUse}
            onSetCalendar={setTaskCalendar}
            syncedCalendarId={id => syncedEvents[id]?.calendarId}
            onSplitTask={splitTask}
            libraryTasks={libraryTasks}
            onAddLibraryTask={addLibraryTask}
            onDeleteLibraryTask={deleteLibraryTask}
            onSetLibraryColor={setLibraryTaskColor}
            onSetLibraryDuration={setLibraryTaskDuration}
            sidebarBefore={<StudyDeadlinesPanel onOpenStudies={onNavigateAcademic} />}
            sidebarAfter={<MyCalendarsPanel hidden={hiddenCategories} onToggle={toggleCategory} />}
          />
        )}
      </main>

      {cleanupSelection && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[100] bg-black/30 flex items-center justify-center p-4">
          <div ref={cleanupCardRef} className="bg-card rounded-2xl shadow-elevated w-full max-w-md max-h-[80vh] flex flex-col overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-3 border-b border-border">
              <Eraser size={14} className="text-primary" />
              <h3 className="flex-1 text-sm font-bold text-foreground">Clean up this week</h3>
              <button onClick={() => setCleanupSelection(null)} className="p-1 rounded-full text-muted-foreground/50 hover:text-foreground transition-base" aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <p className="px-4 pt-3 text-xs text-muted-foreground">
              Unchecked items stay as-is. Checked items get unscheduled (sent back to the bank, no time) — nothing is deleted.
            </p>
            <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-1.5">
              {scheduledInViewedWeek.map(t => {
                const dayLabel = DAYS.find(d => d.id === t.dayId)?.label ?? t.dayId;
                const checked = cleanupSelection.has(t.id);
                return (
                  <label key={t.id} className="flex items-center gap-2.5 px-2 py-2 rounded-lg hover:bg-muted/60 transition-base cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => setCleanupSelection(prev => {
                        const next = new Set(prev);
                        checked ? next.delete(t.id) : next.add(t.id);
                        return next;
                      })}
                      className="shrink-0"
                    />
                    <span className="flex-1 min-w-0 text-sm text-foreground truncate">{t.content}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{dayLabel} · {t.startTime}</span>
                  </label>
                );
              })}
            </div>
            <div className="flex gap-2 p-3 border-t border-border">
              <button
                onClick={applyCleanup}
                disabled={cleanupSelection.size === 0}
                className="flex-1 py-2 text-sm font-semibold bg-primary text-primary-foreground rounded-xl disabled:opacity-40 transition-base"
              >
                Unschedule {cleanupSelection.size} selected
              </button>
              <button onClick={() => setCleanupSelection(null)} className="px-4 py-2 text-sm text-muted-foreground hover:text-foreground rounded-xl transition-base">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}


      {showCalendarKeywords && (
        <CalendarKeywordsModal
          calendars={calendarsByUse}
          learnedKeywords={learnedCalendarKeywords}
          onAdd={learnCalendarKeyword}
          onRemove={removeCalendarKeyword}
          onClose={() => setShowCalendarKeywords(false)}
        />
      )}
    </div>
  );
}
