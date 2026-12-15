/**
 * Apply Grok Task agent rewrite results into chapter JSON, then ready for DeepSeek judge.
 *
 * Expects <batch>/results/<jobId>.txt with SUMMARY: + body.
 *   npx tsx scripts/apply-grok-task-results.ts
 *   GROK_TASK_BATCH_DIR=data/rewrite-task-batch npx tsx scripts/apply-grok-task-results.ts
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { BookMeta, Chapter, Manifest } from "../schemas/content.js";
import { buildChapterGlosses } from "./lib/build-glosses.js";
import { loadEnvFile } from "./lib/env.js";
import { ensureDir, readJson, writeJson } from "./lib/fs.js";
import { MANIFEST_PATH, OUT, ROOT } from "./lib/paths.js";
import { parseLlmRewriteOutput } from "./lib/rewrite-provider.js";
import type { GrokTaskJob } from "./prepare-grok-task-batch.js";

loadEnvFile();

const BATCH_DIR = path.resolve(
  ROOT,
  process.env.GROK_TASK_BATCH_DIR?.trim() || "data/grok-task-batch",
);

async function main(): Promise<void> {
  const jobsDir = path.join(BATCH_DIR, "jobs");
  const resultsDir = path.join(BATCH_DIR, "results");
  const jobFiles = (await fs.readdir(jobsDir))
    .filter((n) => n.endsWith(".json"))
    .sort();

  let applied = 0;
  let missing = 0;
  let errors = 0;
  const touchedSlugs = new Set<string>();

  for (const name of jobFiles) {
    const job = await readJson<GrokTaskJob>(path.join(jobsDir, name));
    if (!job) continue;
    const resultPath = path.join(resultsDir, `${job.id}.txt`);
    let raw: string;
    try {
      raw = await fs.readFile(resultPath, "utf8");
    } catch {
      missing += 1;
      continue;
    }
    try {
      const parsed = parseLlmRewriteOutput(raw);
      if (!parsed.text.trim()) {
        throw new Error("empty rewrite text");
      }
      const glosses = await buildChapterGlosses(parsed.text, {
        maxWords: 60,
        fetchMissing: false,
      });
      const outAbs = path.join(ROOT, job.outFile);
      const existing = await readJson<Chapter>(outAbs);
      const preservedOriginal =
        existing?.originalText?.trim() ||
        (job.sourceMode === "fix-current"
          ? undefined
          : job.originalText?.trim()) ||
        undefined;
      const sameText = existing?.text?.trim() === parsed.text.trim();
      const priorFailCount =
        existing?.cefrCheck?.failCount ??
        (existing?.cefrCheck?.verdict === "fail" &&
        existing.cefrCheck.judgeModel !== "provisional"
          ? 1
          : 0);
      const priorRewriteCount =
        typeof existing?.cefrCheck?.rewriteCount === "number" &&
        existing.cefrCheck.rewriteCount >= 0
          ? existing.cefrCheck.rewriteCount
          : 0;
      const rewriteCount = sameText
        ? priorRewriteCount
        : priorRewriteCount + 1;
      const priorCritical = Boolean(existing?.cefrCheck?.critical);
      const critical =
        priorCritical || priorFailCount >= 2 || rewriteCount >= 3;
      const keepJudge =
        sameText &&
        existing?.cefrCheck &&
        existing.cefrCheck.judgeModel !== "provisional"
          ? {
              ...existing.cefrCheck,
              ...(rewriteCount > 0 ? { rewriteCount } : {}),
              ...(critical ? { critical: true } : {}),
            }
          : {
              targetLevel: job.level,
              approvalPct: 50,
              verdict: "needs_rewrite" as const,
              passesUsed: 1 as const,
              summary: "Grok Task rewrite; awaiting DeepSeek CEFR judge.",
              checkedAt: new Date().toISOString(),
              judgeModel: "provisional",
              ...(priorFailCount > 0 ? { failCount: priorFailCount } : {}),
              ...(rewriteCount > 0 ? { rewriteCount } : {}),
              ...(critical ? { critical: true } : {}),
            };
      const chapter: Chapter = {
        id: job.chapterId,
        index: job.chapterIndex,
        title: job.chapterTitle,
        level: job.level,
        summary: parsed.summary,
        text: parsed.text,
        originalText: preservedOriginal,
        glosses,
        cefrCheck: keepJudge,
      };
      await writeJson(outAbs, chapter);
      touchedSlugs.add(job.slug);
      applied += 1;
      console.log(`✓ ${job.id} → ${job.outFile}`);
    } catch (err) {
      errors += 1;
      console.error(
        `ERROR ${job.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const manifest = await readJson<Manifest>(MANIFEST_PATH);
  if (manifest) {
    for (const slug of touchedSlugs) {
      const gid = Number(slug.split("-")[0]);
      const entry = manifest.entries.find((e) => e.gutenbergId === gid);
      const bookDir = path.join(OUT, slug);
      let a2 = 0;
      let b2 = 0;
      try {
        a2 = (await fs.readdir(path.join(bookDir, "a2"))).filter((n) =>
          n.endsWith(".json"),
        ).length;
      } catch {
        /* empty */
      }
      try {
        b2 = (await fs.readdir(path.join(bookDir, "b2"))).filter((n) =>
          n.endsWith(".json"),
        ).length;
      } catch {
        /* empty */
      }
      const meta: BookMeta = {
        slug,
        gutenbergId: entry?.gutenbergId,
        title: entry?.title ?? slug,
        author: entry?.author ?? "Unknown",
        language: "en",
        sourceUrl: entry?.downloadUrl,
        publicDomainNote:
          "Source text from Project Gutenberg; believed public domain in the US. Graded rewrite is a new derivative for language learning.",
        levels: ["a2", "b2"],
        chapterCounts: { a2, b2 },
      };
      await writeJson(path.join(bookDir, "meta.json"), meta);
      if (entry && entry.status === "downloaded") {
        entry.updatedAt = new Date().toISOString();
      }
    }
    await writeJson(MANIFEST_PATH, {
      ...manifest,
      updatedAt: new Date().toISOString(),
      entries: manifest.entries,
    });
  }

  console.log(
    `\nDone. applied=${applied} missing=${missing} errors=${errors} slugs=${touchedSlugs.size}`,
  );
  console.log(
    "Next: JUDGE_PROVIDER=deepseek JUDGE_LIMIT=100 CEFR_FORCE=1 npm run cefr:judge",
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
