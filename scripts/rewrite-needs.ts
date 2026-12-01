/**
 * Re-run LLM rewrite for chapters that did not pass the CEFR judge.
 * Default: needs_rewrite + fail. Override with REWRITE_VERDICTS=needs_rewrite
 *
 *   npm run rewrite:needs
 *   REWRITE_LIMIT=20 npm run rewrite:needs
 *   REWRITE_PROVIDER=grok JUDGE_PROVIDER=deepseek npm run rewrite:needs
 *   REWRITE_SKIP_JUDGE=1 npm run rewrite:needs
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { CefrLevel, Chapter } from "../schemas/content.js";
import { buildChapterGlosses, loadStaticGlossDict } from "./lib/build-glosses.js";
import { loadEnvFile } from "./lib/env.js";
import { readJson, writeJson } from "./lib/fs.js";
import { judgeChapter, resolveJudgeProvider } from "./lib/judge.js";
import { OUT, PROMPTS, WORDLISTS } from "./lib/paths.js";
import {
  resolveRewriteProvider,
  rewriteChapterText,
} from "./lib/rewrite-provider.js";

loadEnvFile();

const LIMIT = Number(process.env.REWRITE_LIMIT ?? "0");
const SKIP_JUDGE = process.env.REWRITE_SKIP_JUDGE === "1";
const THRESHOLD = Number(process.env.CEFR_PASS_THRESHOLD ?? "70");
const SLUG_FILTER = process.env.REWRITE_SLUG?.trim() || "";
const FILE_LIST = process.env.REWRITE_FILE_LIST?.trim() || "";
const VERDICTS = new Set(
  (process.env.REWRITE_VERDICTS ?? "needs_rewrite,fail")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean),
);

async function loadWordlist(level: CefrLevel): Promise<Set<string>> {
  const file = path.join(WORDLISTS, `${level}.txt`);
  const raw = await fs.readFile(file, "utf8");
  return new Set(
    raw
      .split(/\r?\n/)
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean),
  );
}

async function loadPrompt(level: CefrLevel): Promise<string> {
  return fs.readFile(path.join(PROMPTS, `simplify-${level}.txt`), "utf8");
}

async function listNeedsRewrite(): Promise<string[]> {
  if (FILE_LIST) {
    const lines = (await fs.readFile(FILE_LIST, "utf8"))
      .trim()
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const files: string[] = [];
    for (const line of lines) {
      const file = path.resolve(line);
      const ch = await readJson<Chapter>(file);
      const verdict = ch?.cefrCheck?.verdict;
      if (verdict && VERDICTS.has(verdict)) files.push(file);
    }
    return files;
  }

  const files: string[] = [];
  const books = await fs.readdir(OUT, { withFileTypes: true });
  books.sort((a, b) => a.name.localeCompare(b.name));
  for (const book of books) {
    if (!book.isDirectory() || book.name === "pilot") continue;
    if (
      SLUG_FILTER &&
      book.name !== SLUG_FILTER &&
      !book.name.includes(SLUG_FILTER)
    ) {
      continue;
    }
    for (const level of ["a2", "b2"] as const) {
      const dir = path.join(OUT, book.name, level);
      let names: string[];
      try {
        names = (await fs.readdir(dir)).filter((n) => n.endsWith(".json")).sort();
      } catch {
        continue;
      }
      for (const name of names) {
        const file = path.join(dir, name);
        const ch = await readJson<Chapter>(file);
        const verdict = ch?.cefrCheck?.verdict;
        if (verdict && VERDICTS.has(verdict)) files.push(file);
      }
    }
  }
  return files;
}

async function main(): Promise<void> {
  const files = await listNeedsRewrite();
  const target = LIMIT > 0 ? files.slice(0, LIMIT) : files;
  const rewriteInfo = await resolveRewriteProvider();
  const judgeInfo = resolveJudgeProvider();
  const canJudge = !SKIP_JUDGE && judgeInfo.provider !== "none";

  console.log(
    `Non-pass (${[...VERDICTS].join("|")}): ${files.length}. Doing ${target.length}. Rewrite: ${
      rewriteInfo.label
    }. Judge: ${canJudge ? judgeInfo.label : "skipped"}`,
  );

  const wordlists = {
    a2: await loadWordlist("a2"),
    b2: await loadWordlist("b2"),
  };
  const prompts = {
    a2: await loadPrompt("a2"),
    b2: await loadPrompt("b2"),
  };
  const glossDict = await loadStaticGlossDict();

  let ok = 0;
  let errors = 0;
  let pass = 0;
  let needs = 0;
  let fail = 0;

  for (const file of target) {
    const rel = path.relative(OUT, file);
    const chapter = await readJson<Chapter>(file);
    const sourceText = chapter?.originalText?.trim() || chapter?.text?.trim();
    if (!chapter || !sourceText) {
      console.error(`  SKIP ${rel}: missing text`);
      errors += 1;
      continue;
    }
    if (!chapter.originalText?.trim()) {
      chapter.originalText = sourceText;
    }

    console.log(`→ ${rel}`);
    try {
      const rewritten = await rewriteChapterText(
        {
          title: chapter.title,
          originalText: sourceText,
          level: chapter.level,
          promptTemplate: prompts[chapter.level],
          wordlist: wordlists[chapter.level],
          glossDict,
        },
        rewriteInfo,
      );

      chapter.summary = rewritten.summary;
      chapter.text = rewritten.text;
      chapter.glosses = await buildChapterGlosses(rewritten.text, {
        maxWords: 60,
        fetchMissing: false,
      });

      if (canJudge) {
        const judged = await judgeChapter({
          level: chapter.level,
          title: chapter.title,
          text: rewritten.text,
          threshold: THRESHOLD,
          passesUsed: 2,
        });
        if (judged) {
          chapter.cefrCheck = judged.check;
          if (judged.result.verdict === "pass") pass += 1;
          else if (judged.result.verdict === "fail") fail += 1;
          else needs += 1;
          console.log(
            `  ${judged.result.approvalPct}% ${judged.result.verdict}`,
          );
        }
      } else {
        chapter.cefrCheck = {
          targetLevel: chapter.level,
          approvalPct: 50,
          verdict: "needs_rewrite",
          passesUsed: 2,
          summary: "Rewritten; awaiting CEFR judge.",
          checkedAt: new Date().toISOString(),
          judgeModel: "provisional",
        };
        console.log("  rewritten (judge skipped)");
      }

      await writeJson(file, chapter);
      ok += 1;
    } catch (err) {
      errors += 1;
      console.error(
        `  ERROR: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  console.log(
    `\nDone. rewritten=${ok} errors=${errors} pass=${pass} needs_rewrite=${needs} fail=${fail}`,
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
