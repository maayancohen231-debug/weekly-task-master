import { useCallback, useEffect, useState } from 'react';

/**
 * "Espresso" look (R-439): every event is coloured by the category of the
 * Google calendar it lives in, with fixed colours. Her answer (20.11): the
 * fixed palette wins over Google's own calendar colour, and there is no
 * per-block colour picker any more.
 */
export type EspressoCategory = 'duvdevan' | 'studies' | 'personal' | 'friends' | 'trips' | 'punct';

export interface CategoryStyle {
  id: EspressoCategory;
  label: string;
  bg: string;
  fg: string;
  /** Inner hairline for the very light category, which disappears without it. */
  ring?: string;
}

export const ESPRESSO_CATEGORIES: CategoryStyle[] = [
  { id: 'duvdevan', label: 'Duvdevan', bg: '#D9574C', fg: '#FFFFFF' },
  { id: 'studies', label: 'Studies', bg: '#7FA6D6', fg: '#1B3350' },
  { id: 'personal', label: 'Personal', bg: '#7DB87A', fg: '#1D4420' },
  { id: 'friends', label: 'Friends & family', bg: '#A98BC9', fg: '#331C4A' },
  { id: 'trips', label: 'Trips & travel', bg: '#5FB3AD', fg: '#123E3B' },
  { id: 'punct', label: 'PUNCT', bg: '#F2CB45', fg: '#4F3B00' },
];

const BY_ID = Object.fromEntries(ESPRESSO_CATEGORIES.map(c => [c.id, c])) as Record<EspressoCategory, CategoryStyle>;

const RULES: Array<[EspressoCategory, RegExp]> = [
  ['punct', /punct|פונקט/i],
  ['duvdevan', /duvdevan|דובדבן|חוסן|mindwell|open ?space|service time/i],
  ['studies', /stud|univers|לימוד|psycholog|אקדמ/i],
  ['trips', /trip|travel|טיול|נסיע/i],
  ['friends', /friend|fam|birthday|shabbat|חבר|משפח|יום הולדת|שבת/i],
];

/** Category of a calendar, by its name. Anything unrecognised is Personal. */
export function categoryOf(calendarName: string | undefined | null): EspressoCategory {
  if (!calendarName) return 'personal';
  for (const [cat, re] of RULES) if (re.test(calendarName)) return cat;
  return 'personal';
}

export function categoryStyle(calendarName: string | undefined | null): CategoryStyle {
  return BY_ID[categoryOf(calendarName)];
}

const HIDDEN_KEY = 'wtm-hidden-categories';

function readHidden(): Set<EspressoCategory> {
  try {
    const raw = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((x): x is EspressoCategory => x in BY_ID) : []);
  } catch {
    return new Set();
  }
}

/** "My calendars" checkboxes: which categories are hidden, kept in this browser. */
export function useHiddenCategories() {
  const [hidden, setHidden] = useState<Set<EspressoCategory>>(readHidden);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === HIDDEN_KEY) setHidden(readHidden()); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const toggle = useCallback((cat: EspressoCategory) => {
    setHidden(prev => {
      const next = new Set(prev);
      next.has(cat) ? next.delete(cat) : next.add(cat);
      try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next])); } catch { /* private mode */ }
      return next;
    });
  }, []);
  return { hidden, toggle };
}


/** Small tag on an event card: Punct / Duvdevan / Call / Shabbat, else the name of the calendar the event lives in. */
export interface EventTag { label: string; bg: string; fg: string }

const NAMED_TAGS = {
  Punct: { label: 'Punct', bg: '#FAE28C', fg: '#4F3B00' },
  Duvdevan: { label: 'Duvdevan', bg: '#F59A92', fg: '#5E0F0F' },
  Call: { label: 'Call', bg: '#BFE3EE', fg: '#123F4E' },
  Shabbat: { label: 'Shabbat', bg: '#F9C9DE', fg: '#6A1C43' },
} satisfies Record<string, EventTag>;

const TAG_BY_CALENDAR: Array<[keyof typeof NAMED_TAGS, RegExp]> = [
  ['Shabbat', /shabbat|שבת/i],
  ['Punct', /punct|פונקט/i],
  ['Duvdevan', /duvdevan|דובדבן/i],
  ['Call', /\bcalls?\b|שיחה/i],
];

/**
 * Every other calendar has a colour of its own (R-2936), no grey. Matched by
 * calendar name, first match wins, so the specific names come first.
 */
const CALENDAR_COLORS: Array<[RegExp, { bg: string; fg: string }]> = [
  [/busy era/i, { bg: '#BFE3B4', fg: '#1D4420' }],
  [/fitness/i, { bg: '#C9E84F', fg: '#3C4700' }],
  [/personal growth/i, { bg: '#8FDDBB', fg: '#0D4630' }],
  [/psycholog/i, { bg: '#9CC0F7', fg: '#12305F' }],
  [/army mentors/i, { bg: '#1F7A5C', fg: '#FFFFFF' }],
  [/techtroop/i, { bg: '#1B2F6B', fg: '#FFFFFF' }],
  [/fauda/i, { bg: '#AD4F17', fg: '#FFFFFF' }],
  [/mindwell/i, { bg: '#7450C4', fg: '#FFFFFF' }],
  [/service time/i, { bg: '#5B7326', fg: '#FFFFFF' }],
  [/חוסן/, { bg: '#B8307F', fg: '#FFFFFF' }],
  [/חגים|holidays in/i, { bg: '#E58AD0', fg: '#4A0D3C' }],
  [/availability/i, { bg: '#0F7285', fg: '#FFFFFF' }],
  [/friends/i, { bg: '#CDB0F2', fg: '#45256B' }],
  [/\bfam/i, { bg: '#FBBE85', fg: '#5C2C00' }],
  [/trips/i, { bg: '#7FDDE0', fg: '#0B4346' }],
  [/studies/i, { bg: '#2A66D0', fg: '#FFFFFF' }],
];

/** For a calendar added later: picked by its name, so it stays the same on every load. */
const SPARE_COLORS = [
  { bg: '#8C2F39', fg: '#FFFFFF' },
  { bg: '#4B2E83', fg: '#FFFFFF' },
  { bg: '#0B5D1E', fg: '#FFFFFF' },
  { bg: '#C9A400', fg: '#2E2500' },
  { bg: '#FF8A5C', fg: '#4A1700' },
];

function calendarColors(calendarName: string): { bg: string; fg: string } {
  for (const [re, colors] of CALENDAR_COLORS) if (re.test(calendarName)) return colors;
  if (calendarName.includes('@')) return CALENDAR_COLORS[0][1]; // her main calendar, unnamed
  let hash = 0;
  for (const ch of calendarName.trim()) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return SPARE_COLORS[hash % SPARE_COLORS.length];
}

const PREFIX_RE = /^\s*(punct|duvdevan)\s*(?:\/\/|:)\s*/i;

function calendarTag(calendarName: string): EventTag {
  const { bg, fg } = calendarColors(calendarName);
  // Google names the main calendar after its email address.
  const name = calendarName.includes('@') ? '' : calendarName.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').trim();
  return { label: name || 'Personal', bg, fg };
}

/** Tag (null only when the event has no calendar), and the title without the "Punct //" / "Duvdevan //" prefix. */
export function eventTag(calendarName: string | undefined | null, title: string): { tag: EventTag | null; title: string } {
  const m = title.match(PREFIX_RE);
  const shown = m ? title.slice(m[0].length) || title : title;
  let tag: EventTag | null = null;
  if (calendarName) for (const [t, re] of TAG_BY_CALENDAR) if (re.test(calendarName)) { tag = NAMED_TAGS[t]; break; }
  if (!tag && m) tag = m[1].toLowerCase() === 'punct' ? NAMED_TAGS.Punct : NAMED_TAGS.Duvdevan;
  if (!tag && calendarName) tag = calendarTag(calendarName);
  return { tag, title: shown };
}
