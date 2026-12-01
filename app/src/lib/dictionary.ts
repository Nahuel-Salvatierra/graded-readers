import { contentUrl } from "./contentUrl";

let loadPromise: Promise<Map<string, string>> | null = null;

export async function loadDictionary(
  chapterGlosses: { word: string; glossEs: string }[] = [],
): Promise<Map<string, string>> {
  if (!loadPromise) {
    loadPromise = (async () => {
      const map = new Map<string, string>();
      try {
        const res = await fetch(contentUrl("/dictionaries/en-es.json"));
        if (res.ok) {
          const data = (await res.json()) as Record<string, string>;
          for (const [k, v] of Object.entries(data)) {
            if (k && v) map.set(k.toLowerCase(), v);
          }
        }
      } catch {
        /* optional file */
      }
      return map;
    })();
  }
  const map = await loadPromise;
  for (const g of chapterGlosses) {
    if (g.word && g.glossEs) {
      map.set(g.word.toLowerCase(), g.glossEs);
    }
  }
  return map;
}

export function lookupGloss(
  dict: Map<string, string> | null,
  rawWord: string,
): string | null {
  const word = rawWord
    .toLowerCase()
    .replace(/^[^a-z']+|[^a-z']+$/gi, "")
    .replace(/^'+|'+$/g, "");
  if (!word || word.length < 1) return null;
  if (!dict) return null;
  if (dict.has(word)) return dict.get(word) ?? null;
  // simple plural / -ed / -ing fallbacks
  const candidates = [word];
  if (word.endsWith("'s") && word.length > 3) {
    candidates.push(word.slice(0, -2));
  }
  if (word.endsWith("s'") && word.length > 3) {
    candidates.push(word.slice(0, -2));
  }
  if (word.includes("'")) {
    candidates.push(word.replace(/'/g, ""));
  }
  if (word.endsWith("ies") && word.length > 4) {
    candidates.push(`${word.slice(0, -3)}y`);
  }
  if (word.endsWith("ied") && word.length > 4) {
    candidates.push(`${word.slice(0, -3)}y`);
  }
  if (word.endsWith("es") && word.length > 3) candidates.push(word.slice(0, -2));
  if (word.endsWith("s") && word.length > 2) candidates.push(word.slice(0, -1));
  if (word.endsWith("ing") && word.length > 5) {
    const stem = word.slice(0, -3);
    candidates.push(stem, `${stem}e`);
    if (stem.length >= 2 && stem.at(-1) === stem.at(-2)) {
      candidates.push(stem.slice(0, -1));
    }
  }
  if (word.endsWith("ed") && word.length > 4) {
    const stem = word.slice(0, -2);
    candidates.push(stem, word.slice(0, -1));
    if (stem.length >= 2 && stem.at(-1) === stem.at(-2)) {
      candidates.push(stem.slice(0, -1));
    }
  }
  for (const c of candidates) {
    const hit = dict.get(c);
    if (hit) return hit;
  }
  return null;
}
