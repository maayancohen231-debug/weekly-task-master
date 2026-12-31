import { useState, useRef, type ReactNode } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Plus, Loader2, X, Sparkles } from 'lucide-react';
import { TaskItem } from './TaskItem';
import type { Task, TaskColor } from '@/lib/task-types';

interface DayColumnProps {
  dayId: string;
  label: string;
  date: string;
  tasks: Task[];
  isToday: boolean;
  onDelete: (id: string) => void;
  onCycleStatus: (id: string) => void;
  onToggleDaily: (id: string) => void;
  onToggleWeekly: (id: string) => void;
  onSetColor: (id: string, color: TaskColor) => void;
  onSplitTask: (id: string) => void;
  onAddInline: (dayId: string, text: string) => Promise<void>;
  /** Not given when the list is ordered by something else (no up/down arrows). */
  onMoveTask?: (id: string, direction: 'up' | 'down') => void;
  renderSide?: (task: Task) => ReactNode;
  renderTag?: (task: Task) => { tag: ReactNode; title: string };
  /** A single wide list: narrower, centred, one line per task. */
  narrow?: boolean;
}

export function DayColumn({
  dayId, label, date, tasks, isToday,
  onDelete, onCycleStatus, onToggleDaily, onToggleWeekly, onSetColor, onSplitTask, onAddInline,
  onMoveTask, renderSide, renderTag, narrow = false,
}: DayColumnProps) {
  const { setNodeRef, isOver } = useDroppable({ id: dayId });
  const [isEditing, setIsEditing] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const openEditor = () => {
    setIsEditing(true);
    setInputValue('');
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const closeEditor = () => {
    setIsEditing(false);
    setInputValue('');
  };

  const submit = async () => {
    if (!inputValue.trim() || isSubmitting) return;
    setIsSubmitting(true);
    await onAddInline(dayId, inputValue);
    setIsSubmitting(false);
    closeEditor();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') submit();
    if (e.key === 'Escape') closeEditor();
  };

  return (
    <div
      ref={setNodeRef}
      className={`flex-1 min-w-[180px] flex flex-col transition-base ${narrow ? 'max-w-[680px] mx-auto' : 'border-r border-border last:border-r-0'} ${
        isOver ? 'bg-muted/60' : ''
      }`}
    >
      <div className="px-4 pt-4 pb-5 text-center">
        <p className={`font-display ${date.length > 8 ? 'text-[20px]' : 'text-[44px]'} leading-none font-medium ${isToday ? 'text-primary' : 'text-foreground'}`}>{date}</p>
        <h3 className="font-card text-[20px] mt-1.5 text-foreground">{label}</h3>
      </div>

      <div className="flex-1 px-4 pb-2 flex flex-col min-h-[240px] overflow-y-auto scroll-thin border-t border-border">
        {tasks.length === 0 && !isEditing && (
          <div className="flex-1 flex flex-col items-center justify-center gap-1.5 py-6 text-center">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-primary/50">
              <Sparkles size={16} />
            </span>
            <p className="text-[11px] text-muted-foreground/50">No tasks yet</p>
          </div>
        )}
        <SortableContext items={tasks} strategy={verticalListSortingStrategy}>
          {tasks.map((task) => (
            <TaskItem
              key={task.id}
              task={task}
              onDelete={onDelete}
              onCycleStatus={onCycleStatus}
              onToggleDaily={onToggleDaily} onToggleWeekly={onToggleWeekly}
              onSetColor={onSetColor}
              onSplitTask={onSplitTask}
              onMoveUp={onMoveTask && (() => onMoveTask(task.id, 'up'))}
              onMoveDown={onMoveTask && (() => onMoveTask(task.id, 'down'))}
              side={renderSide?.(task)}
              compact={narrow}
              {...renderTag?.(task)}
            />
          ))}
        </SortableContext>
      </div>

      {isEditing ? (
        <div className="px-3 pb-3 flex flex-col gap-1.5">
          <input
            ref={inputRef}
            value={inputValue}
            onChange={e => setInputValue(e.target.value)}
            onKeyDown={handleKeyDown}
            dir="auto"
            placeholder="Task name..."
            className="w-full px-3 py-2 bg-muted border border-border rounded-xl text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 placeholder:text-muted-foreground/40"
          />
          <div className="flex items-center gap-1.5">
            <button
              onClick={submit}
              disabled={!inputValue.trim() || isSubmitting}
              className="flex-1 py-1.5 text-xs font-medium bg-primary text-primary-foreground rounded-lg disabled:opacity-40 transition-base flex items-center justify-center gap-1"
            >
              {isSubmitting ? <Loader2 size={11} className="animate-spin" /> : null}
              Add
            </button>
            <button
              onClick={closeEditor}
              className="p-1.5 text-muted-foreground/40 hover:text-muted-foreground rounded-lg transition-base"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      ) : (
        <button
          onClick={openEditor}
          className="flex items-center gap-1.5 px-5 py-3.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/30 transition-base"
        >
          <Plus size={14} />
          <span>Add task</span>
        </button>
      )}
    </div>
  );
}
