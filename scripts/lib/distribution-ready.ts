import fs from "node:fs/promises";
import path from "node:path";
import type { CefrLevel, Chapter } from "../../schemas/content.js";
import { readJson } from "./fs.js";

const LEVELS: CefrLevel[] = ["a2", "b2"];

export type LevelReadyInfo = {
  /** Chapter counts for levels that are fully ready (≥ threshold on every chapter). */
  levels: CefrLevel[];
  chapterCounts: Partial<Record<CefrLevel, number>>;
};

async function levelIsReady(
  bookDir: string,
  level: CefrLevel,
  threshold: number,
): Promise<number | null> {
  const levelDir = path.join(bookDir, level);
  let files: string[];
  try {
    files = (await fs.readdir(levelDir))
      .filter((f) => /^ch-\d+\.json$/.test(f))
      .sort();
  } catch {
    return null;
  }
  if (files.length === 0) return null;

  for (const f of files) {
    const ch = await readJson<Chapter>(path.join(levelDir, f));
    if (!ch?.text || !ch.originalText || !ch.cefrCheck) return null;
    if (
      ch.cefrCheck.approvalPct < threshold ||
      ch.cefrCheck.verdict !== "pass"
    ) {
      return null;
    }
    // Reject pre-split blobs: one "chapter" that is the whole book, lightly rewritten
    if (
      files.length === 1 &&
      ch.originalText.length > 20_000 &&
      ch.text.length < ch.originalText.length * 0.15
    ) {
      return null;
    }
  }
  return files.length;
}

/**
 * A level is publishable when every chapter has originalText and passes CEFR.
 * A book is distribution-ready when at least one of A2/B2 is publishable.
 * Pilot slug is never publishable.
 */
export async function getPublishableLevels(
  bookDir: string,
  threshold = 70,
): Promise<LevelReadyInfo> {
  const levels: CefrLevel[] = [];
  const chapterCounts: Partial<Record<CefrLevel, number>> = {};

  for (const level of LEVELS) {
    const count = await levelIsReady(bookDir, level, threshold);
    if (count != null && count > 0) {
      levels.push(level);
      chapterCounts[level] = count;
    }
  }

  return { levels, chapterCounts };
}

export async function bookIsDistributionReady(
  bookDir: string,
  threshold = 70,
): Promise<{ ready: boolean; chapterCount: number; levels: CefrLevel[] }> {
  const base = path.basename(bookDir);
  if (base === "pilot") {
    return { ready: false, chapterCount: 0, levels: [] };
  }

  const { levels, chapterCounts } = await getPublishableLevels(
    bookDir,
    threshold,
  );
  if (levels.length === 0) {
    return { ready: false, chapterCount: 0, levels: [] };
  }

  const chapterCount = Math.max(
    ...levels.map((l) => chapterCounts[l] ?? 0),
    0,
  );
  return { ready: true, chapterCount, levels };
}
