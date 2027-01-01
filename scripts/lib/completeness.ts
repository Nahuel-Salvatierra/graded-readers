import fs from "node:fs/promises";
import path from "node:path";
import type { CatalogEntry, CefrLevel, Chapter } from "../../schemas/content.js";
import { readJson } from "./fs.js";
import { OUT, SOURCES } from "./paths.js";

const CUT_MARKER = /\n…\s*$/;
const MIN_ADAPTED_RATIO = 0.15;
const MIN_SOURCE_RATIO = 0.9;
const MAX_SOURCE_RATIO = 1.02;
const MAX_MISSING_WORDS = 150;
const PHRASE_WORDS = 6;
const MAX_FRONT_MATTER_WORDS = 250;

type BookLevels = Pick<CatalogEntry, "slug" | "gutenbergId" | "levels">;

function collapseSpaces(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function toPhrases(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ");
  const phrases: string[] = [];
  for (let i = 0; i + PHRASE_WORDS <= words.length; i += 1) {
    phrases.push(words.slice(i, i + PHRASE_WORDS).join(" "));
  }
  return phrases;
}

function longestMissingPassage(source: string, originals: string[]): number {
  const known = new Set(originals.flatMap(toPhrases));
  let current = 0;
  let longest = 0;
  const phrases = toPhrases(source);
  // Contents entries come back later as chapter headings; lost prose does not.
  const lastPosition = new Map(phrases.map((phrase, i) => [phrase, i]));
  const isRepeatedLater = (phrase: string, i: number) =>
    lastPosition.get(phrase) !== i;
  const firstCovered = phrases.findIndex(
    (phrase, i) => known.has(phrase) && !isRepeatedLater(phrase, i),
  );
  const head = phrases.slice(0, Math.max(firstCovered, 0));
  const isFrontMatter =
    /^\s*(table of )?contents[:.]?\s*$/im.test(source.slice(0, 2000)) &&
    head.some((phrase) => phrase.split(" ").includes("contents")) &&
    head.filter((phrase, i) => !isRepeatedLater(phrase, i)).length <=
      MAX_FRONT_MATTER_WORDS;
  for (const phrase of isFrontMatter ? phrases.slice(firstCovered) : phrases) {
    current = known.has(phrase) ? 0 : current + 1;
    longest = Math.max(longest, current);
  }
  return longest;
}

async function readLevel(slug: string, level: CefrLevel): Promise<Chapter[]> {
  const dir = path.join(OUT, slug, level);
  const files = (await fs.readdir(dir)).filter((f) => /^ch-\d+\.json$/.test(f));
  const chapters = await Promise.all(
    files.map((file) => readJson<Chapter>(path.join(dir, file))),
  );
  return chapters.filter((chapter) => chapter !== null);
}

function coversSource(chapters: Chapter[], source: string): boolean {
  const originals = chapters.map((chapter) => chapter.originalText ?? "");
  const isEveryChapterWhole = chapters.every((chapter, i) => {
    const original = originals[i] ?? "";
    return (
      !CUT_MARKER.test(original) &&
      chapter.text.length >= original.length * MIN_ADAPTED_RATIO
    );
  });
  if (!isEveryChapterWhole) return false;

  const originalLength = originals.reduce(
    (total, original) => total + collapseSpaces(original).length,
    0,
  );
  const ratio = originalLength / collapseSpaces(source).length;
  if (ratio < MIN_SOURCE_RATIO || ratio > MAX_SOURCE_RATIO) return false;

  return longestMissingPassage(source, originals) <= MAX_MISSING_WORDS;
}

/**
 * Levels whose chapters cover the whole source text: nothing cut, missing or
 * repeated, and no chapter reduced to a short summary.
 */
export async function getCompleteLevels(book: BookLevels): Promise<CefrLevel[]> {
  if (book.gutenbergId == null) return [];
  let source: string;
  try {
    source = await fs.readFile(
      path.join(SOURCES, String(book.gutenbergId), "text.txt"),
      "utf8",
    );
  } catch {
    return [];
  }
  const complete: CefrLevel[] = [];
  for (const level of book.levels) {
    if (coversSource(await readLevel(book.slug, level), source)) {
      complete.push(level);
    }
  }
  return complete;
}

export async function keepCompleteLevels(
  entries: CatalogEntry[],
): Promise<CatalogEntry[]> {
  const result: CatalogEntry[] = [];
  for (const entry of entries) {
    const levels = await getCompleteLevels(entry);
    if (levels.length === 0) continue;
    result.push({
      ...entry,
      levels,
      chapterCounts: Object.fromEntries(
        levels.map((level) => [level, entry.chapterCounts[level] ?? 0]),
      ),
    });
  }
  return result;
}
