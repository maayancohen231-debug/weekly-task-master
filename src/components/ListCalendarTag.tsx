import { createPortal } from 'react-dom';
import { usePortalPosition } from '@/lib/usePortalPosition';
import { keepKeysInPopup } from '@/lib/keepKeysInPopup';
import { English } from '@/lib/useEnglish';
import type { EventTag } from '@/lib/espresso';
import type { GCalCalendar } from '@/services/googleCalendar';

/** Calendar tag on a list row; click to choose which calendar the task belongs to. */
export function ListCalendarTag({ tag, calendars, calendarId, onSelect }: {
  tag: EventTag | null;
  calendars: GCalCalendar[];
  calendarId?: string;
  onSelect: (calendarId: string) => void;
}) {
  const picker = usePortalPosition();
  if (!tag && calendars.length === 0) return null;
  return (
    <>
      <button
        ref={picker.btnRef}
        onClick={(e) => { e.stopPropagation(); picker.pos ? picker.close() : picker.open(); }}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        disabled={calendars.length === 0}
        title="Calendar"
        className={`shrink-0 max-w-[140px] truncate px-2 py-0.5 rounded-full text-[11px] font-medium transition-base ${
          tag ? '' : 'border border-dashed border-input text-muted-foreground hover:text-foreground'
        }`}
        style={tag ? { backgroundColor: tag.bg, color: tag.fg } : undefined}
      >
        {tag ? <English text={tag.label} /> : '+ Calendar'}
      </button>
      {picker.pos && createPortal(
        <div
          ref={picker.popRef}
          onKeyDown={keepKeysInPopup}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          style={{ position: 'fixed', top: Math.max(8, Math.min(picker.pos.top, window.innerHeight - 264)), right: picker.pos.right }}
          className="z-[200] bg-card rounded-xl shadow-overlay border border-border p-1.5 flex flex-col gap-0.5 min-w-[170px] max-h-64 overflow-y-auto scroll-thin"
        >
          {calendars.map(cal => (
            <button
              key={cal.id}
              onClick={() => { onSelect(cal.id); picker.close(); }}
              className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[12px] text-left hover:bg-muted transition-base ${
                calendarId === cal.id ? 'bg-muted font-semibold text-foreground' : 'text-foreground/80'
              }`}
            >
              <span className="shrink-0 w-2 h-2 rounded-full" style={{ backgroundColor: cal.backgroundColor ?? '#999' }} />
              <span className="truncate"><English text={cal.summary} /></span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
