/**
 * Build Grok Task rewrite jobs from chapters with needs_rewrite/fail.
 * Uses current graded text + judge feedback (surgical fix), not a blind original rewrite.
 *
 *   npx tsx scripts/prepare-rewrite-backlog-batch.ts
 *   REWRITE_FILE_LIST=data/rewrite-backlog-current.txt npx tsx scripts/prepare-rewrite-backlog-batch.ts
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { CefrCheck, CefrLevel, Chapter } from "../schemas/content.js";
import { loadEnvFile } from "./lib/env.js";
import { ensureDir, readJson, writeJson } from "./lib/fs.js";
import { PROMPTS, ROOT, WORDLISTS } from "./lib/paths.js";
import type { GrokTaskJob } from "./prepare-grok-task-batch.js";

loadEnvFile();

const BATCH_DIR = path.resolve(
  ROOT,
  process.env.REWRITE_TASK_BATCH_DIR?.trim() || "data/rewrite-task-batch",
);
const FILE_LIST = process.env.REWRITE_FILE_LIST?.trim()
  ? path.resolve(ROOT, process.env.REWRITE_FILE_LIST.trim())
  : path.join(ROOT, "data", "rewrite-backlog-current.txt");
const VERDICTS = new Set(
  (process.env.REWRITE_VERDICTS ?? "needs_rewrite,fail")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean),
);
const LIMIT = Number(process.env.REWRITE_LIMIT ?? "0");
const PART_SIZE = Number(process.env.REWRITE_PART_SIZE ?? "10");
/** full = regenerate from source with simplify-{level}.txt; fix = surgical fix-current. */
const REWRITE_MODE = (process.env.REWRITE_MODE ?? "fix").trim().toLowerCase();
const IS_FULL = REWRITE_MODE === "full" || REWRITE_MODE === "regen";

async function loadWordlistSample(level: CefrLevel): Promise<string> {
  const raw = await fs.readFile(path.join(WORDLISTS, `${level}.txt`), "utf8");
  return raw
    .split(/\r?\n/)
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 80)
    .join(", ");
}

function formatFixNotes(check: CefrCheck | undefined): string {
  const notes = (check?.sentenceNotes ?? []).filter((n) => !n.ok);
  if (notes.length === 0) {
    return check?.summary?.trim()
      ? `- No sentence-level notes. Use judge summary: ${check.summary.trim()}`
      : "- No sentence-level notes. Simplify hard vocabulary and long sentences only where needed.";
  }
  return notes
    .slice(0, 25)
    .map((n) => {
      const parts = [`- [#${n.index}]`];
      if (n.quote?.trim()) parts.push(`quote: "${n.quote.trim()}"`);
      if (n.issue?.trim()) parts.push(`problem: ${n.issue.trim()}`);
      if (n.rewriteHint?.trim()) parts.push(`fix: ${n.rewriteHint.trim()}`);
      if (!n.issue?.trim() && !n.rewriteHint?.trim()) {
        parts.push("problem: too hard for target level; simplify.");
      }
      return parts.join(" ");
    })
    .join("\n");
}

function formatList(items: string[] | undefined, fallback: string): string {
  const cleaned = (items ?? []).map((s) => s.trim()).filter(Boolean);
  if (cleaned.length === 0) return `- ${fallback}`;
  return cleaned.map((s) => `- ${s}`).join("\n");
}

async function main(): Promise<void> {
  const samples = {
    a2: await loadWordlistSample("a2"),
    b2: await loadWordlistSample("b2"),
  };
  const lines = (await fs.readFile(FILE_LIST, "utf8"))
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  await ensureDir(BATCH_DIR);
  await ensureDir(path.join(BATCH_DIR, "jobs"));
  await ensureDir(path.join(BATCH_DIR, "parts"));
  await ensureDir(path.join(BATCH_DIR, "results"));

  const jobs: GrokTaskJob[] = [];
  for (const line of lines) {
    if (LIMIT > 0 && jobs.length >= LIMIT) break;
    const file = path.isAbsolute(line) ? line : path.join(ROOT, line);
    const chapter = await readJson<Chapter>(file);
    if (!chapter) continue;
    const verdict = chapter.cefrCheck?.verdict;
    if (!verdict || !VERDICTS.has(verdict)) continue;

    const currentText = chapter.text?.trim() || "";
    const fallbackOriginal = chapter.originalText?.trim() || "";
    // Full regen prefers originalText when present; otherwise rewrite the failed graded text.
    const sourceText = IS_FULL
      ? fallbackOriginal || currentText
      : currentText || fallbackOriginal;
    if (!sourceText) continue;

    const relOut = path.relative(ROOT, file).replace(/\\/g, "/");
    const parts = relOut.split("/");
    // data/out/<slug>/<level>/ch-NN.json
    const slug = parts[2] ?? "unknown";
    const level = chapter.level;
    const chapterId = chapter.id;
    const id = `${String(jobs.length + 1).padStart(3, "0")}-${slug}-${level}-${chapterId}`;
    const maxChars = IS_FULL ? 8000 : 6000;
    const clipped =
      sourceText.length > maxChars
        ? `${sourceText.slice(0, maxChars)}\n…`
        : sourceText;
    const check = chapter.cefrCheck;
    const promptName = IS_FULL
      ? `simplify-${level}.txt`
      : `simplify-${level}-fix.txt`;
    const sourceMode = IS_FULL
      ? ("original" as const)
      : currentText
        ? ("fix-current" as const)
        : ("original" as const);

    const job: GrokTaskJob = {
      id,
      slug,
      gutenbergId: Number(slug.split("-")[0]) || 0,
      bookTitle: slug,
      author: "Unknown",
      level,
      chapterIndex: chapter.index,
      chapterId,
      chapterTitle: chapter.title,
      originalText: clipped,
      outFile: relOut,
      promptFile: path
        .relative(ROOT, path.join(PROMPTS, promptName))
        .replace(/\\/g, "/"),
      wordlistSample: samples[level],
      sourceMode,
      judgeSummary:
        check?.summary?.trim() ||
        (IS_FULL
          ? "Fully regenerate at target CEFR level; previous version failed the judge."
          : "Fix vocabulary and sentence complexity for the target CEFR level."),
      fixNotes: IS_FULL
        ? formatList(
            undefined,
            check?.summary?.trim() ||
              "Previous graded text failed CEFR. Rewrite the whole chapter clearly at the target level.",
          )
        : formatFixNotes(check),
      mustKeep: formatList(
        check?.mustKeep,
        "Keep character names and the core plot beats.",
      ),
      doNot: formatList(
        check?.doNot,
        IS_FULL
          ? "No idioms; no poetic metaphors; do not invent plot."
          : "Do not rewrite sentences that are already fine; no idioms; no poetic metaphors.",
      ),
    };
    jobs.push(job);
    await writeJson(path.join(BATCH_DIR, "jobs", `${id}.json`), job);
  }

  const partNames: string[] = [];
  for (let i = 0; i < jobs.length; i += PART_SIZE) {
    const slice = jobs.slice(i, i + PART_SIZE).map((j) => j.id);
    const partName = `part-${String(partNames.length + 1).padStart(2, "0")}.txt`;
    partNames.push(partName);
    await fs.writeFile(
      path.join(BATCH_DIR, "parts", partName),
      `${slice.join("\n")}\n`,
      "utf8",
    );
  }

  await writeJson(path.join(BATCH_DIR, "manifest.json"), {
    createdAt: new Date().toISOString(),
    sourceList: path.relative(ROOT, FILE_LIST).replace(/\\/g, "/"),
    jobCount: jobs.length,
    partCount: partNames.length,
    partSize: PART_SIZE,
    modelHint: IS_FULL
      ? "grok-4.7 via Cursor chat Task agent (full CEFR regeneration)"
      : "grok-4.7 via Cursor chat Task agent (judge-guided fix)",
    rewriteMode: IS_FULL ? "full" : "fix",
    sourceMode: IS_FULL ? "original" : "fix-current",
    jobs: jobs.map((j) => ({
      id: j.id,
      slug: j.slug,
      level: j.level,
      chapterId: j.chapterId,
      outFile: j.outFile,
      sourceMode: j.sourceMode,
    })),
  });

  console.log(
    `Prepared ${jobs.length} ${IS_FULL ? "full-regen" : "rewrite"} jobs in ${partNames.length} parts under ${path.relative(ROOT, BATCH_DIR).replace(/\\/g, "/")}`,
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
