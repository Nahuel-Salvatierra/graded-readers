import fs from "node:fs/promises";
import path from "node:path";
import { OUT, WORDLISTS } from "./paths.js";
import { readJson } from "./fs.js";

const TOKEN_RE = /[a-z']+/g;

/** Same morphological candidates as app/src/lib/dictionary.ts lookupGloss. */
export function lookupCandidates(rawWord: string): string[] {
  const word = rawWord
    .toLowerCase()
    .replace(/^[^a-z']+|[^a-z']+$/gi, "")
    .replace(/^'+|'+$/g, "");
  if (!word || word.length < 1) return [];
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
    candidates.push(stem, `${word.slice(0, -1)}`);
    if (stem.length >= 2 && stem.at(-1) === stem.at(-2)) {
      candidates.push(stem.slice(0, -1));
    }
  }
  return candidates;
}

export function dictHasWord(
  dict: Record<string, string> | Map<string, string>,
  rawWord: string,
): boolean {
  const get = (k: string): string | undefined =>
    dict instanceof Map ? dict.get(k) : dict[k];
  for (const c of lookupCandidates(rawWord)) {
    const hit = get(c);
    if (hit) return true;
  }
  return false;
}

export function tokenizeText(text: string): string[] {
  const out: string[] = [];
  for (const t of text.toLowerCase().match(TOKEN_RE) ?? []) {
    const w = t.replace(/^'+|'+$/g, "");
    if (w.length >= 2) out.push(w);
  }
  return out;
}

export async function collectCorpusTokens(): Promise<Set<string>> {
  const words = new Set<string>();

  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        await walk(p);
        continue;
      }
      if (!ent.name.startsWith("ch-") || !ent.name.endsWith(".json")) continue;
      const ch = await readJson<{ text?: string; originalText?: string }>(p);
      for (const field of [ch?.text, ch?.originalText]) {
        if (!field) continue;
        for (const t of tokenizeText(field)) {
          if (t.length >= 2) words.add(t);
        }
      }
    }
  }

  await walk(OUT);

  for (const name of ["a2.txt", "b2.txt"]) {
    try {
      const raw = await fs.readFile(path.join(WORDLISTS, name), "utf8");
      for (const line of raw.split(/\r?\n/)) {
        const w = line.trim().toLowerCase();
        if (w.length >= 2) words.add(w);
      }
    } catch {
      /* optional */
    }
  }

  return words;
}

export type CoverageReport = {
  totalTokens: number;
  hits: number;
  misses: number;
  coveragePct: number;
  missing: string[];
};

export function coverageAgainstDict(
  tokens: Iterable<string>,
  dict: Record<string, string> | Map<string, string>,
): CoverageReport {
  const missing: string[] = [];
  let hits = 0;
  let total = 0;
  for (const t of tokens) {
    total += 1;
    if (dictHasWord(dict, t)) hits += 1;
    else missing.push(t);
  }
  missing.sort((a, b) => a.localeCompare(b));
  return {
    totalTokens: total,
    hits,
    misses: missing.length,
    coveragePct: total === 0 ? 100 : (100 * hits) / total,
    missing,
  };
}
