/**
 * Complete partially converted books: keep chapters that match the current split
 * of the source, drop the rest, and write rewrite jobs for what is missing.
 *
 *   npx tsx scripts/prepare-completion-batch.ts --dry-run 11 94
 *   COMPLETION_BATCH_DIR=data/completion-batch npx tsx scripts/prepare-completion-batch.ts 11 94
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
  CefrLevelSchema,
  type CefrLevel,
  type Chapter,
  type Manifest,
  type ManifestEntry,
} from "../schemas/content.js";
import { splitIntoChapters } from "./lib/chapter-split.js";
import { ensureDir, readJson, slugify, writeJson } from "./lib/fs.js";
import { isPoetryBook } from "./lib/genres.js";
import { preserveParagraphs } from "./lib/paragraphs.js";
import { MANIFEST_PATH, OUT, ROOT, SOURCES, WORDLISTS } from "./lib/paths.js";
import type { GrokTaskJob } from "./prepare-grok-task-batch.js";

const MIN_ADAPTED_RATIO = 0.15;
const PART_CHARS = 45_000;
const BATCH_DIR = path.resolve(
  ROOT,
  process.env.COMPLETION_BATCH_DIR?.trim() || "data/completion-batch",
);
const args = process.argv.slice(2);
const IS_DRY_RUN = args.includes("--dry-run");
const bookIds = args.filter((arg) => /^\d+$/.test(arg)).map(Number);
const LEVELS = parseLevels(args);

function parseLevels(argv: string[]): CefrLevel[] {
  const flagIndex = argv.indexOf("--levels");
  if (flagIndex === -1) return CefrLevelSchema.options;
  const levels = (argv[flagIndex + 1] ?? "")
    .split(",")
    .map((level) => CefrLevelSchema.parse(level.trim()));
  if (levels.length === 0) throw new Error("--levels needs a2, b2 or a2,b2");
  return levels;
}

type LevelPlan = {
  dir: string;
  kept: Chapter[];
  jobs: GrokTaskJob[];
};

function toKey(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

async function readReusableChapters(dir: string): Promise<Map<string, Chapter>> {
  const reusable = new Map<string, Chapter>();
  const names = (await fs.readdir(dir)).filter((n) => /^ch-\d+\.json$/.test(n));
  for (const name of names.sort()) {
    const chapter = await readJson<Chapter>(path.join(dir, name));
    const original = chapter?.originalText ?? "";
    if (!chapter || !original) continue;
    if (chapter.text.length < original.length * MIN_ADAPTED_RATIO) continue;
    reusable.set(toKey(original), chapter);
  }
  return reusable;
}

async function loadWordlistSample(level: CefrLevel): Promise<string> {
  const raw = await fs.readFile(path.join(WORDLISTS, `${level}.txt`), "utf8");
  return raw
    .split(/\r?\n/)
    .map((word) => word.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 80)
    .join(", ");
}

async function planLevel(
  entry: ManifestEntry,
  level: CefrLevel,
): Promise<LevelPlan> {
  const slug = `${entry.gutenbergId}-${slugify(entry.title)}`;
  const dir = path.join(OUT, slug, level);
  const source = await fs.readFile(
    path.join(SOURCES, String(entry.gutenbergId), "text.txt"),
    "utf8",
  );
  const reusable = await readReusableChapters(dir);
  const wordlistSample = await loadWordlistSample(level);
  const plan: LevelPlan = { dir, kept: [], jobs: [] };

  for (const { index, title, text } of splitIntoChapters(source)) {
    const id = `ch-${String(index + 1).padStart(2, "0")}`;
    const originalText = preserveParagraphs(text);
    const existing = reusable.get(toKey(originalText));
    if (existing) {
      plan.kept.push({ ...existing, id, index, title });
      continue;
    }
    plan.jobs.push({
      id: `${slug}-${level}-${id}`,
      slug,
      gutenbergId: entry.gutenbergId,
      bookTitle: entry.title,
      author: entry.author,
      sourceUrl: entry.downloadUrl,
      level,
      chapterIndex: index,
      chapterId: id,
      chapterTitle: title,
      originalText,
      outFile: `data/out/${slug}/${level}/${id}.json`,
      promptFile: `prompts/simplify-${level}.txt`,
      wordlistSample,
      sourceMode: "original",
    });
  }
  return plan;
}

async function replaceChapters({ dir, kept }: LevelPlan): Promise<void> {
  const names = (await fs.readdir(dir)).filter((n) => /^ch-\d+\.json$/.test(n));
  await Promise.all(names.map((name) => fs.rm(path.join(dir, name))));
  for (const chapter of kept) {
    await writeJson(path.join(dir, `${chapter.id}.json`), chapter);
  }
}

function groupIntoParts(jobs: GrokTaskJob[]): GrokTaskJob[][] {
  const parts: GrokTaskJob[][] = [];
  let size = 0;
  for (const job of jobs) {
    const current = parts.at(-1);
    if (current && size + job.originalText.length <= PART_CHARS) {
      current.push(job);
      size += job.originalText.length;
    } else {
      parts.push([job]);
      size = job.originalText.length;
    }
  }
  return parts;
}

async function writeBatch(jobs: GrokTaskJob[]): Promise<number> {
  for (const name of ["jobs", "parts", "results"]) {
    await ensureDir(path.join(BATCH_DIR, name));
  }
  for (const job of jobs) {
    await writeJson(path.join(BATCH_DIR, "jobs", `${job.id}.json`), job);
  }
  const parts = groupIntoParts(jobs);
  for (const [i, part] of parts.entries()) {
    const name = `part-${String(i + 1).padStart(2, "0")}.txt`;
    const lines = part.map((job) => job.id).join("\n");
    await fs.writeFile(path.join(BATCH_DIR, "parts", name), `${lines}\n`, "utf8");
  }
  return parts.length;
}

async function main(): Promise<void> {
  if (bookIds.length === 0) throw new Error("Pass at least one Gutenberg id.");
  const manifest = await readJson<Manifest>(MANIFEST_PATH);
  if (!manifest) throw new Error("Missing data/manifest.json");

  const plans: LevelPlan[] = [];
  for (const id of bookIds) {
    const entry = manifest.entries.find((e) => e.gutenbergId === id);
    if (!entry) throw new Error(`Book ${id} is not in the manifest`);
    if (isPoetryBook(entry.subjects)) throw new Error(`Book ${id} is poetry`);
    for (const level of LEVELS) {
      const plan = await planLevel(entry, level);
      plans.push(plan);
      const chars = plan.jobs.reduce((n, job) => n + job.originalText.length, 0);
      console.log(
        `${id} ${level}: keep ${plan.kept.length}, rewrite ${plan.jobs.length} (${chars} chars)`,
      );
    }
  }
  const jobs = plans.flatMap((plan) => plan.jobs);
  if (IS_DRY_RUN) {
    console.log(`Dry run: ${jobs.length} jobs, nothing written.`);
    return;
  }
  const partCount = await writeBatch(jobs);
  for (const plan of plans) await replaceChapters(plan);
  console.log(`Prepared ${jobs.length} jobs in ${partCount} parts.`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
