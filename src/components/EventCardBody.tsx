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
  tagOnTop?: boolean;
}

/** Inside of an event card on the hourly grid: title, then calendar tag and start time at the bottom.
 * When another card covers the bottom of this one (tagOnTop) they move above the title.
 * Short cards keep the tag beside the title. */
export function EventCardBody({ title, hasTitle, tag, startLabel, height, icons, tagOnTop = false }: Props) {
  const label = useEnglish(tag?.label);
  const showMeta = height >= 56 && (!!tag || !!startLabel);
  const lines = Math.max(1, Math.floor((height - 16 - (showMeta ? 24 : 0)) / 17));
  const chip = (className: string) => tag && (
    <span
      title={label}
      className={`truncate text-[9.5px] leading-[12px] px-1 font-medium ${className}`}
      style={{ backgroundColor: tag.bg, color: tag.fg }}
    >
      {label}
    </span>
  );
  const meta = showMeta && (
    <div className={`${tagOnTop ? 'mb-1' : 'mt-auto pt-1'} flex items-center justify-between gap-1 min-w-0`}>
      {chip('min-w-0 py-[3px]') ?? <span />}
      {startLabel && <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">{startLabel}</span>}
    </div>
  );
  return (
    <div className="relative h-full min-w-0 flex flex-col overflow-hidden">
      {tagOnTop && meta}
      <div className="flex items-start gap-1 min-w-0">
        <p
          dir="auto"
          className={`flex-1 min-w-0 font-card text-[14px] leading-[17px] ${hasTitle ? '' : 'italic opacity-60'}`}
          style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden', overflowWrap: 'normal', wordBreak: 'normal' }}
        >
          {icons}{title || '(No title)'}
        </p>
        {!showMeta && chip('shrink-0 max-w-[45%] py-px mt-px')}
      </div>
      {!tagOnTop && meta}
    </div>
  );
}
