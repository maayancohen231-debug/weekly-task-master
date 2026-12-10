import { useEffect, useState } from 'react';
import { getCachedTranslation, translateText } from '@/lib/translate';

const HEBREW = /[֐-׿]/;

/** Shows Hebrew text in English (display only; e.g. calendar names from Google). Her rule: nothing in Hebrew on screen. */
export function useEnglish(text: string | undefined): string {
  const initial = text && HEBREW.test(text) ? (getCachedTranslation(text) ?? text) : (text ?? '');
  const [out, setOut] = useState(initial);
  useEffect(() => {
    setOut(initial);
    if (!text || !HEBREW.test(text) || getCachedTranslation(text)) return;
    let alive = true;
    translateText(text).then(t => { if (alive) setOut(t); });
    return () => { alive = false; };
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  return out;
}

export function English({ text }: { text: string | undefined }) {
  return useEnglish(text);
}
