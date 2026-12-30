import type { ReactNode } from 'react';
import { EVENT_TAG_STYLES, type EventTagName } from '@/lib/espresso';

interface Props {
  title: string;
  hasTitle: boolean;
  tag: EventTagName | null;
  startLabel?: string;
  height: number;
  icons?: ReactNode;
}

/** Inside of an event card on the hourly grid: title, small status square, tag and start time. */
export function EventCardBody({ title, hasTitle, tag, startLabel, height, icons }: Props) {
  const showFooter = height >= 56 && (!!tag || !!startLabel);
  const lines = Math.max(1, Math.floor((height - 16 - (showFooter ? 24 : 0)) / 17));
  const t = tag ? EVENT_TAG_STYLES[tag] : null;
  // Short cards have no room for the tag, so the project goes back in front of the title.
  const prefix = !showFooter && title && (tag === 'Punct' || tag === 'Duvdevan') && !title.toLowerCase().startsWith(tag.toLowerCase())
    ? `${tag} // ` : '';
  return (
    <div className="relative h-full min-w-0 flex flex-col overflow-hidden">
      <span
        aria-hidden
        className="absolute top-[3px] right-0 w-[6px] h-[6px]"
        style={{ backgroundColor: t?.dot ?? '#CFC6BE' }}
      />
      <p
        dir="auto"
        className={`font-card text-[14px] leading-[17px] pr-3 ${hasTitle ? '' : 'italic opacity-60'}`}
        style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden', overflowWrap: 'normal', wordBreak: 'normal' }}
      >
        {icons}{prefix}{title || '(No title)'}
      </p>
      {showFooter && (
        <div className="mt-auto pt-1 flex items-center justify-between gap-1 min-w-0">
          {t && tag ? (
            <span
              className="min-w-0 truncate text-[9.5px] leading-[12px] px-1 py-[3px] font-medium"
              style={{ backgroundColor: t.bg, color: t.fg }}
            >
              {tag}
            </span>
          ) : <span />}
          {startLabel && <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">{startLabel}</span>}
        </div>
      )}
    </div>
  );
}
