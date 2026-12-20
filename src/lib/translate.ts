/** Old free machine-translation fallback — lower quality, but needs no server config, so it keeps translation working while ANTHROPIC_API_KEY isn't set on Vercel yet. */
async function translateViaMyMemory(text: string): Promise<string> {
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=he|en`;
    const res = await fetch(url);
    const data = await res.json();
    const translated: string = data?.responseData?.translatedText;
    if (translated && translated.toLowerCase() !== text.toLowerCase()) return translated;
    return text;
  } catch {
    return text;
  }
}

// Translations are remembered (browser storage + in-flight dedupe), so moving between weeks
// does not send every Hebrew calendar title to the server again.
const CACHE_KEY = 'translate:cache:v1';
let cache: Record<string, string> | null = null;
const inFlight = new Map<string, Promise<string>>();
function loadCache(): Record<string, string> {
  if (cache) return cache;
  try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}') ?? {}; } catch { cache = {}; }
  return cache!;
}
function remember(text: string, translated: string) {
  const c = loadCache();
  c[text] = translated;
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch { /* storage full or blocked */ }
}
export function getCachedTranslation(text: string): string | undefined {
  return loadCache()[text];
}

/** "פונקט" comes back as "Punkt" or "Puncture"; the company is always written "Punct" (and the PUNCT calendar is matched on that word). */
export function fixBrandNames(text: string): string {
  return text.replace(/\b[PF]un(?:kt|cture|ct)\b/gi, 'Punct');
}

export async function translateText(text: string): Promise<string> {
  const isHebrew = /[֐-׿]/.test(text);
  if (!isHebrew) return text;
  const hit = getCachedTranslation(text);
  if (hit) return fixBrandNames(hit);
  const pending = inFlight.get(text);
  if (pending) return pending;
  const p = translateUncached(text).then(fixBrandNames).then(t => { if (t && t !== text) remember(text, t); return t; }).finally(() => inFlight.delete(text));
  inFlight.set(text, p);
  return p;
}

async function translateUncached(text: string): Promise<string> {
  try {
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) return translateViaMyMemory(text);
    const data = await res.json();
    return typeof data.translated === 'string' && data.translated ? data.translated : translateViaMyMemory(text);
  } catch {
    return translateViaMyMemory(text);
  }
}
