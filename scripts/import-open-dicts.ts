/**
 * Download FreeDict eng-spa + Apertium eng-spa.dix and merge into
 * wordlists/open-en-es.json (generated; not hand-edited).
 *
 *   npm run dict:import
 */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { ensureDir, writeJson } from "./lib/fs.js";
import { DATA, ROOT, WORDLISTS } from "./lib/paths.js";

const execFileAsync = promisify(execFile);

const CACHE = path.join(DATA, "cache", "dicts");
const FREEDICT_URL =
  "https://download.freedict.org/dictionaries/eng-spa/2024.10.10/freedict-eng-spa-2024.10.10.src.tar.xz";
const FREEDICT_ARCHIVE = "freedict-eng-spa-2024.10.10.src.tar.xz";
const APERTIUM_URL =
  "https://raw.githubusercontent.com/apertium/apertium-eng-spa/master/apertium-eng-spa.eng-spa.dix";
const APERTIUM_FILE = "apertium-eng-spa.eng-spa.dix";
const MUSE_URL =
  "https://dl.fbaipublicfiles.com/arrival/dictionaries/en-es.txt";
const MUSE_FILE = "muse-en-es.txt";

const UA = "graded-readers-local/0.1 (dictionary import)";

async function downloadIfMissing(url: string, dest: string): Promise<void> {
  try {
    await fs.access(dest);
    console.log(`Using cached ${path.basename(dest)}`);
    return;
  } catch {
    /* download */
  }
  console.log(`Downloading ${url}…`);
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) {
    throw new Error(`Download failed ${res.status}: ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await ensureDir(path.dirname(dest));
  await fs.writeFile(dest, buf);
  console.log(`Saved ${dest} (${buf.length} bytes)`);
}

function cleanLemma(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, "")
    .replace(/\{[^}]*\}/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function cleanGloss(raw: string): string {
  let t = raw
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  // Drop parenthetical notes when a short gloss remains
  const withoutParen = t.replace(/\([^)]*\)/g, "").trim();
  if (withoutParen.length >= 1 && withoutParen.length <= 60) t = withoutParen;
  if (t.length > 80) t = t.slice(0, 80).trim();
  return t;
}

function isUsablePair(en: string, es: string): boolean {
  if (!en || !es) return false;
  if (en.length < 2 || en.length > 40) return false;
  if (!/^[a-z][a-z'-]*$/.test(en)) return false;
  if (es.length < 1 || es.length > 80) return false;
  // Keep cognates (actor→actor); they are valid learner glosses.
  return true;
}

/** Parse Apertium bilingual .dix → EN lemma → ES gloss. */
export function parseApertiumDix(xml: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re =
    /<e[^>]*>\s*<p>\s*<l>([\s\S]*?)<\/l>\s*<r>([\s\S]*?)<\/r>\s*<\/p>\s*<\/e>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const en = cleanLemma(m[1] ?? "");
    const es = cleanGloss(m[2] ?? "");
    if (!isUsablePair(en, es)) continue;
    if (!out[en]) out[en] = es;
  }
  return out;
}

/** Parse MUSE / Facebook en-es ground-truth dictionary (en es per line). */
export function parseMuseTxt(raw: string): Record<string, string> {
  const first: Record<string, string> = {};
  const preferred: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) continue;
    const en = cleanLemma(parts[0] ?? "");
    const es = cleanGloss(parts.slice(1).join(" "));
    if (!isUsablePair(en, es)) continue;
    if (!first[en]) first[en] = es;
    if (es.toLowerCase() !== en && !preferred[en]) preferred[en] = es;
  }
  return { ...first, ...preferred };
}

/** Parse FreeDict TEI eng-spa. */
export function parseFreeDictTei(xml: string): Record<string, string> {
  const out: Record<string, string> = {};
  const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let em: RegExpExecArray | null;
  while ((em = entryRe.exec(xml)) !== null) {
    const body = em[1] ?? "";
    const orth = body.match(/<orth[^>]*>([\s\S]*?)<\/orth>/i)?.[1];
    if (!orth) continue;
    const en = cleanLemma(orth);
    const quotes = [
      ...body.matchAll(/<cit[^>]*type=["']trans["'][^>]*>[\s\S]*?<quote[^>]*>([\s\S]*?)<\/quote>/gi),
    ];
    let es = "";
    for (const q of quotes) {
      const g = cleanGloss(q[1] ?? "");
      if (g) {
        es = g;
        break;
      }
    }
    if (!es) {
      const anyQuote = body.match(/<quote[^>]*>([\s\S]*?)<\/quote>/i)?.[1];
      if (anyQuote) es = cleanGloss(anyQuote);
    }
    if (!isUsablePair(en, es)) continue;
    if (!out[en]) out[en] = es;
  }
  return out;
}

async function extractFreeDictTei(archivePath: string): Promise<string> {
  const extractDir = path.join(CACHE, "freedict-extract");
  await ensureDir(extractDir);
  // Prefer existing tei if already extracted
  async function findTei(): Promise<string | null> {
    async function walk(dir: string): Promise<string | null> {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const ent of entries) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          const hit = await walk(p);
          if (hit) return hit;
        } else if (ent.name.endsWith(".tei") || ent.name.endsWith(".tei.xml")) {
          return p;
        }
      }
      return null;
    }
    try {
      return await walk(extractDir);
    } catch {
      return null;
    }
  }

  let teiPath = await findTei();
  if (!teiPath) {
    console.log("Extracting FreeDict archive…");
    // Relative forward-slash paths: Windows tar treats "W:" as a remote host.
    const toPosix = (p: string) =>
      path.relative(ROOT, p).split(path.sep).join("/");
    await execFileAsync(
      "tar",
      ["-xJf", toPosix(archivePath), "-C", toPosix(extractDir)],
      { cwd: ROOT },
    );
    teiPath = await findTei();
  }
  if (!teiPath) {
    throw new Error("No .tei found inside FreeDict archive");
  }
  console.log(`Reading FreeDict TEI ${teiPath}`);
  return fs.readFile(teiPath, "utf8");
}

function mergeDicts(
  ...dicts: Record<string, string>[]
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of dicts) {
    for (const [k, v] of Object.entries(d)) {
      if (!out[k] && v) out[k] = v;
    }
  }
  return out;
}

async function main(): Promise<void> {
  await ensureDir(CACHE);

  const apertiumPath = path.join(CACHE, APERTIUM_FILE);
  const freedictPath = path.join(CACHE, FREEDICT_ARCHIVE);
  const musePath = path.join(CACHE, MUSE_FILE);

  await downloadIfMissing(APERTIUM_URL, apertiumPath);
  await downloadIfMissing(FREEDICT_URL, freedictPath);
  await downloadIfMissing(MUSE_URL, musePath);

  const apertiumXml = await fs.readFile(apertiumPath, "utf8");
  const apertium = parseApertiumDix(apertiumXml);
  console.log(`Apertium pairs: ${Object.keys(apertium).length}`);

  const teiXml = await extractFreeDictTei(freedictPath);
  const freedict = parseFreeDictTei(teiXml);
  console.log(`FreeDict pairs: ${Object.keys(freedict).length}`);

  const museRaw = await fs.readFile(musePath, "utf8");
  const muse = parseMuseTxt(museRaw);
  console.log(`MUSE pairs: ${Object.keys(muse).length}`);

  // Apertium first (primary), FreeDict then MUSE fill gaps
  const merged = mergeDicts(apertium, freedict, muse);
  const sorted = Object.fromEntries(
    Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)),
  );

  const outFile = path.join(WORDLISTS, "open-en-es.json");
  await writeJson(outFile, sorted);
  console.log(`Wrote ${Object.keys(sorted).length} entries → ${outFile}`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
