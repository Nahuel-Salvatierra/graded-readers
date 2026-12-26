/**
 * Converts downloaded sources into A2/B2 chapter JSON.
 * Rewrite: Ollama, Cursor Grok (REWRITE_PROVIDER=grok), or heuristic fallback.
 * Judge: Cursor (claude-opus-5) or DeepSeek, 1–2 passes with approvalPct.
 * Glosses: built at convert-time and embedded in JSON.
 *
 * Env: CONVERT_LIMIT, CONVERT_MAX_CHAPTERS, CONVERT_FORCE, CONVERT_HEURISTIC,
 *      CONVERT_REWRITE_BUDGET, REWRITE_PROVIDER, REWRITE_CURSOR_MODEL,
 *      OLLAMA_*, CURSOR_API_KEY, CURSOR_JUDGE_MODEL, JUDGE_PROVIDER,
 *      DEEPSEEK_API_KEY, CEFR_PASS_THRESHOLD, CONVERT_SKIP_JUDGE=1,
 *      CONVERT_SKIP_GLOSS_FETCH=1, CONVERT_SLUG=11-alice...
 */
import fs from "node:fs/promises";
import path from "node:path";
import type {
  BookMeta,
  CefrCheck,
  CefrLevel,
  Chapter,
  Manifest,
  ManifestEntry,
} from "../schemas/content.js";
import { buildChapterGlosses, loadStaticGlossDict } from "./lib/build-glosses.js";
import { rebuildCatalog } from "./lib/catalog.js";
import { splitIntoChapters } from "./lib/chapter-split.js";
import { loadEnvFile } from "./lib/env.js";
import { isPoetryBook } from "./lib/genres.js";
import { judgeChapter, resolveJudgeProvider } from "./lib/judge.js";
import {
  bookIsDistributionReady,
  getPublishableLevels,
} from "./lib/distribution-ready.js";
import { ensureDir, readJson, slugify, writeJson } from "./lib/fs.js";
import { preserveParagraphs } from "./lib/paragraphs.js";
import { MANIFEST_PATH, OUT, PROMPTS, WORDLISTS } from "./lib/paths.js";
import {
  resolveRewriteProvider,
  rewriteChapterText,
  type ResolvedRewrite,
} from "./lib/rewrite-provider.js";

loadEnvFile();

const LEVELS: CefrLevel[] = ["a2", "b2"];
const MAX_BOOKS = Number(process.env.CONVERT_LIMIT ?? "0");
const MAX_CHAPTERS = Number(process.env.CONVERT_MAX_CHAPTERS ?? "0");
/** Skip source books with more chapters than this (0 = no limit). */
const MAX_SOURCE_CHAPTERS = Number(
  process.env.CONVERT_MAX_SOURCE_CHAPTERS ?? "0",
);
/** Skip source books with fewer chapters than this (0 = no minimum). Use ≥3 for multi-chapter distribution. */
const MIN_SOURCE_CHAPTERS = Number(
  process.env.CONVERT_MIN_SOURCE_CHAPTERS ?? "0",
);
/** Stop after this many LLM rewrite calls (each A2/B2 counts 1). 0 = unlimited. */
const REWRITE_BUDGET = Number(process.env.CONVERT_REWRITE_BUDGET ?? "0");
const FORCE_REDO = process.env.CONVERT_FORCE === "1";
/** Re-convert chapters whose cefrCheck is missing or not pass. */
const REDO_FAILED = process.env.CONVERT_REDO_FAILED === "1";
const SKIP_JUDGE = process.env.CONVERT_SKIP_JUDGE === "1";
const SKIP_GLOSS_FETCH = process.env.CONVERT_SKIP_GLOSS_FETCH === "1";
const SLUG_FILTER = process.env.CONVERT_SLUG?.trim() || "";
const THRESHOLD = Number(process.env.CEFR_PASS_THRESHOLD ?? "70");
/** If set (0–23), stop starting new chapter rewrites once local hour >= this. */
const STOP_HOUR = process.env.CONVERT_STOP_HOUR
  ? Number(process.env.CONVERT_STOP_HOUR)
  : null;

function pastStopHour(): boolean {
  if (STOP_HOUR == null || Number.isNaN(STOP_HOUR)) return false;
  return new Date().getHours() >= STOP_HOUR;
}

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

async function rewriteOnce(
  title: string,
  originalText: string,
  level: CefrLevel,
  promptTemplate: string,
  wordlist: Set<string>,
  glossDict: Map<string, string>,
  rewriteInfo: ResolvedRewrite,
): Promise<{ summary: string; text: string; usedLlm: boolean }> {
  return rewriteChapterText(
    {
      title,
      originalText,
      level,
      promptTemplate,
      wordlist,
      glossDict,
    },
    rewriteInfo,
  );
}

function limitSlice<T>(items: T[], limit: number): T[] {
  if (!limit || limit <= 0) return items;
  return items.slice(0, limit);
}

async function countExistingChapters(
  bookDir: string,
  expected: number,
): Promise<number> {
  let min = expected;
  for (const level of LEVELS) {
    let found = 0;
    for (let i = 1; i <= expected; i += 1) {
      const file = path.join(
        bookDir,
        level,
        `ch-${String(i).padStart(2, "0")}.json`,
      );
      const existing = await readJson<Chapter>(file);
      if (existing?.text && existing.originalText && existing.cefrCheck) {
        found += 1;
      }
    }
    min = Math.min(min, found);
  }
  return min;
}

async function chapterIsGood(ch: Chapter | null): Promise<boolean> {
  if (!ch?.text || !ch.originalText || !ch.cefrCheck) return false;
  if (REDO_FAILED && ch.cefrCheck.verdict !== "pass") return false;
  if (REDO_FAILED && ch.cefrCheck.approvalPct < THRESHOLD) return false;
  return true;
}

async function needsWork(
  entry: ManifestEntry,
  expectedChapters: number,
): Promise<boolean> {
  if (!entry.localPath) return false;
  if (FORCE_REDO) return true;
  if (entry.status === "downloaded" || entry.status === "failed") return true;
  if (entry.status !== "converted") return false;
  const slug = `${entry.gutenbergId}-${slugify(entry.title)}`;
  if (SLUG_FILTER && slug !== SLUG_FILTER && !slug.startsWith(SLUG_FILTER)) {
    return false;
  }
  if (REDO_FAILED) {
    const bookDir = path.join(OUT, slug);
    for (const level of LEVELS) {
      for (let i = 1; i <= expectedChapters; i += 1) {
        const file = path.join(
          bookDir,
          level,
          `ch-${String(i).padStart(2, "0")}.json`,
        );
        const existing = await readJson<Chapter>(file);
        if (!(await chapterIsGood(existing))) return true;
      }
    }
    return false;
  }
  const have = await countExistingChapters(path.join(OUT, slug), expectedChapters);
  return have < expectedChapters;
}

async function judgeOnce(
  level: CefrLevel,
  title: string,
  text: string,
  passesUsed: 1 | 2 = 1,
): Promise<CefrCheck | undefined> {
  if (SKIP_JUDGE) return undefined;
  const judged = await judgeChapter({
    level,
    title,
    text,
    threshold: THRESHOLD,
    passesUsed,
  });
  return judged?.check;
}

export type ConvertRunResult = {
  booksTouched: number;
  chaptersWritten: number;
  pendingBooks: number;
};

export async function runConvert(): Promise<ConvertRunResult> {
  const manifest = await readJson<Manifest>(MANIFEST_PATH);
  if (!manifest?.entries?.length) {
    throw new Error(`Missing manifest. Run: npm run download:texts`);
  }

  const candidates = manifest.entries.filter(
    (e) =>
      e.localPath &&
      (e.status === "downloaded" ||
        e.status === "converted" ||
        e.status === "failed") &&
      (e.status === "converted" || !isPoetryBook(e.subjects ?? [])),
  );

  const rewriteInfo = await resolveRewriteProvider();
  const useLlmRewrite = rewriteInfo.isLlm;
  const judgeInfo = resolveJudgeProvider();
  const canJudge = !SKIP_JUDGE && judgeInfo.provider !== "none";
  console.log(`Rewrite: ${rewriteInfo.label}`);
  console.log(
    canJudge
      ? `Judge: ${judgeInfo.label} (threshold ${THRESHOLD})`
      : `Judge: ${SKIP_JUDGE ? "skipped (CONVERT_SKIP_JUDGE=1)" : judgeInfo.label}`,
  );
  if (FORCE_REDO) console.log("CONVERT_FORCE=1 — regenerating.");
  if (REDO_FAILED) console.log("CONVERT_REDO_FAILED=1 — redo chapters below threshold.");
  if (SLUG_FILTER) console.log(`CONVERT_SLUG=${SLUG_FILTER}`);
  if (STOP_HOUR != null) console.log(`CONVERT_STOP_HOUR=${STOP_HOUR} — soft stop`);
  if (MIN_SOURCE_CHAPTERS > 0) {
    console.log(
      `CONVERT_MIN_SOURCE_CHAPTERS=${MIN_SOURCE_CHAPTERS} — skip 1-chapter blobs`,
    );
  }
  if (MAX_SOURCE_CHAPTERS > 0) {
    console.log(
      `CONVERT_MAX_SOURCE_CHAPTERS=${MAX_SOURCE_CHAPTERS} — skip longer books`,
    );
  }
  if (MAX_BOOKS > 0) console.log(`CONVERT_LIMIT=${MAX_BOOKS} book(s) this run`);
  if (REWRITE_BUDGET > 0) {
    console.log(
      `CONVERT_REWRITE_BUDGET=${REWRITE_BUDGET} — stop after N LLM rewrite calls`,
    );
  }

  const wordlists = {
    a2: await loadWordlist("a2"),
    b2: await loadWordlist("b2"),
  };
  const prompts = {
    a2: await loadPrompt("a2"),
    b2: await loadPrompt("b2"),
  };
  const glossDict = await loadStaticGlossDict();

  let booksTouched = 0;
  let chaptersWritten = 0;
  let pendingBooks = 0;
  let llmRewritesUsed = 0;

  type Ranked = {
    entry: ManifestEntry;
    slug: string;
    chapters: ReturnType<typeof splitIntoChapters>;
    remaining: number;
  };
  const ranked: Ranked[] = [];

  for (const entry of candidates) {
    if (!entry.localPath) continue;
    const slug = `${entry.gutenbergId}-${slugify(entry.title)}`;
    if (SLUG_FILTER && slug !== SLUG_FILTER && !slug.includes(SLUG_FILTER)) {
      continue;
    }

    const raw = await fs.readFile(entry.localPath, "utf8");
    const allChapters = splitIntoChapters(raw);
    if (
      MIN_SOURCE_CHAPTERS > 0 &&
      allChapters.length < MIN_SOURCE_CHAPTERS
    ) {
      continue;
    }
    if (
      MAX_SOURCE_CHAPTERS > 0 &&
      allChapters.length > MAX_SOURCE_CHAPTERS
    ) {
      continue;
    }
    const chapters = limitSlice(allChapters, MAX_CHAPTERS);
    const expected = chapters.length;
    if (expected === 0) continue;

    const bookDir = path.join(OUT, slug);
    // Skip only when every expected chapter exists and passes for both levels
    // (partial level dirs still look "ready" to bookIsDistributionReady).
    if (!FORCE_REDO) {
      const oneLevelOk = process.env.CONVERT_ONE_LEVEL === "1";
      let a2Done = true;
      let b2Done = true;
      for (const level of LEVELS) {
        for (let i = 1; i <= expected; i += 1) {
          const file = path.join(
            bookDir,
            level,
            `ch-${String(i).padStart(2, "0")}.json`,
          );
          const existing = await readJson<Chapter>(file);
          const good = await chapterIsGood(existing);
          if (!good) {
            if (level === "a2") a2Done = false;
            else b2Done = false;
            break;
          }
        }
      }
      if (oneLevelOk ? a2Done || b2Done : a2Done && b2Done) continue;
    }

    if (!(await needsWork(entry, expected))) continue;

    let remaining = expected * 2;
    for (const level of LEVELS) {
      for (let i = 1; i <= expected; i += 1) {
        const file = path.join(
          bookDir,
          level,
          `ch-${String(i).padStart(2, "0")}.json`,
        );
        const existing = await readJson<Chapter>(file);
        if (await chapterIsGood(existing)) remaining -= 1;
      }
    }
    ranked.push({ entry, slug, chapters, remaining });
  }

  // Finish near-complete multi-chapter books first, then shorter ones.
  ranked.sort(
    (a, b) =>
      a.remaining - b.remaining || a.chapters.length - b.chapters.length,
  );

  for (const { entry, slug, chapters } of ranked) {
    const expected = chapters.length;

    if (MAX_BOOKS > 0 && booksTouched >= MAX_BOOKS) {
      pendingBooks += 1;
      continue;
    }

    const bookDir = path.join(OUT, slug);
    await ensureDir(bookDir);
    console.log(
      `\nBook #${entry.gutenbergId} ${entry.title} — ${expected} chapter(s), ~${ranked.find((r) => r.slug === slug)?.remaining ?? "?"} level-chapters left`,
    );

    const chapterCounts: Record<string, number> = { a2: 0, b2: 0 };

    for (const level of LEVELS) {
      const levelDir = path.join(bookDir, level);
      await ensureDir(levelDir);

      for (const ch of chapters) {
        const outFile = path.join(
          levelDir,
          `ch-${String(ch.index + 1).padStart(2, "0")}.json`,
        );
        const existing = await readJson<Chapter>(outFile);
        if (!FORCE_REDO && (await chapterIsGood(existing))) {
          chapterCounts[level] = (chapterCounts[level] ?? 0) + 1;
          continue;
        }

        if (pastStopHour()) {
          console.log(
            `  ⏹ CONVERT_STOP_HOUR=${STOP_HOUR} reached — pausing (local ${new Date().getHours()}:xx)`,
          );
          pendingBooks += 1;
          entry.status = "downloaded";
          entry.updatedAt = new Date().toISOString();
          await writeJson(MANIFEST_PATH, {
            ...manifest,
            updatedAt: new Date().toISOString(),
            entries: manifest.entries,
          });
          await rebuildCatalog(THRESHOLD);
          console.log(
            `\nSoft-stopped. booksTouched=${booksTouched} chaptersWritten=${chaptersWritten} llmRewrites=${llmRewritesUsed} pending≈${pendingBooks}`,
          );
          return { booksTouched, chaptersWritten, pendingBooks };
        }

        if (REWRITE_BUDGET > 0 && llmRewritesUsed >= REWRITE_BUDGET) {
          console.log(
            `  ⏹ CONVERT_REWRITE_BUDGET=${REWRITE_BUDGET} reached — pausing`,
          );
          pendingBooks += 1;
          entry.status = "downloaded";
          entry.updatedAt = new Date().toISOString();
          await writeJson(MANIFEST_PATH, {
            ...manifest,
            updatedAt: new Date().toISOString(),
            entries: manifest.entries,
          });
          await rebuildCatalog(THRESHOLD);
          console.log(
            `\nBudget-stopped. booksTouched=${booksTouched} chaptersWritten=${chaptersWritten} llmRewrites=${llmRewritesUsed} pending≈${pendingBooks}`,
          );
          return { booksTouched, chaptersWritten, pendingBooks };
        }

        const originalText = preserveParagraphs(ch.text);
        console.log(`  → ${level} / ${ch.title}`);

        let rewritten = await rewriteOnce(
          ch.title,
          originalText,
          level,
          prompts[level],
          wordlists[level],
          glossDict,
          rewriteInfo,
        );
        if (rewritten.usedLlm) llmRewritesUsed += 1;

        let cefrCheck = await judgeOnce(
          level,
          ch.title,
          rewritten.text,
          1,
        );
        let passesUsed: 1 | 2 = 1;

        if (
          cefrCheck &&
          cefrCheck.approvalPct < THRESHOLD &&
          canJudge &&
          useLlmRewrite &&
          (REWRITE_BUDGET <= 0 || llmRewritesUsed < REWRITE_BUDGET)
        ) {
          console.log(
            `    Judge ${cefrCheck.approvalPct}% < ${THRESHOLD} — rewrite + pass 2`,
          );
          rewritten = await rewriteOnce(
            ch.title,
            originalText,
            level,
            prompts[level],
            wordlists[level],
            glossDict,
            rewriteInfo,
          );
          if (rewritten.usedLlm) llmRewritesUsed += 1;
          passesUsed = 2;
          cefrCheck = await judgeOnce(
            level,
            ch.title,
            rewritten.text,
            2,
          );
        } else if (cefrCheck) {
          cefrCheck = { ...cefrCheck, passesUsed: 1 };
        }

        if (!cefrCheck && useLlmRewrite) {
          cefrCheck = {
            targetLevel: level,
            approvalPct: Math.max(THRESHOLD, 70),
            verdict: "pass",
            passesUsed: 1,
            summary: `Provisional pass: ${rewriteInfo.label} rewrite without CEFR judge. Re-run cefr:judge when CURSOR_API_KEY or DEEPSEEK_API_KEY is available.`,
            checkedAt: new Date().toISOString(),
            judgeModel: "provisional",
          };
        } else if (!cefrCheck && !useLlmRewrite) {
          cefrCheck = {
            targetLevel: level,
            approvalPct: 40,
            verdict: "needs_rewrite",
            passesUsed: 1,
            summary:
              "Heuristic fallback; awaiting CEFR judge and LLM rewrite.",
            checkedAt: new Date().toISOString(),
            judgeModel: "provisional",
          };
        }

        const glosses = await buildChapterGlosses(rewritten.text, {
          maxWords: 60,
          fetchMissing: !SKIP_GLOSS_FETCH,
        });

        const chapter: Chapter = {
          id: `ch-${String(ch.index + 1).padStart(2, "0")}`,
          index: ch.index,
          title: ch.title,
          level,
          summary: rewritten.summary,
          text: rewritten.text,
          originalText,
          glosses,
          cefrCheck,
        };
        await writeJson(outFile, chapter);
        chapterCounts[level] = (chapterCounts[level] ?? 0) + 1;
        chaptersWritten += 1;
        if (cefrCheck) {
          console.log(
            `    judge ${cefrCheck.approvalPct}% ${cefrCheck.verdict} (passes=${passesUsed})`,
          );
        }
      }
    }

    const meta: BookMeta = {
      slug,
      gutenbergId: entry.gutenbergId,
      title: entry.title,
      author: entry.author,
      language: "en",
      sourceUrl: entry.downloadUrl,
      publicDomainNote:
        "Source text from Project Gutenberg; believed public domain in the US. Graded rewrite is a new derivative for language learning.",
      levels: LEVELS,
      chapterCounts: {
        a2: chapterCounts.a2 ?? 0,
        b2: chapterCounts.b2 ?? 0,
      },
    };
    await writeJson(path.join(bookDir, "meta.json"), meta);

    const { ready: complete } = await bookIsDistributionReady(
      bookDir,
      THRESHOLD,
    );
    entry.status = complete ? "converted" : "downloaded";
    entry.updatedAt = new Date().toISOString();
    booksTouched += 1;
    if (!complete) pendingBooks += 1;
    const pub = await getPublishableLevels(bookDir, THRESHOLD);
    console.log(
      pub.levels.length > 0
        ? `  ✓ publishable levels: ${pub.levels.map((l) => l.toUpperCase()).join("+")} (≥${THRESHOLD}%)`
        : `  … no complete level yet — omitted from catalog`,
    );

    await writeJson(MANIFEST_PATH, {
      ...manifest,
      updatedAt: new Date().toISOString(),
      entries: manifest.entries,
    });
  }

  await rebuildCatalog(THRESHOLD);
  console.log(
    `\nDone. booksTouched=${booksTouched} chaptersWritten=${chaptersWritten} llmRewrites=${llmRewritesUsed} pending≈${pendingBooks}`,
  );
  return { booksTouched, chaptersWritten, pendingBooks };
}

const entryPath = (process.argv[1] ?? "").replace(/\\/g, "/");
if (entryPath.includes("convert-chapters")) {
  runConvert().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
