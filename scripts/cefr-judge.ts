/**
 * CEFR judge on existing chapter JSON (Cursor premium, Anthropic Claude, or DeepSeek).
 * Skips chapters that already have cefrCheck unless CEFR_FORCE=1.
 * Re-judges provisional chapters by default.
 *
 *   npm run cefr:judge
 *   JUDGE_LIMIT=47 npm run cefr:judge
 *   JUDGE_PROVIDER=cursor npm run cefr:judge -- --slug 11-alice --level a2
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { CefrLevel, Chapter } from "../schemas/content.js";
import { loadEnvFile } from "./lib/env.js";
import { readJson, sleep, writeJson } from "./lib/fs.js";
import { judgeChapter, resolveJudgeProvider } from "./lib/judge.js";
import { OUT } from "./lib/paths.js";

loadEnvFile();

const THRESHOLD = Number(process.env.CEFR_PASS_THRESHOLD ?? "70");
const FORCE = process.env.CEFR_FORCE === "1";
const LIMIT = Number(process.env.JUDGE_LIMIT ?? "0");
const DELAY_MS = Number(process.env.JUDGE_DELAY_MS ?? "300");
/** one_per_book = first unchecked chapter per book (diversifies corpus). all = every chapter. */
const MODE = (process.env.JUDGE_MODE ?? "all").toLowerCase();
const FILE_LIST = process.env.JUDGE_FILE_LIST?.trim() || "";

function parseArgs(argv: string[]): { slug?: string; level?: CefrLevel } {
  const out: { slug?: string; level?: CefrLevel } = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--slug") out.slug = argv[i + 1];
    if (argv[i] === "--level") {
      const level = argv[i + 1];
      if (level === "a2" || level === "b2") out.level = level;
    }
  }
  return out;
}

async function listChapterFiles(
  slugFilter?: string,
  levelFilter?: CefrLevel,
): Promise<string[]> {
  const files: string[] = [];
  const books = await fs.readdir(OUT, { withFileTypes: true });
  books.sort((a, b) => a.name.localeCompare(b.name));
  for (const book of books) {
    if (!book.isDirectory()) continue;
    if (book.name === "pilot") continue;
    if (slugFilter && book.name !== slugFilter && !book.name.includes(slugFilter)) {
      continue;
    }
    for (const level of ["a2", "b2"] as CefrLevel[]) {
      if (levelFilter && level !== levelFilter) continue;
      const dir = path.join(OUT, book.name, level);
      try {
        const names = (await fs.readdir(dir)).filter((n) => n.endsWith(".json")).sort();
        for (const name of names) {
          files.push(path.join(dir, name));
        }
      } catch {
        /* no level dir */
      }
    }
  }
  return files;
}

async function main(): Promise<void> {
  const judgeInfo = resolveJudgeProvider();
  if (judgeInfo.provider === "none") {
    throw new Error(
      `No CEFR judge available: ${judgeInfo.label}. Set CURSOR_API_KEY, ANTHROPIC_API_KEY or DEEPSEEK_API_KEY in .env`,
    );
  }

  const args = parseArgs(process.argv.slice(2));
  let files: string[];
  if (FILE_LIST) {
    const lines = (await fs.readFile(FILE_LIST, "utf8"))
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    files = lines.map((line) =>
      path.isAbsolute(line) ? line : path.join(process.cwd(), line),
    );
  } else {
    files = await listChapterFiles(args.slug, args.level);
  }

  let judged = 0;
  let skipped = 0;
  let pass = 0;
  let needs = 0;
  let fail = 0;

  console.log(
    `Judge: ${judgeInfo.label}. Scan ${files.length} chapter file(s). MODE=${MODE} LIMIT=${LIMIT || "none"} FORCE=${FORCE} threshold=${THRESHOLD}`,
  );

  const seenBooks = new Set<string>();

  for (const file of files) {
    if (LIMIT > 0 && judged >= LIMIT) break;

    const chapter = await readJson<Chapter>(file);
    if (!chapter?.text) continue;
    const isProvisional = chapter.cefrCheck?.judgeModel === "provisional";
    if (chapter.cefrCheck && !FORCE && !isProvisional) {
      skipped += 1;
      continue;
    }

    const rel = path.relative(OUT, file);
    const bookSlug = rel.split(/[/\\]/)[0] ?? rel;
    if (MODE === "one_per_book") {
      if (seenBooks.has(bookSlug)) continue;
    }

    const level = chapter.level;
    console.log(`→ [${judged + 1}${LIMIT > 0 ? `/${LIMIT}` : ""}] ${rel}`);

    try {
      const prevPasses = chapter.cefrCheck?.passesUsed ?? 0;
      const passesUsed: 1 | 2 = prevPasses >= 1 ? 2 : 1;
      const previousCheck = chapter.cefrCheck
        ? {
            failCount: chapter.cefrCheck.failCount,
            rewriteCount: chapter.cefrCheck.rewriteCount,
            critical: chapter.cefrCheck.critical,
            verdict: chapter.cefrCheck.verdict,
            judgeModel: chapter.cefrCheck.judgeModel,
          }
        : undefined;
      const judgedResult = await judgeChapter({
        level,
        title: chapter.title,
        text: chapter.text,
        threshold: THRESHOLD,
        passesUsed,
        previousCheck,
      });
      if (!judgedResult) {
        throw new Error("Judge provider returned no result");
      }
      chapter.cefrCheck = judgedResult.check;
      await writeJson(file, chapter);
      judged += 1;
      seenBooks.add(bookSlug);
      if (judgedResult.result.verdict === "pass") pass += 1;
      else if (judgedResult.result.verdict === "fail") fail += 1;
      else needs += 1;
      const criticalNote = judgedResult.check.critical
        ? ` critical=true failCount=${judgedResult.check.failCount ?? 0} rewriteCount=${judgedResult.check.rewriteCount ?? 0}`
        : "";
      console.log(
        `  ${judgedResult.result.approvalPct}% ${judgedResult.result.verdict} (passesUsed=${passesUsed})${criticalNote}`,
      );
    } catch (err) {
      console.error(
        `  ERROR: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (DELAY_MS > 0) await sleep(DELAY_MS);
  }

  console.log(
    `\nDone. judged=${judged} skippedExisting=${skipped} pass=${pass} needs_rewrite=${needs} fail=${fail}`,
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
