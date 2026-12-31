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
  { id: 'studies', label: 'Studies', bg: '#E6D7C3', fg: '#3A241C' },
  { id: 'personal', label: 'Personal', bg: '#EFE8DC', fg: '#3A241C', ring: '#DDD0BC' },
  { id: 'friends', label: 'Friends & family', bg: '#916549', fg: '#FFFFFF' },
  { id: 'trips', label: 'Trips & travel', bg: '#59392D', fg: '#FFFFFF' },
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
  Duvdevan: { label: 'Duvdevan', bg: '#F3B5AE', fg: '#701414' },
  Call: { label: 'Call', bg: '#D5E0CF', fg: '#2F4A2A' },
  Shabbat: { label: 'Shabbat', bg: '#EBD5DC', fg: '#6A2C43' },
} satisfies Record<string, EventTag>;

const TAG_BY_CALENDAR: Array<[keyof typeof NAMED_TAGS, RegExp]> = [
  ['Shabbat', /shabbat|שבת/i],
  ['Punct', /punct|פונקט/i],
  ['Duvdevan', /duvdevan|דובדבן/i],
  ['Call', /\bcalls?\b|שיחה/i],
];

/** Tag colours of every other calendar, by category. */
const CATEGORY_TAG_COLORS: Record<EspressoCategory, { bg: string; fg: string }> = {
  punct: NAMED_TAGS.Punct,
  duvdevan: NAMED_TAGS.Duvdevan,
  studies: { bg: '#D6E0EC', fg: '#28415F' },
  friends: { bg: '#E3D9EC', fg: '#4B2F66' },
  trips: { bg: '#CFE3E1', fg: '#1F4A47' },
  personal: { bg: '#EAE4DD', fg: '#4A3F37' },
};

const PREFIX_RE = /^\s*(punct|duvdevan)\s*(?:\/\/|:)\s*/i;

function calendarTag(calendarName: string): EventTag {
  const { bg, fg } = CATEGORY_TAG_COLORS[categoryOf(calendarName)];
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
