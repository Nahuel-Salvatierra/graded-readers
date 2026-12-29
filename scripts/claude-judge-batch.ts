/**
 * CEFR judge through Claude agents (no API key): same prompt, parser and
 * thresholds as `cefr:judge`, with the model call done by a Sonnet agent.
 *
 *   tsx scripts/claude-judge-batch.ts check   data/b2-completion/36
 *   tsx scripts/claude-judge-batch.ts prepare data/b2-completion/36
 *   tsx scripts/claude-judge-batch.ts apply   data/b2-completion/36
 *
 * check:   compare results/ with jobs/ (missing, too short, layout problems).
 * prepare: write judge/jobs/<jobId>.txt for applied chapters that are provisional.
 * apply:   read judge/results/<jobId>.json into data/out, then list what to fix.
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { Chapter } from "../schemas/content.js";
import {
  buildJudgeMessages,
  parseJudgeJson,
  toCefrCheck,
} from "./lib/cefr-judge-core.js";
import { loadEnvFile } from "./lib/env.js";
import { ensureDir, readJson, writeJson } from "./lib/fs.js";
import { ROOT } from "./lib/paths.js";
import { parseLlmRewriteOutput } from "./lib/rewrite-provider.js";
import type { GrokTaskJob } from "./prepare-grok-task-batch.js";

loadEnvFile();

const JUDGE_MODEL = process.env.CLAUDE_AGENT_JUDGE_MODEL?.trim() || "claude-sonnet-5-6";
const THRESHOLD = Number(process.env.CEFR_PASS_THRESHOLD ?? "70");
const MIN_RATIO = 0.6;
const [command, batchArg] = process.argv.slice(2);

async function readText(file: string): Promise<string | undefined> {
  try {
    return await fs.readFile(file, "utf8");
  } catch {
    return undefined;
  }
}

async function loadJobs(batch: string): Promise<GrokTaskJob[]> {
  const dir = path.join(batch, "jobs");
  const names = (await fs.readdir(dir)).filter((n) => n.endsWith(".json")).sort();
  const jobs = await Promise.all(names.map((n) => readJson<GrokTaskJob>(path.join(dir, n))));
  return jobs.filter((job): job is GrokTaskJob => Boolean(job));
}

async function check(batch: string, jobs: GrokTaskJob[]): Promise<void> {
  let ok = 0;
  let missing = 0;
  for (const job of jobs) {
    const raw = await readText(path.join(batch, "results", `${job.id}.txt`));
    if (raw === undefined) {
      missing += 1;
      continue;
    }
    const problems: string[] = [];
    const { text } = parseLlmRewriteOutput(raw);
    const ratio = text.length / job.originalText.length;
    if (!/^SUMMARY: .+\r?\n\s*\r?\n/.test(raw)) problems.push("no SUMMARY line");
    if (ratio < MIN_RATIO) problems.push(`short (${Math.round(ratio * 100)}%)`);
    if (text.length > 1500 && !/\n\s*\n/.test(text)) problems.push("no paragraphs");
    if (/^\s*(#|```)/m.test(text)) problems.push("markdown");
    if (/\uFFFD/.test(text)) problems.push("broken encoding");
    if (problems.length > 0) console.log(`BAD ${job.id}: ${problems.join(", ")}`);
    else ok += 1;
  }
  console.log(`check: jobs=${jobs.length} ok=${ok} missing=${missing}`);
}

async function prepare(batch: string, jobs: GrokTaskJob[]): Promise<void> {
  const dir = path.join(batch, "judge", "jobs");
  await ensureDir(dir);
  await ensureDir(path.join(batch, "judge", "results"));
  let count = 0;
  for (const job of jobs) {
    const chapter = await readJson<Chapter>(path.join(ROOT, job.outFile));
    if (chapter?.cefrCheck?.judgeModel !== "provisional") continue;
    const { system, user } = buildJudgeMessages(
      chapter.level,
      chapter.title,
      chapter.text,
      THRESHOLD,
    );
    await fs.writeFile(path.join(dir, `${job.id}.txt`), `${system}\n\n${user}\n`, "utf8");
    count += 1;
  }
  console.log(`prepare: ${count} chapters to judge`);
}

async function apply(batch: string, jobs: GrokTaskJob[]): Promise<void> {
  const backlog: string[] = [];
  let judged = 0;
  let missing = 0;
  let sum = 0;
  for (const job of jobs) {
    const file = path.join(ROOT, job.outFile);
    const chapter = await readJson<Chapter>(file);
    if (chapter?.cefrCheck?.judgeModel !== "provisional") continue;
    const raw = await readText(path.join(batch, "judge", "results", `${job.id}.json`));
    if (raw === undefined || !/"approvalPct"\s*:\s*\d/.test(raw)) {
      missing += 1;
      console.log(`NO JUDGEMENT ${job.id}`);
      continue;
    }
    const result = parseJudgeJson(raw, THRESHOLD);
    const passesUsed = (chapter.cefrCheck.rewriteCount ?? 1) > 1 ? 2 : 1;
    chapter.cefrCheck = toCefrCheck(
      job.level,
      result,
      passesUsed,
      JUDGE_MODEL,
      chapter.cefrCheck,
    );
    await writeJson(file, chapter);
    judged += 1;
    sum += result.approvalPct;
    if (result.verdict !== "pass") {
      backlog.push(job.outFile);
      console.log(`${result.approvalPct}% ${result.verdict} ${job.id}`);
    }
  }
  await fs.writeFile(
    path.join(batch, "judge", "backlog.txt"),
    backlog.map((line) => `${line}\n`).join(""),
    "utf8",
  );
  const average = judged > 0 ? (sum / judged).toFixed(1) : "n/a";
  console.log(
    `apply: judged=${judged} missing=${missing} toFix=${backlog.length} average=${average}`,
  );
}

async function main(): Promise<void> {
  const commands = { check, prepare, apply };
  const run = commands[command as keyof typeof commands];
  if (!run || !batchArg) {
    throw new Error("Usage: claude-judge-batch.ts <check|prepare|apply> <batch folder>");
  }
  const batch = path.resolve(ROOT, batchArg);
  await run(batch, await loadJobs(batch));
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
