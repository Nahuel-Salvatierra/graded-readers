import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import type { BookMeta, CefrCheck, Chapter, Manifest, ManifestEntry } from "../schemas/content.js";
import { buildChapterGlosses } from "./lib/build-glosses.js";
import { loadPoetryGutenbergIds } from "./lib/catalog.js";
import { getCompleteLevels } from "./lib/completeness.js";
import { loadEnvFile } from "./lib/env.js";
import { ensureDir, readJson, sleep, writeJson } from "./lib/fs.js";
import { isPoetryBook } from "./lib/genres.js";
import { judgeChapter } from "./lib/judge.js";
import { ollamaAvailable } from "./lib/ollama.js";
import { splitIntoChapters } from "./lib/chapter-split.js";
import { preserveParagraphs } from "./lib/paragraphs.js";
import { DATA, MANIFEST_PATH, OUT, ROOT, SOURCES } from "./lib/paths.js";
import type { GrokTaskJob } from "./prepare-grok-task-batch.js";

loadEnvFile();
process.env.JUDGE_PROVIDER = "deepseek";

const HOST = (process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434").replace(/\/$/, "");
const MODEL = process.env.OLLAMA_B2_MODEL ?? "llama3.1:8b";
const SKIP_JUDGE =
  process.env.OLLAMA_SKIP_JUDGE === "1" || process.argv.includes("--skip-judge");
const NUM_CTX = Number(process.env.OLLAMA_NUM_CTX ?? "4096");
const WINDOWS_CURL = "/mnt/c/Windows/System32/curl.exe";
const STATE_DIR = path.join(DATA, "cache", "ollama-b2");
const BATCHES = path.join(DATA, "b2-completion");
const LOG_FILE = path.join(DATA, "logs", "ollama-b2.log");
const STOP_FILE = path.join(STATE_DIR, "STOP");
const SEGMENT_CHARS = 1800;
const MAX_ATTEMPTS = 4;
const MAX_FIX_ROUNDS = 3;
const MAX_FAILED_PER_BOOK = 5;

const BASE_RULES = `You adapt classic English fiction for learners at CEFR level B2.
Rewrite the passage in clear, modern English.
- Rephrase in your own words. Never copy sentences unchanged, and never summarize.
- Keep every event, every line of dialogue, every name and the same narrator, in the same order.
- Your version must be about the same length as the passage.
- Split long sentences. Replace archaic words, rare words and idioms with common ones.
- Write dialect in standard English. Turn any verse into plain prose.
- Keep one paragraph for each paragraph of the passage, separated by a blank line.
- Output only the rewritten passage. No title, introduction, notes or markdown.`;

const FIX_RULES = `You edit a graded-reader passage for learners at CEFR level B2. A reviewer found it too difficult.
Make the whole passage easier: shorter sentences, common words, plain wording instead of metaphors and idioms.
Keep every event, every line of dialogue, every name and the same narrator. Do not shorten it much.
Keep the same paragraphs. Output only the edited passage.`;

type Segment = { text: string; joinsPrevious: boolean };
type Split = { title: string; text: string }[];
type ChatResponse = {
  message?: { content?: string };
  done_reason?: string;
  eval_count?: number;
  eval_duration?: number;
  error?: string;
};

class Stopped extends Error {}

async function log(line: string): Promise<void> {
  const entry = `[${new Date().toLocaleString("sv-SE")}] ${line}\n`;
  process.stdout.write(entry);
  await fs.appendFile(LOG_FILE, entry);
}

async function exists(file: string): Promise<boolean> {
  return fs.access(file).then(() => true, () => false);
}

async function checkStop(): Promise<void> {
  if (await exists(STOP_FILE)) throw new Stopped("stop requested");
}

function windowsCurl(body: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      WINDOWS_CURL,
      ["-s", "-m", "3600", "-H", "Content-Type: application/json", "--data-binary", "@-", `${HOST}/api/chat`],
      { cwd: "/mnt/c" },
    );
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve(Buffer.concat(chunks).toString("utf8")) : reject(new Error(`curl exited ${code}`)),
    );
    child.stdin.end(body);
  });
}

async function post(body: string): Promise<string> {
  if ((await ollamaAvailable(HOST)) || !(await exists(WINDOWS_CURL))) {
    const res = await fetch(`${HOST}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    return res.text();
  }
  return windowsCurl(body);
}

async function chat(system: string, user: string, temperature: number): Promise<{ text: string; cut: boolean }> {
  const body = JSON.stringify({
    model: MODEL,
    stream: false,
    think: false,
    keep_alive: "30m",
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    options: {
      temperature,
      num_ctx: NUM_CTX,
      num_predict: Math.max(400, Math.ceil(user.length / 1.8)),
    },
  });
  for (let failures = 0; ; failures += 1) {
    await checkStop();
    try {
      const data = JSON.parse(await post(body)) as ChatResponse;
      if (data.error || !data.message) throw new Error(data.error ?? "no message");
      return { text: (data.message.content ?? "").trim(), cut: data.done_reason === "length" };
    } catch (err) {
      if (failures >= 60) throw err;
      if (failures % 10 === 0) await log(`Ollama unavailable: ${(err as Error).message}. Waiting.`);
      await sleep(60_000);
    }
  }
}

function phrases(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  const out: string[] = [];
  for (let i = 0; i + 6 <= words.length; i += 1) out.push(words.slice(i, i + 6).join(" "));
  return out;
}

function overlap(source: string, text: string): number {
  const known = new Set(phrases(source));
  const own = phrases(text);
  return own.length ? own.filter((p) => known.has(p)).length / own.length : 0;
}

function clean(raw: string): string {
  const paras = raw
    .replace(/\r\n/g, "\n")
    .replace(/```\w*/g, "")
    .replace(/\*\*?|__|^#+\s*/gm, "")
    .replace(/<\/?passage>/gi, "")
    .split(/\n\s*\n|\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const meta = /^(here(?:'s| is| are)|sure|certainly|okay|rewritten|edited|adapted|simplified|note|i hope|let me know)\b.*(:|passage|version|rewrite|text|adapt)/i;
  if (paras.length > 1 && meta.test(paras[0])) paras.shift();
  if (paras.length > 1 && /^\[?\(?(note|i hope|let me know)/i.test(paras[paras.length - 1])) paras.pop();
  return paras.filter((p) => !/^[-–—=_]{3,}$/.test(p)).join("\n\n");
}

function splitLong(paragraph: string): string[] {
  if (paragraph.length <= SEGMENT_CHARS * 1.5) return [paragraph];
  const sentences = paragraph.split(/(?<=[.!?][”"']?)\s+(?=[“"A-Z])/);
  const count = Math.ceil(paragraph.length / SEGMENT_CHARS);
  const parts: string[] = [];
  let buf = "";
  for (const s of sentences) {
    buf = buf ? `${buf} ${s}` : s;
    if (buf.length >= paragraph.length / count) {
      parts.push(buf);
      buf = "";
    }
  }
  if (buf) parts.push(buf);
  return parts;
}

function segments(text: string): Segment[] {
  const pieces: Segment[] = text
    .split("\n\n")
    .filter((p) => /[A-Za-z]/.test(p))
    .flatMap((p) => splitLong(p).map((piece, i) => ({ text: piece, joinsPrevious: i > 0 })));
  const total = pieces.reduce((n, p) => n + p.text.length, 0);
  const target = total / Math.max(1, Math.round(total / SEGMENT_CHARS));
  const out: Segment[] = [];
  for (const piece of pieces) {
    const last = out.at(-1);
    if (last && last.text.length + piece.text.length / 2 <= target) last.text = join([last, piece]);
    else if (last && (piece.text.length < 300 || last.text.length < 300)) last.text = join([last, piece]);
    else out.push({ ...piece });
  }
  return out;
}

function join(parts: Segment[]): string {
  return parts.map((p, i) => (i === 0 ? p.text : (p.joinsPrevious ? " " : "\n\n") + p.text)).join("");
}

function problem(source: string, text: string, isFix: boolean): string | undefined {
  const ratio = text.length / Math.max(1, source.length);
  const short = source.length < 500;
  if (!text) return "empty";
  if (/^(I(?:'m| am) (?:sorry|unable|not able)|I can(?:'t|not) (?:help|assist|fulfill|rewrite|comply)|As an AI)/i.test(text) && !/sorry/i.test(source.slice(0, 200)))
    return "refusal";
  if (/\b(CEFR|B2 level|graded reader)\b/i.test(text)) return "meta text";
  if (/\b(thee|thou|thy|hath|doth)\b/i.test(text) && (text.match(/\b(thee|thou|thy|hath|doth)\b/gi)?.length ?? 0) > 2) return "archaic";
  if (ratio < (short ? 0.45 : isFix ? 0.75 : 0.68)) return `too short ${ratio.toFixed(2)}`;
  if (ratio > (short ? 2 : 1.4)) return `too long ${ratio.toFixed(2)}`;
  if (!isFix && !short && overlap(source, text) > 0.7) return "copied";
  return undefined;
}

async function adapt(source: string, context: string, fixNotes?: string): Promise<string | undefined> {
  const words = source.split(/\s+/).length;
  let hint = "";
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const isFix = fixNotes !== undefined;
    const ask = `${context}\n${isFix ? `Reviewer notes:\n${fixNotes}\n` : ""}Target length: about ${words} words. ${hint}\n\n<passage>\n${source}\n</passage>`;
    const { text: raw, cut } = await chat(isFix ? FIX_RULES : BASE_RULES, ask, 0.4 + attempt * 0.15);
    const text = clean(raw);
    const issue = cut ? "cut off" : problem(source, text, isFix);
    if (!issue) return text;
    await log(`  retry ${attempt + 1}: ${issue}`);
    if (issue.startsWith("too short")) hint = `Your last try skipped content. Include every sentence, at least ${words} words.`;
    else if (issue === "copied") hint = "Your last try copied the original. Use different, simpler wording in every sentence.";
    else if (issue === "archaic") hint = 'Replace thee, thou, thy, hath and doth with "you", "your", "has" and "does".';
    else if (issue === "refusal") hint = "This is a published classic. Keep difficult events, stated plainly.";
    else hint = "Stay close to the passage and add nothing.";
  }
  return undefined;
}

async function summarize(text: string): Promise<string> {
  const { text: raw } = await chat(
    "You write one-sentence summaries in clear English. Output only that sentence.",
    `Summarize what happens in this passage in one sentence of at most 25 words.\n\n${text}`,
    0.3,
  );
  return clean(raw).split("\n")[0].replace(/^summary:\s*/i, "");
}

function isShortForm(text: string, original: string): boolean {
  return text.length < original.length * 0.65;
}

async function rewrite(job: GrokTaskJob): Promise<string | undefined> {
  const progressFile = path.join(STATE_DIR, "progress", `${job.id}.json`);
  const done = (await readJson<string[]>(progressFile)) ?? [];
  const parts = segments(job.originalText);
  const context = `Book: ${job.bookTitle.split(/[;:]/)[0]}.`;
  for (let i = done.length; i < parts.length; i += 1) {
    const prev = done.at(-1);
    const lead = prev ? `${context} (For context only, the passage before ended with: "${prev.slice(-250)}")` : context;
    const text = await adapt(parts[i].text, lead);
    if (!text) {
      await fs.rm(progressFile, { force: true });
      return undefined;
    }
    done.push(text);
    await writeJson(progressFile, done);
  }
  const text = join(parts.map((p, i) => ({ ...p, text: done[i] })));
  return isShortForm(text, job.originalText) ? undefined : text;
}

async function fix(job: GrokTaskJob, text: string, check: CefrCheck): Promise<string | undefined> {
  const notes = (check.sentenceNotes ?? []).filter((n) => !n.ok && n.quote);
  const out: Segment[] = [];
  for (const part of segments(text)) {
    const own = notes.filter((n) => part.text.includes(n.quote!.slice(0, 30)));
    const hint = [check.summary, ...own.map((n) => `- "${n.quote}": ${n.rewriteHint ?? n.issue}`)].join("\n");
    const fixed = await adapt(part.text, `Book: ${job.bookTitle.split(/[;:]/)[0]}.`, hint);
    out.push({ ...part, text: fixed ?? part.text });
  }
  const result = join(out);
  return result === text || result.length < job.originalText.length * 0.62 ? undefined : result;
}

function passed(check?: CefrCheck): boolean {
  return check?.verdict === "pass" && check.approvalPct >= 70;
}

async function judge(title: string, text: string, previous?: CefrCheck): Promise<CefrCheck> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const judged = await Promise.race([
        judgeChapter({
          level: "b2",
          title,
          text,
          threshold: 70,
          passesUsed: previous ? 2 : 1,
          previousCheck: previous,
        }),
        sleep(120_000).then(() => {
          throw new Error("judge timeout");
        }),
      ]);
      if (!judged) throw new Error("DeepSeek judge unavailable");
      return judged.check;
    } catch (err) {
      if (attempt >= 10) throw err;
      await log(`  judge error: ${(err as Error).message}`);
      await sleep(60_000);
      await checkStop();
    }
  }
}

function provisionalCheck(summary: string): CefrCheck {
  return {
    targetLevel: "b2",
    approvalPct: 50,
    verdict: "needs_rewrite",
    passesUsed: 1,
    summary,
    checkedAt: new Date().toISOString(),
    judgeModel: "provisional",
    rewriteCount: 1,
  };
}

function chapterReady(chapter: Chapter | null, originalText: string): boolean {
  if (!chapter || chapter.originalText !== originalText || !chapter.text) return false;
  if (chapter.text.length < originalText.length * 0.15) return false;
  if (SKIP_JUDGE) return true;
  return passed(chapter.cefrCheck);
}

async function save(job: GrokTaskJob, text: string, summary: string, check: CefrCheck): Promise<void> {
  const chapter: Chapter = {
    id: job.chapterId,
    index: job.chapterIndex,
    title: job.chapterTitle,
    level: "b2",
    summary,
    text,
    originalText: job.originalText,
    glosses: await buildChapterGlosses(text, { maxWords: 60, fetchMissing: false }),
    cefrCheck: { ...check, rewriteCount: 1 },
  };
  await writeJson(path.join(ROOT, job.outFile), chapter);
  await ensureDir(path.join(BATCHES, String(job.gutenbergId), "results"));
  await fs.writeFile(path.join(BATCHES, String(job.gutenbergId), "results", `${job.id}.txt`), `SUMMARY: ${summary}\n\n${text}\n`);
}

async function processJob(job: GrokTaskJob): Promise<boolean> {
  const existing = await readJson<Chapter>(path.join(ROOT, job.outFile));
  const usable = existing?.originalText === job.originalText ? existing : null;
  if (chapterReady(usable, job.originalText)) return true;

  const started = Date.now();
  await log(`${job.gutenbergId} ${job.chapterId} ${job.chapterTitle}`);
  let text = usable?.text && usable.text.length >= job.originalText.length * 0.15
    ? usable.text
    : await rewrite(job);
  if (!text) {
    await log(`  gave up on ${job.id}`);
    return false;
  }
  const summary = usable?.summary || (await summarize(text));
  if (SKIP_JUDGE) {
    await save(job, text, summary, provisionalCheck(summary));
    await fs.rm(path.join(STATE_DIR, "progress", `${job.id}.json`), { force: true });
    await log(`  SAVED length=${(text.length / job.originalText.length).toFixed(2)} in ${Math.round((Date.now() - started) / 1000)}s`);
    return true;
  }
  let check = usable?.cefrCheck && usable.cefrCheck.judgeModel !== "provisional" ? usable.cefrCheck : await judge(job.chapterTitle, text);
  await save(job, text, summary, check);
  for (let round = 1; round <= MAX_FIX_ROUNDS && !passed(check); round += 1) {
    await log(`  ${check.approvalPct}% ${check.verdict}, fix round ${round}`);
    const fixed = await fix(job, text, check);
    if (!fixed) break;
    const next = await judge(job.chapterTitle, fixed, check);
    if (passed(next) || next.approvalPct >= check.approvalPct) {
      text = fixed;
      check = next;
      await save(job, text, summary, check);
    }
  }
  await fs.rm(path.join(STATE_DIR, "progress", `${job.id}.json`), { force: true });
  await log(`  ${passed(check) ? "PASS" : "FAIL"} ${check.approvalPct}% length=${(text.length / job.originalText.length).toFixed(2)} in ${Math.round((Date.now() - started) / 1000)}s`);
  return passed(check);
}

async function listFiles(dir: string): Promise<string[]> {
  return (await fs.readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort();
}

function toKey(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

async function prepareJobs(gutenbergId: number): Promise<void> {
  const result = spawnSync(
    process.execPath,
    [
      "./node_modules/tsx/dist/cli.mjs",
      "scripts/prepare-completion-batch.ts",
      "--levels",
      "b2",
      String(gutenbergId),
    ],
    {
      cwd: ROOT,
      env: { ...process.env, COMPLETION_BATCH_DIR: path.join(BATCHES, String(gutenbergId)) },
      stdio: "inherit",
    },
  );
  if (result.status !== 0) throw new Error(`prepare failed for ${gutenbergId}`);
}

async function loadJobs(entry: ManifestEntry, slug: string): Promise<GrokTaskJob[]> {
  const dir = path.join(BATCHES, String(entry.gutenbergId), "jobs");
  let names = await listFiles(dir);
  if (names.length === 0) {
    await prepareJobs(entry.gutenbergId);
    names = await listFiles(dir);
  }
  const out = path.join(OUT, slug, "b2");
  if (names.length === 0) {
    const split = await readJson<Split>(path.join(STATE_DIR, "splits", `${entry.gutenbergId}.json`));
    if (!split) return [];
    await ensureDir(out);
    await fs.cp(out, path.join(STATE_DIR, "backup", slug), { recursive: true });
    for (const old of await listFiles(out)) await fs.rm(path.join(out, old));
    for (const [index, part] of split.entries()) {
      const id = `ch-${String(index + 1).padStart(2, "0")}`;
      await writeJson(path.join(dir, `${slug}-b2-${id}.json`), {
        id: `${slug}-b2-${id}`,
        slug,
        gutenbergId: entry.gutenbergId,
        bookTitle: entry.title,
        author: entry.author,
        sourceUrl: entry.downloadUrl,
        level: "b2",
        chapterIndex: index,
        chapterId: id,
        chapterTitle: part.title,
        originalText: part.text,
        outFile: `data/out/${slug}/b2/${id}.json`,
        promptFile: "prompts/simplify-b2.txt",
        wordlistSample: "",
        sourceMode: "original",
      });
    }
    names = await listFiles(dir);
  }
  const jobs = (await Promise.all(names.map((n) => readJson<GrokTaskJob>(path.join(dir, n))))).filter((j): j is GrokTaskJob => !!j);
  jobs.sort((a, b) => a.chapterIndex - b.chapterIndex);
  const source = await fs.readFile(path.join(SOURCES, String(entry.gutenbergId), "text.txt"), "utf8");
  const expected = new Map(
    splitIntoChapters(source).map(({ index, text }) => [
      `ch-${String(index + 1).padStart(2, "0")}.json`,
      preserveParagraphs(text),
    ]),
  );
  for (const job of jobs) expected.set(`${job.chapterId}.json`, job.originalText);
  const stale: string[] = [];
  for (const name of await listFiles(out)) {
    const chapter = await readJson<Chapter>(path.join(out, name));
    const original = expected.get(name);
    if (original === undefined || toKey(chapter?.originalText ?? "") !== toKey(original)) stale.push(name);
  }
  if (stale.length) {
    await fs.cp(out, path.join(STATE_DIR, "backup", slug), { recursive: true, force: false });
    for (const name of stale) await fs.rm(path.join(out, name));
  }
  return jobs;
}

async function processBook(entry: ManifestEntry, slug: string): Promise<void> {
  const completeAlready = (await getCompleteLevels({ slug, gutenbergId: entry.gutenbergId, levels: ["b2"] })).length > 0;
  const judgedAlready = (
    await Promise.all(
      (await listFiles(path.join(OUT, slug, "b2")).catch(() => [] as string[])).map((n) =>
        readJson<Chapter>(path.join(OUT, slug, "b2", n)),
      ),
    )
  ).every((c) => passed(c?.cefrCheck));
  if (completeAlready && (SKIP_JUDGE || judgedAlready)) {
    return;
  }
  const jobs = await loadJobs(entry, slug);
  if (!jobs.length) return;
  await log(`BOOK START ${slug} (${jobs.length} chapters)`);
  const updateMeta = async () => {
    const file = path.join(OUT, slug, "meta.json");
    const meta = await readJson<BookMeta>(file);
    if (!meta) return;
    meta.chapterCounts = { ...meta.chapterCounts, b2: (await listFiles(path.join(OUT, slug, "b2"))).length };
    if (!meta.levels.includes("b2")) meta.levels.push("b2");
    await writeJson(file, meta);
  };
  await updateMeta();
  let failed: GrokTaskJob[] = [];
  for (const job of jobs) {
    await checkStop();
    if (!(await processJob(job))) failed.push(job);
    await updateMeta();
    if (failed.length >= MAX_FAILED_PER_BOOK) {
      await log(`BOOK SKIPPED ${slug}: ${failed.length} failed chapters`);
      return;
    }
  }
  const retry: GrokTaskJob[] = [];
  for (const job of failed) if (!(await processJob(job))) retry.push(job);
  failed = retry;
  const complete = (await getCompleteLevels({ slug, gutenbergId: entry.gutenbergId, levels: ["b2"] })).length > 0;
  if (!SKIP_JUDGE) {
    spawnSync(process.execPath, ["./node_modules/tsx/dist/cli.mjs", "scripts/sync-books-to-app.ts"], { cwd: ROOT, stdio: "ignore" });
  }
  await log(complete && !failed.length ? `BOOK DONE ${slug}` : `BOOK INCOMPLETE ${slug}: ${failed.map((j) => j.chapterId).join(", ") || "coverage"}`);
}

async function main(): Promise<void> {
  await ensureDir(path.dirname(LOG_FILE));
  const args = process.argv.slice(2).filter((arg) => arg !== "--skip-judge");
  const [cmd, ...rest] = args;
  if (cmd === "sample") {
    for (const file of rest) {
      const job = (await readJson<GrokTaskJob>(file))!;
      const started = Date.now();
      const text = await rewrite(job);
      if (!text) { console.log(`${job.id} FAILED`); continue; }
      const judged = SKIP_JUDGE ? "skip-judge" : await judge(job.chapterTitle, text).then((check) => `${check.approvalPct} ${check.verdict}`);
      console.log(`${job.id} ${Math.round((Date.now() - started) / 1000)}s len=${(text.length / job.originalText.length).toFixed(2)} overlap=${overlap(job.originalText, text).toFixed(2)} ${judged}\n${await summarize(text)}\n${text.slice(0, 500)}\n`);
    }
    return;
  }
  const cliIds = args.filter((arg) => /^\d+$/.test(arg)).map(Number);
  const ids = cliIds.length
    ? cliIds
    : ((await readJson<number[]>(path.join(STATE_DIR, "queue.json"))) ?? []);
  const manifest = await readJson<Manifest>(MANIFEST_PATH);
  const dirs = await fs.readdir(OUT);
  const poetry = await loadPoetryGutenbergIds();
  await log(`START model=${MODEL} skipJudge=${SKIP_JUDGE} books=${ids.join(",")}`);
  try {
    for (const id of ids) {
      const entry = manifest?.entries.find((e) => e.gutenbergId === id);
      const slug = dirs.find((d) => d.startsWith(`${id}-`));
      if (!entry || !slug || poetry.has(id) || isPoetryBook(entry.subjects)) continue;
      await processBook(entry, slug);
    }
    await log("QUEUE FINISHED");
  } catch (err) {
    await log(`STOPPED: ${(err as Error).message}`);
    if (!(err instanceof Stopped)) process.exitCode = 1;
  }
}

await main();
