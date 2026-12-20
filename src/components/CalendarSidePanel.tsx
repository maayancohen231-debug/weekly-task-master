import { useState, type ReactNode } from 'react';
import { GripVertical, Plus, ExternalLink } from 'lucide-react';
import type { Task, LibraryTask } from '@/lib/task-types';
import { StudyDeadlinesPanel } from '@/components/UniversityStudies';
import { English } from '@/lib/useEnglish';
import { setPanelDragData, type PanelDragPayload } from '@/lib/panelDrag';

/**
 * The planner as a narrow side panel inside Google Calendar (R-2147).
 * Shown at #panel, inside the Chrome extension's side panel. Items are
 * dragged with native HTML5 drag and drop (dnd-kit cannot leave the frame);
 * the extension's script on calendar.google.com takes the drop, works out
 * the day and time, and sends it back here, where the normal drop path
 * schedules the task and writes it to Google Calendar.
 */
type Tab = 'bank' | 'library';

interface Props {
  bankTasks: Task[];
  libraryTasks: LibraryTask[];
  weekLabel: string;
  gcalConnected: boolean;
  onAddTask: (text: string) => Promise<void>;
  onAddLibraryTask: (text: string) => Promise<void>;
  /** The "which calendar?" ask and other notices, shown on top. */
  notices?: ReactNode;
}

function Row({ title, sub, payload }: { title: string; sub?: string; payload: PanelDragPayload }) {
  return (
    <div
      draggable
      onDragStart={e => setPanelDragData(e, payload)}
      className="group flex items-center gap-2 px-2.5 py-2 rounded-xl bg-muted/40 hover:bg-muted cursor-grab active:cursor-grabbing transition-base"
      title="Drag onto a time in the calendar"
    >
      <GripVertical size={14} className="shrink-0 text-muted-foreground/40 group-hover:text-muted-foreground" />
      <div className="flex-1 min-w-0">
        <div className="text-[13px] text-foreground break-words" dir="auto"><English text={title} /></div>
        {sub && <div className="text-[11px] text-muted-foreground">{sub}</div>}
      </div>
    </div>
  );
}

export function CalendarSidePanel({ bankTasks, libraryTasks, weekLabel, gcalConnected, onAddTask, onAddLibraryTask, notices }: Props) {
  const [tab, setTab] = useState<Tab>('bank');
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);

  const add = async () => {
    const text = draft.trim();
    if (!text || adding) return;
    setAdding(true);
    try { await (tab === 'library' ? onAddLibraryTask : onAddTask)(text); setDraft(''); } finally { setAdding(false); }
  };

  const tabBtn = (t: Tab, label: string, n: number) => (
    <button
      onClick={() => setTab(t)}
      className={`px-2.5 py-1.5 text-sm font-bold border-b-2 -mb-px transition-base ${
        tab === t ? 'text-foreground border-primary' : 'text-muted-foreground/50 border-transparent hover:text-muted-foreground'
      }`}
    >
      {label}{n > 0 ? ` (${n})` : ''}
    </button>
  );

  const addForm = (
    <form onSubmit={e => { e.preventDefault(); void add(); }} className="flex gap-1.5 mb-2">
                <input
                  value={draft} onChange={e => setDraft(e.target.value)} placeholder={tab === 'library' ? 'Add to the library…' : 'Add a task…'} dir="auto"
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-border bg-card text-[13px] outline-none focus:border-primary/50"
                />
                <button type="submit" disabled={!draft.trim() || adding} aria-label="Add"
                  className="px-2 rounded-lg bg-primary text-primary-foreground disabled:opacity-40 transition-base">
                  <Plus size={15} />
                </button>
              </form>
  );

  return (
    <div dir="ltr" className="h-screen app-bg text-foreground font-sans flex flex-col overflow-hidden">
      <div className="px-3 pt-3 pb-2 shrink-0 flex items-center gap-2">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-bold">Weekly Task Master</div>
          <div className="text-[11px] text-muted-foreground">{weekLabel} · drag onto a time</div>
        </div>
        <a href="/" target="_blank" rel="noreferrer" title="Open the full planner"
          className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-base">
          <ExternalLink size={15} />
        </a>
      </div>

      {!gcalConnected && (
        <div className="mx-3 mb-2 px-3 py-2 rounded-xl bg-[hsl(var(--status-red-bg))] text-xs">
          Google Calendar is not connected. Open the full planner (↗) and connect it, then reopen this panel.
        </div>
      )}
      {notices}

      <div className="flex-1 overflow-y-auto px-3 pb-3 flex flex-col gap-3 scroll-thin">
        <StudyDeadlinesPanel
          onOpenStudies={() => window.open('/#studies', '_blank')}
          dragPayload={(title) => ({ kind: 'new', title, duration: 60 })}
        />

        <div className="bg-card rounded-2xl shadow-card p-3">
          <div className="flex items-center gap-1 mb-3 border-b border-border/40">
            {tabBtn('bank', 'Task Bank', bankTasks.length)}
            {tabBtn('library', 'Task Library', libraryTasks.length)}
          </div>

          {addForm}
          {tab === 'bank' && (
            <>
              <div className="flex flex-col gap-1.5">
                {bankTasks.length === 0 && <div className="text-xs text-muted-foreground py-2">No tasks waiting this week.</div>}
                {bankTasks.map(t => (
                  <Row key={t.id} title={t.content}
                    sub={t.durationMinutes ? `${t.durationMinutes} min` : undefined}
                    payload={{ kind: 'task', id: t.id, title: t.content }} />
                ))}
              </div>
            </>
          )}

          {tab === 'library' && (
            <div className="flex flex-col gap-1.5">
              {libraryTasks.length === 0 && <div className="text-xs text-muted-foreground py-2">The library is empty.</div>}
              {libraryTasks.map(l => (
                <Row key={l.id} title={l.content}
                  sub={l.durationMinutes ? `${l.durationMinutes} min` : undefined}
                  payload={{ kind: 'lib', id: l.id, title: l.content }} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
