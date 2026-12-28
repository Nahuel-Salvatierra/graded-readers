/**
 * Downloads plain-text files for entries in filtered-catalog.json
 * with rate limiting, retries, and manifest checkpointing.
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { Manifest, ManifestEntry } from "../schemas/content.js";
import {
  FILTERED_CATALOG_PATH,
  MANIFEST_PATH,
  SOURCES,
} from "./lib/paths.js";
import { ensureDir, readJson, sleep, writeJson } from "./lib/fs.js";
import { isPoetryBook } from "./lib/genres.js";

const DELAY_MS = Number(process.env.DOWNLOAD_DELAY_MS ?? "1500");
const MAX_BOOKS = Number(process.env.DOWNLOAD_LIMIT ?? "20");
/** Stop when downloaded+converted reach this total (0 = ignore). Skips already-done books. */
const TARGET_OK = Number(process.env.DOWNLOAD_TARGET ?? "0");
const MIN_CHARS = Number(process.env.MIN_CHARS ?? "20000");
const MAX_CHARS = Number(process.env.MAX_CHARS ?? "400000");
const MAX_RETRIES = 3;

const MIRRORS = [
  (id: number) => `https://www.gutenberg.org/cache/epub/${id}/pg${id}.txt`,
  (id: number) => `https://www.gutenberg.org/files/${id}/${id}-0.txt`,
  (id: number) => `https://www.gutenberg.org/files/${id}/${id}.txt`,
  (id: number) => `https://gutenberg.pglaf.org/cache/epub/${id}/pg${id}.txt`,
];

type FilteredBook = {
  gutenbergId: number;
  title: string;
  author: string;
  language: string;
  subjects: string[];
  bookshelves?: string[];
};

async function loadFiltered(): Promise<FilteredBook[]> {
  const data = await readJson<{ books: FilteredBook[] }>(FILTERED_CATALOG_PATH);
  if (!data?.books?.length) {
    throw new Error(
      `Missing ${FILTERED_CATALOG_PATH}. Run: npm run ingest:catalog`,
    );
  }
  return data.books;
}

async function loadManifest(): Promise<Manifest> {
  const existing = await readJson<Manifest>(MANIFEST_PATH);
  return (
    existing ?? {
      updatedAt: new Date().toISOString(),
      entries: [],
    }
  );
}

async function fetchText(id: number): Promise<string> {
  let lastError = "unknown error";
  for (const buildUrl of MIRRORS) {
    const url = buildUrl(id);
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
      try {
        const res = await fetch(url, {
          headers: {
            "User-Agent": "graded-readers-local/0.1 (personal research)",
          },
        });
        if (!res.ok) {
          lastError = `${url} → ${res.status}`;
          continue;
        }
        const text = await res.text();
        if (text.length < 500 || text.includes("<!DOCTYPE html")) {
          lastError = `${url} → not plain text`;
          continue;
        }
        return text;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        await sleep(500 * attempt);
      }
    }
  }
  throw new Error(lastError);
}

function stripGutenbergBoilerplate(text: string): string {
  const startMarkers = [
    "*** START OF THE PROJECT GUTENBERG",
    "*** START OF THIS PROJECT GUTENBERG",
    "***START OF THE PROJECT GUTENBERG",
  ];
  const endMarkers = [
    "*** END OF THE PROJECT GUTENBERG",
    "*** END OF THIS PROJECT GUTENBERG",
    "***END OF THE PROJECT GUTENBERG",
  ];
  let body = text;
  for (const marker of startMarkers) {
    const idx = body.toUpperCase().indexOf(marker);
    if (idx >= 0) {
      const nl = body.indexOf("\n", idx);
      body = body.slice(nl >= 0 ? nl + 1 : idx);
      break;
    }
  }
  for (const marker of endMarkers) {
    const idx = body.toUpperCase().indexOf(marker);
    if (idx >= 0) {
      body = body.slice(0, idx);
      break;
    }
  }
  return body
    .replace(
      /\*{10,}\s*THIS EBOOK WAS ONE OF PROJECT GUTENBERG'S EARLY FILES[\s\S]*?\*{10,}\s*/gi,
      "",
    )
    .replace(/^[^\S\n]*End of (the )?Project Gutenberg.*(\n|$)/gim, "")
    .replace(/^[^\S\n]*Presented by Project Gutenberg.*(\n|$)/gim, "")
    .trim();
}

async function saveManifest(manifest: Manifest): Promise<void> {
  manifest.updatedAt = new Date().toISOString();
  await writeJson(MANIFEST_PATH, manifest);
}

function countOk(byId: Map<number, ManifestEntry>): number {
  let n = 0;
  for (const entry of byId.values()) {
    if (entry.status === "downloaded" || entry.status === "converted") n += 1;
  }
  return n;
}

async function main(): Promise<void> {
  await ensureDir(SOURCES);
  const books = await loadFiltered();
  const manifest = await loadManifest();
  const byId = new Map(manifest.entries.map((e) => [e.gutenbergId, e]));

  const alreadyOk = countOk(byId);
  console.log(
    `Manifest OK books (downloaded+converted): ${alreadyOk}` +
      (TARGET_OK > 0 ? ` / target ${TARGET_OK}` : ""),
  );

  let downloaded = 0;
  for (const book of books) {
    if (TARGET_OK > 0 && countOk(byId) >= TARGET_OK) {
      console.log(`Reached DOWNLOAD_TARGET=${TARGET_OK}; stopping.`);
      break;
    }
    if (downloaded >= MAX_BOOKS) break;

    const existing = byId.get(book.gutenbergId);
    if (
      existing?.status === "downloaded" ||
      existing?.status === "converted" ||
      existing?.status === "skipped"
    ) {
      continue;
    }
    if (isPoetryBook(book.subjects ?? [], book.bookshelves ?? [])) {
      console.log(`Skipping poetry #${book.gutenbergId} — ${book.title}`);
      continue;
    }

    const entry: ManifestEntry = {
      gutenbergId: book.gutenbergId,
      title: book.title,
      author: book.author,
      language: book.language,
      subjects: book.subjects ?? [],
      status: "listed",
      updatedAt: new Date().toISOString(),
    };

    console.log(`Downloading #${book.gutenbergId} — ${book.title}`);
    try {
      const raw = await fetchText(book.gutenbergId);
      const cleaned = stripGutenbergBoilerplate(raw);
      const charCount = cleaned.length;

      if (charCount < MIN_CHARS || charCount > MAX_CHARS) {
        entry.status = "skipped";
        entry.charCount = charCount;
        entry.error = `charCount ${charCount} outside ${MIN_CHARS}-${MAX_CHARS}`;
        console.log(`  skipped: ${entry.error}`);
      } else {
        const dir = path.join(SOURCES, String(book.gutenbergId));
        await ensureDir(dir);
        const localPath = path.join(dir, "text.txt");
        await fs.writeFile(localPath, cleaned, "utf8");
        entry.status = "downloaded";
        entry.charCount = charCount;
        entry.localPath = localPath;
        entry.downloadUrl = `https://www.gutenberg.org/ebooks/${book.gutenbergId}`;
        downloaded += 1;
        console.log(`  ok (${charCount} chars)`);
      }
    } catch (err) {
      entry.status = "failed";
      entry.error = err instanceof Error ? err.message : String(err);
      console.log(`  failed: ${entry.error}`);
    }

    byId.set(book.gutenbergId, entry);
    manifest.entries = [...byId.values()].sort(
      (a, b) => a.gutenbergId - b.gutenbergId,
    );
    await saveManifest(manifest);
    await sleep(DELAY_MS);
  }

  console.log(
    `Done. Newly downloaded this run: ${downloaded}. Manifest: ${MANIFEST_PATH}`,
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
