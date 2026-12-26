/**
 * Build a batch of NEW chapter rewrite jobs for Cursor chat Task agents (Grok).
 * Does not call the SDK. Writes job JSON under data/grok-task-batch/.
 *
 *   CONVERT_REWRITE_BUDGET=100 CONVERT_MIN_SOURCE_CHAPTERS=3 \
 *     npx tsx scripts/prepare-grok-task-batch.ts
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { CefrLevel, Manifest } from "../schemas/content.js";
import { splitIntoChapters } from "./lib/chapter-split.js";
import { loadEnvFile } from "./lib/env.js";
import { ensureDir, readJson, slugify, writeJson } from "./lib/fs.js";
import { isPoetryBook } from "./lib/genres.js";
import { preserveParagraphs } from "./lib/paragraphs.js";
import {
  MANIFEST_PATH,
  OUT,
  PROMPTS,
  ROOT,
  SOURCES,
  WORDLISTS,
} from "./lib/paths.js";

loadEnvFile();

const BUDGET = Number(process.env.CONVERT_REWRITE_BUDGET ?? "100");
const MIN_SOURCE_CHAPTERS = Number(
  process.env.CONVERT_MIN_SOURCE_CHAPTERS ?? "3",
);
const BATCH_DIR = path.join(ROOT, "data", "grok-task-batch");
const LEVELS: CefrLevel[] = ["a2", "b2"];

export type GrokTaskJob = {
  id: string;
  slug: string;
  gutenbergId: number;
  bookTitle: string;
  author: string;
  sourceUrl?: string;
  level: CefrLevel;
  chapterIndex: number;
  chapterId: string;
  chapterTitle: string;
  originalText: string;
  outFile: string;
  promptFile: string;
  wordlistSample: string;
  sourceMode?: "original" | "fix-current";
  judgeSummary?: string;
  fixNotes?: string;
  mustKeep?: string;
  doNot?: string;
};

async function loadWordlistSample(level: CefrLevel): Promise<string> {
  const raw = await fs.readFile(path.join(WORDLISTS, `${level}.txt`), "utf8");
  const words = raw
    .split(/\r?\n/)
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 80);
  return words.join(", ");
}

async function main(): Promise<void> {
  const manifest = await readJson<Manifest>(MANIFEST_PATH);
  if (!manifest?.entries?.length) {
    throw new Error("Missing manifest. Run: npm run download:texts");
  }

  const samples = {
    a2: await loadWordlistSample("a2"),
    b2: await loadWordlistSample("b2"),
  };
  const promptPaths = {
    a2: path.join(PROMPTS, "simplify-a2.txt"),
    b2: path.join(PROMPTS, "simplify-b2.txt"),
  };

  await ensureDir(BATCH_DIR);
  await ensureDir(path.join(BATCH_DIR, "jobs"));
  await ensureDir(path.join(BATCH_DIR, "parts"));
  await ensureDir(path.join(BATCH_DIR, "results"));

  const jobs: GrokTaskJob[] = [];
  const downloaded = manifest.entries.filter(
    (e) =>
      e.status === "downloaded" &&
      e.localPath &&
      !isPoetryBook(e.subjects ?? []),
  );

  type Ranked = {
    entry: (typeof downloaded)[number];
    slug: string;
    chapters: ReturnType<typeof splitIntoChapters>;
  };
  const ranked: Ranked[] = [];

  for (const entry of downloaded) {
    if (!entry.localPath) continue;
    const raw = await fs.readFile(
      path.join(SOURCES, String(entry.gutenbergId), "text.txt"),
      "utf8",
    );
    const chapters = splitIntoChapters(raw);
    if (chapters.length < MIN_SOURCE_CHAPTERS) continue;
    const slug = `${entry.gutenbergId}-${slugify(entry.title)}`;
    ranked.push({ entry, slug, chapters });
  }

  ranked.sort((a, b) => a.chapters.length - b.chapters.length);

  for (const { entry, slug, chapters } of ranked) {
    if (jobs.length >= BUDGET) break;
    for (const ch of chapters) {
      if (jobs.length >= BUDGET) break;
      const originalText = preserveParagraphs(ch.text);
      const clipped =
        originalText.length > 6000
          ? `${originalText.slice(0, 6000)}\n…`
          : originalText;
      const chapterId = `ch-${String(ch.index + 1).padStart(2, "0")}`;

      for (const level of LEVELS) {
        if (jobs.length >= BUDGET) break;
        const outFile = path.join(OUT, slug, level, `${chapterId}.json`);
        const existing = await readJson<{ originalText?: string; text?: string }>(
          outFile,
        );
        if (existing?.originalText?.trim() && existing?.text?.trim()) {
          continue;
        }

        const id = `${String(jobs.length + 1).padStart(3, "0")}-${slug}-${level}-${chapterId}`;
        const job: GrokTaskJob = {
          id,
          slug,
          gutenbergId: entry.gutenbergId,
          bookTitle: entry.title,
          author: entry.author,
          sourceUrl: entry.downloadUrl,
          level,
          chapterIndex: ch.index,
          chapterId,
          chapterTitle: ch.title,
          originalText: clipped,
          outFile: path.relative(ROOT, outFile).replace(/\\/g, "/"),
          promptFile: path.relative(ROOT, promptPaths[level]).replace(/\\/g, "/"),
          wordlistSample: samples[level],
        };
        jobs.push(job);
        await writeJson(path.join(BATCH_DIR, "jobs", `${id}.json`), job);
      }
    }
  }

  const PART_SIZE = 10;
  const parts: string[][] = [];
  for (let i = 0; i < jobs.length; i += PART_SIZE) {
    const slice = jobs.slice(i, i + PART_SIZE).map((j) => j.id);
    parts.push(slice);
    const partName = `part-${String(parts.length).padStart(2, "0")}.txt`;
    await fs.writeFile(
      path.join(BATCH_DIR, "parts", partName),
      `${slice.join("\n")}\n`,
      "utf8",
    );
  }

  await writeJson(path.join(BATCH_DIR, "manifest.json"), {
    createdAt: new Date().toISOString(),
    budget: BUDGET,
    jobCount: jobs.length,
    partCount: parts.length,
    partSize: PART_SIZE,
    modelHint: "grok-4.7 via Cursor chat Task agent (not SDK)",
    jobs: jobs.map((j) => ({
      id: j.id,
      slug: j.slug,
      level: j.level,
      chapterId: j.chapterId,
      outFile: j.outFile,
    })),
  });

  console.log(
    `Prepared ${jobs.length} jobs in ${parts.length} parts under ${path.relative(ROOT, BATCH_DIR)}`,
  );
  for (let i = 0; i < parts.length; i += 1) {
    console.log(`  part-${String(i + 1).padStart(2, "0")}: ${parts[i].length} jobs`);
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
