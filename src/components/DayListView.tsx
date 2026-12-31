import { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
  DndContext, closestCenter, KeyboardSensor, PointerSensor,
  useSensor, useSensors, DragOverlay, DragEndEvent, DragStartEvent, DragOverEvent,
  defaultDropAnimationSideEffects,
} from '@dnd-kit/core';
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { DayColumn } from './DayColumn';
import { TaskItem } from './TaskItem';
import { LibraryPanel } from './LibraryPanel';
import { DeadlineCard, deadlineOf } from './DeadlineCard';
import { ListCalendarTag } from './ListCalendarTag';
import { eventTag } from '@/lib/espresso';
import type { GCalCalendar } from '@/services/googleCalendar';
import { translateText } from '@/lib/translate';
import { DAYS, formatDayDate, timeOnDay } from '@/lib/task-types';
import { BANK_ID } from '@/lib/calendar-grid';
import type { Task, TaskColor, LibraryTask } from '@/lib/task-types';

const DAY_IDS = DAYS.map(d => d.id);

// The list/columns view is a Sun-Thu work-week planner — Friday and Saturday
// only show up in the calendar view, which covers the full week.
const LIST_VIEW_DAYS = DAYS.filter(d => d.id !== 'fri' && d.id !== 'sat');
// Columns a task can be dropped on: the days, plus "Weekly tasks" (tasks for the
// whole week with no day, dayId = BANK_ID; R-1993).
const isColumn = (id: string) => (DAY_IDS as string[]).includes(id) || id === BANK_ID;

/** The one-off tasks one day's list column actually shows, in screen order. */
function visibleDayTasks(all: Task[], dayId: string): Task[] {
  return all
    .filter(t => t.dayId === dayId && !t.isDaily && !t.isCalendarOnly)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

/** Writes 0..n-1 as sortOrder for the given tasks, in the given order. */
function renumber(all: Task[], ordered: Task[]): Task[] {
  const pos = new Map(ordered.map((t, i) => [t.id, i]));
  return all.map(t => pos.has(t.id) ? { ...t, sortOrder: pos.get(t.id)! } : t);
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

interface DayListViewProps {
  tasks: Task[];
  weekStart: Date;
  todayDayId: string | null;
  setTasks: (updater: (prev: Task[]) => Task[]) => void;
  onDelete: (id: string) => void;
  onCycleStatus: (id: string) => void;
  onToggleDaily: (id: string) => void;
  onToggleWeekly: (id: string) => void;
  onSetColor: (id: string, color: TaskColor) => void;
  calendars: GCalCalendar[];
  onSetCalendar: (id: string, calendarId: string) => void;
  /** Calendar a task's Google event already lives in, when the task itself names none. */
  syncedCalendarId: (id: string) => string | undefined;
  onSplitTask: (id: string) => void;
  libraryTasks: LibraryTask[];
  onAddLibraryTask: (task: LibraryTask) => void;
  onDeleteLibraryTask: (id: string) => void;
  onSetLibraryColor: (id: string, color: TaskColor) => void;
  onSetLibraryDuration: (id: string, durationMinutes: number | undefined) => void;
  /** Rendered above/below the Task Library in the same sidebar column — kept
   * as slots rather than DayListView knowing about QuickAddPanel/StatsCard/
   * WeeklyGoals directly, since those need to sit inside the same DndContext
   * as the library for its drag-to-day-column to work at all. */
  sidebarBefore?: ReactNode;
  sidebarAfter?: ReactNode;
}

/**
 * The original Trello-style list-per-day view, kept as an alternate way to
 * browse/edit the same week's tasks the calendar grid uses — grouped by
 * dayId (regardless of whether a task has a startTime), with manual
 * up/down + drag reordering instead of time-slot placement.
 */
export function DayListView({
  tasks, weekStart, todayDayId, setTasks,
  onDelete, onCycleStatus, onToggleDaily, onToggleWeekly, onSetColor, onSplitTask,
  libraryTasks, onAddLibraryTask, onDeleteLibraryTask, onSetLibraryColor, onSetLibraryDuration,
  sidebarBefore, sidebarAfter, calendars, onSetCalendar, syncedCalendarId,
}: DayListViewProps) {
  const [activeId, setActiveId] = useState<string | null>(null);
  // Opens on "All tasks" (stored as 'weekly'); "Today" / "Whole week" switch
  // to the day columns.
  const [mode, setMode] = useState<'today' | 'week' | 'weekly'>('weekly');
  const todayInList = LIST_VIEW_DAYS.some(d => d.id === todayDayId);
  const todayOnly = todayInList && mode === 'today';
  // "All tasks": every one-off task of the week, earliest deadline first;
  // tasks without one (no day, no picked date) come last.
  const allMode = mode === 'weekly';
  const allTasks = useMemo(() => tasks
    .filter(t => !t.isDaily && !t.isCalendarOnly)
    .sort((a, b) => (deadlineOf(a, weekStart) ?? '9').localeCompare(deadlineOf(b, weekStart) ?? '9')
      || (a.sortOrder ?? 0) - (b.sortOrder ?? 0)), [tasks, weekStart]);
  const setDueDate = useCallback((id: string, dueDate: string | undefined) => {
    setTasks(prev => prev.map(t => t.id === id ? { ...t, dueDate } : t));
  }, [setTasks]);

  const renderTag = (t: Task) => {
    const calendarId = t.calendarId ?? syncedCalendarId(t.id);
    const { tag, title } = eventTag(calendars.find(c => c.id === calendarId)?.summary, t.content);
    return {
      title,
      tag: <ListCalendarTag tag={tag} calendars={calendars} calendarId={calendarId}
        onSelect={cal => onSetCalendar(t.id, cal)} />,
    };
  };

  const tasksByDay = useMemo(() => {
    const map: Record<string, Task[]> = {};
    LIST_VIEW_DAYS.forEach(d => { map[d.id] = []; });
    map[BANK_ID] = [];
    tasks.forEach(t => {
      if (t.isDaily) {
        LIST_VIEW_DAYS.forEach(d => {
          // A day with no explicit dailyStatuses entry defaults to 'none' —
          // NOT `t.status`. Falling back to the task's own shared `status`
          // field used to mean every day that hadn't been individually
          // touched yet showed whatever `status` the task happened to
          // carry (e.g. still 'green' from before it was converted to
          // daily, or from whatever the most recent click left behind) —
          // confirmed live: marking one day's box looked like it "checked
          // everything" because every other still-untouched day was
          // secretly reading that same shared field instead of having its
          // own independent default.
          const dayStatus = (t.dailyStatuses?.[d.id] ?? 'none') as Task['status'];
          map[d.id].push({ ...t, dayId: d.id, id: `${t.id}_${d.id}`, status: dayStatus, startTime: timeOnDay(t, d.id) });
        });
      } else if (map[t.dayId]) {
        map[t.dayId].push(t);
      }
    });
    Object.keys(map).forEach(k => map[k].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)));
    return map;
  }, [tasks]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const addInlineTask = useCallback(async (dayId: string, text: string) => {
    if (!text.trim()) return;
    const translated = await translateText(text);
    const newId = genId();
    setTasks(prev => {
      const sortOrder = visibleDayTasks(prev, dayId).reduce((m, t) => Math.max(m, (t.sortOrder ?? 0) + 1), 0);
      return [...prev, {
        id: newId, content: translated,
        originalText: /[֐-׿]/.test(text) ? text : undefined,
        status: 'none', color: 'none', dayId, isDaily: false, sortOrder,
      }];
    });
  }, [setTasks]);

  const moveTask = useCallback((id: string, direction: 'up' | 'down') => {
    // Works on the column as shown (sorted, without hidden grid-only events
    // or daily tasks) and renumbers it. Before, it swapped with neighbours in
    // storage order, often an invisible item or one with the same sortOrder,
    // so the arrows seemed to do nothing.
    setTasks(prev => {
      const task = prev.find(t => t.id === id);
      if (!task) return prev;
      const dayTasks = visibleDayTasks(prev, task.dayId);
      const idx = dayTasks.findIndex(t => t.id === id);
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (idx < 0 || swapIdx < 0 || swapIdx >= dayTasks.length) return prev;
      return renumber(prev, arrayMove(dayTasks, idx, swapIdx));
    });
  }, [setTasks]);

  const handleDragStart = (e: DragStartEvent) => setActiveId(e.active.id as string);

  const handleDragOver = useCallback((e: DragOverEvent) => {
    const { active, over } = e;
    if (!over || allMode) return;
    const aid = active.id as string, oid = over.id as string;
    const realAid = getRealId(aid);
    const at = tasks.find(t => t.id === realAid);
    if (!at || at.isDaily) return;
    if (isColumn(oid)) {
      if (at.dayId !== oid) setTasks(prev => prev.map(t => t.id === realAid ? { ...t, dayId: oid } : t));
      return;
    }
    const ot = tasks.find(t => t.id === getRealId(oid));
    if (ot && at.dayId !== ot.dayId) setTasks(prev => prev.map(t => t.id === realAid ? { ...t, dayId: ot.dayId } : t));
  }, [tasks, setTasks, allMode]);

  const handleDragEnd = useCallback((e: DragEndEvent) => {
    const { active, over } = e;
    setActiveId(null);
    if (!over) return;
    const aid = active.id as string, oid = over.id as string;

    // A Task Library item dropped here (it's never in `tasks`, only in
    // `libraryTasks`) becomes a new real, one-off task in the target day —
    // same as dropping a library item onto the calendar grid.
    const lib = libraryTasks.find(lt => lt.id === aid);
    if (lib) {
      const targetDay = allMode ? BANK_ID : isColumn(oid) ? oid : tasks.find(t => t.id === getRealId(oid))?.dayId;
      if (!targetDay) return;
      setTasks(prev => {
        const sortOrder = visibleDayTasks(prev, targetDay).reduce((m, t) => Math.max(m, (t.sortOrder ?? 0) + 1), 0);
        return [...prev, {
          id: genId(), content: lib.content, originalText: lib.originalText,
          status: 'none', color: lib.color ?? 'none',
          dayId: targetDay, isDaily: false, sortOrder,
          durationMinutes: lib.durationMinutes,
        }];
      });
      return;
    }

    if (!allMode && active.id !== over.id && !isColumn(oid)) {
      const realAid = getRealId(aid), realOid = getRealId(oid);
      if (tasks.find(t => t.id === realAid)?.isDaily) return;
      // The column is drawn by sortOrder, so the new order has to be written
      // there. Before, only the array order changed and the dropped task
      // jumped back to its old place.
      setTasks(prev => {
        const moving = prev.find(t => t.id === realAid);
        if (!moving) return prev;
        const dayTasks = visibleDayTasks(prev, moving.dayId);
        const oi = dayTasks.findIndex(t => t.id === realAid), ni = dayTasks.findIndex(t => t.id === realOid);
        return oi > -1 && ni > -1 ? renumber(prev, arrayMove(dayTasks, oi, ni)) : prev;
      });
    }
  }, [tasks, setTasks, libraryTasks, allMode]);

  const activeTask = useMemo(() => {
    if (!activeId) return null;
    for (const dayTasks of Object.values(tasksByDay)) {
      const found = dayTasks.find(t => t.id === activeId);
      if (found) return found;
    }
    return tasks.find(t => t.id === activeId) ?? null;
  }, [activeId, tasksByDay, tasks]);

  const activeLib = activeId ? libraryTasks.find(lt => lt.id === activeId) : null;

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter}
      onDragStart={handleDragStart} onDragOver={handleDragOver} onDragEnd={handleDragEnd}>
      <div className="order-2 md:order-none w-full md:w-[250px] shrink-0 flex flex-col gap-6 md:overflow-y-auto py-6 pl-8 pr-[22px] md:border-r border-border scroll-thin">
        {sidebarBefore}
        <LibraryPanel
          libraryTasks={libraryTasks}
          onAddLibraryTask={onAddLibraryTask}
          onDeleteLibraryTask={onDeleteLibraryTask}
          onSetLibraryColor={onSetLibraryColor}
          onSetLibraryDuration={onSetLibraryDuration}
        />
        {sidebarAfter}
      </div>

      <div className="flex-1 flex flex-col gap-2 min-h-0 min-w-0 px-8 pt-5">
      <div className="flex items-center border border-input self-start">
        {([...(todayInList ? [['today', 'Today']] : []), ['week', 'Whole week'], ['weekly', 'All tasks']] as [typeof mode, string][]).map(([key, label]) => {
          const active = key === mode || (key === 'week' && mode === 'today' && !todayInList);
          return (
            <button
              key={key}
              onClick={() => setMode(key)}
              className={`px-4 py-2 text-xs font-medium transition-base ${
                active ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className={`flex-1 flex overflow-x-auto pb-2 min-h-0 scroll-thin ${todayOnly || allMode ? 'w-full' : ''}`}>
        {allMode && (
          <DayColumn key={BANK_ID} dayId={BANK_ID} label="By deadline"
            date="All tasks this week" tasks={allTasks}
            isToday={false} onDelete={onDelete}
            onCycleStatus={onCycleStatus} onToggleDaily={onToggleDaily} onToggleWeekly={onToggleWeekly}
            onSetColor={onSetColor} onSplitTask={onSplitTask} onAddInline={addInlineTask}
            narrow renderTag={renderTag}
            renderSide={t => <DeadlineCard task={t} weekStart={weekStart} onChange={setDueDate} />}
          />
        )}
        {LIST_VIEW_DAYS.map((day, i) => (allMode || (todayOnly && day.id !== todayDayId)) ? null : (
          <DayColumn key={day.id} dayId={day.id} label={day.label}
            date={formatDayDate(weekStart, i)} tasks={tasksByDay[day.id]}
            isToday={todayDayId === day.id} onDelete={onDelete}
            onCycleStatus={onCycleStatus} onToggleDaily={onToggleDaily} onToggleWeekly={onToggleWeekly}
            onSetColor={onSetColor} onSplitTask={onSplitTask} onAddInline={addInlineTask}
            onMoveTask={moveTask}
            narrow={todayOnly} renderTag={renderTag}
          />
        ))}
      </div>
      </div>

      <DragOverlay dropAnimation={{ sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: '0.5' } } }) }}>
        {activeTask ? <TaskItem task={activeTask} isOverlay /> : null}
        {activeLib ? <div className="px-4 py-2.5 bg-card rounded-xl shadow-overlay border border-primary/20 text-[13px] font-medium text-foreground">{activeLib.content}</div> : null}
      </DragOverlay>
    </DndContext>
  );
}
