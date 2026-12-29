import { useRef, useState } from 'react';
import { useExclusivePopup } from '@/lib/useExclusivePopup';
import { useDraggable } from '@dnd-kit/core';
import { Plus, Trash2, GripVertical, Check, Repeat, Repeat1, Palette, Scissors, Loader2 } from 'lucide-react';
import type { Task, TaskColor } from '@/lib/task-types';
import { TASK_COLORS, DAYS } from '@/lib/task-types';
import { statusClasses, statusBorderClasses, colorDotClasses } from '@/lib/task-styles';

interface BankItemProps {
  task: Task;
  onDelete: (id: string) => void;
  onCycleStatus: (id: string) => void;
  onToggleDaily: (id: string) => void;
  onToggleWeekly: (id: string) => void;
  onSetColor: (id: string, color: TaskColor) => void;
  onSplitTask: (id: string) => void;
}

function BankItem({ task, onDelete, onCycleStatus, onToggleDaily, onToggleWeekly, onSetColor, onSplitTask }: BankItemProps) {
  const [showColorPicker, setShowColorPicker] = useState(false);
  const colorRef = useRef<HTMLDivElement>(null);
  useExclusivePopup(showColorPicker, () => setShowColorPicker(false), { ref: colorRef });
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id });
  const taskColor = task.color || 'none';
  const style = {
    opacity: isDragging ? 0.3 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={() => onCycleStatus(task.id)}
      className={`group relative flex flex-col gap-1 px-0 py-2.5 border-0 border-b cursor-grab active:cursor-grabbing ${isDragging ? '' : 'transition-base'} ${statusClasses[task.status]} ${statusBorderClasses[task.status]}`}
    >
      <div className="flex items-center gap-2">
        <GripVertical size={14} className="shrink-0 text-muted-foreground/20 group-hover:text-muted-foreground/40 transition-base" />
        <span className={`shrink-0 w-4 h-4 border flex items-center justify-center ${task.status === 'none' ? 'border-input bg-card' : 'border-primary bg-primary text-primary-foreground'}`}>{task.status !== 'none' && <Check size={11} strokeWidth={3} />}</span>

        <div className="flex-1 min-w-0 flex items-center gap-1">
          {task.isDaily && <Repeat size={10} className="shrink-0 text-primary/50" />}
          {task.isWeekly && <Repeat1 size={10} className="shrink-0 text-primary/50" />}
          {taskColor !== 'none' && <span className={`shrink-0 w-1.5 h-1.5 rounded-full ${colorDotClasses[taskColor]}`} />}
          <p className={`flex-1 text-[13.5px] leading-snug break-words ${task.status === 'green' ? 'line-through text-muted-foreground' : 'text-foreground'}`}>
            {task.content}
          </p>
        </div>
      </div>

      <div className="flex items-center flex-wrap justify-end gap-0.5 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 transition-base">
        <button
          onClick={(e) => { e.stopPropagation(); onToggleDaily(task.id); }}
          className={`p-1 rounded-lg transition-base ${task.isDaily ? 'text-primary' : 'text-muted-foreground/30 hover:text-primary/60'}`}
          title={task.isDaily ? 'Remove daily' : 'Set as daily'}
        >
          <Repeat size={12} />
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onToggleWeekly(task.id); }}
          className={`p-1 rounded-lg transition-base ${task.isWeekly ? 'text-primary' : 'text-muted-foreground/30 hover:text-primary/60'}`}
          title={task.isWeekly ? 'Stop repeating weekly' : `Repeat every ${DAYS.find(d => d.id === task.dayId)?.label ?? 'week'}`}
        >
          <Repeat1 size={12} />
        </button>
        <div ref={colorRef} className="relative">
          <button
            onClick={(e) => { e.stopPropagation(); setShowColorPicker(v => !v); }}
            className="p-1 text-muted-foreground/30 hover:text-foreground/60 rounded-lg transition-base"
            title="Color"
          >
            <Palette size={12} />
          </button>
          {showColorPicker && (
            <div
              className="absolute right-0 top-full mt-1 z-50 bg-card rounded-xl shadow-overlay border border-border p-2 grid grid-cols-6 gap-1.5"
              onClick={(e) => e.stopPropagation()}
            >
              {TASK_COLORS.map((c) => (
                <button
                  key={c.id}
                  onClick={() => { onSetColor(task.id, c.id); setShowColorPicker(false); }}
                  className={`w-5 h-5 rounded-full border-2 transition-base ${
                    c.id === 'none'
                      ? 'bg-muted border-border'
                      : `${colorDotClasses[c.id]} ${taskColor === c.id ? 'border-foreground scale-110' : 'border-transparent hover:scale-110'}`
                  }`}
                  title={c.label}
                />
              ))}
            </div>
          )}
        </div>
        <button
          onClick={(e) => { e.stopPropagation(); onSplitTask(task.id); }}
          className="p-1 text-muted-foreground/30 hover:text-primary/60 rounded-lg transition-base"
          title="Split task"
        >
          <Scissors size={12} />
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onDelete(task.id); }}
          className="p-1 text-muted-foreground/30 hover:text-destructive rounded-lg transition-base"
        >
          <Trash2 size={13} />
        </button>
      </div>
    </div>
  );
}

interface TaskBankSidebarProps {
  tasks: Task[];
  onAddTask: (text: string) => Promise<void>;
  onDelete: (id: string) => void;
  onCycleStatus: (id: string) => void;
  onToggleDaily: (id: string) => void;
  onToggleWeekly: (id: string) => void;
  onSetColor: (id: string, color: TaskColor) => void;
  onSplitTask: (id: string) => void;
}

export function TaskBankSidebar({
  tasks, onAddTask, onDelete, onCycleStatus, onToggleDaily, onToggleWeekly, onSetColor, onSplitTask,
}: TaskBankSidebarProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const openEditor = () => {
    setIsEditing(true);
    setInputValue('');
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const submit = async () => {
    if (!inputValue.trim() || isSubmitting) return;
    setIsSubmitting(true);
    await onAddTask(inputValue);
    setIsSubmitting(false);
    setInputValue('');
    setIsEditing(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') submit();
    if (e.key === 'Escape') { setIsEditing(false); setInputValue(''); }
  };

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between mb-1">
        <p className="text-[11px] text-muted-foreground/50">Drag a task onto the calendar to schedule it</p>
        <button onClick={openEditor} className="p-1 text-muted-foreground hover:text-foreground rounded transition-base shrink-0">
          <Plus size={16} />
        </button>
      </div>

      {isEditing && (
        <div className="mb-2 flex flex-col gap-1.5">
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
              onClick={() => { setIsEditing(false); setInputValue(''); }}
              className="px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground rounded-lg transition-base"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2 min-h-[60px] max-h-[320px] overflow-y-auto scroll-thin">
        {tasks.map(task => (
          <BankItem
            key={task.id}
            task={task}
            onDelete={onDelete}
            onCycleStatus={onCycleStatus}
            onToggleDaily={onToggleDaily} onToggleWeekly={onToggleWeekly}
            onSetColor={onSetColor}
            onSplitTask={onSplitTask}
          />
        ))}
        {tasks.length === 0 && !isEditing && (
          <p className="text-[11px] text-muted-foreground/30 text-center py-4 italic">All tasks scheduled</p>
        )}
      </div>
    </div>
  );
}
