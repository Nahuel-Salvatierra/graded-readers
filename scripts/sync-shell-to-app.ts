/**
 * Thin app shell for CDN-backed APK/web builds:
 * - clears published book chapters from app/public/books
 * - keeps an empty local catalog stub (remote catalog is source of truth)
 * - syncs dictionary for local/offline gloss fallback when CDN is down
 */
import fs from "node:fs/promises";
import path from "node:path";
import { ensureDir, writeJson } from "./lib/fs.js";
import { APP_BOOKS, ROOT, WORDLISTS } from "./lib/paths.js";

async function clearPublishedBooks(): Promise<void> {
  await ensureDir(APP_BOOKS);
  const entries = await fs.readdir(APP_BOOKS, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === ".gitkeep") continue;
    await fs.rm(path.join(APP_BOOKS, entry.name), {
      recursive: true,
      force: true,
    });
  }
}

async function main(): Promise<void> {
  await clearPublishedBooks();
  await writeJson(path.join(APP_BOOKS, "catalog.json"), {
    generatedAt: new Date().toISOString(),
    books: [],
  });

  const dictDestDir = path.join(ROOT, "app", "public", "dictionaries");
  await ensureDir(dictDestDir);
  const dictSrcCandidates = [
    path.join(WORDLISTS, "en-es.json"),
    path.join(WORDLISTS, "gloss-es.json"),
  ];
  let dictSynced = false;
  for (const src of dictSrcCandidates) {
    try {
      await fs.access(src);
      await fs.copyFile(src, path.join(dictDestDir, "en-es.json"));
      console.log(`Synced dictionary → ${path.join(dictDestDir, "en-es.json")}`);
      dictSynced = true;
      break;
    } catch {
      /* try next */
    }
  }
  if (!dictSynced) {
    console.log("No local dictionary found — CDN dictionary will be used.");
  }

  console.log(
    `Shell sync: empty local catalog (use VITE_CONTENT_BASE_URL for books) → ${APP_BOOKS}`,
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
