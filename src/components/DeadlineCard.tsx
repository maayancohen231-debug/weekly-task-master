import { useRef } from 'react';
import { DAYS, formatLocalDateTime } from '@/lib/task-types';
import type { Task } from '@/lib/task-types';

/** The picked deadline, else the date of the task's day, else none ("YYYY-MM-DD"). */
export function deadlineOf(task: Task, weekStart: Date): string | undefined {
  if (task.dueDate) return task.dueDate;
  const i = DAYS.findIndex(d => d.id === task.dayId);
  return i < 0 ? undefined : formatLocalDateTime(weekStart, i, '00:00').slice(0, 10);
}

interface DeadlineCardProps {
  task: Task;
  weekStart: Date;
  onChange: (id: string, dueDate: string | undefined) => void;
}

export function DeadlineCard({ task, weekStart, onChange }: DeadlineCardProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const due = deadlineOf(task, weekStart);
  const overdue = !!due && task.status !== 'green' && due < new Date().toLocaleDateString('en-CA');
  const label = due
    ? new Date(`${due}T00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'numeric' })
    : 'Set deadline';

  return (
    // The row itself toggles status and drags, so events stop here.
    <span
      className="relative shrink-0 ml-2"
      onClick={e => e.stopPropagation()}
      onPointerDown={e => e.stopPropagation()}
      onKeyDown={e => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => inputRef.current?.showPicker()}
        title="Change deadline"
        className={`px-2 py-1 border text-[11px] bg-card transition-base hover:bg-muted ${
          overdue ? 'border-destructive/50 text-destructive' : due ? 'border-input text-foreground' : 'border-dashed border-input text-muted-foreground'
        }`}
      >
        {label}
      </button>
      <input
        ref={inputRef}
        type="date"
        tabIndex={-1}
        aria-hidden
        value={due ?? ''}
        onChange={e => onChange(task.id, e.target.value || undefined)}
        className="absolute inset-0 opacity-0 pointer-events-none"
      />
    </span>
  );
}
