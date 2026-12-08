import { useMemo, type ReactNode } from 'react';
import { useExclusivePopup } from '@/lib/useExclusivePopup';
import { Sun, X, ListTodo, AlertTriangle } from 'lucide-react';
import type { Task } from '@/lib/task-types';
import { DAY_INDEX_TO_ID, getWeekKey, getWeekSunday, timeOnDay } from '@/lib/task-types';
import { BANK_ID } from '@/lib/calendar-grid';

export const BRIEF_SHOWN_KEY = 'morningBrief:shownOn';

export function localDayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function isOpen(t: Task, dayId: string): boolean {
  if (t.isCalendarOnly) return false;
  const status = t.isDaily ? (t.dailyStatuses?.[dayId] ?? 'none') : t.status;
  return status !== 'green';
}

interface Props {
  tasksByWeek: Record<string, Task[]>;
  onClose: () => void;
  onGoogleConnected: () => void;
}

export function MorningBrief({ tasksByWeek, onClose }: Props) {
  useExclusivePopup(true, onClose);
  const now = new Date();
  const todayId = DAY_INDEX_TO_ID[now.getDay()];
  const todayIdx = now.getDay();

  const { today, earlier, lastWeek, bank } = useMemo(() => {
    const sunday = getWeekSunday(now);
    const week = tasksByWeek[getWeekKey(sunday)] ?? [];
    const prevSunday = new Date(sunday);
    prevSunday.setDate(prevSunday.getDate() - 7);
    const prev = tasksByWeek[getWeekKey(prevSunday)] ?? [];
    const dayIndex = (id: string) => Object.entries(DAY_INDEX_TO_ID).find(([, v]) => v === id)?.[0];
    const byTime = (a: Task, b: Task) => (a.startTime ?? '99').localeCompare(b.startTime ?? '99') || a.sortOrder - b.sortOrder;
    return {
      today: week.filter(t => (t.isDaily || t.dayId === todayId) && isOpen(t, todayId)).map(t => t.isDaily ? { ...t, startTime: timeOnDay(t, todayId) } : t).sort(byTime),
      earlier: week.filter(t => !t.isDaily && t.dayId !== BANK_ID && Number(dayIndex(t.dayId) ?? 99) < todayIdx && isOpen(t, t.dayId)),
      lastWeek: prev.filter(t => !t.isDaily && !t.isWeekly && t.dayId !== BANK_ID && isOpen(t, t.dayId)),
      bank: week.filter(t => t.dayId === BANK_ID && isOpen(t, t.dayId)),
    };
  }, [tasksByWeek]); // eslint-disable-line react-hooks/exhaustive-deps

  const greeting = now.getHours() < 12 ? 'בוקר טוב' : now.getHours() < 18 ? 'צהריים טובים' : 'ערב טוב';
  const dateLine = now.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-[100] bg-black/30 flex items-center justify-center p-4" onClick={onClose}>
      <div
        dir="rtl"
        onClick={e => e.stopPropagation()}
        className="bg-card rounded-2xl shadow-elevated w-full max-w-xl max-h-[88vh] flex flex-col overflow-hidden"
      >
        <div className="flex items-center gap-3 px-5 py-4 border-b border-border bg-gradient-to-l from-amber-50 to-card dark:from-amber-950/20">
          <div className="w-9 h-9 rounded-full bg-amber-100 dark:bg-amber-900/40 flex items-center justify-center shrink-0">
            <Sun size={18} className="text-amber-600" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-base font-bold text-foreground">{greeting}</h3>
            <p className="text-xs text-muted-foreground">{dateLine} · זה מה שמחכה לך היום</p>
          </div>
          <button onClick={onClose} className="p-1 rounded-full text-muted-foreground/60 hover:text-foreground transition-base" aria-label="סגירה">
            <X size={18} />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-4 flex flex-col gap-5">
          <Section icon={<ListTodo size={15} />} title="משימות להיום" count={today.length}>
            {today.length === 0 ? <Empty text="אין משימות פתוחות להיום." /> : (
              <ul className="flex flex-col gap-1">
                {today.map(t => (
                  <li key={t.id} className="flex items-center gap-2 text-sm text-foreground">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${t.status === 'red' ? 'bg-[hsl(var(--status-red))]' : t.status === 'yellow' ? 'bg-[hsl(var(--status-yellow))]' : 'bg-primary/60'}`} />
                    {t.startTime && <span className="text-xs text-muted-foreground tabular-nums" dir="ltr">{t.startTime}</span>}
                    <span className="truncate" dir="auto">{t.originalText ?? t.content}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {(earlier.length > 0 || lastWeek.length > 0 || bank.length > 0) && (
            <Section icon={<AlertTriangle size={15} />} title="נשאר להשלים" count={earlier.length + lastWeek.length}>
              <ul className="flex flex-col gap-1">
                {[...earlier, ...lastWeek].slice(0, 12).map(t => (
                  <li key={t.id} className="text-sm text-foreground truncate" dir="auto">
                    • {t.originalText ?? t.content}
                    {lastWeek.includes(t) && <span className="text-[11px] text-muted-foreground"> (משבוע שעבר)</span>}
                  </li>
                ))}
              </ul>
              {earlier.length + lastWeek.length > 12 && (
                <p className="text-xs text-muted-foreground mt-1">ועוד {earlier.length + lastWeek.length - 12}.</p>
              )}
              {bank.length > 0 && <p className="text-xs text-muted-foreground mt-1.5">ובבנק המשימות מחכות {bank.length} משימות בלי יום.</p>}
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}

function Section({ icon, title, count, action, children }: {
  icon: ReactNode; title: string; count?: number; action?: ReactNode; children: ReactNode;
}) {
  return (
    <section>
      <div className="flex items-center gap-2 mb-2">
        <span className="text-primary">{icon}</span>
        <h4 className="text-sm font-bold text-foreground">{title}</h4>
        {count !== undefined && count > 0 && (
          <span className="text-[11px] font-semibold bg-muted text-muted-foreground rounded-full px-2 py-0.5 tabular-nums">{count}</span>
        )}
        <span className="flex-1" />
        {action}
      </div>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-sm text-muted-foreground">{text}</p>;
}
