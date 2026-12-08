import type { KeyboardEvent } from 'react';

// A popup rendered with createPortal still bubbles React events up to the
// component that owns it. The event blocks own a dnd-kit drag handle whose
// keyboard sensor starts a "keyboard drag" on Space/Enter and swallows the
// key, so typing a space in a popup's text box did nothing and the box felt
// stuck (R-1302). Stop typing keys at the popup's edge. Escape still bubbles,
// so the document-level "Escape closes the popup" listeners keep working.
export function keepKeysInPopup(e: KeyboardEvent) {
  if (e.key !== 'Escape') e.stopPropagation();
}
