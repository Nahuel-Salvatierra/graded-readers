import type { CefrLevel, Gloss } from "../../schemas/content.js";
import { sentencesToParagraphs } from "./paragraphs.js";

/**
 * Offline fallback when Ollama is unavailable.
 * Keeps COMPLETE sentences, walks in order, outputs PARAGRAPHS.
 * Not a true CEFR rewrite — mark needs_rewrite when judging.
 */
export function simplifyHeuristic(
  text: string,
  level: CefrLevel,
  wordlist: Set<string>,
  glossDict: Map<string, string>,
): { summary: string; text: string; glosses: Gloss[] } {
  const sentences = splitSentences(text);
  const hardMaxWords = level === "a2" ? 45 : 60;
  const targetWords = level === "a2" ? 1100 : 1700;

  const kept: string[] = [];
  let words = 0;

  for (const raw of sentences) {
    for (const piece of expandLongSentence(raw, hardMaxWords)) {
      const sentence = cleanSentence(piece);
      const n = wordCount(sentence);
      if (n < 4) continue;
      if (kept.length > 0 && words + n > targetWords) {
        return finish(kept, level, wordlist, glossDict);
      }
      kept.push(sentence);
      words += n;
    }
  }

  if (kept.length === 0) {
    kept.push(...sentences.slice(0, 8).map(cleanSentence).filter(Boolean));
  }

  return finish(kept, level, wordlist, glossDict);
}

function finish(
  kept: string[],
  level: CefrLevel,
  wordlist: Set<string>,
  glossDict: Map<string, string>,
): { text: string; summary: string; glosses: Gloss[] } {
  const simplified = sentencesToParagraphs(kept, level === "a2" ? 3 : 4);
  const summary =
    kept[0]?.slice(0, 160) ||
    (level === "a2"
      ? "A part of the story in simpler English."
      : "This chapter continues the story in clearer English.");
  return {
    text: simplified,
    summary,
    glosses: buildGlosses(simplified, wordlist, glossDict),
  };
}

function expandLongSentence(sentence: string, hardMaxWords: number): string[] {
  const n = wordCount(sentence);
  if (n <= hardMaxWords) return [sentence];

  const clauses = sentence
    .split(/(?<=;)\s+|(?<=—)\s+|(?<=,)\s+(?=and\s|but\s|so\s|for\s|which\s|who\s)/i)
    .map((c) => c.trim())
    .filter(Boolean);

  if (clauses.length < 2) return [sentence];

  const rebuilt: string[] = [];
  let buf = "";
  for (const clause of clauses) {
    const next = buf ? `${buf} ${clause}` : clause;
    if (wordCount(next) > hardMaxWords && buf) {
      rebuilt.push(ensurePeriod(buf));
      buf = clause;
    } else {
      buf = next;
    }
  }
  if (buf) rebuilt.push(ensurePeriod(buf));
  return rebuilt.length > 0 ? rebuilt : [sentence];
}

function ensurePeriod(s: string): string {
  const t = s.trim();
  if (/[.!?]"?$/.test(t) || /[.!?]”$/.test(t)) return t;
  return `${t}.`;
}

function splitSentences(text: string): string[] {
  const normalized = text
    .replace(/\r\n/g, "\n")
    .replace(/\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return normalized
    .split(/(?<=[.!?])\s+(?=[“"‘'A-Z])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function wordCount(sentence: string): number {
  return sentence.split(/\s+/).filter(Boolean).length;
}

function cleanSentence(sentence: string): string {
  const cleaned = sentence
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/,\./g, ".")
    .replace(/([.!?])\s+([a-z])/g, (_, p, letter: string) => `${p} ${letter.toUpperCase()}`)
    .trim();
  if (!cleaned) return cleaned;
  return cleaned[0].toUpperCase() + cleaned.slice(1);
}

function buildGlosses(
  text: string,
  wordlist: Set<string>,
  glossDict: Map<string, string>,
): Gloss[] {
  const glosses: Gloss[] = [];
  const seen = new Set<string>();
  for (const token of text.toLowerCase().match(/[a-z']+/g) ?? []) {
    if (token.length < 4 || wordlist.has(token) || seen.has(token)) continue;
    const glossEs = glossDict.get(token);
    if (!glossEs) continue;
    seen.add(token);
    glosses.push({ word: token, glossEs });
    if (glosses.length >= 40) break;
  }
  return glosses;
}
