import type { Gloss } from "../../schemas/content.js";
import { readJson, sleep } from "./fs.js";
import { WORDLISTS } from "./paths.js";
import path from "node:path";

const STOP = new Set([
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "of", "for",
  "is", "are", "was", "were", "be", "been", "being", "have", "has", "had",
  "do", "does", "did", "will", "would", "could", "should", "may", "might",
  "must", "shall", "can", "with", "from", "by", "as", "into", "about",
  "than", "then", "that", "this", "these", "those", "it", "its", "he", "she",
  "they", "them", "his", "her", "their", "we", "you", "i", "my", "your",
  "our", "not", "no", "yes", "so", "if", "when", "where", "what", "who",
  "which", "how", "there", "here", "up", "out", "all", "very", "just",
]);

export async function loadStaticGlossDict(): Promise<Map<string, string>> {
  const file = path.join(WORDLISTS, "gloss-es.json");
  const data = await readJson<Record<string, string>>(file);
  return new Map(Object.entries(data ?? {}));
}

/** Build glosses offline: static dict first, then MyMemory for gaps (convert-time only). */
export async function buildChapterGlosses(
  text: string,
  options?: { maxWords?: number; fetchMissing?: boolean },
): Promise<Gloss[]> {
  const maxWords = options?.maxWords ?? 500;
  const fetchMissing = options?.fetchMissing !== false;
  const dict = await loadStaticGlossDict();
  const counts = new Map<string, number>();

  for (const token of text.toLowerCase().match(/[a-z']+/g) ?? []) {
    if (token.length < 4 || STOP.has(token)) continue;
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }

  const ranked = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([w]) => w)
    .slice(0, maxWords);

  const glosses: Gloss[] = [];
  for (const word of ranked) {
    let glossEs = dict.get(word);
    if (!glossEs && fetchMissing) {
      glossEs = await fetchMyMemoryEs(word);
      if (glossEs) dict.set(word, glossEs);
      await sleep(120);
    }
    if (!glossEs) continue;
    glosses.push({ word, glossEs });
  }
  return glosses;
}

async function fetchMyMemoryEs(word: string): Promise<string | null> {
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(word)}&langpair=en|es`;
    const res = await fetch(url, {
      headers: { "User-Agent": "graded-readers-local/0.1" },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      responseData?: { translatedText?: string };
    };
    const t = data.responseData?.translatedText?.trim();
    if (!t || t.toLowerCase() === word.toLowerCase()) return null;
    if (t.length > 80) return null;
    return t;
  } catch {
    return null;
  }
}
