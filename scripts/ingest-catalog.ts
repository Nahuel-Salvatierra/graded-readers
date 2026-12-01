/**
 * Downloads Project Gutenberg pg_catalog.csv.gz, filters English fiction-ish
 * works of reasonable length metadata, writes filtered-catalog.json.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { createGunzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { createWriteStream, createReadStream } from "node:fs";
import {
  CATALOG_RAW,
  FILTERED_CATALOG_PATH,
} from "./lib/paths.js";
import { ensureDir, writeJson } from "./lib/fs.js";

const CATALOG_URL =
  "https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv.gz";
const GZ_PATH = path.join(CATALOG_RAW, "pg_catalog.csv.gz");
const CSV_PATH = path.join(CATALOG_RAW, "pg_catalog.csv");

const MIN_TITLE_LEN = 3;
/** Soft length proxy via title+author presence; real char counts come at download. */
const DEFAULT_LIMIT = Number(process.env.INGEST_LIMIT ?? "500");

type CatalogRow = {
  gutenbergId: number;
  title: string;
  author: string;
  language: string;
  subjects: string[];
  bookshelves: string[];
};

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === "," && !inQuotes) {
      fields.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  fields.push(current);
  return fields;
}

function isEnglish(language: string): boolean {
  const parts = language.toLowerCase().split(/[;,\s]+/).filter(Boolean);
  return parts.includes("en") || parts.includes("eng") || parts.includes("english");
}

function looksLikeFiction(subjects: string[], bookshelves: string[]): boolean {
  const hay = [...subjects, ...bookshelves].join(" ").toLowerCase();
  if (!hay.trim()) return true;
  const fictionHints = [
    "fiction",
    "novel",
    "stories",
    "tale",
    "adventure",
    "detective",
    "romance",
    "fantasy",
    "children",
    "juvenile",
  ];
  const nonFictionHints = [
    "science --",
    "mathematics",
    "philosophy",
    "religion",
    "history --",
    "biography",
    "dictionary",
    "encyclopedia",
    "periodical",
  ];
  if (nonFictionHints.some((h) => hay.includes(h)) && !fictionHints.some((h) => hay.includes(h))) {
    return false;
  }
  return fictionHints.some((h) => hay.includes(h)) || hay.includes("literature");
}

async function downloadCatalog(): Promise<void> {
  await ensureDir(CATALOG_RAW);
  console.log(`Downloading ${CATALOG_URL}`);
  const res = await fetch(CATALOG_URL, {
    headers: { "User-Agent": "graded-readers-local/0.1 (personal research)" },
  });
  if (!res.ok || !res.body) {
    throw new Error(`Catalog download failed: ${res.status} ${res.statusText}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(GZ_PATH, buf);
  await pipeline(createReadStream(GZ_PATH), createGunzip(), createWriteStream(CSV_PATH));
  console.log(`Wrote ${CSV_PATH}`);
}

async function filterCatalog(): Promise<CatalogRow[]> {
  const csv = await fs.readFile(CSV_PATH, "utf8");
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error("Empty catalog CSV");

  const header = parseCsvLine(lines[0]).map((h) => h.trim());
  const idx = (name: string) => header.indexOf(name);

  const textIdx = idx("Text#");
  const titleIdx = idx("Title");
  const authorsIdx = idx("Authors");
  const langIdx = idx("Language");
  const subjectsIdx = idx("Subjects");
  const shelvesIdx = idx("Bookshelves");
  const typeIdx = idx("Type");

  const rows: CatalogRow[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = parseCsvLine(lines[i]);
    const type = (cols[typeIdx] ?? "").trim().toLowerCase();
    if (type && type !== "text") continue;

    const id = Number(cols[textIdx]);
    if (!Number.isFinite(id) || id <= 0) continue;

    const title = (cols[titleIdx] ?? "").trim();
    if (title.length < MIN_TITLE_LEN) continue;

    const language = (cols[langIdx] ?? "").trim();
    if (!isEnglish(language)) continue;

    const author = (cols[authorsIdx] ?? "Unknown").trim() || "Unknown";
    const subjects = (cols[subjectsIdx] ?? "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    const bookshelves = (cols[shelvesIdx] ?? "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);

    if (!looksLikeFiction(subjects, bookshelves)) continue;

    rows.push({
      gutenbergId: id,
      title,
      author,
      language: "en",
      subjects,
      bookshelves,
    });
  }

  rows.sort((a, b) => a.gutenbergId - b.gutenbergId);
  return rows.slice(0, DEFAULT_LIMIT);
}

async function main(): Promise<void> {
  await downloadCatalog();
  const filtered = await filterCatalog();
  await writeJson(FILTERED_CATALOG_PATH, {
    generatedAt: new Date().toISOString(),
    limit: DEFAULT_LIMIT,
    count: filtered.length,
    books: filtered,
  });
  console.log(
    `Filtered ${filtered.length} English candidates → ${FILTERED_CATALOG_PATH}`,
  );
  console.log(`Tip: set INGEST_LIMIT=N to change the cap (current ${DEFAULT_LIMIT}).`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
