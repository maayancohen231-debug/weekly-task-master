import { useEffect, useState } from 'react';

interface Props {
  name: string;
  active: 'tasks' | 'calendar' | 'progress';
  onTasks: () => void;
  onCalendar: () => void;
  onProgress: () => void;
}

/** Slim white header (redesign 2026-12-29): title, greeting, day and time, text tabs. */
export function WelcomeBanner({ name, active, onTasks, onCalendar, onProgress }: Props) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  const time = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const weekday = now.toLocaleDateString('en-US', { weekday: 'long' });

  const tabs = [
    { id: 'tasks', label: 'Tasks', onClick: onTasks },
    { id: 'calendar', label: 'Calendar', onClick: onCalendar },
    { id: 'progress', label: 'Progress', onClick: onProgress },
  ] as const;

  return (
    <section className="flex flex-wrap items-baseline gap-x-5 gap-y-1 px-8 pt-6 pb-3.5 border-b border-border" aria-label="Welcome">
      <h1 className="font-display text-[38px] leading-none font-medium text-foreground shrink-0">My Planner</h1>
      <p className="font-card italic text-[17px] text-muted-foreground shrink-0">Welcome back, {name}</p>
      <p className="text-[13px] text-muted-foreground tabular-nums shrink-0">{weekday}, {time}</p>
      <nav className="ml-auto flex items-center gap-7" aria-label="Sections">
        {tabs.map(t => (
          <button
            key={t.id}
            type="button"
            onClick={t.onClick}
            className={`text-[11px] font-medium uppercase tracking-[0.12em] pb-1.5 border-b border-transparent transition-base ${
              active === t.id ? 'text-foreground !border-primary' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>
    </section>
  );
}
