/**
 * Publishes books that have at least one complete level (A2 and/or B2 ≥ 70%).
 * Copies only ready level folders; writes meta with those levels only.
 * Excludes pilot. Original text lives on each chapter (reader toggle).
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { BookMeta } from "../schemas/content.js";
import { loadHiddenGutenbergIds, rebuildCatalog } from "./lib/catalog.js";
import {
  bookIsDistributionReady,
  getPublishableLevels,
} from "./lib/distribution-ready.js";
import { ensureDir, readJson, writeJson } from "./lib/fs.js";
import { APP_BOOKS, OUT, ROOT, WORDLISTS } from "./lib/paths.js";

const THRESHOLD = Number(process.env.CEFR_PASS_THRESHOLD ?? "70");

async function copyDir(src: string, dest: string): Promise<void> {
  await ensureDir(dest);
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyDir(from, to);
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      await fs.copyFile(from, to);
    }
  }
}

async function clearPublishedBooks(): Promise<void> {
  await ensureDir(APP_BOOKS);
  const entries = await fs.readdir(APP_BOOKS, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === ".gitkeep") continue;
    const p = path.join(APP_BOOKS, entry.name);
    await fs.rm(p, { recursive: true, force: true });
  }
}

async function publishBook(
  slug: string,
  hiddenIds: Set<number>,
): Promise<boolean> {
  if (slug === "pilot") return false;
  const from = path.join(OUT, slug);
  const { ready } = await bookIsDistributionReady(from, THRESHOLD);
  if (!ready) return false;

  const meta = await readJson<BookMeta>(path.join(from, "meta.json"));
  if (!meta) return false;
  if (meta.gutenbergId != null && hiddenIds.has(meta.gutenbergId)) return false;

  const { levels, chapterCounts } = await getPublishableLevels(
    from,
    THRESHOLD,
  );
  if (levels.length === 0) return false;

  const dest = path.join(APP_BOOKS, slug);
  await ensureDir(dest);

  const publishedMeta: BookMeta = {
    ...meta,
    levels,
    chapterCounts: Object.fromEntries(
      levels.map((l) => [l, chapterCounts[l] ?? 0]),
    ) as BookMeta["chapterCounts"],
  };
  await writeJson(path.join(dest, "meta.json"), publishedMeta);

  for (const level of levels) {
    await copyDir(path.join(from, level), path.join(dest, level));
  }

  return true;
}

async function main(): Promise<void> {
  await ensureDir(APP_BOOKS);
  try {
    await fs.access(OUT);
  } catch {
    console.log(`No ${OUT} yet — skip sync.`);
    return;
  }

  // Covers live in app/public/covers/ and are never cleared here.
  await rebuildCatalog(THRESHOLD);
  await clearPublishedBooks();

  const hiddenIds = await loadHiddenGutenbergIds();
  const entries = await fs.readdir(OUT, { withFileTypes: true });
  let published = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (await publishBook(entry.name, hiddenIds)) published += 1;
  }

  // Rebuild again so coverPath reflects files under public/covers/
  await rebuildCatalog(THRESHOLD);
  await fs.copyFile(
    path.join(OUT, "catalog.json"),
    path.join(APP_BOOKS, "catalog.json"),
  );

  const dictSrcCandidates = [
    path.join(WORDLISTS, "en-es.json"),
    path.join(WORDLISTS, "gloss-es.json"),
  ];
  const dictDestDir = path.join(ROOT, "app", "public", "dictionaries");
  await ensureDir(dictDestDir);
  for (const src of dictSrcCandidates) {
    try {
      await fs.access(src);
      await fs.copyFile(src, path.join(dictDestDir, "en-es.json"));
      console.log(`Synced dictionary → ${path.join(dictDestDir, "en-es.json")}`);
      break;
    } catch {
      /* try next */
    }
  }

  console.log(
    `Synced ${published} book(s) with ready level(s) → ${APP_BOOKS}`,
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
