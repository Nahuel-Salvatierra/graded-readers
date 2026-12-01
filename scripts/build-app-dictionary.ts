/**
 * Builds a static EN→ES dictionary for the app.
 *
 * Merge order:
 *   1. wordlists/open-en-es.json (Apertium + FreeDict + MUSE)
 *   2. chapter glosses from data/out
 *   3. wordlists/gloss-es.json (curated overrides — wins)
 *   4. Gap-fill remaining corpus tokens (DeepSeek if key set, else Ollama)
 *   5. Identity fallback for any leftover misses (names / OCR noise)
 *
 *   npm run dict:import
 *   npm run dict:build
 *   DICT_GAP_LIMIT=200 npm run dict:build
 *   DICT_SKIP_GAP=1 npm run dict:build
 */
import fs from "node:fs/promises";
import path from "node:path";
import { deepseekGlossBatch } from "./lib/deepseek.js";
import { loadEnvFile } from "./lib/env.js";
import { ensureDir, readJson, writeJson } from "./lib/fs.js";
import { ollamaAvailable, ollamaGenerate } from "./lib/ollama.js";
import { APP_BOOKS, DATA, OUT, ROOT, WORDLISTS } from "./lib/paths.js";
import {
  collectCorpusTokens,
  coverageAgainstDict,
  dictHasWord,
} from "./lib/vocab.js";

loadEnvFile();

const GAP_LIMIT = Number(process.env.DICT_GAP_LIMIT ?? process.env.DICT_OLLAMA_LIMIT ?? "0");
const SKIP_GAP =
  process.env.DICT_SKIP_GAP === "1" || process.env.DICT_SKIP_OLLAMA === "1";
const OLLAMA_HOST = process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434";
const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? "llama3.1:8b";
const CHECKPOINT = path.join(DATA, "cache", "dicts", "gap-fills.json");
const BATCH_SIZE = Number(process.env.DICT_GAP_BATCH ?? "50");

async function loadOpenDict(): Promise<Record<string, string>> {
  const file = path.join(WORDLISTS, "open-en-es.json");
  const data = await readJson<Record<string, string>>(file);
  if (!data || Object.keys(data).length === 0) {
    console.warn(`Missing or empty ${file} — run: npm run dict:import`);
    return {};
  }
  return data;
}

async function loadCurated(): Promise<Record<string, string>> {
  const file = path.join(WORDLISTS, "gloss-es.json");
  return (await readJson<Record<string, string>>(file)) ?? {};
}

async function collectChapterGlosses(
  dict: Record<string, string>,
): Promise<void> {
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        await walk(p);
        continue;
      }
      if (!ent.name.startsWith("ch-") || !ent.name.endsWith(".json")) continue;
      const ch = await readJson<{
        glosses?: { word?: string; glossEs?: string }[];
      }>(p);
      for (const g of ch?.glosses ?? []) {
        if (g.word && g.glossEs && !dict[g.word.toLowerCase()]) {
          dict[g.word.toLowerCase()] = g.glossEs;
        }
      }
    }
  }
  await walk(OUT);
}

function parseBatchGlosses(
  response: string,
  words: string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  const start = response.indexOf("{");
  const end = response.lastIndexOf("}");
  if (start < 0 || end <= start) return out;
  try {
    const parsed = JSON.parse(response.slice(start, end + 1)) as Record<
      string,
      unknown
    >;
    for (const w of words) {
      const v = parsed[w];
      if (typeof v === "string") {
        const t = v.trim();
        if (t && t.length <= 80) out[w] = t;
      }
    }
  } catch {
    /* ignore */
  }
  return out;
}

async function fillGaps(
  dict: Record<string, string>,
  missing: string[],
): Promise<number> {
  if (SKIP_GAP) {
    console.log("DICT_SKIP_GAP=1 — skipping LLM gap-fill");
    return 0;
  }

  const checkpoint =
    (await readJson<Record<string, string>>(CHECKPOINT)) ?? {};
  for (const [k, v] of Object.entries(checkpoint)) {
    if (!dict[k] && v) dict[k] = v;
  }

  const stillMissing = missing.filter((w) => !dictHasWord(dict, w));
  const limit =
    GAP_LIMIT > 0
      ? Math.min(GAP_LIMIT, stillMissing.length)
      : stillMissing.length;
  const todo = stillMissing.slice(0, limit);
  if (todo.length === 0) {
    console.log("No corpus gaps left for LLM fill");
    return 0;
  }

  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  const useDeepseek = Boolean(apiKey);
  const useOllama = !useDeepseek && (await ollamaAvailable(OLLAMA_HOST));

  if (!useDeepseek && !useOllama) {
    console.warn(
      "No DeepSeek API key and Ollama unavailable — skipping LLM gap-fill",
    );
    return 0;
  }

  console.log(
    `Gap-fill: ${todo.length} words via ${useDeepseek ? "DeepSeek" : `Ollama ${OLLAMA_MODEL}`} (batch ${BATCH_SIZE})…`,
  );

  let filled = 0;
  for (let i = 0; i < todo.length; i += BATCH_SIZE) {
    const batch = todo.slice(i, i + BATCH_SIZE);
    try {
      let glosses: Record<string, string> = {};
      if (useDeepseek && apiKey) {
        glosses = await deepseekGlossBatch({ apiKey, words: batch });
      } else {
        const prompt = `You are a bilingual dictionary. Translate each English word to a short Spanish gloss for language learners (1–6 words). Reply with ONLY a JSON object mapping each English word to its Spanish gloss. Keep proper names as-is.

Words: ${JSON.stringify(batch)}`;
        const response = await ollamaGenerate(prompt, {
          host: OLLAMA_HOST,
          model: OLLAMA_MODEL,
          temperature: 0.1,
          numPredict: 1200,
        });
        glosses = parseBatchGlosses(response, batch);
      }
      for (const [k, v] of Object.entries(glosses)) {
        if (!dict[k]) {
          dict[k] = v;
          checkpoint[k] = v;
          filled += 1;
        }
      }
    } catch (err: unknown) {
      console.warn(
        `Gap batch failed at ${i}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    await writeJson(CHECKPOINT, checkpoint);
    console.log(
      `  … ${Math.min(i + BATCH_SIZE, todo.length)}/${todo.length} attempted, filled ${filled}, dict ${Object.keys(dict).length}`,
    );
  }

  return filled;
}

function identityFill(
  dict: Record<string, string>,
  missing: string[],
): number {
  let n = 0;
  for (const w of missing) {
    if (dictHasWord(dict, w)) continue;
    dict[w] = w;
    n += 1;
  }
  return n;
}

async function main(): Promise<void> {
  const dict: Record<string, string> = { ...(await loadOpenDict()) };
  console.log(`Open dict base: ${Object.keys(dict).length}`);

  await collectChapterGlosses(dict);
  console.log(`After chapter glosses: ${Object.keys(dict).length}`);

  const curated = await loadCurated();
  for (const [k, v] of Object.entries(curated)) {
    if (k && v) dict[k.toLowerCase()] = v;
  }
  console.log(`After curated overrides: ${Object.keys(dict).length}`);

  const tokens = await collectCorpusTokens();
  const before = coverageAgainstDict(tokens, dict);
  console.log(
    `Coverage before gap-fill: ${before.coveragePct.toFixed(1)}% (${before.hits}/${before.totalTokens})`,
  );

  const filled = await fillGaps(dict, before.missing);
  console.log(`LLM filled: ${filled}`);

  const mid = coverageAgainstDict(tokens, dict);
  const identity = identityFill(dict, mid.missing);
  console.log(`Identity fallback: ${identity}`);

  const sorted = Object.fromEntries(
    Object.entries(dict).sort(([a], [b]) => a.localeCompare(b)),
  );
  const outFile = path.join(WORDLISTS, "en-es.json");
  await writeJson(outFile, sorted);

  const publicDir = path.join(ROOT, "app", "public", "dictionaries");
  await ensureDir(publicDir);
  await writeJson(path.join(publicDir, "en-es.json"), sorted);
  await ensureDir(path.join(APP_BOOKS, "..", "dictionaries"));

  const after = coverageAgainstDict(tokens, sorted);
  console.log(
    `Dictionary entries: ${Object.keys(sorted).length} → ${outFile} + app/public/dictionaries/en-es.json`,
  );
  console.log(
    `Coverage after: ${after.coveragePct.toFixed(1)}% (${after.hits}/${after.totalTokens}, misses ${after.misses})`,
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
