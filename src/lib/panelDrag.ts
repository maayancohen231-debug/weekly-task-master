import type { DragEvent } from 'react';

/**
 * Native drag data for the Google Calendar side panel (R-2147). The
 * extension's script on calendar.google.com reads this type on drop.
 */
export const WTM_DRAG_TYPE = 'application/x-wtm';

export type PanelDragPayload =
  | { kind: 'task'; id: string; title: string }
  | { kind: 'lib'; id: string; title: string }
  | { kind: 'new'; title: string; duration: number };

export function setPanelDragData(e: DragEvent, payload: PanelDragPayload) {
  const json = JSON.stringify(payload);
  e.dataTransfer.setData(WTM_DRAG_TYPE, json);
  // Plain-text copy with a marker, in case the custom type is lost on the way.
  e.dataTransfer.setData('text/plain', `wtm:${json}`);
  e.dataTransfer.effectAllowed = 'copy';
}
