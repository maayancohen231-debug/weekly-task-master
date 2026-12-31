import { English } from '@/lib/useEnglish';
import { useDraggable } from '@dnd-kit/core';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Trash2, Pencil, CalendarClock } from 'lucide-react';
import type { GCalBusyEvent, GCalCalendar } from '@/services/googleCalendar';
import { eventTag } from '@/lib/espresso';
import { EventCardBody } from './EventCardBody';
import { PX_PER_MINUTE as BASE_PX_PER_MINUTE } from '@/lib/calendar-grid';
import { usePortalPosition } from '@/lib/usePortalPosition';
import { getDisplayTitle, getOwnOverride, setTitleOverride } from '@/lib/eventTitleOverrides';
import { InvitePeopleButton } from './InvitePeopleButton';
import { keepKeysInPopup } from '@/lib/keepKeysInPopup';
import { translateText } from '@/lib/translate';

const MIN_DURATION_MINUTES = 15;
const RESIZE_SNAP_MINUTES = 15;

interface GCalBusyBlockProps {
  /** Another card covers the bottom of this one. */
  tagOnTop?: boolean;
  event: GCalBusyEvent;
  top: number;
  height: number;
  left: string;
  width: string;
  zIndex?: number;
  onDelete?: (event: GCalBusyEvent) => void;
  onResize?: (event: GCalBusyEvent, durationMinutes: number) => void;
  onEditTime?: (event: GCalBusyEvent, start: string, end: string) => Promise<void>;
  onRename?: (event: GCalBusyEvent, title: string) => Promise<void>;
  calendars?: GCalCalendar[];
  onSetCalendar?: (event: GCalBusyEvent, calendarId: string) => void;
  isOverlay?: boolean;
  pxPerMinute?: number;
  hasOverlappingSecondary?: boolean;
}

function formatEventTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function GCalBusyBlock({
  event, top, height, left, width, zIndex = 5, onDelete, onResize, onEditTime, onRename, calendars, onSetCalendar, isOverlay = false, pxPerMinute = BASE_PX_PER_MINUTE, tagOnTop,
  hasOverlappingSecondary = false,
}: GCalBusyBlockProps) {
  const [resizeDeltaPx, setResizeDeltaPx] = useState<number | null>(null);
  const [isFront, setIsFront] = useState(false);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `busy_${event.id}` });
  const calendarPicker = usePortalPosition();
  // A recurring/fixed event she doesn't control the wording of (a
  // third-party service's naming, a shared work calendar's convention)
  // can still be renamed HERE, per explicit request — she wants this in
  // her own hands, not a code change she has to ask for every time. See
  // eventTitleOverrides.ts; keyed by the real title so it survives across
  // every occurrence of a recurring event, not just the one clicked.
  const renamePicker = usePortalPosition();
  const [renameDraft, setRenameDraft] = useState('');
  // Bumped after saving a rename purely to force this component to
  // re-read getDisplayTitle() — the override lives in localStorage, which
  // isn't itself reactive state React would otherwise notice changed.
  const [renameVersion, setRenameVersion] = useState(0);
  const displayTitle = useMemo(() => {
    const t = getDisplayTitle(event.title, event.translatedTitle ?? event.title);
    // Work-calendar events read "Punct // ..." like her own blocks (R-1302).
    if (!event.titlePrefix || !t || t.toLowerCase().startsWith(event.titlePrefix.toLowerCase())) return t;
    return `${event.titlePrefix} // ${t}`;
  }, [event.title, event.translatedTitle, event.titlePrefix, renameVersion]);
  const ro = !!event.readOnly;
  const [startDraft, setStartDraft] = useState('');
  // null until she touches it: the end then follows the start and the length is kept.
  const [endDraft, setEndDraft] = useState<string | null>(null);
  const [timeError, setTimeError] = useState(false);
  const canEditTime = !!onEditTime && !ro;
  const canRename = !!onRename && !ro;
  const atTime = (iso: string, hhmm: string) => {
    const d = new Date(iso);
    const [h, m] = hhmm.split(':').map(Number);
    d.setHours(h, m, 0, 0);
    return d;
  };
  const lengthMs = new Date(event.end).getTime() - new Date(event.start).getTime();
  const draftTimes = () => {
    const start = startDraft ? atTime(event.start, startDraft) : new Date(event.start);
    const end = endDraft ? atTime(event.end, endDraft) : new Date(start.getTime() + lengthMs);
    return { start, end };
  };
  const openRename = () => {
    setRenameDraft(canRename ? displayTitle : getOwnOverride(event.title));
    setStartDraft(formatEventTime(event.start)); setEndDraft(null); setTimeError(false);
    renamePicker.open();
  };
  const saveRename = async () => {
    let timeSaved: Promise<void> | undefined;
    if (canEditTime && (startDraft !== formatEventTime(event.start) || endDraft !== null)) {
      const { start, end } = draftTimes();
      if (end <= start) { setTimeError(true); return; }
      if (start.getTime() !== new Date(event.start).getTime() || end.getTime() !== new Date(event.end).getTime()) {
        timeSaved = onEditTime!(event, start.toISOString(), end.toISOString());
      }
    }
    renamePicker.close();
    // Hebrew is translated to English before it is shown (her rule; 9.12).
    const text = /[\u0590-\u05FF]/.test(renameDraft) ? await translateText(renameDraft.trim()) : renameDraft.trim();
    if (canRename) {
      // Untouched name: nothing to write, unless it was so far saved only here.
      if (!text || (text === displayTitle && !getOwnOverride(event.title))) return;
      await timeSaved;
      await onRename!(event, text);
      setRenameVersion(v => v + 1);
      return;
    }
    setTitleOverride(event.title, text); setRenameVersion(v => v + 1);
  };
  const displayHeight = resizeDeltaPx !== null ? Math.max(20, height + resizeDeltaPx) : height;
  const { tag, title: cardTitle } = eventTag(event.calendarName, displayTitle ?? '');
  const durationMin = (new Date(event.end).getTime() - new Date(event.start).getTime()) / 60000;
  // Up to an hour: one line, title + start time. Longer: title, then the time range.
  const short = durationMin <= 60 || displayHeight < 44;
  const startLabel = formatEventTime(event.start);
  const rangeLabel = `${startLabel}–${formatEventTime(event.end)}`;
  // See CalendarTaskBlock: side-by-side overlapping blocks are narrower than
  // the column, so bring-to-front also expands to full width to be readable.
  const front = isFront && !isDragging && resizeDeltaPx === null;
  // See CalendarTaskBlock: a primary with a secondary on it must never
  // expand over the full row (or outrank the secondary's z-index) on hover
  // — the secondary sits almost entirely inside its footprint already, so
  // either would bury it with no way to reach it.
  // Espresso (R-439): overlapping events stay side by side; the tooltip has the full title.
  const expandOnFront = false && front && !hasOverlappingSecondary;

  const style: React.CSSProperties = isOverlay
    ? { width: 180, height: Math.max(height, 32) }
    : {
      position: 'absolute',
      top,
      // See CalendarTaskBlock: the hover delete button needs room that a very
      // short event's own height doesn't have — only grow it while "front".
      height: front ? Math.max(displayHeight, 34) : displayHeight,
      left: expandOnFront ? '0%' : left,
      width: expandOnFront ? '100%' : width,
      opacity: isDragging ? 0.35 : 1,
      zIndex: isDragging || resizeDeltaPx !== null ? 100 : expandOnFront ? 50 : zIndex,
      // Near-opaque so a block with a higher z-index (an overlap secondary)
      // fully occludes whatever renders underneath instead of bleeding through.
      backgroundColor: '#FFFFFF',
      color: 'hsl(var(--foreground))',
      border: '1px solid #EDE6E0',
    };

  const handleResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!onResize) return;
    e.stopPropagation();
    e.preventDefault();
    const startY = e.clientY;
    const startDuration = Math.max(MIN_DURATION_MINUTES, Math.round((new Date(event.end).getTime() - new Date(event.start).getTime()) / 60000));
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);

    const handleMove = (ev: PointerEvent) => {
      setResizeDeltaPx(ev.clientY - startY);
    };
    const handleUp = (ev: PointerEvent) => {
      target.releasePointerCapture(e.pointerId);
      target.removeEventListener('pointermove', handleMove);
      target.removeEventListener('pointerup', handleUp);
      setResizeDeltaPx(null);
      const deltaMinutes = (ev.clientY - startY) / pxPerMinute;
      const snapped = Math.max(
        MIN_DURATION_MINUTES,
        Math.round((startDuration + deltaMinutes) / RESIZE_SNAP_MINUTES) * RESIZE_SNAP_MINUTES,
      );
      if (snapped !== startDuration) onResize(event, snapped);
    };
    target.addEventListener('pointermove', handleMove);
    target.addEventListener('pointerup', handleUp);
  };

  return (
    <div
      ref={setNodeRef}
      {...(isOverlay || ro ? {} : { ...attributes, ...listeners })}
      onClick={() => setIsFront(true)}
      onMouseEnter={() => setIsFront(true)}
      onMouseLeave={() => setIsFront(false)}
      title={`${cardTitle || '(No title)'} · ${rangeLabel}`}
      className={`group overflow-hidden ${short ? 'px-2 py-[3px]' : 'px-2 py-2'} ${isDragging ? '' : 'transition-base'} ${
        isOverlay ? '' : ro ? 'cursor-default' : 'cursor-grab active:cursor-grabbing hover:border-[#D8D0C9]'
      }`}
      style={{ ...style, ...(isOverlay ? { backgroundColor: '#FFFFFF', border: '1px solid #9E5F4E' } : {}) }}
    >
      <EventCardBody title={cardTitle} hasTitle={!!displayTitle} tag={tag} startLabel={startLabel} height={displayHeight} tagOnTop={tagOnTop} />
      {!isOverlay && (
        <div className="absolute top-0.5 right-0.5 flex items-center gap-0.5 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100">
          {!ro && calendars && calendars.length > 0 && onSetCalendar && (
            <button
              ref={calendarPicker.btnRef}
              onClick={(e) => { e.stopPropagation(); calendarPicker.pos ? calendarPicker.close() : calendarPicker.open(); }}
              title="Move to a different calendar"
              className="p-0.5 rounded-md shadow-sm-custom text-foreground/40 hover:text-foreground bg-card/95 transition-base"
            >
              <CalendarClock size={11} />
            </button>
          )}
          {!ro && (
          <InvitePeopleButton
              calendarId={event.calendarId}
              eventId={event.id}
              className="p-0.5 rounded-md shadow-sm-custom text-foreground/40 hover:text-foreground bg-card/95 transition-base"
            />
          )}
          <button
            ref={renamePicker.btnRef}
            onClick={(e) => { e.stopPropagation(); openRename(); }}
            title={canEditTime ? 'Edit name and time' : "Rename how this shows here (doesn't touch the real Google Calendar event)"}
            className="p-0.5 rounded-md shadow-sm-custom text-foreground/40 hover:text-foreground bg-card/95 transition-base"
          >
            <Pencil size={11} />
          </button>
          {onDelete && !ro && (
            <button
              onClick={(e) => { e.stopPropagation(); onDelete(event); }}
              title="Delete from Google Calendar"
              className="p-0.5 rounded-md shadow-sm-custom text-foreground/40 hover:text-destructive bg-card/95 transition-base"
            >
              <Trash2 size={11} />
            </button>
          )}
        </div>
      )}
      {renamePicker.pos && createPortal(
        <div
          ref={renamePicker.popRef}
          onKeyDown={keepKeysInPopup}
          style={{ position: 'fixed', top: renamePicker.pos.top, right: renamePicker.pos.right }}
          className="z-[200] bg-card rounded-xl shadow-overlay border border-border p-2 flex flex-col gap-1.5 w-56"
          onClick={(e) => e.stopPropagation()}
        >
          <input
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)} onFocus={(e) => e.target.select()}
            onKeyDown={(e) => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') renamePicker.close(); }}
            dir="auto"
            autoFocus
            placeholder={displayTitle || 'Display name...'}
            className="w-full px-2 py-1.5 bg-muted border-none rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
          {canEditTime && (
            <div className="flex items-center gap-1">
              <input
                type="time"
                value={startDraft}
                onChange={(e) => { setStartDraft(e.target.value); setTimeError(false); }}
                onKeyDown={(e) => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') renamePicker.close(); }}
                title="Start time"
                className="w-full min-w-0 px-2 py-1.5 bg-muted border-none rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
              <span className="text-[10px] text-muted-foreground/50 shrink-0">–</span>
              <input
                type="time"
                value={endDraft ?? formatEventTime(draftTimes().end.toISOString())}
                onChange={(e) => { setEndDraft(e.target.value); setTimeError(false); }}
                onKeyDown={(e) => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') renamePicker.close(); }}
                title="End time"
                className="w-full min-w-0 px-2 py-1.5 bg-muted border-none rounded-lg text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
          )}
          {timeError && <p className="text-[10px] text-destructive">End time must be after the start time.</p>}
          <p className="text-[10px] text-muted-foreground/70">
            {canRename
              ? `Also changes in Google Calendar${event.recurringEventId ? ' (the name: in every repeat)' : ''}.`
              : 'Only changes how it shows here — the real Google Calendar event is untouched.'}
          </p>
          <div className="flex gap-1.5">
            <button onClick={saveRename} className="flex-1 py-1 text-xs font-medium bg-primary text-primary-foreground rounded-md transition-base">
              Save
            </button>
            <button onClick={() => renamePicker.close()} className="px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground rounded-md transition-base">
              Cancel
            </button>
          </div>
        </div>,
        document.body,
      )}
      {calendarPicker.pos && createPortal(
        <div
          ref={calendarPicker.popRef}
          onKeyDown={keepKeysInPopup}
          style={{ position: 'fixed', top: calendarPicker.pos.top, right: calendarPicker.pos.right }}
          className="z-[200] bg-card rounded-xl shadow-overlay border border-border p-1.5 flex flex-col gap-0.5 min-w-[150px] max-h-56 overflow-y-auto scroll-thin"
          onClick={(e) => e.stopPropagation()}
        >
          {calendars?.map((cal) => (
            <button
              key={cal.id}
              onClick={() => { onSetCalendar?.(event, cal.id); calendarPicker.close(); }}
              className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] text-left hover:bg-muted transition-base ${
                (event.shownCalendarId ?? event.calendarId) === cal.id ? 'bg-muted font-semibold text-foreground' : 'text-foreground/80'
              }`}
            >
              <span className="shrink-0 w-2 h-2 rounded-full" style={{ backgroundColor: cal.backgroundColor ?? '#999' }} />
              <span className="truncate"><English text={cal.summary} /></span>
            </button>
          ))}
        </div>,
        document.body,
      )}

      {onResize && !isOverlay && !ro && (
        <div
          onPointerDown={handleResizeStart}
          onClick={(e) => e.stopPropagation()}
          title="Drag to resize"
          className="absolute bottom-0 left-0 right-0 h-2 cursor-ns-resize opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 flex items-center justify-center transition-base"
        >
          <span className="w-6 h-0.5 rounded-full bg-foreground/30" />
        </div>
      )}
    </div>
  );
}
