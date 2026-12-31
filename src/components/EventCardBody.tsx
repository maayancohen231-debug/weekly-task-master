import type { ReactNode } from 'react';
import type { EventTag } from '@/lib/espresso';
import { useEnglish } from '@/lib/useEnglish';

interface Props {
  title: string;
  hasTitle: boolean;
  tag: EventTag | null;
  startLabel?: string;
  height: number;
  icons?: ReactNode;
}

/** Inside of an event card on the hourly grid: calendar tag and start time on top, then the title.
 * The tag sits on top so it stays visible when another card overlaps the lower part.
 * Short cards keep the tag beside the title. */
export function EventCardBody({ title, hasTitle, tag, startLabel, height, icons }: Props) {
  const label = useEnglish(tag?.label);
  const showHeader = height >= 56 && (!!tag || !!startLabel);
  const lines = Math.max(1, Math.floor((height - 16 - (showHeader ? 22 : 0)) / 17));
  const chip = (className: string) => tag && (
    <span
      title={label}
      className={`truncate text-[9.5px] leading-[12px] px-1 font-medium ${className}`}
      style={{ backgroundColor: tag.bg, color: tag.fg }}
    >
      {label}
    </span>
  );
  return (
    <div className="relative h-full min-w-0 flex flex-col overflow-hidden">
      {showHeader && (
        <div className="mb-1 flex items-center justify-between gap-1 min-w-0">
          {chip('min-w-0 py-[3px]') ?? <span />}
          {startLabel && <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">{startLabel}</span>}
        </div>
      )}
      <div className="flex items-start gap-1 min-w-0">
        <p
          dir="auto"
          className={`flex-1 min-w-0 font-card text-[14px] leading-[17px] ${hasTitle ? '' : 'italic opacity-60'}`}
          style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden', overflowWrap: 'normal', wordBreak: 'normal' }}
        >
          {icons}{title || '(No title)'}
        </p>
        {!showHeader && chip('shrink-0 max-w-[45%] py-px mt-px')}
      </div>
    </div>
  );
}
